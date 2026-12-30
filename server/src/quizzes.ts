import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { DEMO_LIMIT } from './auth.ts';
import type { Db } from './db.ts';
import { toVector, type Embedder } from './embed.ts';
import type { Llm } from './llm.ts';
import { logError } from './log.ts';
import { findTopics, pickTopic, worthAsking, writeQuestion } from './questions.ts';
import { CLOSE, meaningOf, repeats, type Asked } from './repeats.ts';

const page = z.number().int().min(1).max(100_000).optional();
const making = z.object({
  mode: z.enum(['choice', 'cards']),
  count: z.number().int().min(1, 'Ask for at least one question.').max(50, 'A quiz can have up to 50 questions.'),
  /** A time limit for the whole quiz. */
  minutes: z.number().int().min(1, 'Give yourself at least a minute.').max(300, 'The time limit can be up to 300 minutes.').optional(),
  /** What the questions are about: some files, or `review` for the ones that are due, or `topic` for one topic. */
  source_ids: z.array(z.guid()).min(1, 'Choose at least one file.').max(5000).optional(),
  first_page: page,
  last_page: page,
  review: z.literal(true).optional(),
  topic: z.string().min(1).max(100).optional(),
}).refine((m) => [m.source_ids, m.review, m.topic].filter(Boolean).length === 1, 'Choose what the quiz is about.')
  .refine((m) => !m.first_page || !m.last_page || m.first_page <= m.last_page, 'The first page comes after the last page.')
  .refine((m) => !m.minutes || m.mode === 'choice', 'Only multiple-choice quizzes can have a time limit.');

const answering = z.object({
  question_id: z.guid(),
  /** The place of the picked option in the list as it was shown. */
  picked: z.number().int().min(0).max(3).optional(),
  /** For flashcards, where people judge themselves. */
  knew: z.boolean().optional(),
}).refine((a) => (a.picked === undefined) !== (a.knew === undefined), 'Pick an answer.');

type Event = { type: 'progress'; done: number; total: number } | { type: 'done'; quiz_id: string } | { type: 'error'; error: string };

/** Days until a question comes back, after 1, 2, 3... right answers in a row. */
const WAITS = [1, 3, 7, 16, 35];
// Tries per wanted question before giving up on a file where nothing works.
const MAX_TRIES = 6;

// An answer sent in the last second still has to travel.
const GRACE = 2;

/** For a query with quizzes q. While a timed quiz runs, no page may show which answers were right. */
export const NOT_RUNNING = `(q.seconds IS NULL OR q.finished_at IS NOT NULL OR now() > q.started_at + make_interval(secs => q.seconds + ${GRACE}))`;

interface Quiz {
  id: string;
  title: string;
  mode: 'choice' | 'cards';
  seconds: number | null;
  /** Seconds since the start, by the server's clock. */
  passed: number | null;
  finished: boolean;
}

interface Item {
  id: string;
  question: string;
  options: string[];
  choices: number[];
  topic: string;
  quote: string;
  picked: number | null;
  correct: boolean | null;
  source_id: string;
  title: string;
  page: number | null;
}

export function quizRoutes(db: Db, embedder: Embedder, llm: Llm | undefined, makeLimit = 60) {
  const router = Router();
  const missing = { error: 'That quiz was not found.' };

  router.param('id', (_req, res, next, id) => {
    if (z.guid().safeParse(id).success) next();
    else res.status(404).json(missing);
  });

  router.get('/', async (_req, res) => {
    const userId = res.locals.user.id;
    const { rows: quizzes } = await db.query(
      `SELECT q.id, q.title, q.mode, q.created_at, q.seconds, count(*)::int AS total,
         q.finished_at IS NOT NULL OR coalesce(now() > q.started_at + make_interval(secs => q.seconds), false) AS finished,
         count(i.correct)::int AS answered, (count(*) FILTER (WHERE i.correct AND ${NOT_RUNNING}))::int AS correct
       FROM quizzes q JOIN quiz_items i ON i.quiz_id = q.id JOIN questions n ON n.id = i.question_id
       WHERE q.user_id = $1 AND NOT n.removed GROUP BY q.id ORDER BY q.created_at DESC LIMIT 100`,
      [userId],
    );
    const { rows: [due] } = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM questions WHERE user_id = $1 AND NOT removed AND due_at <= now()', [userId],
    );
    // Only the newest answer to each question counts, so a topic gets better when it is learned.
    const { rows: topics } = await db.query(
      `SELECT min(topic) AS topic, count(*)::int AS total, (count(*) FILTER (WHERE correct))::int AS correct FROM (
         SELECT DISTINCT ON (n.id) n.topic, i.correct FROM questions n JOIN quiz_items i ON i.question_id = n.id JOIN quizzes q ON q.id = i.quiz_id
         WHERE n.user_id = $1 AND NOT n.removed AND i.correct IS NOT NULL AND ${NOT_RUNNING} ORDER BY n.id, i.answered_at DESC
       ) newest GROUP BY lower(topic) ORDER BY avg(correct::int), count(*) DESC, lower(min(topic))`,
      [userId],
    );
    res.json({ quizzes, due: due.count, topics, available: Boolean(llm) });
  });

  const load = async (id: string, userId: string) => {
    const { rows: [quiz] } = await db.query<Quiz>(
      `SELECT id, title, mode, seconds, extract(epoch FROM coalesce(finished_at, now()) - started_at)::float8 AS passed, finished_at IS NOT NULL AS finished
       FROM quizzes WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );
    if (!quiz) return undefined;
    const { rows: items } = await db.query<Item>(
      `SELECT n.id, n.question, n.options, i.choices, n.topic, n.quote, i.picked, i.correct, n.source_id, s.title, c.page
       FROM quiz_items i JOIN questions n ON n.id = i.question_id JOIN sources s ON s.id = n.source_id JOIN chunks c ON c.id = n.chunk_id
       WHERE i.quiz_id = $1 AND NOT n.removed ORDER BY i.position`,
      [id],
    );
    // In a timed quiz nothing is given away before it is over, like in an exam.
    const over = quiz.finished || (quiz.passed !== null && quiz.passed > quiz.seconds! + GRACE) || items.every((i) => i.correct !== null);
    return { quiz, items, exam: quiz.seconds !== null && !over };
  };

  /** The right answer only goes out once the question is answered, except for flashcards. */
  function show(item: Item, open: boolean) {
    const { id, question, options, choices, topic, picked, correct, ...rest } = item;
    const base = { id, question, topic, options: choices.map((c) => options[c]) };
    if (!open && correct === null) return base;
    const { quote, source_id, title, page } = rest;
    return { ...base, correct, picked: picked === null ? null : choices.indexOf(picked), answer: choices.indexOf(0), quote, source_id, title, page };
  }

  /** An answered question while the clock still runs. */
  function sealed({ id, question, options, choices, topic, picked }: Item) {
    return { id, question, topic, options: choices.map((c) => options[c]), picked: picked === null ? null : choices.indexOf(picked) };
  }

  router.get('/:id', async (req, res) => {
    const found = await load(req.params.id, res.locals.user.id);
    if (!found) return void res.status(404).json(missing);
    const { quiz: { id, title, mode, seconds, passed }, items, exam } = found;
    const quiz = { id, title, mode, seconds, exam, total: items.length, passed: passed === null ? null : Math.min(passed, seconds!) };
    // The questions of a timed quiz stay hidden until the clock runs.
    if (exam && passed === null) return void res.json({ quiz, items: [] });
    res.json({ quiz, items: items.map((i) => (exam ? sealed(i) : show(i, mode === 'cards' || seconds !== null))) });
  });

  router.post('/:id/start', async (req, res) => {
    await db.query('UPDATE quizzes SET started_at = now() WHERE id = $1 AND user_id = $2 AND seconds IS NOT NULL AND started_at IS NULL', [req.params.id, res.locals.user.id]);
    res.status(204).end();
  });

  router.post('/:id/finish', async (req, res) => {
    await db.query(
      `UPDATE quizzes SET finished_at = least(now(), started_at + make_interval(secs => seconds))
       WHERE id = $1 AND user_id = $2 AND started_at IS NOT NULL AND finished_at IS NULL`,
      [req.params.id, res.locals.user.id],
    );
    res.status(204).end();
  });

  router.delete('/:id', async (req, res) => {
    await db.query('DELETE FROM quizzes WHERE id = $1 AND user_id = $2', [req.params.id, res.locals.user.id]);
    res.status(204).end();
  });

  router.post('/:id/answers', async (req, res) => {
    const { question_id, picked, knew } = answering.parse(req.body);
    const found = await load(req.params.id, res.locals.user.id);
    const item = found?.items.find((i) => i.id === question_id);
    if (!found || !item) return void res.status(404).json(missing);
    if ((found.quiz.mode === 'cards') !== (knew !== undefined)) return void res.status(400).json({ error: 'Pick an answer.' });
    if (found.quiz.seconds !== null && !found.exam && item.correct === null) return void res.status(409).json({ error: 'The time is up.' });
    if (found.exam && found.quiz.passed === null) return void res.status(409).json({ error: "This quiz hasn't started yet." });
    const option = picked === undefined ? null : item.choices[picked];
    const correct = knew ?? option === 0;
    await db.transaction(async (tx) => {
      // Answering twice, for example with a double click, keeps the first answer.
      const { rows } = await tx.query(
        `UPDATE quiz_items SET picked = $3, correct = $4, answered_at = now()
         WHERE quiz_id = $1 AND question_id = $2 AND correct IS NULL RETURNING 1`,
        [req.params.id, question_id, option, correct],
      );
      if (!rows[0]) return;
      // A right answer moves it further away, but only once it was due. Practising ten times in one
      // evening is not the same as still knowing it next week. A wrong answer brings it back at once.
      await tx.query(
        correct
          ? `UPDATE questions SET due_at = now() + make_interval(days => ($2::int[])[least(box + 1, ${WAITS.length})]), box = box + 1
             WHERE id = $1 AND (due_at IS NULL OR due_at <= now()) AND $2::int[] IS NOT NULL`
          : 'UPDATE questions SET due_at = now(), box = 0 WHERE id = $1 AND $2::int[] IS NOT NULL',
        [question_id, WAITS],
      );
    });
    const after = (await load(req.params.id, res.locals.user.id))?.items.find((i) => i.id === question_id);
    if (!after) return void res.status(404).json(missing);
    if (found.exam) {
      // The last answer stops the clock.
      await db.query(
        `UPDATE quizzes SET finished_at = now() WHERE id = $1 AND finished_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM quiz_items i JOIN questions n ON n.id = i.question_id WHERE i.quiz_id = $1 AND NOT n.removed AND i.correct IS NULL)`,
        [req.params.id],
      );
      return void res.json({ item: sealed(after) });
    }
    res.json({ item: show(after, true) });
  });

  /** "This question is wrong": it disappears from every quiz and score. */
  router.post('/questions/:id/remove', async (req, res) => {
    await db.query('UPDATE questions SET removed = true WHERE id = $1 AND user_id = $2', [req.params.id, res.locals.user.id]);
    res.status(204).end();
  });

  // Writing questions keeps the AI busy, so it is limited per person.
  const limiter = rateLimit({
    windowMs: 24 * 60 * 60 * 1000,
    limit: (_req, res) => (res.locals.user.demo ? Math.min(DEMO_LIMIT, makeLimit) : makeLimit),
    keyGenerator: (_req, res) => res.locals.user.id,
    skip: (req) => !req.body?.source_ids,
    message: { error: "You've made a lot of quizzes today. Try again tomorrow, or review the questions you have." },
  });

  /** Makes a quiz. Replies with one JSON object per line, to show progress. */
  router.post('/', limiter, async (req, res) => {
    const wanted = making.parse(req.body);
    const userId = res.locals.user.id;

    if (!wanted.source_ids) {
      const ids = wanted.review
        ? await pick(db, 'user_id = $1 AND due_at <= now()', 'due_at, random()', [userId], wanted.count)
        : await pick(db, 'user_id = $1 AND lower(topic) = lower($2)', 'box, due_at NULLS FIRST, random()', [userId, wanted.topic], wanted.count);
      if (ids.length === 0) return void res.status(400).json({ error: wanted.review ? 'Nothing to review right now.' : 'There are no questions about that topic.' });
      const quiz_id = await save(db, userId, wanted.review ? 'Review' : wanted.topic!, wanted.mode, ids, wanted.minutes);
      return void res.type('application/x-ndjson').send(`${JSON.stringify({ type: 'done', quiz_id })}\n`);
    }

    const { rows: sources } = await db.query<{ id: string; title: string; status: string }>(
      // A syllabus only names topics, so it is left out unless it was chosen by itself.
      `SELECT id, title, status FROM sources WHERE id = ANY($1) AND user_id = $2
         AND (cardinality($1::uuid[]) = 1 OR id NOT IN (SELECT source_id FROM syllabuses WHERE user_id = $2)) ORDER BY added_at DESC`,
      [wanted.source_ids, userId],
    );
    if (sources.length === 0) return void res.status(404).json({ error: 'Those files were not found.' });
    const ready = sources.filter((s) => s.status === 'ready');
    if (ready.length === 0) return void res.status(400).json({ error: "Those files haven't been read yet. Try again in a moment." });
    if (!llm) return void res.status(503).json({ error: 'The AI model is not set up yet. See the README.' });

    res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (event: Event) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(event)}\n`);
    };
    const stop = new AbortController();
    res.on('close', () => stop.abort());

    try {
      const scope = { ids: ready.map((s) => s.id), first: wanted.first_page ?? null, last: wanted.last_page ?? null };
      const IN_SCOPE = `user_id = $1 AND source_id = ANY($2) AND EXISTS (SELECT 1 FROM chunks c WHERE c.id = chunk_id
        AND ($3::int IS NULL OR c.page >= $3) AND ($4::int IS NULL OR c.page <= $4))`;
      const params = [userId, scope.ids, scope.first, scope.last];
      // Questions that were written but never answered come first, for example from a quiz that was
      // stopped. Not when the same fact was already asked in other words.
      await compareOld(db, embedder, llm, userId, stop.signal);
      const ids = await pick(
        db,
        `${IN_SCOPE} AND due_at IS NULL AND NOT EXISTS (SELECT 1 FROM questions t WHERE t.user_id = $1 AND t.source_id = ANY($2)
           AND NOT t.removed AND t.due_at IS NOT NULL AND coalesce(t.fact, t.id) = coalesce(questions.fact, questions.id))`,
        'random()', params, wanted.count,
      );
      send({ type: 'progress', done: ids.length, total: wanted.count });
      for (let tries = 0; ids.length < wanted.count && tries < wanted.count * MAX_TRIES; tries++) {
        const made = await makeOne(db, embedder, llm, userId, scope, stop.signal);
        if (made === 'nothing left') break;
        if (!made) continue;
        ids.push(made);
        send({ type: 'progress', done: ids.length, total: wanted.count });
      }
      if (ids.length < wanted.count) {
        ids.push(...(await pick(db, `${IN_SCOPE} AND due_at IS NOT NULL
          AND coalesce(fact, id) NOT IN (SELECT coalesce(fact, id) FROM questions WHERE id = ANY($5))`, 'due_at', [...params, ids], wanted.count - ids.length)));
      }
      stop.signal.throwIfAborted();
      if (ids.length === 0) {
        send({ type: 'error', error: "I couldn't make good questions from this. It works best with text that explains things in full sentences." });
      } else {
        const title = ready.length === 1 ? ready[0].title : `${ready[0].title} and ${ready.length - 1} more`;
        const pages = scope.first || scope.last ? `, pages ${scope.first ?? 1} to ${scope.last ?? 'the end'}` : '';
        send({ type: 'done', quiz_id: await save(db, userId, title + pages, wanted.mode, ids, wanted.minutes) });
      }
    } catch (err) {
      if (!stop.signal.aborted) {
        logError('Making a quiz failed:', err);
        send({ type: 'error', error: 'The quiz could not be made. Try again.' });
      }
    }
    res.end();
  });

  return router;
}

/** Question ids, never two about the same fact. `where` and `order` are always one of the fixed texts above, never something a person typed. */
async function pick(db: Db, where: string, order: string, params: unknown[], limit: number) {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM (
       SELECT DISTINCT ON (coalesce(fact, id)) id, box, due_at FROM questions WHERE NOT removed AND ${where} ORDER BY coalesce(fact, id), ${order}
     ) facts ORDER BY ${order} LIMIT ${Number(limit)}`,
    params,
  );
  return rows.map((r) => r.id);
}

function shuffled<T>(list: T[]) {
  const result = [...list];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Where the right answer goes in each question. Plain luck sometimes gives the same letter four times
 * in a row, so every place is used equally often and never more than twice in a row.
 */
export function places(count: number): number[] {
  const order = shuffled([0, 1, 2, 3]);
  const all = Array.from({ length: count }, (_, i) => order[i % 4]);
  for (;;) {
    const mixed = shuffled(all);
    if (!mixed.some((p, i) => p === mixed[i - 1] && p === mixed[i - 2])) return mixed;
  }
}

async function save(db: Db, userId: string, title: string, mode: string, questionIds: string[], minutes?: number) {
  return db.transaction(async (tx) => {
    const { rows: [quiz] } = await tx.query<{ id: string }>(
      'INSERT INTO quizzes (user_id, title, mode, seconds) VALUES ($1, $2, $3, $4) RETURNING id', [userId, title.slice(0, 300), mode, minutes ? minutes * 60 : null],
    );
    const right = places(questionIds.length);
    for (const [i, id] of shuffled(questionIds).entries()) {
      const choices = shuffled([1, 2, 3]);
      choices.splice(right[i], 0, 0);
      // Selecting from questions, because its file may have been deleted meanwhile.
      await tx.query(
        'INSERT INTO quiz_items (quiz_id, question_id, position, choices) SELECT $1, id, $3, $4::jsonb FROM questions WHERE id = $2',
        [quiz.id, id, i, JSON.stringify(choices)],
      );
    }
    return quiz.id;
  });
}

/** Tries one sentence. Gives the id of the new question, or undefined when it wasn't good enough. */
async function makeOne(
  db: Db, embedder: Embedder, llm: Llm, userId: string, scope: { ids: string[]; first: number | null; last: number | null }, signal: AbortSignal,
): Promise<string | 'nothing left' | undefined> {
  signal.throwIfAborted();
  // The least used passages first, so a quiz covers all of the file and not just its start.
  const { rows: [chunk] } = await db.query<{ id: string; text: string; quiz_next: number; source_id: string; title: string }>(
    `SELECT c.id, c.text, c.quiz_next, c.source_id, s.title FROM chunks c JOIN sources s ON s.id = c.source_id
     WHERE c.user_id = $1 AND c.source_id = ANY($2) AND c.quiz_next IS NOT NULL
       AND ($3::int IS NULL OR c.page >= $3) AND ($4::int IS NULL OR c.page <= $4)
     ORDER BY c.quiz_next, random() LIMIT 1`,
    [userId, scope.ids, scope.first, scope.last],
  );
  if (!chunk) return 'nothing left';
  const sentences = worthAsking(chunk.text);
  let next = chunk.quiz_next;
  // Neighbouring passages overlap, so a sentence may already have been used.
  const { rows: used } = await db.query<{ quote: string }>('SELECT quote FROM questions WHERE source_id = $1', [chunk.source_id]);
  while (sentences[next] && used.some((u) => u.quote.endsWith(sentences[next].quote))) next++;
  const sentence = sentences[next];
  const move = (to: number | null) => db.query('UPDATE chunks SET quiz_next = $2 WHERE id = $1', [chunk.id, to]);
  if (!sentence) {
    await move(null);
    return makeOne(db, embedder, llm, userId, scope, signal);
  }
  const draft = await writeQuestion(llm, chunk, sentence, { signal });
  const asked = draft && { question: draft.question, answer: draft.options[0] };
  const [meaning] = asked ? await embedder.passages([meaningOf(asked)]) : [];
  const twin = asked && (await findTwin(db, llm, userId, asked, meaning, signal));
  // In another file or on other pages it may stay, because someone can make a quiz about only those.
  const repeated = twin && scope.ids.includes(twin.source_id) && (scope.first === null || (twin.page ?? 0) >= scope.first) && (scope.last === null || (twin.page ?? 0) <= scope.last);
  const topic = draft && !repeated && (await pickTopic(llm, draft, await topicsOf(db, llm, chunk.source_id, signal), signal));
  signal.throwIfAborted();
  await move(next + 1);
  if (!draft || repeated) return undefined;
  const { rows: [made] } = await db.query<{ id: string }>(
    `INSERT INTO questions (user_id, source_id, chunk_id, question, options, topic, quote, meaning, fact)
     SELECT user_id, source_id, id, $2, $3::jsonb, $4, $5, $6::vector, $7 FROM chunks WHERE id = $1 ON CONFLICT DO NOTHING RETURNING id`,
    [chunk.id, draft.question, JSON.stringify(draft.options), topic, draft.quote, toVector(meaning), twin?.fact ?? null],
  );
  return made?.id;
}

/** A question the person already has about the same fact. Meaning finds the closest ones, and the AI decides. */
async function findTwin(db: Db, llm: Llm, userId: string, asked: Asked, meaning: number[], signal: AbortSignal) {
  const { rows } = await db.query<Asked & { source_id: string; page: number | null; fact: string }>(
    `SELECT n.question, n.options->>0 AS answer, n.source_id, c.page, coalesce(n.fact, n.id) AS fact FROM questions n JOIN chunks c ON c.id = n.chunk_id
     WHERE n.user_id = $1 AND NOT n.removed AND 1 - (n.meaning <=> $2::vector) >= $3 ORDER BY n.meaning <=> $2::vector LIMIT 4`,
    [userId, toVector(meaning), CLOSE],
  );
  for (const other of rows) {
    if (await repeats(llm, asked, other, signal)) return other;
    signal.throwIfAborted();
  }
  return undefined;
}

/** Compares the questions that were written before the app looked for repeats. */
async function compareOld(db: Db, embedder: Embedder, llm: Llm, userId: string, signal: AbortSignal) {
  const { rows } = await db.query<Asked & { id: string }>(
    `SELECT id, question, options->>0 AS answer FROM questions WHERE user_id = $1 AND meaning IS NULL AND NOT removed ORDER BY created_at, id`, [userId],
  );
  for (const old of rows) {
    const [meaning] = await embedder.passages([meaningOf(old)]);
    const twin = await findTwin(db, llm, userId, old, meaning, signal);
    signal.throwIfAborted();
    await db.query('UPDATE questions SET meaning = $2::vector, fact = $3 WHERE id = $1', [old.id, toVector(meaning), twin?.fact ?? null]);
  }
}

const PIECES = 12;

async function topicsOf(db: Db, llm: Llm, sourceId: string, signal: AbortSignal): Promise<string[]> {
  const { rows: [source] } = await db.query<{ title: string; revision: number; quiz_topics: { revision: number; names: string[] } | null }>(
    'SELECT title, revision, quiz_topics FROM sources WHERE id = $1', [sourceId],
  );
  if (!source) return [];
  if (source.quiz_topics?.revision === source.revision) return source.quiz_topics.names;
  // Pieces from all over the source, evenly spread.
  const { rows } = await db.query<{ text: string }>(
    `SELECT left(text, 500) AS text FROM (
       SELECT text, position, row_number() OVER (ORDER BY position) - 1 AS n, count(*) OVER () AS total FROM chunks WHERE source_id = $1
     ) c WHERE total <= $2 OR n * $2 / total <> (n - 1) * $2 / total OR n = 0 ORDER BY position LIMIT $2`,
    [sourceId, PIECES],
  );
  const names = await findTopics(llm, source.title, rows.map((r) => r.text), signal);
  signal.throwIfAborted();
  await db.query('UPDATE sources SET quiz_topics = $2::jsonb WHERE id = $1', [sourceId, JSON.stringify({ revision: source.revision, names })]);
  return names;
}
