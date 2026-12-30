import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { makePdf, pdfForm, startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

type Visitor = Awaited<ReturnType<typeof app.user>>;
const addPdf = async (v: Visitor) =>
  (await v.call('POST', '/sources/files', pdfForm('book.pdf', makePdf(['One', 'Two'])))).json.source.id as string;
const note = { page: 2, x: 0.25, y: 0.5, color: 'pink', body: 'Ask about this' };

test('add, change, list and delete sticky notes', async () => {
  const v = await app.user('sticky@example.com');
  const url = `/sources/${await addPdf(v)}/stickies`;
  const made = await v.call('POST', url, note);
  assert.equal(made.status, 201);
  const { id, ...rest } = made.json.sticky;
  assert.deepEqual(rest, note);
  await v.call('POST', url, { ...note, page: 1, body: '' });

  const changed = await v.call('PUT', `${url}/${id}`, { x: 1, y: 0, color: 'green', body: '第2章を復習' });
  assert.deepEqual(changed.json.sticky, { id, page: 2, x: 1, y: 0, color: 'green', body: '第2章を復習' });
  assert.deepEqual((await v.call('GET', url)).json.stickies.map((s: { page: number }) => s.page), [1, 2]);

  assert.equal((await v.call('DELETE', `${url}/${id}`)).status, 204);
  assert.equal((await v.call('GET', url)).json.stickies.length, 1);
  assert.equal((await v.call('PUT', `${url}/${id}`, note)).status, 404);
});

test('refuses bad values', async () => {
  const v = await app.user('bad-sticky@example.com');
  const url = `/sources/${await addPdf(v)}/stickies`;
  for (const wrong of [{ page: 0 }, { page: 1.5 }, { x: 1.2 }, { y: -0.1 }, { color: 'url(evil)' }, { body: 'a'.repeat(2001) }]) {
    assert.equal((await v.call('POST', url, { ...note, ...wrong })).status, 400, JSON.stringify(wrong).slice(0, 40));
  }
  const text = await v.call('POST', '/sources/notes', { title: 'Text note', body: 'x' });
  assert.equal((await v.call('POST', `/sources/${text.json.source.id}/stickies`, note)).status, 404); // only PDFs have pages
  assert.equal((await v.call('GET', '/sources/nonsense/stickies')).status, 404);
});

test("nobody can reach another person's sticky notes", async () => {
  const owner = await app.user('sticky-owner@example.com');
  const other = await app.user('sticky-other@example.com');
  const url = `/sources/${await addPdf(owner)}/stickies`;
  const own = `/sources/${await addPdf(other)}/stickies`;
  const { id } = (await owner.call('POST', url, note)).json.sticky;

  assert.equal((await app.visitor().call('GET', url)).status, 401);
  assert.equal((await other.call('GET', url)).status, 404);
  assert.equal((await other.call('POST', url, note)).status, 404);
  assert.equal((await other.call('DELETE', `${url}/${id}`)).status, 404);
  // Not through their own PDF either.
  assert.equal((await other.call('PUT', `${own}/${id}`, { ...note, body: 'hacked' })).status, 404);
  await other.call('DELETE', `${own}/${id}`);
  assert.equal((await owner.call('GET', url)).json.stickies[0].body, note.body);
});

test('deleting the PDF deletes its sticky notes', async () => {
  const v = await app.user('sticky-gone@example.com');
  const source = await addPdf(v);
  await v.call('POST', `/sources/${source}/stickies`, note);
  await v.call('DELETE', `/sources/${source}`);
  const { rows } = await app.db.query('SELECT 1 FROM stickies WHERE source_id = $1', [source]);
  assert.equal(rows.length, 0);
});
