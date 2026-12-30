import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

type Visitor = Awaited<ReturnType<typeof app.user>>;
const one = async (sql: string, params: unknown[]) => (await app.db.query<{ id: string }>(sql, params)).rows[0].id;
const insights = async (v: Visitor) => (await v.call('GET', '/insights')).json;

/** Someone with two notes. Everything else is written straight to the database. */
async function person(email: string) {
  const v = await app.user(email);
  const note = async (title: string, body: string) => {
    const id = (await v.call('POST', '/sources/notes', { title, body })).json.source.id as string;
    await app.indexer.idle();
    return id;
  };
  const book = await note('Book', 'UDP does not promise delivery. Paging removes external fragmentation.');
  const notes = await note('Lecture', 'UDP makes sure every packet arrives.');
  const user = await one('SELECT user_id AS id FROM sources WHERE id = $1', [book]);

  /** Answers are given oldest first. */
  async function quizzed(topic: string, quote: string, answers: { right: boolean; days?: number }[], source = book) {
    const question = await one(
      `INSERT INTO questions (user_id, source_id, chunk_id, question, options, topic, quote)
       SELECT $1, $2, id, 'Q: ' || $4, '["yes", "a", "b", "c"]', $3, $4 FROM chunks WHERE source_id = $2 LIMIT 1 RETURNING id`, [user, source, topic, quote]);
    for (const { right, days = 0 } of answers) {
      const quiz = await one(`INSERT INTO quizzes (user_id, title, mode) VALUES ($1, 'Quiz', 'choice') RETURNING id`, [user]);
      await app.db.query(`INSERT INTO quiz_items (quiz_id, question_id, position, choices, correct, answered_at) VALUES ($1, $2, 0, '[0,1,2,3]', $3, now() - make_interval(days => $4))`, [quiz, question, right, days]);
    }
    return question;
  }
  const claim = (source: string, quote: string) => one(
    `INSERT INTO claims (user_id, source_id, chunk_id, quote, embedding) SELECT user_id, source_id, id, $2, embedding FROM chunks WHERE source_id = $1 LIMIT 1 RETURNING id`, [source, quote]);
  const compare = (a: string, b: string, relation: string) => one('INSERT INTO comparisons (user_id, claim_a, claim_b, relation) VALUES ($1, $2, $3, $4) RETURNING id', [user, a, b, relation]);
  async function asked(question: string, cites: string[], found = true) {
    const chat = await one(`INSERT INTO conversations (user_id, title) VALUES ($1, 'Chat') RETURNING id`, [user]);
    return one('INSERT INTO exchanges (conversation_id, question, answer, found, citations) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id',
      [chat, question, 'An answer', found, JSON.stringify(cites.map((source_id, i) => ({ number: i + 1, source_id, title: 'x', type: 'note', page: null })))]);
  }
  return { v, user, book, notes, quizzed, claim, compare, asked };
}

test('a new account has nothing to show', async () => {
  const v = await app.user('insights-new@example.com');
  assert.deepEqual(await insights(v), {
    week: { answered: 0, correct: 0, answered_before: 0, correct_before: 0, asked: 0, due: 0 },
    weak: [], clashes: [], returning: [], gaps: [], syllabuses: [], untouched: [],
  });
  assert.equal((await app.visitor().call('GET', '/insights')).status, 401);
});

test('compares this week with the one before', async () => {
  const { v, quizzed, asked } = await person('insights-week@example.com');
  await quizzed('Paging', 'one', [{ right: false, days: 9 }, { right: true, days: 1 }]);
  await quizzed('Paging', 'two', [{ right: true, days: 30 }, { right: false, days: 2 }]);
  await asked('What is paging?', []);
  const { week } = await insights(v);
  assert.deepEqual(week, { answered: 2, correct: 1, answered_before: 1, correct_before: 0, asked: 1, due: 0 });
});

test('weak topics name the pages to read again, and other sources that explain it', async () => {
  const p = await person('insights-weak@example.com');
  await p.quizzed('Paging', 'Paging removes external fragmentation.', [{ right: false }]);
  await p.quizzed('Paging', 'other', [{ right: true }]);
  await p.quizzed('Single', 'only one', [{ right: false }]); // too little to call weak
  await p.quizzed('Learned', 'l1', [{ right: false, days: 3 }, { right: true }]);
  await p.quizzed('Learned', 'l2', [{ right: true }]);
  await p.compare(await p.claim(p.book, 'Paging removes external fragmentation.'), await p.claim(p.notes, 'No gaps with paging.'), 'agree');
  const { weak, clashes } = await insights(p.v);
  assert.deepEqual(weak, [{
    topic: 'Paging', total: 2, correct: 1,
    pages: [{ source_id: p.book, title: 'Book', page: null }],
    also: [{ source_id: p.notes, title: 'Lecture', page: null }],
  }]);
  assert.deepEqual(clashes, []);
});

test('finds missed questions that two sources disagree on', async () => {
  const p = await person('insights-clash@example.com');
  const question = await p.quizzed('UDP', 'UDP does not promise delivery.', [{ right: false }]);
  await p.quizzed('Paging', 'Paging removes external fragmentation.', [{ right: false }]);
  // The missed one is on the second side here
  const pair = await p.compare(await p.claim(p.notes, 'UDP makes sure every packet arrives.'), await p.claim(p.book, 'UDP does not promise delivery.'), 'conflict');
  const [clash, ...rest] = (await insights(p.v)).clashes;
  assert.equal(rest.length, 0);
  assert.equal(clash.id, question);
  assert.deepEqual([clash.a.title, clash.a.quote], ['Book', 'UDP does not promise delivery.']);
  assert.deepEqual([clash.b.title, clash.b.quote], ['Lecture', 'UDP makes sure every packet arrives.']);
  await p.v.call('POST', `/comparisons/${pair}/hide`); // "this is wrong" counts here too
  assert.deepEqual((await insights(p.v)).clashes, []);
});

test('notices pages that keep answering questions', async () => {
  const p = await person('insights-often@example.com');
  for (const q of ['What is UDP?', 'what is udp?', 'Is UDP fast?']) await p.asked(q, [p.book]);
  assert.deepEqual((await insights(p.v)).returning, []); // the same question twice is still one
  await p.asked('Who uses UDP?', [p.book, p.notes]);
  const [page, ...rest] = (await insights(p.v)).returning;
  assert.equal(rest.length, 0);
  assert.deepEqual([page.title, page.times, page.quizzed, page.questions.length], ['Book', 3, false, 3]);
  await p.quizzed('UDP', 'x', [{ right: true }]);
  assert.equal((await insights(p.v)).returning[0].quizzed, true);
});

test('lists questions without an answer until they are answered or dismissed', async () => {
  const p = await person('insights-gaps@example.com');
  const other = await app.user('insights-gaps-other@example.com');
  await p.asked('What is Raft?', [], false);
  await p.asked('What is Paxos?', [], false);
  const again = await p.asked('what is paxos?', [], false);
  const names = async () => (await insights(p.v)).gaps.map((g: { question: string }) => g.question);
  assert.deepEqual(await names(), ['what is paxos?', 'What is Raft?']);
  await other.call('POST', `/insights/gaps/${again}/dismiss`);
  assert.equal((await names()).length, 2);
  await p.v.call('POST', `/insights/gaps/${again}/dismiss`);
  assert.deepEqual(await names(), ['What is Raft?']);
  await p.asked('What is Raft?', [p.book]);
  assert.deepEqual(await names(), []);
});

test('shows syllabus gaps and files that were left alone', async () => {
  const p = await person('insights-rest@example.com');
  const syllabus = await one('INSERT INTO syllabuses (user_id, source_id) VALUES ($1, $2) RETURNING id', [p.user, p.notes]);
  for (const [i, [name, state]] of [['UDP', 'covered'], ['Named', 'mentioned'], ['Raft', 'missing']].entries()) {
    await app.db.query('INSERT INTO syllabus_topics (syllabus_id, position, unit, name, state, source_id) VALUES ($1, $2, $3, $4, $5, $6)', [syllabus, i, '', name, state, state === 'missing' ? null : p.book]);
  }
  await app.db.query(`UPDATE sources SET added_at = now() - interval '20 days' WHERE user_id = $1`, [p.user]);
  const first = await insights(p.v);
  assert.deepEqual(first.syllabuses, [{ id: syllabus, title: 'Lecture', total: 3, gaps: 2, names: ['Raft', 'Named'] }]);
  assert.deepEqual(first.untouched.map((s: { title: string }) => s.title), ['Book']); // not the syllabus itself
  await p.asked('What is UDP?', [p.book]);
  assert.deepEqual((await insights(p.v)).untouched, []);
});
