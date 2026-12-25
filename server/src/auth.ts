import { createHash, randomBytes } from 'node:crypto';
import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Db } from './db.ts';
import { checkPassword, hashPassword } from './passwords.ts';

export interface User {
  id: string;
  email: string;
}

const COOKIE = 'session';
const DAYS = 30;
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const credentials = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.')),
  password: z.string().min(8, 'Use at least 8 characters for the password.').max(200),
});

function readToken(req: Request) {
  const pair = req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`));
  return pair?.slice(COOKIE.length + 1);
}

/** Blocks the request unless it has a valid session, and puts the user in res.locals. */
export function requireUser(db: Db): RequestHandler {
  return async (req, res, next) => {
    const token = readToken(req);
    if (token) {
      const { rows } = await db.query<User>(
        `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hashToken(token)],
      );
      if (rows[0]) {
        res.locals.user = rows[0];
        return next();
      }
    }
    res.status(401).json({ error: 'Please log in.' });
  };
}

export function authRoutes(db: Db, opts: { secureCookies: boolean; authLimit: number }) {
  const router = Router();
  const cookie: CookieOptions = {
    httpOnly: true, // page scripts can't read it
    sameSite: 'lax', // other sites can't send it with a POST
    secure: opts.secureCookies, // HTTPS only in production
    path: '/',
  };

  async function startSession(res: Response, user: User) {
    const token = randomBytes(32).toString('base64url');
    await db.query('DELETE FROM sessions WHERE expires_at < now()');
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '${DAYS} days')`,
      [hashToken(token), user.id],
    );
    res.cookie(COOKIE, token, { ...cookie, maxAge: DAYS * 24 * 60 * 60 * 1000 });
    res.json({ user });
  }

  // Checked when the email is unknown, so both cases take equally long.
  const dummyHash = hashPassword('not a real password');

  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: opts.authLimit,
    message: { error: 'Too many attempts. Try again in 15 minutes.' },
  });

  router.post('/signup', limiter, async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const { rows } = await db.query<User>(
      `INSERT INTO users (email, password_hash) VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING RETURNING id, email`,
      [email, await hashPassword(password)],
    );
    if (!rows[0]) {
      res.status(409).json({ error: 'That email already has an account. Log in instead.' });
      return;
    }
    res.status(201);
    await startSession(res, rows[0]);
  });

  router.post('/login', limiter, async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const { rows } = await db.query<User & { password_hash: string }>(
      'SELECT id, email, password_hash FROM users WHERE email = $1',
      [email],
    );
    const found = rows[0];
    const ok = await checkPassword(password, found?.password_hash ?? (await dummyHash));
    if (!found || !ok) {
      res.status(401).json({ error: 'Wrong email or password.' });
      return;
    }
    await startSession(res, { id: found.id, email: found.email });
  });

  router.post('/logout', async (req, res) => {
    const token = readToken(req);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    res.clearCookie(COOKIE, cookie);
    res.status(204).end();
  });

  router.get('/me', requireUser(db), (_req, res) => {
    res.json({ user: res.locals.user });
  });

  return router;
}
