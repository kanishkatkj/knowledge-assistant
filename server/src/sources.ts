import { randomUUID } from 'node:crypto';
import { open, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Router, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Db } from './db.ts';
import { readDocx } from './docx.ts';
import { cleanText, UnreadableError } from './extract.ts';
import type { Indexer } from './indexer.ts';
import { picturesToPdf } from './pictures.ts';
import { deleteSource, emptyTrash, takeSpace, type Owner } from './space.ts';
import type { Storage } from './storage.ts';

export const MAX_PDF_MB = 500;
const MAX_WORD_MB = 50;
const MAX_PICTURES = 50;
const MAX_NOTE = 200_000;

const note = z.object({
  title: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Give the note a title.').max(200)),
  body: z.string().max(MAX_NOTE, 'That note is too long. Split it into smaller ones.').transform(cleanText),
});

const naming = z.object({ title: z.string().transform(cleanText).pipe(z.string().trim().max(200)).default('') });

/** The file's name without its ending. */
function titleOf({ originalname }: Express.Multer.File) {
  // Multer reads names as latin1; convert so names like 日本語.pdf survive.
  const name = Buffer.from(originalname, 'latin1').toString('utf8');
  return cleanText(name).replace(/\.(pdf|docx|jpe?g|png|webp|gif)$/i, '').trim().slice(0, 200) || 'Untitled';
}

// file_key stays on the server.
const COLUMNS = 'id, type, title, file_size, status, problem, added_at, last_opened_at, category_id';

const upload = multer({
  storage: multer.diskStorage({ destination: tmpdir() }),
  limits: { fileSize: MAX_PDF_MB * 1024 * 1024, files: MAX_PICTURES },
});

/** Multer limits each file. This limits them together, so 50 big ones can't fill the disk. */
const notTooBig: RequestHandler = (req, res, next) => {
  const size = Number(req.headers['content-length']);
  if (size <= (MAX_PDF_MB + 1) * 1024 * 1024) return next(); // 1 MB more for what the form adds
  req.resume().once('end', () => {
    res.status(413).json({ error: `Those files are over ${MAX_PDF_MB} MB together.` });
  });
};

type Kind = 'pdf' | 'word' | 'picture' | 'old word' | 'iphone picture' | 'other';

/** Looks at the first bytes, because a file's name and declared type can be faked. */
async function kindOf({ path, originalname }: Express.Multer.File): Promise<Kind> {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16), 0, 16, 0);
    const start = buffer.toString('latin1', 0, bytesRead);
    if (start.startsWith('%PDF-')) return 'pdf';
    if (/^(\xff\xd8\xff|\x89PNG|GIF8|RIFF[^]{4}WEBP)/.test(start)) return 'picture';
    if (/^[^]{4}ftyp(hei|hev|mif1|msf1)/.test(start)) return 'iphone picture';
    // Excel and PowerPoint files start the same way as Word files. Those turn out to have no text for us later.
    if (start.startsWith('PK\x03\x04')) return 'word';
    if (start.startsWith('\xd0\xcf\x11\xe0') && /\.doc$/i.test(originalname)) return 'old word';
    return 'other';
  } finally {
    await file.close();
  }
}

const REFUSED: Partial<Record<Kind, string>> = {
  'old word': "Old Word files (.doc) don't work. Open it in Word and save it as .docx or PDF.",
  'iphone picture': "iPhone pictures in the HEIC format don't work yet. Send the photo to yourself as a JPEG, or take a screenshot of it.",
  other: 'Choose a PDF, a picture (JPEG, PNG, WebP or GIF) or a Word file (.docx).',
};

/** Every query here filters by user_id. That is what keeps users' data apart. */
export function sourceRoutes(db: Db, storage: Storage, indexer: Pick<Indexer, 'wake'>, storageLimit?: number) {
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
    const user: Owner = res.locals.user;
    const { rows } = await db.transaction(async (tx) => {
      await takeSpace(tx, user, Buffer.byteLength(body), storageLimit);
      return tx.query(`INSERT INTO sources (user_id, type, title, body) VALUES ($1, 'note', $2, $3) RETURNING ${COLUMNS}, body`, [user.id, title, body]);
    });
    indexer.wake();
    res.status(201).json({ source: rows[0] });
  });

  /** One PDF or Word file, or one or more pictures that become a single PDF. */
  router.post('/files', notTooBig, upload.array('file', MAX_PICTURES), async (req, res) => {
    const files = req.files as Express.Multer.File[] | undefined ?? [];
    const user: Owner = res.locals.user;
    try {
      const kinds = await Promise.all(files.map(kindOf));
      const [kind = 'other'] = kinds;
      const refused = kinds.map((k) => REFUSED[k]).find(Boolean) ?? (files.length === 0 ? REFUSED.other : undefined);
      if (refused) return void res.status(400).json({ error: refused });
      if (files.length > 1 && kinds.some((k) => k !== 'picture')) return void res.status(400).json({ error: 'Only pictures can be put together in one file.' });

      const { title } = naming.parse(req.body ?? {});
      if (kind === 'pdf') return void res.status(201).json({ source: await savePdf(user, title || titleOf(files[0]), files[0]) });
      if (kind === 'word') return void res.status(201).json(await saveWord(user, title || titleOf(files[0]), files[0]));
      const pdf = `${files[0].path}.pdf`;
      try {
        await picturesToPdf(files.map((f) => f.path), pdf);
        res.status(201).json({ source: await savePdf(user, title || titleOf(files[0]), { path: pdf, size: (await stat(pdf)).size }) });
      } finally {
        await rm(pdf, { force: true });
      }
    } catch (err) {
      if (!(err instanceof UnreadableError)) throw err;
      res.status(400).json({ error: err.message });
    } finally {
      await Promise.all(files.map((f) => rm(f.path, { force: true })));
    }
  });

  /** Word files have no fixed pages, so they become notes. */
  async function saveWord(user: Owner, title: string, file: Express.Multer.File) {
    if (file.size > MAX_WORD_MB * 1024 * 1024) throw new UnreadableError(`That Word file is over ${MAX_WORD_MB} MB. Save it as a PDF in Word, and upload that.`);
    const { text, pictures } = readDocx(await readFile(file.path));
    if (!text) throw new UnreadableError('There is no text in that Word file. If it has pictures of pages, save it as a PDF in Word, and upload that.');
    if (text.length > MAX_NOTE) throw new UnreadableError('That Word file is too long for a note. Save it as a PDF in Word, and upload that.');
    const { rows } = await db.transaction(async (tx) => {
      await takeSpace(tx, user, Buffer.byteLength(text), storageLimit);
      return tx.query(`INSERT INTO sources (user_id, type, title, body) VALUES ($1, 'note', $2, $3) RETURNING ${COLUMNS}, left(body, 160) AS preview`, [user.id, title, text]);
    });
    indexer.wake();
    return {
      source: rows[0],
      notice: pictures > 0 ? `Saved as a note, without its ${pictures === 1 ? 'picture' : `${pictures} pictures`}. To keep ${pictures === 1 ? 'it' : 'them'}, save the file as a PDF in Word and upload that.` : undefined,
    };
  }

  async function savePdf(user: Owner, title: string, file: { path: string; size: number }) {
    await db.transaction((tx) => takeSpace(tx, user, file.size, storageLimit)); // before the slow part
    const key = `${user.id}/${randomUUID()}.pdf`;
    await storage.put(key, file.path);
    try {
      const { rows } = await db.transaction(async (tx) => {
        await takeSpace(tx, user, file.size, storageLimit);
        return tx.query(
          `INSERT INTO sources (user_id, type, title, file_key, file_size)
           VALUES ($1, 'pdf', $2, $3, $4) RETURNING ${COLUMNS}`,
          [user.id, title, key, file.size],
        );
      });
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
    const user: Owner = res.locals.user;
    const { rows } = await db.transaction(async (tx) => {
      const { rows: [old] } = await tx.query<{ size: number }>('SELECT octet_length(body) AS size FROM sources WHERE id = $1 AND user_id = $2', [req.params.id, user.id]);
      await takeSpace(tx, user, Buffer.byteLength(body) - (old?.size ?? 0), storageLimit);
      return tx.query(
        `UPDATE sources SET title = $3, body = $4, status = 'queued', problem = NULL, attempts = 0, revision = revision + 1
         WHERE id = $1 AND user_id = $2 AND type = 'note' RETURNING ${COLUMNS}, body`,
        [req.params.id, user.id, title, body],
      );
    });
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
    if (!(await deleteSource(db, res.locals.user.id, req.params.id))) return notFound(res);
    await emptyTrash(db, storage);
    res.status(204).end();
  });

  return router;
}
