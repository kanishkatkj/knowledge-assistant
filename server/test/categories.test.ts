import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { Llm } from '../src/llm.ts';
import { startApp } from './helpers.ts';

// A stand-in model that knows two subjects.
let broken = false;
let duringSort = async () => {};
const llm: Llm = {
  async write({ system, user }) {
    if (broken) throw new Error('model crashed (expected in this test)');
    await duringSort();
    const subject = /cell|leaf/i.test(user) ? 'Biology' : /matrix|integral/i.test(user) ? 'Maths' : 'none';
    if (system.startsWith('Say what')) return `${subject}: something`;
    if (system.startsWith('Merge')) return '1. **Biology**\n2. "Maths"\n- biology';
    return system.includes(`- ${subject}`) ? `${subject}.` : 'none';
  },
  async fill() { return {} as never; },
};

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp({ llm }); });
after(() => app.stop());
beforeEach(() => { broken = false; duringSort = async () => {}; });

type Visitor = Awaited<ReturnType<typeof app.user>>;
const addNote = async (v: Visitor, title: string) =>
  (await v.call('POST', '/sources/notes', { title, body: `Some words about ${title}` })).json.source.id as string;
const make = async (v: Visitor, name: string) => (await v.call('POST', '/categories', { name })).json.category.id as string;
const move = (v: Visitor, source_ids: string[], category_id: string | null) => v.call('POST', '/categories/move', { source_ids, category_id });

/** The library as { category: titles }, with "-" for files without one. */
async function shelves(v: Visitor) {
  const { categories } = (await v.call('GET', '/categories')).json as { categories: { id: string; name: string }[] };
  const { sources } = (await v.call('GET', '/sources')).json as { sources: { title: string; category_id: string | null }[] };
  const result: Record<string, string[]> = Object.fromEntries(categories.map((c) => [c.name, []]));
  for (const s of sources) (result[categories.find((c) => c.id === s.category_id)?.name ?? '-'] ??= []).push(s.title);
  for (const titles of Object.values(result)) titles.sort();
  return result;
}

test('make, rename, fill, switch and delete categories by hand', async () => {
  const v = await app.user('hand@example.com');
  const [a, b] = [await addNote(v, 'One'), await addNote(v, 'Two')];
  const first = await make(v, 'Sem 5');
  const second = await make(v, 'Exams');
  assert.equal((await v.call('POST', '/categories', { name: 'sem 5' })).status, 409);
  assert.equal((await v.call('POST', '/categories', { name: '  ' })).status, 400);

  await move(v, [a, b], first);
  await move(v, [b], second);
  assert.deepEqual(await shelves(v), { 'Sem 5': ['One'], Exams: ['Two'] });
  assert.equal((await v.call('PUT', `/categories/${first}`, { name: 'exams' })).status, 409);
  assert.equal((await v.call('PUT', `/categories/${first}`, { name: 'SEM 5' })).status, 200); // only the capitals change
  await move(v, [a], null);
  assert.equal((await v.call('DELETE', `/categories/${second}`)).status, 204);
  assert.deepEqual(await shelves(v), { 'SEM 5': [], '-': ['One', 'Two'] });
});

test('sorts by subject, and goes back to the old arrangement', async () => {
  const v = await app.user('sort@example.com');
  const cell = await addNote(v, 'The cell');
  const matrix = await addNote(v, 'Matrix rules');
  await addNote(v, 'Shopping');
  const mine = await make(v, 'Mine');
  await make(v, 'Empty one');
  await move(v, [cell, matrix], mine);
  const old = await shelves(v);

  const res = await v.call('POST', '/categories/organise', { by: 'subject' });
  const events = res.text.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(events.at(-2), { type: 'progress', done: 6, total: 6 });
  assert.equal(events.at(-1).type, 'done');
  assert.deepEqual(await shelves(v), { Biology: ['The cell'], Maths: ['Matrix rules'], '-': ['Shopping'] });
  assert.equal((await v.call('GET', '/categories')).json.can_go_back, true);

  // Changes made afterwards, and even sorting again, don't lose the way back.
  await move(v, [matrix], null);
  await v.call('POST', '/categories/organise', { by: 'subject' });
  await v.call('POST', '/categories/go-back');
  assert.deepEqual(await shelves(v), old);
  assert.equal((await v.call('GET', '/categories')).json.can_go_back, false);
});

test('keeping the result removes the way back', async () => {
  const v = await app.user('keep@example.com');
  await addNote(v, 'Leaf');
  await v.call('POST', '/categories/organise', { by: 'subject' });
  await v.call('POST', '/categories/keep');
  assert.equal((await v.call('GET', '/categories')).json.can_go_back, false);
  await v.call('POST', '/categories/go-back');
  assert.deepEqual(await shelves(v), { Biology: ['Leaf'] });
});

test('sorts only the files without a category into the ones that exist', async () => {
  const v = await app.user('rest@example.com');
  const cell = await addNote(v, 'The cell');
  assert.equal((await v.call('POST', '/categories/organise', { by: 'rest' })).status, 400); // no categories yet
  const maths = await make(v, 'Maths');
  await move(v, [cell], maths); // on purpose, and it must stay there
  await addNote(v, 'Integral table');
  await addNote(v, 'Leaf');
  await v.call('POST', '/categories/organise', { by: 'rest' });
  assert.deepEqual(await shelves(v), { Maths: ['Integral table', 'The cell'], '-': ['Leaf'] });
});

test('a failure or a file deleted halfway does no harm', async () => {
  const v = await app.user('fail@example.com');
  const cell = await addNote(v, 'The cell');
  await addNote(v, 'Leaf');
  await move(v, [cell], await make(v, 'Mine'));
  const old = await shelves(v);
  broken = true;
  const res = await v.call('POST', '/categories/organise', { by: 'subject' });
  assert.match(res.text, /nothing was changed/);
  assert.deepEqual(await shelves(v), old);
  assert.equal((await v.call('GET', '/categories')).json.can_go_back, false);

  broken = false;
  duringSort = async () => { await v.call('DELETE', `/sources/${cell}`); };
  await v.call('POST', '/categories/organise', { by: 'subject' });
  assert.deepEqual(await shelves(v), { Biology: ['Leaf'] });
  await v.call('POST', '/categories/go-back');
  assert.deepEqual(await shelves(v), { Mine: [], '-': ['Leaf'] });
});

test("one person cannot touch another person's categories", async () => {
  const owner = await app.user('cat-owner@example.com');
  const other = await app.user('cat-other@example.com');
  const file = await addNote(owner, 'Private');
  const category = await make(owner, 'Secret');
  await move(owner, [file], category);
  const own = await addNote(other, 'Own');

  assert.deepEqual((await other.call('GET', '/categories')).json.categories, []);
  assert.equal((await other.call('PUT', `/categories/${category}`, { name: 'x' })).status, 404);
  assert.equal((await move(other, [own], category)).status, 404);
  await move(other, [file], null);
  await other.call('DELETE', `/categories/${category}`);
  await other.call('POST', '/categories/organise', { by: 'kind' });
  await other.call('POST', '/categories/go-back');
  assert.deepEqual(await shelves(owner), { Secret: ['Private'] });
});
