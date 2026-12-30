import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Exchange } from './answer.ts';
import { cutSyllabus, findCoverage, MAX_TOPICS, readTopics, type SyllabusTopic } from './coverage.ts';
import { DEMO_LIMIT } from './auth.ts';
import type { Db } from './db.ts';
import type { Embedder } from './embed.ts';
import { cleanText } from './extract.ts';
import type { Llm } from './llm.ts';
import { logError } from './log.ts';
import { letters } from './questions.ts';
import { searchAll } from './search.ts';

type Event =
  | { type: 'progress'; step: 'read' | 'check'; done: number; total: number }
  | { type: 'done'; syllabus_id: string }
  | { type: 'error'; error: string };

type State = 'covered' | 'mentioned' | 'missing';

/** A problem to explain to the user in these words. */
class SyllabusError extends Error {}

const adding = z.object({ source_id: z.guid() });
const newTopic = z.object({
  name: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Type a topic.').max(160, 'That topic is too long.')),
  unit: z.string().transform(cleanText).pipe(z.string().trim().max(120)).default(''),
});

// A syllabus is a few pages. This stops someone from sending a whole book through the AI.
const MAX_PIECES = 30;
const PASSAGES = 4;

export function syllabusRoutes(db: Db, embedder: Embedder, llm: Llm | undefined, checkLimit = 40) {
  const router = Router();
  const missing = { error: 'That syllabus was not found.' };

  router.param('id', (_req, res, next, id) => {
    if (z.guid().safeParse(id).success) next();
    else res.status(404).json(missing);
  });

  router.get('/', async (_req, res) => {
    res.json({ syllabuses: await listSyllabuses(db, res.locals.user.id), available: Boolean(llm) });
  });

  router.get('/:id', async (req, res) => {
    const syllabus = (await listSyllabuses(db, res.locals.user.id)).find((s) => s.id === req.params.id);
    if (!syllabus) return void res.status(404).json(missing);
    res.json({ syllabus, topics: await topicsOf(db, syllabus.id) });
  });

  router.delete('/:id', async (req, res) => {
    await db.query('DELETE FROM syllabuses WHERE id = $1 AND user_id = $2', [req.params.id, res.locals.user.id]);
    res.status(204).end();
  });

  router.post('/:id/topics', async (req, res) => {
    const { name, unit } = newTopic.parse(req.body);
    // Placed at the end of its unit
    const { rows: [added] } = await db.query<{ id: string }>(
      `INSERT INTO syllabus_topics (syllabus_id, position, unit, name)
       SELECT s.id, coalesce((SELECT max(position) FROM syllabus_topics WHERE syllabus_id = s.id AND unit = $3),
                             (SELECT max(position) FROM syllabus_topics WHERE syllabus_id = s.id), 0), $3, $4
       FROM syllabuses s WHERE s.id = $1 AND s.user_id = $2
         AND (SELECT count(*) FROM syllabus_topics WHERE syllabus_id = s.id) < ${MAX_TOPICS * 2} RETURNING id`,
      [req.params.id, res.locals.user.id, unit, name],
    );
    if (!added) return void res.status(404).json(missing);
    if (llm) await checkTopic(db, embedder, llm, res.locals.user.id, { id: added.id, unit, name });
    res.status(201).json({ topics: await topicsOf(db, req.params.id) });
  });

  router.delete('/:id/topics/:topic', async (req, res) => {
    if (z.guid().safeParse(req.params.topic).success) {
      await db.query(
        'DELETE FROM syllabus_topics t USING syllabuses s WHERE t.id = $1 AND s.id = t.syllabus_id AND s.id = $2 AND s.user_id = $3',
        [req.params.topic, req.params.id, res.locals.user.id],
      );
    }
    res.status(204).end();
  });

  // Keeps the AI busy for a minute, so it is limited per person.
  const limiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    limit: (_req, res) => (res.locals.user.demo ? Math.min(DEMO_LIMIT, checkLimit) : checkLimit),
    keyGenerator: (_req, res) => res.locals.user.id,
    message: { error: "You've checked your syllabus many times today. Try again tomorrow." },
  });

  /** Runs `work` while sending one JSON object per line, to show progress. */
  async function streaming(res: Response, work: (send: (event: Event) => void, signal: AbortSignal) => Promise<string>) {
    res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (event: Event) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    try {
      send({ type: 'done', syllabus_id: await work(send, stop.signal) });
    } catch (err) {
      if (!stop.signal.aborted) {
        if (!(err instanceof SyllabusError)) logError('Checking a syllabus failed:', err);
        send({ type: 'error', error: err instanceof SyllabusError ? err.message : 'The syllabus could not be checked. Try again.' });
      }
    }
    res.end();
  }

  async function checkAll(userId: string, id: string, send: (event: Event) => void, signal: AbortSignal) {
    const { rows: topics } = await db.query<{ id: string } & SyllabusTopic>(
      'SELECT id, unit, name FROM syllabus_topics WHERE syllabus_id = $1 ORDER BY position, id', [id],
    );
    for (const [i, topic] of topics.entries()) {
      send({ type: 'progress', step: 'check', done: i, total: topics.length });
      await checkTopic(db, embedder, llm!, userId, topic, signal);
    }
    await db.query('UPDATE syllabuses SET checked_at = now() WHERE id = $1', [id]);
    return id;
  }

  /** Reads the topics of a syllabus, and then looks for each of them in the library. */
  router.post('/', limiter, async (req, res) => {
    const { source_id } = adding.parse(req.body);
    const userId = res.locals.user.id;
    const { rows: [source] } = await db.query<{ status: string }>('SELECT status FROM sources WHERE id = $1 AND user_id = $2', [source_id, userId]);
    if (!source) return void res.status(404).json({ error: 'That file was not found.' });
    if (source.status !== 'ready') return void res.status(400).json({ error: "That file hasn't been read yet. Try again in a moment." });
    if (!llm) return void res.status(503).json({ error: 'The AI model is not set up yet. See the README.' });

    await streaming(res, async (send, signal) => {
      const pieces = cutSyllabus(await fullText(db, source_id));
      if (pieces.length > MAX_PIECES) throw new SyllabusError("That file is too long to be a syllabus. Upload just the syllabus pages, or paste them into a note.");
      const topics: SyllabusTopic[] = [];
      for (const [i, piece] of pieces.entries()) {
        send({ type: 'progress', step: 'read', done: i, total: pieces.length });
        for (const topic of await readTopics(llm, piece, topics.at(-1)?.unit, signal)) {
          if (!topics.some((t) => t.unit === topic.unit && letters(t.name) === letters(topic.name))) topics.push(topic);
        }
        signal.throwIfAborted();
      }
      if (topics.length === 0) throw new SyllabusError("I couldn't find any topics in that file. Is it the right one?");
      const id = await db.transaction(async (tx) => {
        await tx.query('DELETE FROM syllabuses WHERE source_id = $1', [source_id]);
        const { rows: [made] } = await tx.query<{ id: string }>('INSERT INTO syllabuses (user_id, source_id) VALUES ($1, $2) RETURNING id', [userId, source_id]);
        for (const [i, t] of topics.slice(0, MAX_TOPICS).entries()) {
          await tx.query('INSERT INTO syllabus_topics (syllabus_id, position, unit, name) VALUES ($1, $2, $3, $4)', [made.id, i, t.unit, t.name]);
        }
        return made.id;
      });
      return checkAll(userId, id, send, signal);
    });
  });

  /** Looks for the topics again, after files were added. */
  router.post('/:id/check', limiter, async (req, res) => {
    const userId = res.locals.user.id;
    const { rows } = await db.query('SELECT 1 FROM syllabuses WHERE id = $1 AND user_id = $2', [req.params.id, userId]);
    if (!rows[0]) return void res.status(404).json(missing);
    if (!llm) return void res.status(503).json({ error: 'The AI model is not set up yet. See the README.' });
    await streaming(res, (send, signal) => checkAll(userId, String(req.params.id), send, signal));
  });

  return router;
}

/** The text of a source. PDFs are put together from their passages, which overlap a little. */
async function fullText(db: Db, sourceId: string) {
  const { rows: [source] } = await db.query<{ body: string | null }>('SELECT body FROM sources WHERE id = $1', [sourceId]);
  if (source?.body) return source.body;
  const { rows } = await db.query<{ page: number | null; text: string }>('SELECT page, text FROM chunks WHERE source_id = $1 ORDER BY position', [sourceId]);
  let text = '';
  for (const [i, chunk] of rows.entries()) {
    let shared = 0;
    if (i > 0 && rows[i - 1].page === chunk.page) {
      const before = rows[i - 1].text;
      for (let n = Math.min(before.length, chunk.text.length); n > 0 && !shared; n--) if (before.endsWith(chunk.text.slice(0, n))) shared = n;
    }
    text += (shared ? '' : '\n') + chunk.text.slice(shared);
  }
  return text;
}

async function checkTopic(db: Db, embedder: Embedder, llm: Llm, userId: string, topic: { id: string } & SyllabusTopic, signal?: AbortSignal) {
  // A syllabus names every topic, so syllabuses themselves don't count as notes.
  const { rows: sources } = await db.query<{ id: string }>(
    `SELECT id FROM sources WHERE user_id = $1 AND status = 'ready' AND id NOT IN (SELECT source_id FROM syllabuses WHERE user_id = $1)`, [userId],
  );
  const passages = sources.length === 0 ? [] : await searchAll(db, embedder, userId, [topic.name, `${topic.name} ${topic.unit}`], { limit: PASSAGES, sourceIds: sources.map((s) => s.id) });
  const { state, passage, quote } = await findCoverage(llm, topic, passages, signal);
  signal?.throwIfAborted();
  // The file may have been deleted while the model was reading it.
  await db.query(
    'UPDATE syllabus_topics SET state = $2, source_id = (SELECT id FROM sources WHERE id = $3), page = $4, quote = $5 WHERE id = $1',
    [topic.id, state, passage?.source_id ?? null, passage?.page ?? null, quote ?? null],
  );
}

interface Listed {
  id: string;
  source_id: string;
  title: string;
  type: 'note' | 'pdf';
  checked_at: string | null;
  /** Files were added after the last check. */
  outdated: boolean;
  total: number;
  covered: number;
}

async function listSyllabuses(db: Db, userId: string) {
  const { rows } = await db.query<Listed>(
    `SELECT y.id, y.source_id, s.title, s.type, y.checked_at,
       y.checked_at IS NULL OR EXISTS (SELECT 1 FROM sources n WHERE n.user_id = $1 AND n.added_at > y.checked_at AND n.id NOT IN (SELECT source_id FROM syllabuses WHERE user_id = $1)) AS outdated,
       count(t.id)::int AS total, (count(*) FILTER (WHERE t.state = 'covered' AND t.source_id IS NOT NULL))::int AS covered
     FROM syllabuses y JOIN sources s ON s.id = y.source_id LEFT JOIN syllabus_topics t ON t.syllabus_id = y.id
     WHERE y.user_id = $1 GROUP BY y.id, s.id ORDER BY y.created_at DESC`,
    [userId],
  );
  return rows;
}

interface ShownTopic extends SyllabusTopic {
  id: string;
  state: State | null;
  source_id: string | null;
  title: string | null;
  page: number | null;
  quote: string | null;
}

async function topicsOf(db: Db, syllabusId: string) {
  // When the file it was found in is deleted, nobody knows until the next check.
  const { rows } = await db.query<ShownTopic>(
    `SELECT t.id, t.unit, t.name, CASE WHEN t.state = 'missing' OR t.source_id IS NOT NULL THEN t.state END AS state, t.source_id, s.title, t.page, t.quote
     FROM syllabus_topics t LEFT JOIN sources s ON s.id = t.source_id WHERE t.syllabus_id = $1 ORDER BY t.position, t.id`,
    [syllabusId],
  );
  return rows;
}

// ---- Questions like "do I have all the notes for my syllabus?" on the Ask page ----

const SYLLABUS = /\b(syllabus|syllabi|curriculum)\b/i;
const COMPLETE = /\b(cover(ed|ing)?|complete(ly)?|enough|missing|miss|lack(ing)?|left|remaining|gaps?|ready|have (i )?(all|everything|any)|all (of )?(the |my )?(notes|topics|material|things)|everything|don'?t have|not have|need)\b/i;
// "What does my syllabus cover?" is about the syllabus itself, and a normal search answers that.
const CONTENTS = /\bsyllabus (covers?|says?|includes?|contains?|has|have|needs?)\b(?! i\b)/i;

export const aboutSyllabus = (question: string) => SYLLABUS.test(question) && COMPLETE.test(question) && !CONTENTS.test(question);

const LISTED = 25;
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];

/** Answers from the last check, so it is quick and says the same as the Syllabus page. */
export async function answerAboutSyllabus(db: Db, userId: string, question: string): Promise<Exchange> {
  const say = (answer: string, citations: Exchange['citations'] = []) => ({ question, answer, found: true, citations });
  const all = (await listSyllabuses(db, userId)).filter((s) => s.total > 0);
  if (all.length === 0) return say('I can work that out once I know your syllabus. Open the Syllabus page, choose or upload it there, and then ask me again.');
  const named = all.filter((s) => question.toLowerCase().includes(s.title.toLowerCase()));
  const chosen = named.length > 0 ? named : all.slice(0, 3);

  const parts: string[] = [];
  for (const [i, s] of chosen.entries()) {
    let topics = await topicsOf(db, s.id);
    // "Unit 2" is the second one, whatever it is called.
    const wanted = /\b(?:unit|module|chapter)\s*[-:]?\s*(\d{1,2}|[ivx]+)\b/i.exec(question)?.[1].toLowerCase();
    const number = wanted === undefined ? 0 : Number(wanted) || ROMAN.indexOf(wanted) + 1;
    const unit = [...new Set(topics.map((t) => t.unit).filter(Boolean))][number - 1];
    if (unit) topics = topics.filter((t) => t.unit === unit);
    const pick = (state: State | null) => topics.filter((t) => t.state === state).map((t) => t.name);
    const list = (names: string[]) => names.slice(0, LISTED).map((n) => `- ${n}`).join('\n') + (names.length > LISTED ? `\n- and ${names.length - LISTED} more` : '');
    const [covered, mentioned, gaps, unknown] = [pick('covered'), pick('mentioned'), pick('missing'), pick(null)];
    const whole = covered.length === topics.length;
    parts.push([
      `${whole ? 'Yes. Your' : 'Not yet. Your'} notes explain ${covered.length} of the ${topics.length} topics in ${unit ? `“${unit}” of ` : ''}${s.title} [${i + 1}].`,
      gaps.length > 0 && `**Nothing found on:**\n${list(gaps)}`,
      mentioned.length > 0 && `**Only mentioned, not explained:**\n${list(mentioned)}`,
      unknown.length > 0 && `**Not checked yet:**\n${list(unknown)}`,
      s.outdated && 'Your library has changed since the last check, so press “Check again” on the Syllabus page.',
    ].filter(Boolean).join('\n\n'));
  }
  return say(
    `${parts.join('\n\n')}\n\nThis shows whether each topic is explained somewhere, not whether every detail is there.`,
    chosen.map((s, i) => ({ number: i + 1, source_id: s.source_id, title: s.title, type: s.type, page: null })),
  );
}
