import type { Db, Queries } from './db.ts';
import { logError } from './log.ts';
import type { Storage } from './storage.ts';

const MB = 1024 * 1024;
export const DEMO_SPACE = 20 * MB;

export interface Owner {
  id: string;
  demo: boolean;
}

/** The person's storage is full. The message is shown to them. */
export class FullError extends Error {}

/** Bytes a person may use, or undefined for no limit. */
export const limitFor = (user: Owner, limit?: number) => (user.demo ? Math.min(DEMO_SPACE, limit ?? DEMO_SPACE) : limit);

/** Bytes of files and notes. Everything made from them, like search data, is not counted. */
export async function usedBy(db: Queries, userId: string) {
  const { rows } = await db.query<{ used: number }>(
    'SELECT coalesce(sum(coalesce(file_size, 0) + coalesce(octet_length(body), 0)), 0)::float8 AS used FROM sources WHERE user_id = $1', [userId],
  );
  return rows[0].used;
}

/**
 * Call at the start of a transaction that adds `bytes`. It locks the person's row until the end, so
 * two uploads at the same moment can't both take the last free space.
 */
export async function takeSpace(tx: Queries, user: Owner, bytes: number, limit?: number) {
  const max = limitFor(user, limit);
  if (max === undefined || bytes <= 0) return;
  await tx.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [user.id]);
  const used = await usedBy(tx, user.id);
  if (used + bytes > max) throw new FullError(`There isn't enough space for that. You're using ${Math.ceil(used / MB)} of ${Math.floor(max / MB)} MB. Delete something you don't need first.`);
}

/** Deletes sources and marks their files, which `emptyTrash` then removes. */
export async function deleteSource(db: Db, userId: string, id: string) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.query<{ file_key: string | null }>('DELETE FROM sources WHERE id = $1 AND user_id = $2 RETURNING file_key', [id, userId]);
    if (rows[0]?.file_key) await tx.query('INSERT INTO old_files VALUES ($1) ON CONFLICT DO NOTHING', [rows[0].file_key]);
    return rows.length > 0;
  });
}

/** Deletes a person with everything they saved. */
export async function deleteUser(db: Db, userId: string) {
  await db.transaction(async (tx) => {
    await tx.query('INSERT INTO old_files SELECT DISTINCT file_key FROM sources WHERE user_id = $1 AND file_key IS NOT NULL ON CONFLICT DO NOTHING', [userId]);
    await tx.query('DELETE FROM users WHERE id = $1', [userId]);
  });
}

/** Removes the marked files. What fails stays marked for the next time. */
export async function emptyTrash(db: Db, storage: Storage) {
  const { rows } = await db.query<{ file_key: string; wanted: boolean }>(
    // Demo visitors share the files of the samples.
    'SELECT file_key, EXISTS (SELECT 1 FROM sources s WHERE s.file_key = o.file_key) AS wanted FROM old_files o',
  );
  for (const { file_key, wanted } of rows) {
    try {
      if (!wanted) await storage.delete(file_key);
      await db.query('DELETE FROM old_files WHERE file_key = $1', [file_key]);
    } catch (err) {
      logError('A file could not be deleted, and will be tried again later:', err);
    }
  }
}
