import { splitPages } from '../src/chunk.ts';
import type { Db } from '../src/db.ts';
import { toVector, type Embedder } from '../src/embed.ts';
import type { Library } from './libraries.ts';

/** Puts a made-up library in the database, ready to search. */
export async function addLibrary(db: Db, embedder: Embedder, userId: string, sources: Library['sources']) {
  for (const s of sources) {
    const { rows: [{ id }] } = await db.query<{ id: string }>(
      `INSERT INTO sources (user_id, type, title, body, file_key, status) VALUES ($1, $2, $3, $4, $5, 'ready') RETURNING id`,
      [userId, s.type, s.title, s.type === 'note' ? 'x' : null, s.type === 'pdf' ? 'x' : null],
    );
    const chunks = splitPages(s.pages.map((text, i) => ({ page: s.type === 'pdf' ? i + 1 : null, text })));
    const vectors = await embedder.passages(chunks.map((c) => `${s.title}\n${c.text}`));
    for (const [i, c] of chunks.entries()) {
      await db.query('INSERT INTO chunks (user_id, source_id, position, page, text, embedding) VALUES ($1, $2, $3, $4, $5, $6::vector)',
        [userId, id, i, c.page, c.text, toVector(vectors[i])]);
    }
  }
}
