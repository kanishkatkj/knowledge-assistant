import { randomUUID } from 'node:crypto';
import { open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Router, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Db } from './db.ts';
import { cleanText } from './extract.ts';
import type { Indexer } from './indexer.ts';
import type { Storage } from './storage.ts';

export const MAX_PDF_MB = 500;

const note = z.object({
  title: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Give the note a title.').max(200)),
  body: z.string().max(200_000, 'That note is too long. Split it into smaller ones.').transform(cleanText),
});

// file_key stays on the server.
const COLUMNS = 'id, type, title, file_size, status, problem, added_at, last_opened_at, category_id';

const upload = multer({
  storage: multer.diskStorage({ destination: tmpdir() }),
  limits: { fileSize: MAX_PDF_MB * 1024 * 1024, files: 1 },
});

/** Checks the content, because a file's name and declared type can be faked. */
async function isPdf(path: string) {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(5), 0, 5, 0);
    return buffer.toString('latin1', 0, bytesRead) === '%PDF-';
  } finally {
    await file.close();
  }
}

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
    try {
      if (!file || !(await isPdf(file.path))) {
        res.status(400).json({ error: 'Choose a PDF file.' });
        return;
      }
      res.status(201).json({ source: await savePdf(res.locals.user.id, file) });
    } finally {
      if (file) await rm(file.path, { force: true });
    }
  });

  async function savePdf(userId: string, file: Express.Multer.File) {
    const key = `${userId}/${randomUUID()}.pdf`;
    // Multer reads names as latin1; convert so names like 日本語.pdf survive.
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const title = cleanText(name).replace(/\.pdf$/i, '').trim().slice(0, 200) || 'Untitled PDF';

    await storage.put(key, file.path);
    try {
      const { rows } = await db.query(
        `INSERT INTO sources (user_id, type, title, file_key, file_size)
         VALUES ($1, 'pdf', $2, $3, $4) RETURNING ${COLUMNS}`,
        [userId, title, key, file.size],
      );
      indexer.wake();
      return rows[0];
    } catch (err) {
      await storage.delete(key); // don't leave a file no one can reach
      throw err;
    }
  }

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
    const { rows } = await db.query<{ file_key: string; file_size: number }>(
      `SELECT file_key, file_size FROM sources WHERE id = $1 AND user_id = $2 AND type = 'pdf'`,
      [req.params.id, res.locals.user.id],
    );
    if (!rows[0]) return notFound(res);
    const { file_key, file_size } = rows[0];
    // PDF viewers ask for parts, so page 400 of a big book opens without downloading the rest.
    const ranges = req.range(file_size);
    if (ranges === -1) {
      res.status(416).set('Content-Range', `bytes */${file_size}`).end();
      return;
    }
    const range = Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1 ? ranges[0] : undefined;
    const data = await storage.read(file_key, range);
    res.set({
      'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
      'Accept-Ranges': 'bytes', 'Content-Length': String(range ? range.end - range.start + 1 : file_size),
    });
    if (range) res.status(206).set('Content-Range', `bytes ${range.start}-${range.end}/${file_size}`);
    // Fails when the reader closes the page halfway, which is normal.
    await pipeline(data, res).catch((err) => { if (!res.destroyed) throw err; });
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
