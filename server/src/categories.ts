import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { DEMO_LIMIT } from './auth.ts';
import type { Db } from './db.ts';
import { cleanText } from './extract.ts';
import type { Llm } from './llm.ts';
import { logError } from './log.ts';
import { chooseFor, findSubjects, KINDS, type Choice, type FileInfo } from './organise.ts';

const named = z.object({
  name: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Give the category a name.').max(60, 'That name is too long.')),
});
const moving = z.object({ source_ids: z.array(z.guid()).min(1).max(5000), category_id: z.guid().nullable() });
const organising = z.object({ by: z.enum(['subject', 'kind', 'rest']) });

type Event = { type: 'progress'; done: number; total: number } | { type: 'done' } | { type: 'error'; error: string };

export function categoryRoutes(db: Db, llm: Llm | undefined, sortLimit = 30) {
  const router = Router();
  const taken = { error: 'You already have a category with that name.' };
  const missing = { error: 'That category was not found.' };

  router.param('id', (_req, res, next, id) => {
    if (z.guid().safeParse(id).success) next();
    else res.status(404).json(missing);
  });

  router.get('/', async (_req, res) => {
    const userId = res.locals.user.id;
    const { rows } = await db.query('SELECT id, name FROM categories WHERE user_id = $1 ORDER BY lower(name)', [userId]);
    const old = await db.query('SELECT 1 FROM old_arrangements WHERE user_id = $1', [userId]);
    res.json({ categories: rows, can_go_back: old.rows.length > 0, can_sort: Boolean(llm) });
  });

  router.post('/', async (req, res) => {
    const { name } = named.parse(req.body);
    const { rows } = await db.query(
      'INSERT INTO categories (user_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id, name',
      [res.locals.user.id, name],
    );
    if (!rows[0]) return void res.status(409).json(taken);
    res.status(201).json({ category: rows[0] });
  });

  router.put('/:id', async (req, res) => {
    const { name } = named.parse(req.body);
    const userId = res.locals.user.id;
    const { rows: same } = await db.query(
      'SELECT 1 FROM categories WHERE user_id = $1 AND lower(name) = lower($2) AND id <> $3', [userId, name, req.params.id],
    );
    if (same[0]) return void res.status(409).json(taken);
    const { rows } = await db.query(
      'UPDATE categories SET name = $3 WHERE id = $1 AND user_id = $2 RETURNING id, name', [req.params.id, userId, name],
    );
    if (!rows[0]) return void res.status(404).json(missing);
    res.json({ category: rows[0] });
  });

  /** Its files stay in the library, without a category. */
  router.delete('/:id', async (req, res) => {
    await db.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [req.params.id, res.locals.user.id]);
    res.status(204).end();
  });

  /** Puts files into a category, or out of theirs when category_id is null. */
  router.post('/move', async (req, res) => {
    const { source_ids, category_id } = moving.parse(req.body);
    const userId = res.locals.user.id;
    if (category_id) {
      const { rows } = await db.query('SELECT 1 FROM categories WHERE id = $1 AND user_id = $2', [category_id, userId]);
      if (!rows[0]) return void res.status(404).json(missing);
    }
    await db.query('UPDATE sources SET category_id = $3 WHERE id = ANY($1) AND user_id = $2', [source_ids, userId, category_id]);
    res.status(204).end();
  });

  // Sorting keeps the AI busy for a while, so it is limited per person.
  const limiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    limit: (_req, res) => (res.locals.user.demo ? Math.min(DEMO_LIMIT, sortLimit) : sortLimit),
    keyGenerator: (_req, res) => res.locals.user.id,
    message: { error: "You've sorted your library many times today. Try again tomorrow, or move files by hand." },
  });

  /** Sorts the library. Replies with one JSON object per line, to show progress. */
  router.post('/organise', limiter, async (req, res) => {
    const { by } = organising.parse(req.body);
    const userId = res.locals.user.id;
    if (!llm) return void res.status(503).json({ error: 'The AI model is not set up yet. See the README.' });
    const files = await describeFiles(db, userId, by === 'rest');
    if (files.length === 0) {
      return void res.status(400).json({ error: by === 'rest' ? 'Every file already has a category.' : 'Your library is empty.' });
    }
    const existing = by === 'rest' ? await describeCategories(db, userId) : [];
    if (by === 'rest' && existing.length === 0) return void res.status(400).json({ error: 'Make a category first, or sort everything.' });

    res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (event: Event) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    const stop = new AbortController();
    res.on('close', () => stop.abort());

    try {
      const total = files.length * (by === 'subject' ? 2 : 1);
      let done = 0;
      const step = () => send({ type: 'progress', done: ++done, total });
      send({ type: 'progress', done, total });

      const choices: Choice[] = by === 'rest' ? existing : by === 'kind' ? KINDS
        : (await findSubjects(llm, files, stop.signal, step)).map((name) => ({ name }));
      if (choices.length === 0) throw new Error('The model gave no category names.');
      const placed: { id: string; name: string }[] = [];
      for (const file of files) {
        const name = (await chooseFor(llm, file, choices, stop.signal)) ?? (by === 'kind' ? 'Other' : undefined);
        if (name) placed.push({ id: file.id, name });
        step();
      }
      stop.signal.throwIfAborted();
      // Nothing is changed before this point, so stopping halfway leaves the library as it was.
      await arrange(db, userId, placed, by !== 'rest');
      send({ type: 'done' });
    } catch (err) {
      if (!stop.signal.aborted) {
        logError('Sorting failed:', err);
        send({ type: 'error', error: 'Your library could not be sorted, so nothing was changed. Try again.' });
      }
    }
    res.end();
  });

  router.post('/keep', async (_req, res) => {
    await db.query('DELETE FROM old_arrangements WHERE user_id = $1', [res.locals.user.id]);
    res.status(204).end();
  });

  router.post('/go-back', async (_req, res) => {
    const userId = res.locals.user.id;
    await db.transaction(async (tx) => {
      const { rows: [old] } = await tx.query<{ saved: unknown }>('DELETE FROM old_arrangements WHERE user_id = $1 RETURNING saved', [userId]);
      if (!old) return;
      const saved = JSON.stringify(old.saved);
      await tx.query('DELETE FROM categories WHERE user_id = $1', [userId]);
      await tx.query(
        `INSERT INTO categories (id, user_id, name)
         SELECT id, $1, name FROM jsonb_to_recordset($2::jsonb -> 'categories') AS c(id uuid, name text)`,
        [userId, saved],
      );
      // Files deleted since then are simply not there to update.
      await tx.query(
        `UPDATE sources s SET category_id = f.category_id
         FROM jsonb_to_recordset($2::jsonb -> 'files') AS f(id uuid, category_id uuid)
         WHERE s.id = f.id AND s.user_id = $1`,
        [userId, saved],
      );
    });
    res.status(204).end();
  });

  return router;
}

/** Saves the new arrangement, after remembering the old one. */
async function arrange(db: Db, userId: string, placed: { id: string; name: string }[], everything: boolean) {
  await db.transaction(async (tx) => {
    // Sorting twice in a row still goes back to the person's own arrangement.
    await tx.query(
      `INSERT INTO old_arrangements (user_id, saved) SELECT $1, jsonb_build_object(
         'categories', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name)), '[]') FROM categories WHERE user_id = $1),
         'files', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'category_id', category_id)), '[]')
                   FROM sources WHERE user_id = $1 AND category_id IS NOT NULL))
       ON CONFLICT DO NOTHING`,
      [userId],
    );
    if (everything) await tx.query('DELETE FROM categories WHERE user_id = $1', [userId]);
    await tx.query('INSERT INTO categories (user_id, name) SELECT DISTINCT $1::uuid, name FROM unnest($2::text[]) AS name ON CONFLICT DO NOTHING', [
      userId, placed.map((p) => p.name),
    ]);
    await tx.query(
      `UPDATE sources s SET category_id = c.id
       FROM unnest($2::uuid[], $3::text[]) AS p(id, name) JOIN categories c ON c.user_id = $1 AND lower(c.name) = lower(p.name)
       WHERE s.id = p.id AND s.user_id = $1`,
      [userId, placed.map((p) => p.id), placed.map((p) => p.name)],
    );
  });
}

/** Title, size and a few pieces of each file: the start, and further in, since a book's first page is only its cover. */
export async function describeFiles(db: Db, userId: string, onlyWithout: boolean): Promise<FileInfo[]> {
  const { rows } = await db.query<FileInfo>(
    `SELECT s.id, s.title,
       CASE WHEN s.type = 'note' THEN 'note, ' || array_length(regexp_split_to_array(trim(s.body), '\\s+'), 1) || ' words'
            ELSE 'PDF' || coalesce(', ' || n.pages || ' pages', '') END AS size,
       coalesce((SELECT string_agg(left(c.text, 350), E'\\n...\\n' ORDER BY c.position) FROM chunks c
                 WHERE c.source_id = s.id AND c.position IN (n.first, n.first + n.count / 3, n.first + n.count * 2 / 3)), left(s.body, 700), '') AS excerpt
     FROM sources s
     CROSS JOIN LATERAL (SELECT count(*)::int AS count, min(position) AS first, max(page) AS pages FROM chunks WHERE source_id = s.id) n
     WHERE s.user_id = $1 AND (NOT $2 OR s.category_id IS NULL) ORDER BY s.added_at, s.id`,
    [userId, onlyWithout],
  );
  return rows;
}

/** The person's own categories, with a few titles from each, because names like "Sem 5" say little. */
async function describeCategories(db: Db, userId: string): Promise<Choice[]> {
  const { rows } = await db.query<{ name: string; titles: string[] }>(
    `SELECT c.name, ARRAY(SELECT left(title, 60) FROM sources WHERE category_id = c.id ORDER BY added_at DESC LIMIT 4) AS titles
     FROM categories c WHERE c.user_id = $1 ORDER BY lower(c.name)`,
    [userId],
  );
  return rows.map(({ name, titles }) => ({ name, about: titles.length > 0 ? `has files like ${titles.map((t) => `"${t}"`).join(', ')}` : undefined }));
}
