import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { answerQuestion, AskError, type Exchange, type Progress } from './answer.ts';
import { DEMO_LIMIT } from './auth.ts';
import type { Db } from './db.ts';
import type { Embedder } from './embed.ts';
import { cleanText } from './extract.ts';
import type { Llm } from './llm.ts';
import { logError } from './log.ts';

const input = z.object({
  question: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Type a question.').max(1000)),
  conversation_id: z.guid().optional(),
});

const renaming = z.object({
  title: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Give the conversation a name.').max(100, 'That name is too long.')),
});

export function askRoutes(db: Db, embedder: Embedder, llm: Llm | undefined, dailyLimit: number) {
  const router = Router();

  // Counted per person, because every question costs computing time or money.
  const limiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    limit: (_req, res) => (res.locals.user.demo ? Math.min(DEMO_LIMIT, dailyLimit) : dailyLimit),
    keyGenerator: (_req, res) => res.locals.user.id,
    message: { error: "You've reached today's question limit. Try again tomorrow." },
  });

  router.get('/', async (_req, res) => {
    llm?.warmUp?.(); // opening the Ask page is a good hint that a question is coming
    const { rows } = await db.query(
      // The one used last comes first, not the one started last.
      `SELECT c.id, c.title, e.last_used FROM conversations c
       CROSS JOIN LATERAL (SELECT max(created_at) AS last_used FROM exchanges WHERE conversation_id = c.id) e
       WHERE c.user_id = $1 ORDER BY e.last_used DESC LIMIT 200`,
      [res.locals.user.id],
    );
    res.json({ conversations: rows, available: Boolean(llm) });
  });

  const load = async (id: string, userId: string) => {
    const { rows } = await db.query('SELECT 1 FROM conversations WHERE id = $1 AND user_id = $2', [id, userId]);
    if (!rows[0]) return undefined;
    const exchanges = await db.query<Exchange & { id: string }>(
      'SELECT id, question, answer, found, citations FROM exchanges WHERE conversation_id = $1 ORDER BY created_at',
      [id],
    );
    return exchanges.rows;
  };

  router.get('/:id', async (req, res) => {
    const valid = z.guid().safeParse(req.params.id).success;
    const exchanges = valid ? await load(req.params.id, res.locals.user.id) : undefined;
    if (!exchanges) return void res.status(404).json({ error: 'That conversation was not found.' });
    res.json({ exchanges });
  });

  router.put('/:id', async (req, res) => {
    const { title } = renaming.parse(req.body);
    const { rows } = z.guid().safeParse(req.params.id).success
      ? await db.query('UPDATE conversations SET title = $3 WHERE id = $1 AND user_id = $2 RETURNING id', [req.params.id, res.locals.user.id, title])
      : { rows: [] };
    if (!rows[0]) return void res.status(404).json({ error: 'That conversation was not found.' });
    res.status(204).end();
  });

  router.delete('/:id', async (req, res) => {
    if (z.guid().safeParse(req.params.id).success) {
      await db.query('DELETE FROM conversations WHERE id = $1 AND user_id = $2', [req.params.id, res.locals.user.id]);
    }
    res.status(204).end();
  });

  /** Replies with one JSON object per line, so the answer appears while it is being written. */
  router.post('/', limiter, async (req, res) => {
    const { question, conversation_id } = input.parse(req.body);
    const userId = res.locals.user.id;
    if (!llm) return void res.status(503).json({ error: 'The AI model is not set up yet. See the README.' });
    const history = conversation_id ? await load(conversation_id, userId) : [];
    if (!history) return void res.status(404).json({ error: 'That conversation was not found.' });

    res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (event: Progress | { type: 'done'; conversation_id: string; exchange: Exchange } | { type: 'error'; error: string }) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    // Stop the model when the person leaves or presses Stop.
    const stop = new AbortController();
    res.on('close', () => stop.abort());

    try {
      const exchange = await answerQuestion({ db, embedder, llm, userId, signal: stop.signal, report: send }, question, history);
      const id = await db.transaction(async (tx) => {
        let id = conversation_id;
        if (!id) {
          const { rows } = await tx.query<{ id: string }>(
            'INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING id',
            [userId, question.slice(0, 100)],
          );
          id = rows[0].id;
        }
        await tx.query(
          'INSERT INTO exchanges (conversation_id, question, answer, found, citations) VALUES ($1, $2, $3, $4, $5::jsonb)',
          [id, exchange.question, exchange.answer, exchange.found, JSON.stringify(exchange.citations)],
        );
        return id;
      });
      send({ type: 'done', conversation_id: id, exchange });
    } catch (err) {
      if (!stop.signal.aborted) {
        if (!(err instanceof AskError)) logError('Answering failed:', err);
        send({ type: 'error', error: err instanceof AskError ? err.message : 'The answer could not be written. Try again.' });
      }
    }
    res.end();
  });

  return router;
}
