import { splitPages } from './chunk.ts';
import type { Db } from './db.ts';
import { toVector, type Embedder } from './embed.ts';
import { cleanText, NEEDS_HANDWRITING, readPdf, UnreadableError } from './extract.ts';
import type { OpenHandwriting } from './handwriting.ts';
import { logError } from './log.ts';
import type { Storage } from './storage.ts';

interface Job {
  id: string;
  user_id: string;
  type: 'note' | 'pdf';
  title: string;
  body: string | null;
  file_key: string | null;
  file_size: number | null;
  attempts: number;
  revision: number;
}

const MAX_ATTEMPTS = 3;
const STEP = 16; // passages between checks that the work is still wanted

export interface Indexer {
  /** Call after queueing a source, so it is picked up at once. */
  wake(): void;
  /** Resolves when nothing is left to do. */
  idle(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Makes sources searchable in the background, one at a time. The queue is the `status`
 * column in the database, so waiting work survives a restart.
 */
export async function startIndexer(db: Db, storage: Storage, embedder: Embedder, retryMs = 5000, onReady = () => {}, handwriting?: OpenHandwriting): Promise<Indexer> {
  // Left over from a crash or restart. This assumes only one copy of the server runs.
  await db.query(`UPDATE sources SET status = 'queued' WHERE status = 'processing'`);
  // Files that failed before the handwriting reader was there get another try.
  if (handwriting) {
    await db.query(`UPDATE sources SET status = 'queued', problem = NULL, attempts = 0 WHERE status = 'failed' AND problem LIKE $1 || '%'`, [NEEDS_HANDWRITING]);
  }

  let stopped = false;
  let running: Promise<void> | undefined;
  let again = false;
  const pause = new AbortController();

  async function claim() {
    const { rows } = await db.query<Job>(
      `UPDATE sources SET status = 'processing', attempts = attempts + 1
       WHERE id = (SELECT id FROM sources WHERE status = 'queued'
                   ORDER BY attempts, added_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, user_id, type, title, body, file_key, file_size, attempts, revision`,
    );
    return rows[0];
  }

  async function index(job: Job) {
    // A long book takes minutes, so stop early if it was deleted or edited, or the server is closing.
    // When closing, it stays 'processing', and the next start picks it up again.
    const wanted = async () => {
      const { rows } = await db.query('SELECT 1 FROM sources WHERE id = $1 AND revision = $2', [job.id, job.revision]);
      return !stopped && rows.length > 0;
    };
    const pages =
      job.type === 'pdf'
        ? await readPdf(storage, job.file_key!, job.file_size!, wanted, handwriting)
        : [{ page: null, text: cleanText(job.body ?? '') }];
    if (!pages) return;
    const chunks = splitPages(pages);
    // The title gives a passage context: "it" on page 9 is about whatever the book is about.
    const texts = chunks.map((c) => `${job.title}\n${c.text}`);
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += STEP) {
      if (!(await wanted())) return;
      vectors.push(...(await embedder.passages(texts.slice(i, i + STEP))));
    }

    await db.transaction(async (tx) => {
      // If the source was edited or deleted meanwhile, drop this result.
      const { rows } = await tx.query(
        `UPDATE sources SET status = 'ready', problem = NULL WHERE id = $1 AND revision = $2 RETURNING id`,
        [job.id, job.revision],
      );
      if (!rows[0]) return;
      await tx.query('DELETE FROM chunks WHERE source_id = $1', [job.id]);
      await tx.query(
        `INSERT INTO chunks (user_id, source_id, position, page, text, embedding)
         SELECT $1, $2, position, page, text, embedding::vector
         FROM unnest($3::int[], $4::text[], $5::text[]) WITH ORDINALITY AS t(page, text, embedding, position)`,
        [job.user_id, job.id, chunks.map((c) => c.page), chunks.map((c) => c.text), vectors.map(toVector)],
      );
    });
  }

  async function work() {
    do {
      again = false;
      for (let job = await claim(); job && !stopped; job = await claim()) {
        try {
          await index(job);
          onReady();
        } catch (err) {
          const final = err instanceof UnreadableError || job.attempts >= MAX_ATTEMPTS;
          if (!(err instanceof UnreadableError)) logError(`Indexing failed (try ${job.attempts}):`, err);
          await db.query(
            'UPDATE sources SET status = $3, problem = $4 WHERE id = $1 AND revision = $2',
            [
              job.id,
              job.revision,
              final ? 'failed' : 'queued',
              final ? (err instanceof UnreadableError ? err.message : 'Something went wrong while reading this.') : null,
            ],
          );
          if (!final) await wait(retryMs, pause.signal);
        }
      }
    } while (again && !stopped);
  }

  function wake() {
    if (stopped) return;
    again = true;
    running ??= work()
      .catch((err) => logError('The indexer stopped:', err))
      .finally(() => {
        running = undefined;
        if (again) wake();
      });
  }

  wake();
  return {
    wake,
    async idle() {
      while (running) await running;
    },
    async stop() {
      stopped = true;
      again = false;
      pause.abort();
      await running;
    },
  };
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}
