import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { pdfForm, startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

const storedFiles = async () =>
  (await readdir(app.dir, { recursive: true })).filter((f) => f.endsWith('.pdf')).length;

test('create, read, edit and delete a note', async () => {
  const v = await app.user('notes@example.com');
  const made = await v.call('POST', '/sources/notes', { title: 'Caching', body: 'Read-through cache' });
  assert.equal(made.status, 201);
  const url = `/sources/${made.json.source.id}`;

  const edited = await v.call('PUT', url, { title: 'Caching 101', body: 'Write-back cache' });
  assert.equal(edited.json.source.body, 'Write-back cache');
  const opened = await v.call('GET', url);
  assert.equal(opened.json.source.title, 'Caching 101');
  assert.ok(opened.json.source.last_opened_at);

  assert.equal((await v.call('DELETE', url)).status, 204);
  assert.equal((await v.call('GET', url)).status, 404);
});

test('upload a PDF with a Japanese name, get it back, delete it', async () => {
  const v = await app.user('pdf@example.com');
  const before = await storedFiles();
  const content = new Uint8Array([...Buffer.from('%PDF-1.4\n'), 0, 255, 128, 10]);
  const made = await v.call('POST', '/sources/files', pdfForm('設計ノート.pdf', content));
  assert.equal(made.status, 201);
  assert.equal(made.json.source.title, '設計ノート');
  assert.equal(made.json.source.file_size, content.length);
  assert.equal(made.json.source.file_key, undefined);

  const url = new URL(`/api/sources/${made.json.source.id}/file`, app.base);
  const part = await fetch(url, { headers: { cookie: v.cookie(), range: 'bytes=0-4' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-4/${content.length}`);
  assert.equal(await part.text(), '%PDF-');
  assert.equal((await fetch(url, { headers: { cookie: v.cookie(), range: 'bytes=999-' } })).status, 416);

  const res = await fetch(url, { headers: { cookie: v.cookie() } });
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), content);

  assert.equal(await storedFiles(), before + 1);
  await v.call('DELETE', `/sources/${made.json.source.id}`);
  assert.equal(await storedFiles(), before);
});

test('refuses other kinds of files, and files that are too big', async () => {
  const v = await app.user('bad@example.com');
  assert.equal((await v.call('POST', '/sources/files', pdfForm('fake.pdf', '<script>'))).status, 400);
  assert.equal((await v.call('POST', '/sources/files', new FormData())).status, 400);
  // Repeating one piece keeps this from needing 500 MB of memory.
  const mb = new Blob([new Uint8Array(1024 * 1024)]);
  const form = new FormData();
  form.append('file', new Blob(['%PDF-', ...Array.from({ length: 500 }, () => mb)]), 'big.pdf');
  const refused = await v.call('POST', '/sources/files', form);
  assert.equal(refused.status, 413);
  assert.equal(refused.json.error, 'That file is over 500 MB.');
  // Each of these is small enough, but not both.
  const both = new FormData();
  for (const name of ['a.png', 'b.png']) both.append('file', new Blob(Array.from({ length: 260 }, () => mb)), name);
  const together = await v.call('POST', '/sources/files', both);
  assert.equal(together.status, 413);
  assert.match(together.json.error, /over 500 MB together/);
});

test('one user cannot see, change or delete what another user saved', async () => {
  const owner = await app.user('owner@example.com');
  const other = await app.user('other@example.com');
  const note = (await owner.call('POST', '/sources/notes', { title: 'Private', body: 'secret' })).json.source.id;
  const pdf = (await owner.call('POST', '/sources/files', pdfForm())).json.source.id;

  assert.deepEqual((await other.call('GET', '/sources')).json.sources, []);
  for (const id of [note, pdf]) {
    assert.equal((await other.call('GET', `/sources/${id}`)).status, 404);
    assert.equal((await other.call('GET', `/sources/${id}/file`)).status, 404);
    assert.equal((await other.call('PUT', `/sources/${id}`, { title: 'x', body: 'x' })).status, 404);
    assert.equal((await other.call('DELETE', `/sources/${id}`)).status, 404);
  }
  assert.equal((await owner.call('GET', '/sources')).json.sources.length, 2);
  assert.equal((await owner.call('GET', `/sources/${note}`)).json.source.body, 'secret');
});

test('requires login, and handles ids that are not ids', async () => {
  const v = app.visitor();
  assert.equal((await v.call('GET', '/sources')).status, 401);
  assert.equal((await v.call('POST', '/sources/files', pdfForm())).status, 401);
  const user = await app.user('ids@example.com');
  assert.equal((await user.call('GET', "/sources/1'%20OR%201=1")).status, 404);
});
