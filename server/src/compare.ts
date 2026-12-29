import { Router } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
import { toVector, type Embedder } from './embed.ts';
import type { Llm } from './llm.ts';
import { logError } from './log.ts';

// ---- Step 1: split a passage into claims ----

export interface Claim {
  quote: string;
  /** The sentence before it, when this one starts with a word like "it" or "this". */
  context: string | null;
}

const splitter = new Intl.Segmenter('en', { granularity: 'sentence' });

/**
 * Every full sentence counts as a claim, in the source's exact words. An earlier version let the AI
 * reword them, but it silently corrected wrong statements, which hid exactly the conflicts to find.
 */
export function findClaims(text: string): Claim[] {
  // A line break in a PDF is usually just the edge of the page, not the end of a sentence.
  const joined = text.replace(/[ \t]*\n(?!\s*(\n|[-*•–]|\d+[.)]))/g, ' ');
  const sentences = [...splitter.segment(joined)].map((s) => s.segment.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return sentences.flatMap((quote, i) => {
    if (!isClaim(quote)) return [];
    const start = quote.split(' ').slice(0, 5).join(' ');
    const unclear = /\b(it|its|this|these|those|they|them|their|he|she)\b/i.test(start);
    return [{ quote, context: unclear && i > 0 ? sentences[i - 1] : null }];
  });
}

/** Leaves out headings, questions, code and tables. Japanese and Chinese have no spaces, so letters are counted there. */
function isClaim(sentence: string) {
  if (sentence.length > 500 || /[?？]$/.test(sentence)) return false;
  const letters = sentence.match(/\p{L}/gu)?.length ?? 0;
  if (letters < sentence.length * 0.6) return false;
  return (sentence.match(/\p{L}+/gu) ?? []).length >= 4 || /[\u3040-\u9fff]{8}/.test(sentence);
}

const inFull = (c: Claim) => (c.context ? `${c.context} ${c.quote}` : c.quote);

// ---- Step 2: do two claims agree? ----

export type Relation = 'agree' | 'conflict' | 'unrelated';

// A small model is unreliable at this, so it is asked four times: quickly and carefully, with the
// claims in both orders. A result needs three of the four votes. In tests on 32 pairs this gave no
// wrong agreements or conflicts, while any single question did.
const VOTES_NEEDED = 3;

const QUICK_RULES = `Decide how two claims from different sources relate. Reply with one word.
- "conflict": they cannot both be right, or they give opposite advice about the same thing.
- "agree": both make the same point, maybe in other words.
- "unrelated": anything else, such as different things, different situations, or one only adding detail.

Examples:
1: Plants need light to grow. 2: Without light a plant stops growing. -> agree
1: Water the cactus daily. 2: A cactus should be watered once a month. -> conflict
1: Cacti store water in their stems. 2: Water the cactus once a month. -> unrelated
1: Bronze is harder than copper. 2: Copper beats bronze in hardness. -> conflict
1: Bronze contains tin. 2: Bronze is harder than copper. -> unrelated
1: Skipping breakfast slows you down. 2: People who eat breakfast work faster. -> agree`;

const CAREFUL_RULES = `Two sources each make a claim. Decide how the claims relate.
- same: both make the same point, even in other words or from the other side ("A is faster than B" and "B is slower than A" are the same).
- opposite: if one is right, the other is wrong, or they give opposite advice.
- other: they answer different questions, so both can be right without saying the same thing.

Write three short lines:
Question: the question both claims answer, or "different questions"
Compare: what each one answers
Answer: same, opposite or other`;

export async function judge(llm: Llm, a: string, b: string, signal?: AbortSignal): Promise<Relation> {
  // Anything unexpected in a reply counts as unrelated.
  const quick = async (first: string, second: string): Promise<Relation> => {
    const user = `1: ${first}\n2: ${second}\n->`;
    const reply = await llm.write({ system: QUICK_RULES, user, maxTokens: 8, signal, exact: true });
    return (/conflict|agree|unrelated/i.exec(reply)?.[0].toLowerCase() as Relation | undefined) ?? 'unrelated';
  };
  const careful = async (first: string, second: string): Promise<Relation> => {
    const user = `Claim 1: ${first}\nClaim 2: ${second}`;
    const reply = await llm.write({ system: CAREFUL_RULES, user, maxTokens: 160, signal, exact: true });
    const word = /answer:\W*(same|opposite)/i.exec(reply)?.[1].toLowerCase();
    return word === 'same' ? 'agree' : word === 'opposite' ? 'conflict' : 'unrelated';
  };
  const votes = [await quick(a, b), await quick(b, a)];
  const count = (r: Relation) => votes.filter((v) => v === r).length;
  const winner = () => (count('conflict') > count('agree') ? 'conflict' : 'agree');
  // Most pairs stop here, before the slow questions, because three votes are out of reach.
  if (votes.every((v) => v === 'unrelated')) return 'unrelated';
  votes.push(await careful(a, b), await careful(b, a));
  return count(winner()) >= VOTES_NEEDED ? winner() : 'unrelated';
}

// ---- Doing both in the background ----

// How close two claims must be before the AI looks at them. Set with the accuracy test.
export const MIN_SIMILARITY = 0.84;
const NEIGHBOURS = 3;
// Passages read per source: the ones closest to something in another source. At about 10 seconds
// each, this keeps a long book at around 5 minutes.
const MAX_PASSAGES = 30;
const MATCH_STEP = 20;

export interface Comparer {
  wake(): void;
  idle(): Promise<void>;
  stop(): Promise<void>;
}

/**
 * Reads new passages for claims and compares each claim with similar ones in the person's other
 * sources. What is left to do is marked in the database, so a restart continues where it stopped.
 */
export function startComparer(db: Db, embedder: Embedder, llm: Llm): Comparer {
  const stopping = new AbortController();
  const { signal } = stopping;
  let running: Promise<void> | undefined;
  let again = false;

  /** Compares one waiting claim. Returns false when none is waiting. */
  async function compareNext() {
    const { rows: [claim] } = await db.query<{ id: string } & Claim>(
      'SELECT id, quote, context FROM claims WHERE NOT compared ORDER BY created_at, id LIMIT 1',
    );
    if (!claim) return false;
    // Only claims already compared, so each pair is looked at once.
    const { rows: others } = await db.query<{ id: string } & Claim>(
      `SELECT o.id, o.quote, o.context FROM claims c JOIN claims o ON o.user_id = c.user_id AND o.source_id <> c.source_id
       WHERE c.id = $1 AND o.compared AND 1 - (o.embedding <=> c.embedding) >= $2
       ORDER BY o.embedding <=> c.embedding, o.id LIMIT $3`,
      [claim.id, MIN_SIMILARITY, NEIGHBOURS],
    );
    const found: { id: string; relation: Relation }[] = [];
    for (const other of others) {
      const relation = await judge(llm, inFull(claim), inFull(other), signal);
      signal.throwIfAborted();
      if (relation !== 'unrelated') found.push({ id: other.id, relation });
    }
    await db.transaction(async (tx) => {
      await tx.query('UPDATE claims SET compared = true WHERE id = $1', [claim.id]);
      for (const { id, relation } of found) {
        // Selecting from claims, because either one may have been deleted meanwhile.
        await tx.query(
          `INSERT INTO comparisons (user_id, claim_a, claim_b, relation)
           SELECT a.user_id, a.id, b.id, $3 FROM claims a, claims b WHERE a.id = $1 AND b.id = $2`,
          [claim.id, id, relation],
        );
      }
    });
    return true;
  }

  /** Picks which passages of a new source are worth reading. Returns false when there is no new source. */
  async function matchNext() {
    const { rows: [source] } = await db.query<{ id: string }>(
      `SELECT s.id FROM sources s WHERE s.status = 'ready'
         AND EXISTS (SELECT 1 FROM chunks c WHERE c.source_id = s.id AND c.claims_step = 'match')
         AND EXISTS (SELECT 1 FROM chunks o WHERE o.user_id = s.user_id AND o.source_id <> s.id)
       ORDER BY s.added_at DESC LIMIT 1`,
    );
    if (!source) return false;
    const { rows: chunks } = await db.query<{ id: string }>(
      `SELECT id FROM chunks WHERE source_id = $1 AND claims_step = 'match' ORDER BY position`, [source.id],
    );
    // In small steps, because one query for two long books would block everything else for minutes.
    let nearest: { id: string; other: string; distance: number }[] = [];
    for (let i = 0; i < chunks.length; i += MATCH_STEP) {
      signal.throwIfAborted();
      const { rows } = await db.query<(typeof nearest)[number]>(
        `SELECT c.id, near.id AS other, near.distance FROM chunks c CROSS JOIN LATERAL (
           SELECT o.id, o.embedding <=> c.embedding AS distance FROM chunks o
           WHERE o.user_id = c.user_id AND o.source_id <> c.source_id ORDER BY distance, o.id LIMIT 1
         ) near WHERE c.id = ANY($1) ORDER BY near.distance, c.position`,
        [chunks.slice(i, i + MATCH_STEP).map((c) => c.id)],
      );
      nearest = [...nearest, ...rows].sort((x, y) => x.distance - y.distance).slice(0, MAX_PASSAGES);
    }
    await db.transaction(async (tx) => {
      const picked = nearest.map((n) => n.id);
      await tx.query(
        `UPDATE chunks SET claims_step = CASE WHEN id = ANY($2) THEN 'read' ELSE 'skip' END
         WHERE source_id = $1 AND claims_step = 'match'`,
        [source.id, picked],
      );
      // The other half of each pair may have been skipped when it was alone.
      await tx.query(`UPDATE chunks SET claims_step = 'read' WHERE id = ANY($1) AND claims_step = 'skip'`, [nearest.map((n) => n.other)]);
    });
    return true;
  }

  /** Takes the claims out of one waiting passage. Returns false when none is waiting. */
  async function readNext() {
    const { rows: [chunk] } = await db.query<{ id: string; text: string }>(
      `SELECT c.id, c.text FROM chunks c JOIN sources s ON s.id = c.source_id
       WHERE c.claims_step = 'read' AND s.status = 'ready' ORDER BY s.added_at DESC, c.position LIMIT 1`,
    );
    if (!chunk) return false;
    const claims = findClaims(chunk.text);
    const vectors = await embedder.passages(claims.map(inFull));
    await db.transaction(async (tx) => {
      await tx.query(`UPDATE chunks SET claims_step = 'done' WHERE id = $1`, [chunk.id]);
      for (const [i, c] of claims.entries()) {
        // Neighbouring passages overlap, so skip a quote this source already has.
        await tx.query(
          `INSERT INTO claims (user_id, source_id, chunk_id, quote, context, embedding)
           SELECT user_id, source_id, id, $2, $3, $4::vector FROM chunks
           WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM claims WHERE source_id = chunks.source_id AND quote = $2)`,
          [chunk.id, c.quote, c.context, toVector(vectors[i])],
        );
      }
    });
    return true;
  }

  async function work() {
    do {
      again = false;
      // Comparing comes first, so results show up while a long book is still being read.
      while (!signal.aborted && ((await compareNext()) || (await matchNext()) || (await readNext())));
    } while (again && !signal.aborted);
  }

  function wake() {
    if (signal.aborted) return;
    again = true;
    running ??= work()
      .catch((err) => {
        again = false; // tried again when a source is added, or at the next start
        if (!signal.aborted) logError('Comparing stopped:', err);
      })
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
      stopping.abort();
      await running;
    },
  };
}

// ---- Showing the results ----

const SIDE = (c: string, s: string, k: string) =>
  `json_build_object('source_id', ${s}.id, 'title', ${s}.title, 'type', ${s}.type, 'page', ${k}.page, 'quote', ${c}.quote)`;

export function compareRoutes(db: Db, available: boolean) {
  const router = Router();

  router.get('/', async (_req, res) => {
    const userId = res.locals.user.id;
    const { rows } = await db.query(
      `SELECT p.id, p.relation, ${SIDE('a', 'sa', 'ka')} AS a, ${SIDE('b', 'sb', 'kb')} AS b
       FROM comparisons p
       JOIN claims a ON a.id = p.claim_a JOIN sources sa ON sa.id = a.source_id JOIN chunks ka ON ka.id = a.chunk_id
       JOIN claims b ON b.id = p.claim_b JOIN sources sb ON sb.id = b.source_id JOIN chunks kb ON kb.id = b.chunk_id
       WHERE p.user_id = $1 AND NOT p.hidden ORDER BY p.created_at DESC, p.id LIMIT 200`,
      [userId],
    );
    const { rows: [left] } = await db.query<{ count: number }>(
      `SELECT ((SELECT count(*) FROM chunks c JOIN sources s ON s.id = c.source_id
                WHERE c.user_id = $1 AND c.claims_step = 'read' AND s.status = 'ready')
             + (SELECT count(*) FROM claims WHERE user_id = $1 AND NOT compared))::int AS count`,
      [userId],
    );
    res.json({ comparisons: rows, left: left.count, available });
  });

  router.post('/:id/hide', async (req, res) => {
    if (z.guid().safeParse(req.params.id).success) {
      await db.query('UPDATE comparisons SET hidden = true WHERE id = $1 AND user_id = $2', [req.params.id, res.locals.user.id]);
    }
    res.status(204).end();
  });

  return router;
}
