import { Router } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
import { NOT_RUNNING } from './quizzes.ts';

/**
 * What the person's own activity says about what to study. Each part puts together things from
 * different places: quiz answers, questions asked, comparisons and syllabuses. It is all counted from
 * the database, without AI, so it is quick and always right about the numbers.
 */
export function insightRoutes(db: Db) {
  const router = Router();

  router.get('/', async (_req, res) => {
    const userId = res.locals.user.id;
    const [week, missed, returning, gaps, syllabuses, untouched] = await Promise.all([
      weeks(db, userId), missedQuestions(db, userId), oftenAsked(db, userId), unanswered(db, userId), syllabusGaps(db, userId), forgotten(db, userId),
    ]);
    res.json({ week, ...missed, returning, gaps, syllabuses, untouched });
  });

  router.post('/gaps/:id/dismiss', async (req, res) => {
    if (z.guid().safeParse(req.params.id).success) {
      // The same question may have been asked more than once.
      await db.query(
        `UPDATE exchanges SET dismissed = true FROM conversations c WHERE c.id = exchanges.conversation_id AND c.user_id = $2
           AND lower(exchanges.question) = (SELECT lower(e.question) FROM exchanges e JOIN conversations o ON o.id = e.conversation_id WHERE e.id = $1 AND o.user_id = $2)`,
        [req.params.id, res.locals.user.id],
      );
    }
    res.status(204).end();
  });

  return router;
}

/** The last seven days next to the seven before. */
async function weeks(db: Db, userId: string) {
  const { rows: [week] } = await db.query(
    `SELECT (count(*) FILTER (WHERE recent))::int AS answered, (count(*) FILTER (WHERE recent AND correct))::int AS correct,
       (count(*) FILTER (WHERE NOT recent))::int AS answered_before, (count(*) FILTER (WHERE NOT recent AND correct))::int AS correct_before,
       (SELECT count(*)::int FROM exchanges e JOIN conversations c ON c.id = e.conversation_id WHERE c.user_id = $1 AND e.created_at > now() - interval '7 days') AS asked,
       (SELECT count(*)::int FROM questions WHERE user_id = $1 AND NOT removed AND due_at <= now()) AS due
     FROM (
       SELECT i.correct, i.answered_at > now() - interval '7 days' AS recent FROM quiz_items i JOIN quizzes q ON q.id = i.quiz_id JOIN questions n ON n.id = i.question_id
       WHERE q.user_id = $1 AND NOT n.removed AND i.correct IS NOT NULL AND i.answered_at > now() - interval '14 days' AND ${NOT_RUNNING}
     ) answers`,
    [userId],
  );
  return week;
}

const WEAK = 0.7;

interface Place { source_id: string; title: string; page: number | null }
interface Missed extends Place { id: string; topic: string; question: string; answer: string; quote: string; correct: boolean; missed: number }
interface Other extends Place { question_id: string; relation: 'agree' | 'conflict'; quote: string }

/**
 * Weak topics with the pages to read again, and missed questions about something the person's own
 * sources disagree on. Only the newest answer to a question counts, so learning it removes it.
 */
async function missedQuestions(db: Db, userId: string) {
  const { rows } = await db.query<Missed>(
    `SELECT * FROM (
       SELECT DISTINCT ON (n.id) n.id, n.topic, n.question, n.options->>0 AS answer, n.quote, n.source_id, s.title, c.page, i.correct, i.answered_at,
         (count(*) FILTER (WHERE NOT i.correct) OVER (PARTITION BY n.id))::int AS missed
       FROM questions n JOIN quiz_items i ON i.question_id = n.id JOIN quizzes q ON q.id = i.quiz_id JOIN sources s ON s.id = n.source_id JOIN chunks c ON c.id = n.chunk_id
       WHERE n.user_id = $1 AND NOT n.removed AND i.correct IS NOT NULL AND ${NOT_RUNNING} ORDER BY n.id, i.answered_at DESC
     ) newest ORDER BY missed DESC, answered_at DESC`,
    [userId],
  );
  const wrong = rows.filter((r) => !r.correct);
  // The same sentence in another source, when the comparison found one.
  const { rows: others } = await db.query<Other>(
    `SELECT n.id AS question_id, p.relation, o.quote, o.source_id, s.title, c.page FROM questions n
     JOIN claims k ON k.source_id = n.source_id AND position(k.quote IN n.quote) > 0
     JOIN comparisons p ON (p.claim_a = k.id OR p.claim_b = k.id) AND NOT p.hidden
     JOIN claims o ON o.id = CASE WHEN p.claim_a = k.id THEN p.claim_b ELSE p.claim_a END
     JOIN sources s ON s.id = o.source_id JOIN chunks c ON c.id = o.chunk_id
     WHERE n.user_id = $1 AND p.user_id = $1 AND n.id = ANY($2::uuid[]) ORDER BY p.created_at DESC, p.id`,
    [userId, wrong.map((r) => r.id)],
  );

  const place = ({ source_id, title, page }: Place): Place => ({ source_id, title, page });
  const topics = new Map<string, { topic: string; total: number; correct: number; pages: Place[]; also: Place[] }>();
  for (const r of rows) {
    const t = topics.get(r.topic.toLowerCase()) ?? { topic: r.topic, total: 0, correct: 0, pages: [], also: [] };
    topics.set(r.topic.toLowerCase(), t);
    t.total++;
    if (r.correct) t.correct++;
    else {
      add(t.pages, place(r));
      for (const o of others) if (o.question_id === r.id && o.relation === 'agree') add(t.also, place(o));
    }
  }
  // One question says nothing about a topic yet.
  const weak = [...topics.values()].filter((t) => t.total > 1 && t.correct / t.total < WEAK).sort((a, b) => a.correct / a.total - b.correct / b.total || b.total - a.total);

  const clashes = wrong.flatMap((r) => {
    const other = others.find((o) => o.question_id === r.id && o.relation === 'conflict');
    return other ? [{ id: r.id, question: r.question, a: { ...place(r), quote: r.quote }, b: { ...place(other), quote: other.quote } }] : [];
  });
  return { weak: weak.slice(0, 5), clashes: clashes.slice(0, 5) };
}

function add(list: Place[], p: Place) {
  if (list.length < 3 && !list.some((x) => x.source_id === p.source_id && x.page === p.page)) list.push(p);
}

/** Pages that answered three or more different questions in the last month. */
async function oftenAsked(db: Db, userId: string) {
  const { rows } = await db.query(
    `SELECT s.id AS source_id, s.title, cited.page, count(*)::int AS times, (array_agg(cited.question ORDER BY cited.at DESC))[1:3] AS questions,
       EXISTS (SELECT 1 FROM questions n JOIN quiz_items i ON i.question_id = n.id JOIN chunks c ON c.id = n.chunk_id
               WHERE n.source_id = s.id AND c.page IS NOT DISTINCT FROM cited.page AND i.correct IS NOT NULL) AS quizzed
     FROM (
       SELECT x->>'source_id' AS source_id, (x->>'page')::int AS page, min(e.question) AS question, max(e.created_at) AS at
       FROM exchanges e JOIN conversations c ON c.id = e.conversation_id, jsonb_array_elements(e.citations) x
       WHERE c.user_id = $1 AND e.created_at > now() - interval '30 days' GROUP BY 1, 2, lower(e.question)
     ) cited JOIN sources s ON s.id::text = cited.source_id AND s.user_id = $1
     WHERE s.id NOT IN (SELECT source_id FROM syllabuses WHERE user_id = $1)
     GROUP BY s.id, cited.page HAVING count(*) >= 3 ORDER BY count(*) DESC, max(cited.at) DESC LIMIT 5`,
    [userId],
  );
  return rows;
}

/** Questions the library had no answer to, unless a later try did find one. */
async function unanswered(db: Db, userId: string) {
  const { rows } = await db.query(
    `SELECT id, conversation_id, question FROM (
       SELECT DISTINCT ON (lower(e.question)) e.id, e.conversation_id, e.question, e.found, e.dismissed, e.created_at
       FROM exchanges e JOIN conversations c ON c.id = e.conversation_id WHERE c.user_id = $1 ORDER BY lower(e.question), e.created_at DESC
     ) newest WHERE NOT found AND NOT dismissed ORDER BY created_at DESC LIMIT 6`,
    [userId],
  );
  return rows;
}

async function syllabusGaps(db: Db, userId: string) {
  const { rows } = await db.query(
    `SELECT y.id, s.title, count(*)::int AS total,
       (count(*) FILTER (WHERE t.state = 'missing' OR (t.state = 'mentioned' AND t.source_id IS NOT NULL)))::int AS gaps,
       (array_agg(t.name ORDER BY t.state = 'mentioned', t.position) FILTER (WHERE t.state = 'missing' OR (t.state = 'mentioned' AND t.source_id IS NOT NULL)))[1:6] AS names
     FROM syllabuses y JOIN sources s ON s.id = y.source_id JOIN syllabus_topics t ON t.syllabus_id = y.id
     WHERE y.user_id = $1 GROUP BY y.id, s.id HAVING count(*) FILTER (WHERE t.state = 'missing' OR (t.state = 'mentioned' AND t.source_id IS NOT NULL)) > 0
     ORDER BY y.created_at DESC LIMIT 3`,
    [userId],
  );
  return rows;
}

/** Files added at least a week ago that were not opened, asked about or quizzed for two weeks. */
async function forgotten(db: Db, userId: string) {
  const { rows } = await db.query(
    `SELECT s.id, s.title, s.last_opened_at FROM sources s
     WHERE s.user_id = $1 AND s.status = 'ready' AND s.added_at < now() - interval '7 days'
       AND coalesce(s.last_opened_at, '-infinity') < now() - interval '14 days'
       AND s.id NOT IN (SELECT source_id FROM syllabuses WHERE user_id = $1)
       AND NOT EXISTS (SELECT 1 FROM questions n JOIN quiz_items i ON i.question_id = n.id WHERE n.source_id = s.id AND i.answered_at > now() - interval '14 days')
       AND NOT EXISTS (SELECT 1 FROM exchanges e JOIN conversations c ON c.id = e.conversation_id
                       WHERE c.user_id = $1 AND e.created_at > now() - interval '14 days' AND e.citations @> jsonb_build_array(jsonb_build_object('source_id', s.id::text)))
     ORDER BY s.last_opened_at NULLS FIRST, s.added_at LIMIT 5`,
    [userId],
  );
  return rows;
}
