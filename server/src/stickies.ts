import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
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
      `UPDATE stickies SET x = $3, y = $4, color = $5, body = $6 WHERE id = $1 AND source_id = $2 RETURNING ${COLUMNS}`,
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
