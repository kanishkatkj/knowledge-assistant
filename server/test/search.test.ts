import assert from 'node:assert/strict';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { makePdf, pdfForm, startApp, wordEmbedder } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
let brokenModel = false;
let hold: Promise<void> | undefined;
let started = () => {};
let embedded = 0;
const embedder = {
  ...wordEmbedder,
  async passages(texts: string[]) {
    started();
    embedded += texts.length;
    if (brokenModel) throw new Error('model unavailable (expected in this test)');
    const result = await wordEmbedder.passages(texts);
    await hold;
    return result;
  },
};
before(async () => { app = await startApp({ embedder }); });
after(() => app.stop());

type Visitor = Awaited<ReturnType<typeof app.user>>;
const find = async (v: Visitor, query: string) => (await v.call('POST', '/search', { query })).json.results;
const statusOf = async (v: Visitor, id: string) => (await v.call('GET', `/sources/${id}`)).json.source;

test('finds the right page of a PDF', async () => {
  const v = await app.user('pages@example.com');
  const pdf = makePdf(['Photosynthesis turns light into sugar.', '', 'Consistent hashing puts servers on a ring.']);
  const id = (await v.call('POST', '/sources/files', pdfForm('book.pdf', pdf))).json.source.id;
  await app.indexer.idle();
  assert.equal((await statusOf(v, id)).status, 'ready');
  const [top] = await find(v, 'How does consistent hashing work?');
  assert.deepEqual([top.source_id, top.page, top.title, top.type], [id, 3, 'book', 'pdf']);
  assert.match(top.extract, /\u0002hashing\u0003/);
});

test("never returns another user's text", async () => {
  const owner = await app.user('owner@example.com');
  const other = await app.user('other@example.com');
  await owner.call('POST', '/sources/notes', { title: 'Diary', body: 'The zebra password is hidden.' });
  await app.indexer.idle();
  assert.equal((await find(owner, 'zebra')).length, 1);
  assert.deepEqual(await find(other, 'zebra'), []);
  assert.equal((await app.visitor().call('POST', '/search', { query: 'zebra' })).status, 401);
});

test('editing changes what is found, and deleting removes it', async () => {
  const v = await app.user('edit@example.com');
  const id = (await v.call('POST', '/sources/notes', { title: 'Animals', body: 'giraffe' })).json.source.id;
  await app.indexer.idle();
  await v.call('PUT', `/sources/${id}`, { title: 'Animals', body: 'penguin' });
  await app.indexer.idle();
  const results = await find(v, 'penguin giraffe');
  assert.equal(results.length, 1);
  assert.match(results[0].extract, /penguin/);
  assert.doesNotMatch(results[0].extract, /giraffe/);
  await v.call('DELETE', `/sources/${id}`);
  assert.deepEqual(await find(v, 'penguin'), []);
});

test('an edit made during indexing wins over the old text', async () => {
  const v = await app.user('race@example.com');
  let release = () => {};
  hold = new Promise((r) => { release = r; });
  const reached = new Promise<void>((r) => { started = r; });
  const id = (await v.call('POST', '/sources/notes', { title: 'Race', body: 'oldword' })).json.source.id;
  await reached;
  await v.call('PUT', `/sources/${id}`, { title: 'Race', body: 'newword' });
  release();
  hold = undefined;
  await app.indexer.idle();
  const { rows } = await app.db.query('SELECT text FROM chunks WHERE source_id = $1', [id]);
  assert.deepEqual(rows, [{ text: 'newword' }]);
  assert.equal((await statusOf(v, id)).status, 'ready');
});

test('stops reading a long book when it is deleted', async () => {
  const v = await app.user('deleted@example.com');
  let release = () => {};
  hold = new Promise((r) => { release = r; });
  const reached = new Promise<void>((r) => { started = r; });
  const pages = Array.from({ length: 100 }, (_, i) => `Page ${i} is about lighthouses.`);
  const id = (await v.call('POST', '/sources/files', pdfForm('long.pdf', makePdf(pages)))).json.source.id;
  await reached;
  await v.call('DELETE', `/sources/${id}`);
  const before = embedded;
  release();
  hold = undefined;
  await app.indexer.idle();
  assert.ok(embedded - before <= 16, `went on for ${embedded - before} passages`);
});

test('a stored file that cannot be read ends in a clear failure', async () => {
  const v = await app.user('lost-file@example.com');
  let release = () => {};
  hold = new Promise((r) => { release = r; });
  const reached = new Promise<void>((r) => { started = r; });
  await v.call('POST', '/sources/notes', { title: 'First in line', body: 'keeps the indexer busy' });
  await reached;
  const id = (await v.call('POST', '/sources/files', pdfForm('lost.pdf', makePdf(['Some text'])))).json.source.id;
  const userId = (await app.db.query<{ user_id: string }>('SELECT user_id FROM sources WHERE id = $1', [id])).rows[0].user_id;
  const [file] = await readdir(path.join(app.dir, userId));
  await rm(path.join(app.dir, userId, file));
  release();
  hold = undefined;
  await app.indexer.idle();
  const source = await statusOf(v, id);
  assert.equal(source.status, 'failed');
  assert.match(source.problem, /went wrong/); // not "damaged", because trying again may help
});

test('explains why an empty or damaged PDF is not searchable', async () => {
  const v = await app.user('unreadable@example.com');
  const blank = (await v.call('POST', '/sources/files', pdfForm('blank.pdf', makePdf([''])))).json.source.id;
  const broken = (await v.call('POST', '/sources/files', pdfForm('broken.pdf', '%PDF-1.4\nnonsense'))).json.source.id;
  await app.indexer.idle();
  const empty = await statusOf(v, blank);
  assert.equal(empty.status, 'failed');
  assert.match(empty.problem, /No readable text/);
  assert.match((await statusOf(v, broken)).problem, /damaged/);
});

test('gives up after three tries, then works when the user tries again', async () => {
  const v = await app.user('retry@example.com');
  brokenModel = true;
  const id = (await v.call('POST', '/sources/notes', { title: 'Later', body: 'walrus' })).json.source.id;
  await app.indexer.idle();
  assert.equal((await statusOf(v, id)).status, 'failed');
  brokenModel = false;
  const other = await app.user('retry-other@example.com');
  assert.equal((await other.call('POST', `/sources/${id}/retry`)).status, 404);
  assert.equal((await v.call('POST', `/sources/${id}/retry`)).status, 200);
  await app.indexer.idle();
  assert.equal((await find(v, 'walrus')).length, 1);
});

test('copes with odd searches and odd text', async () => {
  const v = await app.user('odd@example.com');
  await v.call('POST', '/sources/notes', { title: 'Zero\u0000byte', body: 'a\u0000b \ud800 <b>bold</b> C++ & R&D' });
  await app.indexer.idle();
  for (const query of ["'", '& | !', 'the', '日本語', "C++ & R&D | (x):*", 'https://a.example/?x=1&y=2']) {
    const res = await v.call('POST', '/search', { query });
    assert.ok(res.status === 200, `${JSON.stringify(query)} gave ${res.status}`);
  }
  assert.equal((await v.call('POST', '/search', { query: '  ' })).status, 400);
  assert.equal((await v.call('POST', '/search', { query: '\u0000' })).status, 400);
});
