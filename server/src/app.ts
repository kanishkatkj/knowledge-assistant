import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { askRoutes } from './ask.ts';
import { authRoutes, requireUser } from './auth.ts';
import { categoryRoutes } from './categories.ts';
import { compareRoutes } from './compare.ts';
import type { Db } from './db.ts';
import type { Embedder } from './embed.ts';
import type { Indexer } from './indexer.ts';
import { quizRoutes } from './quizzes.ts';
import { searchRoutes } from './search.ts';
import { insightRoutes } from './insights.ts';
import type { Llm } from './llm.ts';
import { logError } from './log.ts';
import type { Mailer } from './mail.ts';
import { MAX_PDF_MB, sourceRoutes } from './sources.ts';
import { FullError } from './space.ts';
import { stickyRoutes } from './stickies.ts';
import { syllabusRoutes } from './syllabus.ts';
import type { Storage } from './storage.ts';

interface Options {
  db: Db;
  storage: Storage;
  embedder: Embedder;
  indexer: Pick<Indexer, 'wake'>;
  /** Without one, everything works except asking questions. */
  llm?: Llm;
  /** Questions each person may ask per day. */
  askLimit?: number;
  production?: boolean;
  /** Login and signup attempts allowed per address every 15 minutes. */
  authLimit?: number;
  /** Lets visitors try the app with sample files. */
  demo?: boolean;
  mailer?: Mailer;
  /** The address of the website, for links in emails. */
  appUrl?: string;
  /** Bytes of files and notes per person. No limit when left out. */
  storageLimit?: number;
  /** Folder with the built web app. */
  webDir?: string;
}

/** Refuses changes that a browser sends from another website. */
const sameOriginOnly: RequestHandler = (req, res, next) => {
  const { origin, host } = req.headers;
  const safe = req.method === 'GET' || req.method === 'HEAD';
  if (safe || !origin || (URL.canParse(origin) && new URL(origin).host === host)) next();
  else res.status(403).json({ error: 'Request blocked.' });
};

const handleError: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ZodError) {
    res.status(400).json({ error: err.issues[0].message });
  } else if (err instanceof FullError) {
    res.status(413).json({ error: err.message });
  } else if (err instanceof MulterError) {
    const tooBig = err.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({
      error: tooBig ? `That file is over ${MAX_PDF_MB} MB.` : err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT' ? 'Up to 50 pictures fit in one file.' : 'The upload could not be read.',
    });
  } else if (err.status >= 400 && err.status < 500) {
    res.status(err.status).json({ error: 'The request could not be read.' });
  } else {
    logError('Request failed:', err);
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
};

export function createApp({ db, storage, embedder, indexer, llm, askLimit = 200, production = false, authLimit = 20, demo = false, mailer, appUrl = 'http://localhost:5173', storageLimit, webDir }: Options) {
  const app = express();
  app.disable('x-powered-by');
  // Behind one hosting proxy, this gives the rate limiter the visitor's real address.
  if (production) app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' });
    next();
  });

  app.use('/api', sameOriginOnly, express.json({ limit: '1mb' }));
  app.get('/api/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });
  app.use('/api/auth', authRoutes(db, storage, indexer, { secureCookies: production, authLimit, demo, mailer, appUrl, storageLimit }));
  app.use('/api/sources/:source/stickies', requireUser(db), stickyRoutes(db));
  app.use('/api/sources', requireUser(db), sourceRoutes(db, storage, indexer, storageLimit));
  app.use('/api/search', requireUser(db), searchRoutes(db, embedder));
  app.use('/api/conversations', requireUser(db), askRoutes(db, embedder, llm, askLimit));
  app.use('/api/categories', requireUser(db), categoryRoutes(db, llm));
  app.use('/api/comparisons', requireUser(db), compareRoutes(db, Boolean(llm)));
  app.use('/api/quizzes', requireUser(db), quizRoutes(db, embedder, llm));
  app.use('/api/syllabuses', requireUser(db), syllabusRoutes(db, embedder, llm));
  app.use('/api/insights', requireUser(db), insightRoutes(db));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (webDir && existsSync(webDir)) {
    app.use(express.static(webDir));
    app.use((_req, res) => res.sendFile(path.join(webDir, 'index.html')));
  }

  app.use(handleError);
  return app;
}
