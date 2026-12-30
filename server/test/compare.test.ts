import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { findClaims, judge } from '../src/compare.ts';
import type { Llm, Prompt } from '../src/llm.ts';
import { makePdf, pdfForm, startApp } from './helpers.ts';

// A stand-in model: it calls two claims a conflict when only one says "never".
let prompts: Prompt[] = [];
let broken = false;
const isJudging = (p: Prompt) => /^(1|Claim 1): /.test(p.user);
const llm: Llm = {
  async write(prompt, onText) {
    prompts.push(prompt);
    if (broken) throw new Error('model crashed (expected in this test)');
    if (isJudging(prompt)) {
      const [a, b] = prompt.user.split('\n').map((line) => line.includes('never'));
      return a === b ? 'agree\nAnswer: same' : 'conflict\nAnswer: opposite';
    }
    onText?.('They disagree [1][2].');
    return '';
  },
  async fill() { return { searches: [] } as never; },
};

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp({ llm, compare: true }); });
after(() => app.stop());
beforeEach(() => { prompts = []; broken = false; });

type Visitor = Awaited<ReturnType<typeof app.user>>;
const settle = async () => { await app.indexer.idle(); await app.comparer!.idle(); };
const list = async (v: Visitor) => (await v.call('GET', '/comparisons')).json;
const addNote = async (v: Visitor, title: string, body: string) =>
  (await v.call('POST', '/sources/notes', { title, body })).json.source.id as string;

const DO = 'You should shard a database early on.';
const DONT = 'You should never shard a database early on.';

async function twoSources(email: string) {
  const v = await app.user(email);
  await v.call('POST', '/sources/files', pdfForm('Book.pdf', makePdf(['Bread needs flour, water and salt.', DONT])));
  await settle();
  const note = await addNote(v, 'Class', DO);
  await settle();
  return { v, note };
}

test('finds a conflict and points to both places with exact quotes', async () => {
  const { v, note } = await twoSources('conflict@example.com');
  const { comparisons, left } = await list(v);
  assert.equal(left, 0);
  assert.equal(comparisons.length, 1);
  assert.equal(comparisons[0].relation, 'conflict');
  const sides = [comparisons[0].a, comparisons[0].b];
  assert.deepEqual(sides.map((s) => s.quote).sort(), [DONT, DO].sort());
  assert.equal(sides.find((s) => s.type === 'pdf').page, 2);
  assert.equal(sides.find((s) => s.type === 'note').source_id, note);
});

test('a source on its own is not sent to the model', async () => {
  const v = await app.user('single@example.com');
  await addNote(v, 'Alone', DO);
  await settle();
  assert.equal(prompts.length, 0);
  assert.deepEqual((await list(v)).comparisons, []);
  assert.equal((await list(v)).left, 0);
});

test('editing or deleting a source removes what was found from it', async () => {
  const { v, note } = await twoSources('edit@example.com');
  await v.call('PUT', `/sources/${note}`, { title: 'Class', body: DONT });
  await settle();
  assert.deepEqual((await list(v)).comparisons.map((c: { relation: string }) => c.relation), ['agree']);
  await v.call('DELETE', `/sources/${note}`);
  assert.deepEqual((await list(v)).comparisons, []);
});

test("people's sources are never compared with each other's", async () => {
  const a = await app.user('compare-a@example.com');
  const b = await app.user('compare-b@example.com');
  await addNote(a, 'A', DO);
  await addNote(b, 'B', DONT);
  await settle();
  assert.equal(prompts.length, 0);

  const { v: owner } = await twoSources('compare-owner@example.com');
  const [found] = (await list(owner)).comparisons;
  assert.deepEqual((await list(a)).comparisons, []);
  await a.call('POST', `/comparisons/${found.id}/hide`);
  assert.equal((await list(owner)).comparisons.length, 1);
  await owner.call('POST', `/comparisons/${found.id}/hide`);
  assert.equal((await list(owner)).comparisons.length, 0);
});

test('continues after the model fails, without losing anything', async () => {
  const v = await app.user('broken@example.com');
  await addNote(v, 'One', DO);
  await settle();
  broken = true;
  await addNote(v, 'Two', DONT);
  await settle();
  assert.ok((await list(v)).left > 0);
  broken = false;
  app.comparer!.wake();
  await settle();
  assert.equal((await list(v)).left, 0);
  assert.equal((await list(v)).comparisons.length, 1);
});

test('a long book only gets its most related passages read', async () => {
  const v = await app.user('long@example.com');
  await addNote(v, 'Class', DO);
  await settle();
  prompts = [];
  await v.call('POST', '/sources/files', pdfForm('Long.pdf', makePdf([...Array.from({ length: 150 }, (_, i) => `Recipe ${i} needs flour and some water.`), DONT])));
  await settle();
  const { rows: [read] } = await app.db.query<{ count: number }>(`SELECT count(*)::int AS count FROM chunks WHERE claims_step = 'done' AND page IS NOT NULL AND user_id = (SELECT id FROM users WHERE email = 'long@example.com')`);
  assert.equal(read.count, 30);
  assert.ok((await list(v)).comparisons.some((c: { relation: string }) => c.relation === 'conflict'));
});

test('comparing questions get both sides and what was already checked', async () => {
  const { v } = await twoSources('question@example.com');
  prompts = [];
  const res = await v.call('POST', '/conversations', { question: 'Do my sources agree on when to shard a database?' });
  const done = JSON.parse(res.text.trim().split('\n').at(-1)!);
  const asked = prompts.at(-1)!.user;
  assert.ok(asked.includes(DO) && asked.includes(DONT));
  assert.match(asked, /Already checked: \[\d\] and \[\d\] disagree\./);
  assert.deepEqual(new Set(done.exchange.citations.map((c: { title: string }) => c.title)), new Set(['Book', 'Class']));
});

test('claims are exact sentences, with the one before when needed', () => {
  assert.deepEqual(findClaims('Chapter 2. UDP does not check delivery. Video calls use it a lot. Why is that? x = y + 1; if (a) { b(); }'), [
    { quote: 'UDP does not check delivery.', context: null },
    { quote: 'Video calls use it a lot.', context: 'UDP does not check delivery.' },
  ]);
  const lines = findClaims('A cache keeps copies of\npopular data nearby.\n- Keys should have an expiry time.\n\nReplicas can lag behind the primary');
  assert.deepEqual(lines.map((c) => c.quote), [
    'A cache keeps copies of popular data nearby.', '- Keys should have an expiry time.', 'Replicas can lag behind the primary',
  ]);
});

test('a result needs three of four votes', async () => {
  const saying = (...replies: string[]) => ({ write: async () => replies.shift()! }) as unknown as Llm;
  const vote = (...replies: string[]) => judge(saying(...replies), 'a', 'b');
  assert.equal(await vote('unrelated', 'unrelated'), 'unrelated'); // no careful questions needed
  assert.equal(await vote('conflict', 'conflict', 'Answer: opposite', 'Answer: other'), 'conflict');
  assert.equal(await vote('conflict', 'agree', 'Answer: opposite', 'Answer: other'), 'unrelated');
  assert.equal(await vote('agree', 'hmm', 'Answer: same', 'Answer: "same"'), 'agree');
});
