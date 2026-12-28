import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Db } from './db.ts';
import { cleanText } from './extract.ts';
import type { Indexer } from './indexer.ts';
import type { Storage } from './storage.ts';

export const MAX_PDF_MB = 25;

const note = z.object({
  title: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Give the note a title.').max(200)),
  body: z.string().max(200_000, 'That note is too long. Split it into smaller ones.').transform(cleanText),
});

// file_key stays on the server.
const COLUMNS = 'id, type, title, file_size, status, problem, added_at, last_opened_at';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_MB * 1024 * 1024, files: 1 },
});

/** Every query here filters by user_id. That is what keeps users' data apart. */
export function sourceRoutes(db: Db, storage: Storage, indexer: Pick<Indexer, 'wake'>) {
  const router = Router();
  const notFound = (res: Response) => {
    res.status(404).json({ error: 'That source was not found.' });
  };

  router.param('id', (_req, res, next, id) => {
    if (z.guid().safeParse(id).success) next();
    else notFound(res);
  });

  router.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT ${COLUMNS}, left(body, 160) AS preview FROM sources WHERE user_id = $1 ORDER BY added_at DESC`,
      [res.locals.user.id],
    );
    res.json({ sources: rows });
  });

  router.post('/notes', async (req, res) => {
    const { title, body } = note.parse(req.body);
    const { rows } = await db.query(
      `INSERT INTO sources (user_id, type, title, body) VALUES ($1, 'note', $2, $3) RETURNING ${COLUMNS}, body`,
      [res.locals.user.id, title, body],
    );
    indexer.wake();
    res.status(201).json({ source: rows[0] });
  });

  router.post('/pdfs', upload.single('file'), async (req, res) => {
    const file = req.file;
    // Check the content: a file's name and declared type can be faked.
    if (!file || file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      res.status(400).json({ error: 'Choose a PDF file.' });
      return;
    }
    const userId = res.locals.user.id;
    const key = `${userId}/${randomUUID()}.pdf`;
    // Multer reads names as latin1; convert so names like 日本語.pdf survive.
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const title = cleanText(name).replace(/\.pdf$/i, '').trim().slice(0, 200) || 'Untitled PDF';

    await storage.put(key, file.buffer);
    try {
      const { rows } = await db.query(
        `INSERT INTO sources (user_id, type, title, file_key, file_size)
         VALUES ($1, 'pdf', $2, $3, $4) RETURNING ${COLUMNS}`,
        [userId, title, key, file.size],
      );
      indexer.wake();
      res.status(201).json({ source: rows[0] });
    } catch (err) {
      await storage.delete(key); // don't leave a file no one can reach
      throw err;
    }
  });

  router.get('/:id', async (req, res) => {
    const { rows } = await db.query(
      `UPDATE sources SET last_opened_at = now() WHERE id = $1 AND user_id = $2 RETURNING ${COLUMNS}, body`,
      [req.params.id, res.locals.user.id],
    );
    if (!rows[0]) return notFound(res);
    res.json({ source: rows[0] });
  });

  router.put('/:id', async (req, res) => {
    const { title, body } = note.parse(req.body);
    const { rows } = await db.query(
      `UPDATE sources SET title = $3, body = $4, status = 'queued', problem = NULL, attempts = 0, revision = revision + 1
       WHERE id = $1 AND user_id = $2 AND type = 'note' RETURNING ${COLUMNS}, body`,
      [req.params.id, res.locals.user.id, title, body],
    );
    if (!rows[0]) return notFound(res);
    indexer.wake();
    res.json({ source: rows[0] });
  });

  router.post('/:id/retry', async (req, res) => {
    const { rows } = await db.query(
      `UPDATE sources SET status = 'queued', problem = NULL, attempts = 0
       WHERE id = $1 AND user_id = $2 AND status = 'failed' RETURNING ${COLUMNS}`,
      [req.params.id, res.locals.user.id],
    );
    if (!rows[0]) return notFound(res);
    indexer.wake();
    res.json({ source: rows[0] });
  });

  router.get('/:id/file', async (req, res) => {
    const { rows } = await db.query<{ file_key: string }>(
      `SELECT file_key FROM sources WHERE id = $1 AND user_id = $2 AND type = 'pdf'`,
      [req.params.id, res.locals.user.id],
    );
    if (!rows[0]) return notFound(res);
    const data = await storage.get(rows[0].file_key);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store' });
    res.send(data);
  });

  router.delete('/:id', async (req, res) => {
    const { rows } = await db.query<{ file_key: string | null }>(
      'DELETE FROM sources WHERE id = $1 AND user_id = $2 RETURNING file_key',
      [req.params.id, res.locals.user.id],
    );
    if (!rows[0]) return notFound(res);
    if (rows[0].file_key) await storage.delete(rows[0].file_key);
    res.status(204).end();
  });

  return router;
}
