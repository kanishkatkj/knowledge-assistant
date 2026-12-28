import { mkdir, readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import pg from 'pg';

/** The small part of a database client the app needs. Both drivers below fit it. */
export interface Queries {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queries {
  /** Everything inside `work` is saved together, or not at all if it throws. */
  transaction<T>(work: (tx: Queries) => Promise<T>): Promise<T>;
  /** Runs several statements at once. Never pass user input here. */
  exec(sql: string): Promise<unknown>;
  close(): Promise<void>;
}

/** Hosted Postgres when a URL is given, otherwise an embedded one in `dir` (or in memory). */
export async function openDb(url?: string, dir?: string): Promise<Db> {
  if (url) {
    const pool = new pg.Pool({ connectionString: url });
    pool.on('error', (err) => console.error('Idle database connection failed:', err.message));
    return {
      query: async <T>(sql: string, params?: unknown[]) => {
        const result = await pool.query(sql, params);
        return { rows: result.rows as T[] };
      },
      transaction: async (work) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await work({
            query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await client.query(sql, params)).rows as T[] }),
          });
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      },
      exec: (sql) => pool.query(sql),
      close: () => pool.end(),
    };
  }
  if (dir) await mkdir(dir, { recursive: true });
  const lite = new PGlite({ dataDir: dir, extensions: { vector } });
  await lite.waitReady;
  return {
    query: async <T>(sql: string, params?: unknown[]) => {
      const result = await lite.query<T>(sql, params as any[]);
      return { rows: result.rows };
    },
    transaction: (work) =>
      lite.transaction((tx) =>
        work({
          query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await tx.query<T>(sql, params as any[])).rows }),
        }),
      ),
    exec: (sql) => lite.exec(sql),
    close: () => lite.close(),
  };
}

const migrationsDir = new URL('../migrations/', import.meta.url);

/** Applies each new .sql file once, in name order. Each file succeeds or fails as a whole. */
export async function migrate(db: Db) {
  await db.exec('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)');
  const { rows } = await db.query<{ name: string }>('SELECT name FROM migrations');
  const done = new Set(rows.map((r) => r.name));
  const files = (await readdir(migrationsDir)).filter((f) => /^[\w-]+\.sql$/.test(f)).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(new URL(file, migrationsDir), 'utf8');
    await db.exec(`BEGIN; ${sql}; INSERT INTO migrations (name) VALUES ('${file}'); COMMIT;`);
  }
}
