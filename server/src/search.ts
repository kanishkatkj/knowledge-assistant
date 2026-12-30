import { Router } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
import { toVector, type Embedder } from './embed.ts';
import { cleanText } from './extract.ts';
import { searchStickies } from './stickies.ts';

export interface Result {
  source_id: string;
  title: string;
  type: 'note' | 'pdf';
  page: number | null;
  text: string;
  /** A short extract; matching words are between \u0002 and \u0003. */
  extract: string;
}

// How much each kind of search counts. The accuracy test also tries each one alone.
export interface Weights {
  meaning: number;
  words: number;
}

/**
 * Runs two searches and combines them. Meaning finds "spread traffic" when you ask about
 * load balancing; words finds exact names and codes, which meaning is bad at.
 *
 * Their scores can't be compared, so only the positions are used: each list gives a passage
 * 1/(60 + position) points. This is called reciprocal rank fusion, and 60 is its usual constant.
 */
export async function search(
  db: Db,
  embedder: Embedder,
  userId: string,
  query: string,
  limit = 10,
  weights: Weights = { meaning: 1, words: 1 },
  sourceIds?: string[],
): Promise<Result[]> {
  const vector = toVector(await embedder.query(query));
  const { rows } = await db.query<Result>(
    `WITH q AS (
       -- "any of these words" instead of "all of them", because questions contain extra words
       SELECT replace(plainto_tsquery('english', $2)::text, ' & ', ' | ')::tsquery AS words
     ),
     by_meaning AS (
       SELECT id, row_number() OVER (ORDER BY embedding <=> $3::vector, id) AS place
       FROM chunks WHERE user_id = $1 AND ($7::uuid[] IS NULL OR source_id = ANY($7)) ORDER BY place LIMIT 30
     ),
     by_words AS (
       SELECT id, row_number() OVER (
         ORDER BY ts_rank(search_text, q.words) DESC, embedding <=> $3::vector, id
       ) AS place
       FROM chunks, q WHERE user_id = $1 AND search_text @@ q.words
         AND ($7::uuid[] IS NULL OR source_id = ANY($7)) ORDER BY place LIMIT 30
     ),
     -- closeness is the place in the meaning list, and settles ties
     scored AS (
       SELECT id, sum(points) AS score, min(closeness) AS closeness FROM (
         SELECT id, $4::float8 / (60 + place) AS points, place AS closeness FROM by_meaning
         UNION ALL
         SELECT id, $5::float8 / (60 + place), NULL FROM by_words
       ) lists GROUP BY id HAVING sum(points) > 0
     ),
     -- the best passage of each page or note
     best AS (
       SELECT DISTINCT ON (c.source_id, c.page) c.source_id, c.page, c.text, c.position, scored.score, scored.closeness
       FROM scored JOIN chunks c USING (id)
       ORDER BY c.source_id, c.page, scored.score DESC, scored.closeness, c.position
     ),
     top AS (SELECT * FROM best ORDER BY score DESC, closeness, source_id, position LIMIT $6)
     SELECT top.source_id, s.title, s.type, top.page, top.text,
       ts_headline('english', top.text, q.words,
         'MinWords=25, MaxWords=45, StartSel="' || chr(2) || '", StopSel="' || chr(3) || '"') AS extract
     FROM top JOIN sources s ON s.id = top.source_id, q
     ORDER BY top.score DESC, top.closeness, top.source_id, top.position`,
    [userId, query, vector, weights.meaning, weights.words, limit, sourceIds ?? null],
  );
  return rows;
}

/**
 * Combines several searches for the same question, again by position. The first one, in the
 * person's own words, counts as much as all the others together.
 */
export async function searchAll(
  db: Db,
  embedder: Embedder,
  userId: string,
  queries: string[],
  { limit = 10, sourceIds }: { limit?: number; sourceIds?: string[] } = {},
): Promise<Result[]> {
  const found = new Map<string, { result: Result; score: number }>();
  for (const [n, query] of queries.entries()) {
    const weight = n === 0 ? 1 : 1 / (queries.length - 1);
    const results = await search(db, embedder, userId, query, 20, undefined, sourceIds);
    for (const [i, result] of results.entries()) {
      const key = `${result.source_id} ${result.page}`;
      const entry = found.get(key) ?? { result, score: 0 };
      entry.score += weight / (60 + i + 1);
      found.set(key, entry);
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((f) => f.result);
}

const input = z.object({ query: z.string().transform(cleanText).pipe(z.string().trim().min(1, 'Type something to search for.').max(500)) });

export function searchRoutes(db: Db, embedder: Embedder) {
  const router = Router();
  // POST, so that searches don't end up in server logs the way addresses do.
  router.post('/', async (req, res) => {
    const { query } = input.parse(req.body);
    const results = await search(db, embedder, res.locals.user.id, query);
    const stickies = await searchStickies(db, embedder, res.locals.user.id, query);
    res.json({ results: results.map(({ text: _text, ...shown }) => shown), stickies });
  });
  return router;
}
