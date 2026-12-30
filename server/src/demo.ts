import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Db } from './db.ts';
import { deleteUser, emptyTrash } from './space.ts';
import type { Storage } from './storage.ts';

interface Sticky { file: string; page: number; x: number; y: number; color: string; body: string }

/**
 * Keeps one hidden account with the sample files: a folder for each category, with .md files as notes
 * and .pdf files. The app reads and compares them once. Every demo visitor then gets a copy that is
 * ready at once. When the samples change, the account is made again.
 */
export async function prepareSamples(db: Db, storage: Storage, dir: string) {
  const files: { category: string; name: string; at: string }[] = [];
  for (const folder of (await readdir(dir, { withFileTypes: true })).filter((f) => f.isDirectory())) {
    for (const name of (await readdir(path.join(dir, folder.name))).sort()) {
      if (/\.(md|pdf)$/.test(name)) files.push({ category: folder.name, name, at: path.join(dir, folder.name, name) });
    }
  }
  const stickies: Sticky[] = JSON.parse(await readFile(path.join(dir, 'stickies.json'), 'utf8'));
  const hash = createHash('sha256').update(JSON.stringify(stickies));
  for (const f of files) hash.update(`${f.category}/${f.name}`).update(await readFile(f.at));
  const version = hash.digest('hex');

  const { rows } = await db.query<{ id: string; sample: string }>('SELECT id, sample FROM users WHERE sample IS NOT NULL');
  if (rows.some((r) => r.sample === version)) return;
  for (const { id } of rows) await deleteUser(db, id);
  await emptyTrash(db, storage);

  const keys = new Map<string, string>();
  for (const f of files.filter((f) => f.name.endsWith('.pdf'))) {
    const key = `samples/${randomUUID()}.pdf`;
    await storage.put(key, f.at);
    keys.set(f.at, key);
  }
  await db.transaction(async (tx) => {
    const { rows: [user] } = await tx.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, sample) VALUES ($1, 'none', $2) RETURNING id`, [`${randomUUID()}@samples.invalid`, version],
    );
    const categories = new Map<string, string>();
    for (const [i, f] of files.entries()) {
      if (!categories.has(f.category)) {
        const { rows: [made] } = await tx.query<{ id: string }>('INSERT INTO categories (user_id, name) VALUES ($1, $2) RETURNING id', [user.id, f.category]);
        categories.set(f.category, made.id);
      }
      const key = keys.get(f.at);
      const { rows: [source] } = await tx.query<{ id: string }>(
        `INSERT INTO sources (user_id, type, title, body, file_key, file_size, category_id, added_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() - make_interval(mins => $8)) RETURNING id`,
        [user.id, key ? 'pdf' : 'note', f.name.replace(/\.\w+$/, ''), key ? null : (await readFile(f.at, 'utf8')).replaceAll('\r', '').trim(), key ?? null, key ? (await stat(f.at)).size : null, categories.get(f.category), i],
      );
      for (const s of stickies.filter((s) => s.file === f.name)) {
        await tx.query('INSERT INTO stickies (source_id, page, x, y, color, body) VALUES ($1, $2, $3, $4, $5, $6)', [source.id, s.page, s.x, s.y, s.color, s.body]);
      }
    }
  });
}

/**
 * Copies the samples for a demo visitor, with everything the app worked out about them. The files
 * themselves are shared. A copy's id is made from the old id and the visitor, so rows that point to
 * each other still do, without keeping a list.
 */
export async function copySamples(db: Db, userId: string) {
  const id = (column: string) => `md5(${column}::text || $1::text)::uuid`;
  const FROM_SAMPLES = 'user_id = (SELECT id FROM users WHERE sample IS NOT NULL)';
  const SAMPLE_SOURCES = `(SELECT id FROM sources WHERE ${FROM_SAMPLES} AND status = 'ready')`;
  await db.transaction(async (tx) => {
    const copy = (sql: string) => tx.query(sql, [userId]);
    await copy(`INSERT INTO categories (id, user_id, name) SELECT ${id('id')}, $1::uuid, name FROM categories WHERE ${FROM_SAMPLES}`);
    // Samples that aren't read yet are read again for this visitor.
    await copy(`INSERT INTO sources (id, user_id, type, title, body, file_key, file_size, status, category_id, quiz_topics, revision, added_at)
      SELECT ${id('id')}, $1::uuid, type, title, body, file_key, file_size, CASE WHEN status = 'ready' THEN status ELSE 'queued' END, ${id('category_id')}, quiz_topics, revision,
        now() - (max(added_at) OVER () - added_at) FROM sources WHERE ${FROM_SAMPLES}`);
    await copy(`INSERT INTO stickies (id, source_id, page, x, y, color, body, embedding, created_at)
      SELECT ${id('id')}, ${id('source_id')}, page, x, y, color, body, embedding, created_at FROM stickies WHERE source_id IN (SELECT id FROM sources WHERE ${FROM_SAMPLES})`);
    await copy(`INSERT INTO chunks (id, user_id, source_id, position, page, text, embedding, claims_step, quiz_next)
      SELECT ${id('id')}, $1::uuid, ${id('source_id')}, position, page, text, embedding, claims_step, quiz_next FROM chunks WHERE source_id IN ${SAMPLE_SOURCES}`);
    await copy(`INSERT INTO claims (id, user_id, source_id, chunk_id, quote, context, embedding, compared, created_at)
      SELECT ${id('id')}, $1::uuid, ${id('source_id')}, ${id('chunk_id')}, quote, context, embedding, compared, created_at FROM claims WHERE source_id IN ${SAMPLE_SOURCES}`);
    await copy(`INSERT INTO comparisons (id, user_id, claim_a, claim_b, relation, created_at)
      SELECT ${id('id')}, $1::uuid, ${id('claim_a')}, ${id('claim_b')}, relation, created_at FROM comparisons WHERE ${FROM_SAMPLES}`);
  });
}

/** Deletes demo visitors whose time is up. */
export async function removeOldDemos(db: Db, storage: Storage) {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM users WHERE demo_until < now()');
  for (const { id } of rows) await deleteUser(db, id);
  await emptyTrash(db, storage);
}
