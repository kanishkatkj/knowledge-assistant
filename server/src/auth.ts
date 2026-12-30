import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router, type CookieOptions, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { Db } from './db.ts';
import { copySamples, removeOldDemos } from './demo.ts';
import type { Indexer } from './indexer.ts';
import { logError } from './log.ts';
import type { Mailer } from './mail.ts';
import { checkPassword, hashPassword } from './passwords.ts';
import { deleteUser, emptyTrash, limitFor, usedBy } from './space.ts';
import type { Storage } from './storage.ts';

export interface User {
  id: string;
  email: string;
  /** A visitor trying the app. Their account is deleted within a day. */
  demo: boolean;
}

const COOKIE = 'session';
const DAYS = 30;
const DEMO_HOURS = 24;
/** How often a demo visitor may use each part of the AI. */
export const DEMO_LIMIT = 15;
const RESET_MINUTES = 60;
const RESETS_AT_ONCE = 3; // so nobody can fill a mailbox by asking again and again
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));
const password = z.string().min(8, 'Use at least 8 characters for the password.').max(200);
const credentials = z.object({ email, password });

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
        `SELECT u.id, CASE WHEN u.demo_until IS NULL THEN u.email ELSE 'Demo' END AS email, u.demo_until IS NOT NULL AS demo FROM sessions s JOIN users u ON u.id = s.user_id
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

export interface AuthOptions {
  secureCookies: boolean;
  authLimit: number;
  /** Without one, forgotten passwords can't be replaced. */
  mailer?: Mailer;
  /** The address of the website, for links in emails. Never taken from the request, which anyone can write. */
  appUrl: string;
  storageLimit?: number;
  /** Lets visitors try the app without an account. */
  demo: boolean;
}

export function authRoutes(db: Db, storage: Storage, indexer: Pick<Indexer, 'wake'>, opts: AuthOptions) {
  const router = Router();
  const cookie: CookieOptions = {
    httpOnly: true, // page scripts can't read it
    sameSite: 'lax', // other sites can't send it with a POST
    secure: opts.secureCookies, // HTTPS only in production
    path: '/',
  };

  async function startSession(res: Response, user: User, hours = DAYS * 24) {
    const token = randomBytes(32).toString('base64url');
    await db.query('DELETE FROM sessions WHERE expires_at < now()');
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))`,
      [hashToken(token), user.id, hours],
    );
    res.cookie(COOKIE, token, { ...cookie, maxAge: hours * 60 * 60 * 1000 });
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
       ON CONFLICT (email) DO NOTHING RETURNING id, email, false AS demo`,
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
      'SELECT id, email, password_hash FROM users WHERE email = $1 AND demo_until IS NULL AND sample IS NULL',
      [email],
    );
    const found = rows[0];
    const ok = await checkPassword(password, found?.password_hash ?? (await dummyHash));
    if (!found || !ok) {
      res.status(401).json({ error: 'Wrong email or password.' });
      return;
    }
    await startSession(res, { id: found.id, email: found.email, demo: false });
  });

  router.post('/logout', async (req, res) => {
    const token = readToken(req);
    if (token) {
      const { rows } = await db.query<{ id: string }>(
        'DELETE FROM sessions s USING users u WHERE s.token_hash = $1 AND u.id = s.user_id RETURNING CASE WHEN u.demo_until IS NOT NULL THEN u.id END AS id', [hashToken(token)],
      );
      if (rows[0]?.id) await removeUser(rows[0].id); // there is no way back into a demo
    }
    res.clearCookie(COOKIE, cookie);
    res.status(204).end();
  });

  /** What this site offers people who aren't logged in. */
  router.get('/options', (_req, res) => {
    res.json({ demo: opts.demo });
  });

  router.get('/me', requireUser(db), (_req, res) => {
    res.json({ user: res.locals.user });
  });

  router.post('/demo', limiter, async (_req, res) => {
    if (!opts.demo) return void res.status(404).json({ error: 'There is no demo on this site.' });
    await removeOldDemos(db, storage);
    const { rows: [user] } = await db.query<User>(
      `INSERT INTO users (email, password_hash, demo_until) VALUES ($1, 'none', now() + make_interval(hours => $2)) RETURNING id, 'Demo' AS email, true AS demo`,
      [`${randomUUID()}@demo.invalid`, DEMO_HOURS],
    );
    try {
      await copySamples(db, user.id);
      indexer.wake();
    } catch (err) {
      await removeUser(user.id);
      throw err;
    }
    res.status(201);
    await startSession(res, user, DEMO_HOURS);
  });

  router.get('/account', requireUser(db), async (_req, res) => {
    const user: User = res.locals.user;
    res.json({ used: await usedBy(db, user.id), limit: limitFor(user, opts.storageLimit) ?? null });
  });

  // The password is asked again, in case someone else is sitting at an open computer.
  router.post('/delete-account', limiter, requireUser(db), async (req, res) => {
    const user: User = res.locals.user;
    if (!user.demo) {
      const given = z.object({ password: z.string().max(200) }).parse(req.body);
      const { rows: [found] } = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [user.id]);
      if (!found || !(await checkPassword(given.password, found.password_hash))) {
        return void res.status(403).json({ error: "That password isn't right, so nothing was deleted." });
      }
    }
    await removeUser(user.id);
    res.clearCookie(COOKIE, cookie);
    res.status(204).end();
  });

  async function removeUser(id: string) {
    await deleteUser(db, id);
    await emptyTrash(db, storage);
  }

  router.post('/forgot', limiter, async (req, res) => {
    const wanted = z.object({ email }).parse(req.body);
    if (!opts.mailer) return void res.status(503).json({ error: "This site can't send emails yet." });
    // The answer is the same for every address and doesn't wait for the email, so nobody can use it
    // to find out who has an account.
    res.status(202).json({ ok: true });
    await sendReset(opts.mailer, wanted.email).catch((err) => logError('The email for a new password could not be sent:', err));
  });

  async function sendReset(mailer: Mailer, to: string) {
    const token = randomBytes(32).toString('base64url');
    await db.query('DELETE FROM password_resets WHERE expires_at < now()');
    const { rows } = await db.query(
      `INSERT INTO password_resets (token_hash, user_id, expires_at)
       SELECT $1, u.id, now() + make_interval(mins => $3) FROM users u
       WHERE u.email = $2 AND u.demo_until IS NULL AND u.sample IS NULL
         AND (SELECT count(*) FROM password_resets r WHERE r.user_id = u.id) < $4 RETURNING 1`,
      [hashToken(token), to, RESET_MINUTES, RESETS_AT_ONCE],
    );
    if (!rows[0]) return;
    await mailer.send({
      to,
      subject: 'Choose a new password',
      // Browsers keep what follows # to themselves, so the token never lands in a server log.
      text: `Someone asked for a new password for your Knowledge assistant account.\n\nChoose one here within an hour:\n${opts.appUrl}/reset#${token}\n\nIf it wasn't you, ignore this email. Your password stays the same.`,
    });
  }

  router.post('/reset', limiter, async (req, res) => {
    const wanted = z.object({ token: z.string().max(200), password }).parse(req.body);
    const hash = await hashPassword(wanted.password);
    const user = await db.transaction(async (tx) => {
      const { rows: [reset] } = await tx.query<{ user_id: string }>(
        'DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING user_id', [hashToken(wanted.token)],
      );
      if (!reset) return undefined;
      // Whoever knew the old password is logged out everywhere, and older links stop working.
      await tx.query('DELETE FROM password_resets WHERE user_id = $1', [reset.user_id]);
      await tx.query('DELETE FROM sessions WHERE user_id = $1', [reset.user_id]);
      const { rows } = await tx.query<User>('UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING id, email, false AS demo', [reset.user_id, hash]);
      return rows[0];
    });
    if (!user) return void res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one.' });
    await startSession(res, user);
  });

  return router;
}
