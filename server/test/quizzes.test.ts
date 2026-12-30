import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { Llm, Prompt } from '../src/llm.ts';
import { readDraft, worthAsking } from '../src/questions.ts';
import { places } from '../src/quizzes.ts';
import { makePdf, pdfForm, startApp } from './helpers.ts';

// A stand-in for the AI model that asks about the sentence it gets, and marks its own answer as right.
let written = 0;
let bad = (_sentence: string) => false;
let same = (_pair: string) => false;
const llm: Llm = {
  async write({ system, user }: Prompt) {
    if (system.startsWith('List the main topics')) return '1. Storage\n2. Voting';
    if (system.startsWith('Which topic')) return /quorum/i.test(user) ? 'Voting' : 'Storage';
    if (system.startsWith('Two questions')) return same(user) ? 'yes' : 'no';
    if (system.startsWith('A teacher marks')) return user.includes('Answer: right') ? 'yes' : 'no';
    if (system.startsWith('Answer a multiple-choice')) return bad(user) ? 'X' : /([A-D])\. right/.exec(user)![1];
    written++;
    const sentence = /Sentence: (.+)$/.exec(user)![1];
    return `Question: What about "${sentence}"?\nRight: right ${written}\nWrong: false one\nWrong: false two\nWrong: false three`;
  },
  async fill() { throw new Error('not used'); },
};

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp({ llm }); });
after(() => app.stop());
beforeEach(() => { written = 0; bad = () => false; same = () => false; });

type Visitor = Awaited<ReturnType<typeof app.user>>;
interface Shown { id: string; question: string; options: string[]; topic: string; answer?: number; picked?: number; correct?: boolean; quote?: string; page?: number; title?: string }

async function make(v: Visitor, body: object) {
  const res = await v.call('POST', '/quizzes', { mode: 'choice', count: 10, ...body });
  const last = JSON.parse(res.text.trim().split('\n').at(-1)!);
  const items: Shown[] = last.quiz_id ? (await v.call('GET', `/quizzes/${last.quiz_id}`)).json.items : [];
  return { status: res.status, last, id: last.quiz_id as string, items };
}
const rightPlace = (i: Shown) => i.options.findIndex((o) => o.startsWith('right'));
const answer = (v: Visitor, quiz: string, i: Shown, right: boolean) =>
  v.call('POST', `/quizzes/${quiz}/answers`, { question_id: i.id, picked: right ? rightPlace(i) : (rightPlace(i) + 1) % 4 });
const pages = ['Caching keeps copies of data nearby.', 'A quorum is a majority of all replicas.', 'Backups protect data from human mistakes.'];
async function withBook(email: string) {
  const v = await app.user(email);
  const id = (await v.call('POST', '/sources/files', pdfForm('Systems.pdf', makePdf(pages)))).json.source.id as string;
  await app.indexer.idle();
  return { v, id };
}

test('makes a quiz, hides the answers until they are given, and keeps the score', async () => {
  const { v, id } = await withBook('quiz@example.com');
  const quiz = await make(v, { source_ids: [id] });
  assert.equal(quiz.items.length, 3);
  for (const i of quiz.items) assert.deepEqual(Object.keys(i).sort(), ['id', 'options', 'question', 'topic']);

  const first = (await answer(v, quiz.id, quiz.items[0], true)).json.item as Shown;
  assert.equal(first.correct, true);
  assert.equal(first.answer, rightPlace(quiz.items[0]));
  assert.equal(first.quote, pages[first.page! - 1]);
  assert.equal(first.title, 'Systems');
  const second = (await answer(v, quiz.id, quiz.items[1], false)).json.item as Shown;
  assert.equal(second.correct, false);
  assert.equal(second.picked, (rightPlace(quiz.items[1]) + 1) % 4);
  // The first answer counts
  assert.equal((await answer(v, quiz.id, quiz.items[1], true)).json.item.correct, false);

  const [listed] = (await v.call('GET', '/quizzes')).json.quizzes;
  assert.deepEqual([listed.title, listed.total, listed.answered, listed.correct], ['Systems', 3, 2, 1]);
});

test('missed questions come back, known ones wait longer each time', async () => {
  const { v, id } = await withBook('review@example.com');
  const quiz = await make(v, { source_ids: [id] });
  for (const [n, i] of quiz.items.entries()) await answer(v, quiz.id, i, n > 0);
  const due = async () => (await v.call('GET', '/quizzes')).json.due;
  assert.equal(await due(), 1);

  const review = await make(v, { review: true });
  assert.deepEqual(review.items.map((i) => i.id), [quiz.items[0].id]);
  await answer(v, review.id, review.items[0], true);
  assert.equal(await due(), 0);
  assert.equal((await make(v, { review: true })).last.error, 'Nothing to review right now.');

  const wait = async () => {
    const { rows } = await app.db.query<{ days: number }>('SELECT round(extract(epoch FROM due_at - now()) / 86400)::int AS days FROM questions WHERE id = $1', [quiz.items[1].id]);
    return rows[0].days;
  };
  assert.equal(await wait(), 1);
  // Right again before it was due changes nothing
  const early = await make(v, { source_ids: [id] });
  await answer(v, early.id, early.items.find((i) => i.id === quiz.items[1].id)!, true);
  assert.equal(await wait(), 1);
  await app.db.query("UPDATE questions SET due_at = now() - interval '1 minute' WHERE id = $1", [quiz.items[1].id]);
  const later = await make(v, { review: true });
  await answer(v, later.id, later.items[0], true);
  assert.equal(await wait(), 3);
});

test('shows weak topics by the newest answers, and quizzes one topic', async () => {
  const { v, id } = await withBook('topics@example.com');
  const quiz = await make(v, { source_ids: [id] });
  for (const i of quiz.items) await answer(v, quiz.id, i, i.topic === 'Storage');
  const topics = async () => (await v.call('GET', '/quizzes')).json.topics;
  assert.deepEqual(await topics(), [{ topic: 'Voting', total: 1, correct: 0 }, { topic: 'Storage', total: 2, correct: 2 }]);
  const practice = await make(v, { topic: 'voting' });
  assert.deepEqual(practice.items.map((i) => i.topic), ['Voting']);
  await answer(v, practice.id, practice.items[0], true);
  assert.equal((await topics()).find((t: { topic: string }) => t.topic === 'Voting').correct, 1);
});

test('flashcards show the answer and let people judge themselves', async () => {
  const { v, id } = await withBook('cards@example.com');
  const deck = await make(v, { source_ids: [id], mode: 'cards', count: 2 });
  assert.equal(deck.items.length, 2);
  assert.match(deck.items[0].options[deck.items[0].answer!], /^right/);
  const done = await v.call('POST', `/quizzes/${deck.id}/answers`, { question_id: deck.items[0].id, knew: false });
  assert.equal(done.json.item.correct, false);
  assert.equal((await v.call('GET', '/quizzes')).json.due, 1);
  assert.equal((await v.call('POST', `/quizzes/${deck.id}/answers`, { question_id: deck.items[1].id, picked: 0 })).status, 400);
});

test('the right answer is in every place equally often, and never three times in a row', () => {
  for (const count of [1, 2, 3, 4, 5, 10, 30, 50]) for (let round = 0; round < 40; round++) {
    const all = places(count);
    const times = [0, 1, 2, 3].map((p) => all.filter((x) => x === p).length);
    assert.equal(all.length, count);
    assert.ok(Math.max(...times) - Math.min(...times) <= 1, String(all));
    assert.ok(!all.some((p, i) => p === all[i - 1] && p === all[i - 2]), String(all));
  }
  assert.ok(new Set(Array.from({ length: 40 }, () => places(1)[0])).size > 1); // still by chance
});

test('the places are used in a real quiz', async () => {
  const v = await app.user('places@example.com');
  const animals = ['Cats', 'Dogs', 'Birds', 'Fish', 'Horses', 'Snakes', 'Frogs', 'Bears'];
  const id = (await v.call('POST', '/sources/notes', { title: 'Zoo', body: animals.map((a, i) => `${a} live in a very special part number ${i} of the zoo.`).join(' ') })).json.source.id;
  await app.indexer.idle();
  const quiz = await make(v, { source_ids: [id], count: 8 });
  assert.equal(quiz.items.length, 8);
  assert.deepEqual([0, 1, 2, 3].map((p) => quiz.items.filter((i) => rightPlace(i) === p).length), [2, 2, 2, 2]);
});

test('the same fact is asked only once, even when two files say it', async () => {
  const v = await app.user('repeats@example.com');
  const note = async (title: string, body: string) => (await v.call('POST', '/sources/notes', { title, body })).json.source.id as string;
  const a = await note('A', 'Replicas hold copies of the same data.');
  const b = await note('B', 'Replicas hold copies of the same data everywhere.');
  await app.indexer.idle();
  same = (pair) => /everywhere/.test(pair);
  assert.equal((await make(v, { source_ids: [a, b] })).items.length, 1);

  // Made one file at a time, both questions stay, but they never meet in one quiz.
  const w = await app.user('repeats-apart@example.com');
  const ids = [];
  for (const [title, body] of [['A', 'Replicas hold copies of the same data.'], ['B', 'Replicas hold copies of the same data everywhere.']]) {
    ids.push((await w.call('POST', '/sources/notes', { title, body })).json.source.id as string);
  }
  await app.indexer.idle();
  const one = await make(w, { source_ids: [ids[0]] });
  assert.equal(one.items.length, 1);
  assert.equal((await make(w, { source_ids: [ids[1]] })).items.length, 1);
  assert.equal((await make(w, { source_ids: ids })).items.length, 1);
  await answer(w, one.id, one.items[0], false);
  assert.deepEqual((await make(w, { source_ids: ids })).items.map((i) => i.id), [one.items[0].id]);
});

test('questions from before the check are compared too', async () => {
  const { v, id } = await withBook('old-questions@example.com');
  await make(v, { source_ids: [id] });
  await app.db.query('UPDATE questions SET meaning = NULL, fact = NULL WHERE source_id = $1', [id]);
  await app.db.query(`UPDATE questions SET question = 'What about the same thing?', options = '["right 1", "b", "c", "d"]' WHERE source_id = $1`, [id]);
  same = () => true;
  assert.equal((await make(v, { source_ids: [id] })).items.length, 1);
});

test('a timed quiz gives nothing away until it is over', async () => {
  const { v, id } = await withBook('timed@example.com');
  const quiz = await make(v, { source_ids: [id], minutes: 10 });
  const get = async () => (await v.call('GET', `/quizzes/${quiz.id}`)).json;
  let now = await get();
  assert.deepEqual([now.items, now.quiz.total, now.quiz.seconds, now.quiz.passed], [[], 3, 600, null]);

  await v.call('POST', `/quizzes/${quiz.id}/start`);
  now = await get();
  assert.equal(now.items.length, 3);
  assert.ok(now.quiz.passed < 5);
  const reply = (await answer(v, quiz.id, now.items[0], true)).json.item;
  assert.deepEqual(Object.keys(reply).sort(), ['id', 'options', 'picked', 'question', 'topic']);
  assert.ok(!(await get()).items.some((i: Shown) => 'answer' in i || 'correct' in i));
  // The other pages don't give it away either
  const overview = (await v.call('GET', '/quizzes')).json;
  assert.deepEqual([overview.quizzes[0].correct, overview.topics], [0, []]);
  assert.equal((await v.call('GET', '/insights')).json.week.answered, 0);

  await answer(v, quiz.id, now.items[1], false);
  await answer(v, quiz.id, now.items[2], true);
  const end = await get();
  assert.equal(end.quiz.exam, false);
  assert.deepEqual(end.items.map((i: Shown) => i.correct), [true, false, true]);
});

test('a quiz about many files leaves out the syllabus', async () => {
  const { v, id } = await withBook('no-syllabus@example.com');
  const syllabus = (await v.call('POST', '/sources/notes', { title: 'Syllabus', body: 'Replicas hold copies of the same data in this course.' })).json.source.id;
  await app.indexer.idle();
  await app.db.query('INSERT INTO syllabuses (user_id, source_id) SELECT user_id, id FROM sources WHERE id = $1', [syllabus]);
  const quiz = await make(v, { source_ids: [id, syllabus] });
  assert.equal(quiz.items.length, 3);
  const { rows } = await app.db.query('SELECT 1 FROM questions WHERE source_id = $1', [syllabus]);
  assert.equal(rows.length, 0);
});

test('the clock of a timed quiz runs on the server', async () => {
  const { v, id } = await withBook('clock@example.com');
  const quiz = await make(v, { source_ids: [id], minutes: 1 });
  const hidden = await app.db.query<{ id: string }>('SELECT question_id AS id FROM quiz_items WHERE quiz_id = $1', [quiz.id]);
  assert.equal((await v.call('POST', `/quizzes/${quiz.id}/answers`, { question_id: hidden.rows[0].id, picked: 0 })).status, 409);
  await v.call('POST', `/quizzes/${quiz.id}/start`);
  const { items } = (await v.call('GET', `/quizzes/${quiz.id}`)).json;
  await answer(v, quiz.id, items[0], true);
  await app.db.query("UPDATE quizzes SET started_at = now() - interval '2 minutes' WHERE id = $1", [quiz.id]);
  await v.call('POST', `/quizzes/${quiz.id}/start`); // starting again doesn't give more time
  assert.equal((await answer(v, quiz.id, items[1], true)).json.error, 'The time is up.');
  const end = (await v.call('GET', `/quizzes/${quiz.id}`)).json;
  assert.deepEqual(end.items.map((i: Shown) => i.correct), [true, null, null]);
  assert.equal(typeof end.items[1].answer, 'number');
  assert.equal(end.quiz.passed, 60);
  assert.equal((await v.call('GET', '/quizzes')).json.quizzes[0].finished, true);

  const early = await make(v, { source_ids: [id], minutes: 5 });
  await v.call('POST', `/quizzes/${early.id}/start`);
  await v.call('POST', `/quizzes/${early.id}/finish`);
  assert.equal((await v.call('GET', `/quizzes/${early.id}`)).json.quiz.exam, false);
  assert.equal((await make(v, { source_ids: [id], minutes: 5, mode: 'cards' })).status, 400);
  assert.equal((await make(v, { source_ids: [id], count: 51 })).status, 400);
});

test('keeps to the chosen pages, reuses waiting questions, and writes no second one about a sentence', async () => {
  const { v, id } = await withBook('pages-quiz@example.com');
  const one = await make(v, { source_ids: [id], first_page: 2, last_page: 2 });
  assert.equal(one.items.length, 1);
  assert.match(one.items[0].question, /quorum/);
  const all = await make(v, { source_ids: [id] });
  assert.equal(all.items.length, 3);
  assert.equal(written, 3);
  await make(v, { source_ids: [id] });
  assert.equal(written, 3);
  assert.equal((await make(v, { source_ids: [id], first_page: 3, last_page: 2 })).status, 400);
});

test('questions that fail the check are left out, and removed ones stay away', async () => {
  const { v, id } = await withBook('checked@example.com');
  bad = (text) => text.includes('Backups');
  const quiz = await make(v, { source_ids: [id] });
  assert.equal(quiz.items.length, 2);
  assert.equal((await v.call('POST', `/quizzes/questions/${quiz.items[0].id}/remove`)).status, 204);
  assert.equal((await make(v, { source_ids: [id] })).items.length, 1);
  assert.equal((await v.call('GET', `/quizzes/${quiz.id}`)).json.items.length, 1);

  const note = (await v.call('POST', '/sources/notes', { title: 'Empty', body: 'Milk, eggs' })).json.source.id;
  await app.indexer.idle();
  assert.match((await make(v, { source_ids: [note] })).last.error, /couldn't make good questions/);
});

test('editing a note removes its old questions', async () => {
  const v = await app.user('edit-quiz@example.com');
  const id = (await v.call('POST', '/sources/notes', { title: 'Note', body: 'Replicas hold copies of the same data.' })).json.source.id;
  await app.indexer.idle();
  assert.equal((await make(v, { source_ids: [id] })).items.length, 1);
  await v.call('PUT', `/sources/${id}`, { title: 'Note', body: 'Shards hold different parts of the data.' });
  await app.indexer.idle();
  const after = await make(v, { source_ids: [id] });
  assert.equal(after.items.length, 1);
  assert.match(after.items[0].question, /Shards/);
  assert.equal((await v.call('GET', '/quizzes')).json.quizzes.length, 1);
});

test("nobody can use another person's files, quizzes or questions", async () => {
  const { v: owner, id } = await withBook('quiz-owner@example.com');
  const quiz = await make(owner, { source_ids: [id] });
  const other = await app.user('quiz-other@example.com');
  assert.equal((await make(other, { source_ids: [id] })).status, 404);
  assert.equal((await make(other, { topic: 'Storage' })).status, 400);
  assert.equal((await other.call('GET', `/quizzes/${quiz.id}`)).status, 404);
  assert.equal((await answer(other, quiz.id, quiz.items[0], true)).status, 404);
  await other.call('POST', `/quizzes/questions/${quiz.items[0].id}/remove`);
  await other.call('DELETE', `/quizzes/${quiz.id}`);
  assert.equal((await owner.call('GET', `/quizzes/${quiz.id}`)).json.items.length, 3);
  assert.deepEqual((await other.call('GET', '/quizzes')).json, { quizzes: [], due: 0, topics: [], available: true });
  assert.equal((await app.visitor().call('GET', '/quizzes')).status, 401);
});

test('works without a model, except for new questions', async () => {
  const none = await startApp();
  try {
    const v = await none.user('a@example.com');
    const id = (await v.call('POST', '/sources/notes', { title: 'Note', body: 'Replicas hold copies of the same data.' })).json.source.id;
    await none.indexer.idle();
    assert.equal((await v.call('GET', '/quizzes')).json.available, false);
    assert.equal((await v.call('POST', '/quizzes', { mode: 'choice', count: 5, source_ids: [id] })).status, 503);
  } finally {
    await none.stop();
  }
});

test('unusable questions are recognised', () => {
  const draft = (question: string, options = ['ten', 'two', 'three', 'four']) =>
    readDraft(`Question: ${question}\nRight: ${options[0]}\n${options.slice(1).map((o) => `Wrong: ${o}`).join('\n')}`, 'q');
  assert.equal(typeof draft('How many are there?'), 'object');
  assert.equal(draft('What does the passage say?'), 'needs the page to make sense');
  assert.equal(draft('How many?', ['two', 'Two', 'three', 'four']), 'same option twice');
  assert.equal(draft('How many?', ['two', 'three', 'four', 'none of the above']), 'all or none of the above');
  assert.equal(draft('Is caching useful?', ['caching', 'b', 'c', 'd']), 'gives the answer away');
  assert.equal(draft('How many?', ['two', 'three', 'four']), 'incomplete');
  assert.equal(draft('Which of the following is a number?'), 'does not work as a flashcard');
  assert.equal(readDraft('SKIP', 'q'), 'not worth asking');
  assert.equal(readDraft('Question: What does a deadlock need?\nRight: hold and wait, no preemption\nWrong: no preemption, wait and hold\nWrong: one thread\nWrong: a full disk', 'q'), 'same list in another order');
});

test('exercises are not turned into questions', () => {
  const bank = 'The mean of a Poisson variable equals its variance. 1. A die is thrown twice. Find the probability that the sum is 7. (5 marks) 2. The mean of a binomial distribution is 4 and its variance is 3. Find n and p.';
  assert.deepEqual(worthAsking(bank).map((c) => c.quote), ['The mean of a Poisson variable equals its variance.']);
});
