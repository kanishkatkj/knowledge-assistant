import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
import { toVector, type Embedder } from './embed.ts';
import { cleanText, MAX_PAGES } from './extract.ts';

const share = z.number().min(0).max(1);
const sticky = z.object({
  x: share,
  y: share,
  color: z.enum(['yellow', 'pink', 'blue', 'green', 'purple']),
  body: z.string().max(2000, 'That is too long for a sticky note.').transform(cleanText),
});
const newSticky = sticky.extend({ page: z.int().min(1).max(MAX_PAGES) });

const COLUMNS = 'id, page, x, y, color, body';

export interface FoundSticky {
  id: string;
  source_id: string;
  title: string;
  page: number;
  color: string;
  body: string;
}

// Notes of a few words all look a little alike by meaning: in a test, unrelated ones scored up to
// 0.814. So a note without a matching word has to be closer than that.
const CLOSE_ENOUGH = 0.82;
const NEW_AT_ONCE = 200;

/** Finds sticky notes by their words, and then by meaning if they are very close. */
export async function searchStickies(db: Db, embedder: Embedder, userId: string, query: string, limit = 5): Promise<FoundSticky[]> {
  // Notes are saved while someone types, so their meaning is only worked out when it is needed.
  const { rows: fresh } = await db.query<{ id: string; body: string }>(
    `SELECT t.id, t.body FROM stickies t JOIN sources s ON s.id = t.source_id
     WHERE s.user_id = $1 AND t.embedding IS NULL AND t.body ~ '\\S' ORDER BY t.created_at DESC LIMIT ${NEW_AT_ONCE}`, [userId],
  );
  if (fresh.length > 0) {
    const vectors = await embedder.passages(fresh.map((f) => f.body));
    await db.query(
      `UPDATE stickies t SET embedding = n.embedding::vector FROM unnest($1::uuid[], $2::text[], $3::text[]) AS n(id, body, embedding)
       WHERE t.id = n.id AND t.body = n.body`, // not when it was edited meanwhile
      [fresh.map((f) => f.id), fresh.map((f) => f.body), vectors.map(toVector)],
    );
  }
  const { rows } = await db.query<FoundSticky>(
    `WITH q AS (SELECT replace(plainto_tsquery('english', $2)::text, ' & ', ' | ')::tsquery AS words)
     SELECT t.id, t.source_id, s.title, t.page, t.color, t.body FROM stickies t JOIN sources s ON s.id = t.source_id, q
     WHERE s.user_id = $1 AND (t.search_text @@ q.words OR 1 - (t.embedding <=> $3::vector) >= $4)
     ORDER BY ts_rank(t.search_text, q.words) DESC, t.embedding <=> $3::vector, t.id LIMIT $5`,
    [userId, query, toVector(await embedder.query(query)), CLOSE_ENOUGH, limit],
  );
  return rows;
}

/** Sticky notes on a PDF, under /api/sources/:source/stickies. A note belongs to whoever owns the PDF. */
export function stickyRoutes(db: Db) {
  const router = Router({ mergeParams: true });

  const ownPdfOnly: RequestHandler<{ source: string }> = async (req, res, next) => {
    const { source } = req.params;
    const { rows } = z.guid().safeParse(source).success
      ? await db.query(`SELECT 1 FROM sources WHERE id = $1 AND user_id = $2 AND type = 'pdf'`, [source, res.locals.user.id])
      : { rows: [] };
    if (rows[0]) next();
    else res.status(404).json({ error: 'That PDF was not found.' });
  };
  // Every route below relies on this check.
  router.use(ownPdfOnly);

  router.param('id', (_req, res, next, id) => {
    if (z.guid().safeParse(id).success) next();
    else res.status(404).json({ error: 'That sticky note was not found.' });
  });

  router.get<{ source: string }>('/', async (req, res) => {
    const { rows } = await db.query(`SELECT ${COLUMNS} FROM stickies WHERE source_id = $1 ORDER BY page, y, created_at`, [req.params.source]);
    res.json({ stickies: rows });
  });

  router.post<{ source: string }>('/', async (req, res) => {
    const { page, x, y, color, body } = newSticky.parse(req.body);
    const { rows } = await db.query(
      `INSERT INTO stickies (source_id, page, x, y, color, body) VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
      [req.params.source, page, x, y, color, body],
    );
    res.status(201).json({ sticky: rows[0] });
  });

  router.put<{ source: string; id: string }>('/:id', async (req, res) => {
    const { x, y, color, body } = sticky.parse(req.body);
    const { rows } = await db.query(
      `UPDATE stickies SET x = $3, y = $4, color = $5, body = $6, embedding = CASE WHEN body = $6 THEN embedding END WHERE id = $1 AND source_id = $2 RETURNING ${COLUMNS}`,
      [req.params.id, req.params.source, x, y, color, body],
    );
    if (!rows[0]) return void res.status(404).json({ error: 'That sticky note was not found.' });
    res.json({ sticky: rows[0] });
  });

  router.delete<{ source: string; id: string }>('/:id', async (req, res) => {
    await db.query('DELETE FROM stickies WHERE id = $1 AND source_id = $2', [req.params.id, req.params.source]);
    res.status(204).end();
  });

  return router;
}
