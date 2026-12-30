import assert from 'node:assert/strict';
import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { prepareSamples } from '../src/demo.ts';
import { emptyTrash } from '../src/space.ts';
import { makePdf, pdfForm, startApp } from './helpers.ts';

const SAMPLES = path.join(import.meta.dirname, '../samples');
const MB = 1024 * 1024;
let app: Awaited<ReturnType<typeof startApp>>;
let mails: { to: string; subject: string; text: string }[] = [];
let storageBroken = false;
before(async () => {
  app = await startApp({
    demo: true, storageLimit: 2 * MB, appUrl: 'https://notes.example',
    mailer: { send: async (mail) => { mails.push(mail); } },
    storage: (real) => ({ ...real, delete: async (key) => { if (storageBroken) throw new Error('storage is down'); await real.delete(key); } }),
  });
});
after(() => app.stop());
beforeEach(() => { mails = []; storageBroken = false; });

const files = async () => (await readdir(app.dir, { recursive: true })).filter((f) => f.endsWith('.pdf')).length;
const count = async (table: string) => (await app.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
const settle = () => new Promise((r) => setTimeout(r, 50));
const tokenIn = (text: string) => /https:\/\/notes\.example\/reset#(\S+)/.exec(text)![1];

test('storage has a limit, also for two uploads at the same moment', async () => {
  const v = await app.user('space@example.com');
  const pdf = (mb: number) => { const bytes = new Uint8Array(Math.round(mb * MB)); bytes.set(new TextEncoder().encode('%PDF-1.4')); return pdfForm('big.pdf', bytes); };
  const before = await files();
  const both = await Promise.all([v.call('POST', '/sources/files', pdf(1.2)), v.call('POST', '/sources/files', pdf(1.2))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 413]);
  assert.match(both.find((r) => r.status === 413)!.json.error, /using 2 of 2 MB/);
  assert.equal(await files(), before + 1); // the refused one left nothing behind

  // Notes count too. Making one shorter always works.
  const note = await v.call('POST', '/sources/notes', { title: 'n', body: 'é'.repeat(100_000) });
  assert.equal(note.status, 201);
  const { used, limit } = (await v.call('GET', '/auth/account')).json;
  assert.deepEqual([used, limit], [Math.round(1.2 * MB) + 200_000, 2 * MB]);
  await v.call('POST', '/sources/files', pdf(0.6));
  assert.equal((await v.call('PUT', `/sources/${note.json.source.id}`, { title: 'n', body: 'é'.repeat(190_000) })).status, 413);
  assert.equal((await v.call('PUT', `/sources/${note.json.source.id}`, { title: 'n', body: 'short' })).status, 200);
});

test('deleting an account needs the password and leaves nothing behind', async () => {
  const v = await app.user('leaving@example.com');
  const other = await app.user('staying@example.com');
  const stays = (await other.call('POST', '/sources/files', pdfForm('stays.pdf', makePdf(['Stays'])))).json.source.id;
  const before = await files();
  const source = (await v.call('POST', '/sources/files', pdfForm('mine.pdf', makePdf(['Quorum'])))).json.source.id;
  await v.call('POST', `/sources/${source}/stickies`, { page: 1, x: 0, y: 0, color: 'pink', body: 'mine' });
  await v.call('POST', '/categories', { name: 'Mine' });
  await app.indexer.idle();

  assert.equal((await app.visitor().call('POST', '/auth/delete-account', { password: 'correct horse' })).status, 401);
  assert.equal((await v.call('POST', '/auth/delete-account', { password: 'wrong horse' })).status, 403);
  assert.equal((await v.call('POST', '/auth/delete-account', {})).status, 400);
  assert.equal((await v.call('GET', '/sources')).json.sources.length, 1);

  // The files are removed later when the storage is down at this moment.
  storageBroken = true;
  assert.equal((await v.call('POST', '/auth/delete-account', { password: 'correct horse' })).status, 204);
  assert.equal(await files(), before + 1);
  storageBroken = false;
  await emptyTrash(app.db, app.storage);
  assert.equal(await files(), before);
  assert.equal(await count('old_files'), 0);

  assert.equal((await v.call('GET', '/auth/me')).status, 401);
  assert.equal((await v.call('POST', '/auth/login', { email: 'leaving@example.com', password: 'correct horse' })).status, 401);
  assert.equal((await other.call('GET', `/sources/${stays}/file`)).status, 200);
  // Every table that belongs to a person, found in the database itself so that a new one can't be forgotten.
  const { rows: tables } = await app.db.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.columns WHERE column_name = 'user_id' AND table_schema = 'public'`);
  assert.ok(tables.length > 8);
  for (const { t } of tables) {
    const { rows } = await app.db.query(`SELECT 1 FROM ${t} WHERE user_id NOT IN (SELECT id FROM users)`);
    assert.equal(rows.length, 0, t);
  }
  assert.equal(await count('stickies'), 0);
});

test('a forgotten password can be replaced once, and logs out everyone else', async () => {
  const v = await app.user('forgetful@example.com');
  await app.user('bystander@example.com');
  const at = app.visitor();
  const known = await at.call('POST', '/auth/forgot', { email: ' Forgetful@example.com ' });
  const unknown = await at.call('POST', '/auth/forgot', { email: 'nobody@example.com' });
  assert.deepEqual([known.status, known.json], [202, { ok: true }]);
  assert.deepEqual([unknown.status, unknown.json], [known.status, known.json]);
  await settle();
  assert.deepEqual(mails.map((m) => m.to), ['forgetful@example.com']);
  const token = tokenIn(mails[0].text);
  assert.ok(!JSON.stringify((await app.db.query('SELECT * FROM password_resets')).rows).includes(token));

  // Asking again and again sends three emails at most.
  for (let i = 0; i < 4; i++) await at.call('POST', '/auth/forgot', { email: 'forgetful@example.com' });
  await settle();
  assert.equal(mails.length, 3);

  assert.equal((await at.call('POST', '/auth/reset', { token, password: 'short' })).status, 400);
  assert.equal((await at.call('POST', '/auth/reset', { token: 'made up', password: 'new horse battery' })).status, 400);
  const done = await at.call('POST', '/auth/reset', { token, password: 'new horse battery' });
  assert.equal(done.json.user.email, 'forgetful@example.com');
  assert.equal((await at.call('GET', '/auth/me')).status, 200);
  assert.equal((await v.call('GET', '/auth/me')).status, 401);
  assert.equal((await v.call('POST', '/auth/login', { email: 'forgetful@example.com', password: 'correct horse' })).status, 401);
  assert.equal((await v.call('POST', '/auth/login', { email: 'forgetful@example.com', password: 'new horse battery' })).status, 200);
  assert.equal((await v.call('POST', '/auth/login', { email: 'bystander@example.com', password: 'correct horse' })).status, 200);
  for (const used of mails.map((m) => tokenIn(m.text))) {
    assert.equal((await at.call('POST', '/auth/reset', { token: used, password: 'another password' })).status, 400);
  }
});

test('an old link for a new password no longer works', async () => {
  await app.user('slow@example.com');
  await app.visitor().call('POST', '/auth/forgot', { email: 'slow@example.com' });
  await settle();
  await app.db.query(`UPDATE password_resets SET expires_at = now() - interval '1 minute'`);
  assert.equal((await app.visitor().call('POST', '/auth/reset', { token: tokenIn(mails[0].text), password: 'new horse battery' })).status, 400);
});

test('each demo visitor gets a copy of the samples that is gone afterwards', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'ka-samples-'));
  await cp(SAMPLES, folder, { recursive: true });
  await prepareSamples(app.db, app.storage, folder);
  app.indexer.wake();
  await app.indexer.idle();
  await prepareSamples(app.db, app.storage, folder); // nothing new, so nothing happens
  const [users, stored, passages] = [await count('users'), await files(), await count('chunks')];

  const [one, two] = [app.visitor(), app.visitor()];
  const start = await one.call('POST', '/auth/demo');
  assert.equal(start.status, 201);
  assert.deepEqual([start.json.user.email, start.json.user.demo], ['Demo', true]);
  await two.call('POST', '/auth/demo');
  assert.equal(await files(), stored); // the PDFs are shared
  const library = (await one.call('GET', '/sources')).json.sources as { id: string; title: string; type: string; status: string; category_id: string }[];
  assert.equal(library.length, 7);
  assert.ok(library.every((s) => s.status === 'ready' && s.category_id));
  const paging = library.find((s) => s.title === 'Memory and paging')!;
  const found = (await one.call('POST', '/search', { query: 'translation lookaside buffer' })).json;
  assert.deepEqual([found.results[0].source_id, found.results[0].page], [paging.id, 1]);
  assert.equal((await one.call('GET', `/sources/${paging.id}/stickies`)).json.stickies.length, 2);
  assert.equal((await two.call('GET', `/sources/${paging.id}`)).status, 404);

  // Deleting a shared file in one demo doesn't break the other.
  await one.call('DELETE', `/sources/${paging.id}`);
  const theirs = (await two.call('GET', '/sources')).json.sources.find((s: { title: string }) => s.title === 'Memory and paging');
  assert.equal((await two.call('GET', `/sources/${theirs.id}/file`)).status, 200);
  const own = await two.call('POST', '/sources/files', pdfForm('own.pdf', makePdf(['Own'])));
  assert.equal(own.status, 201);

  assert.equal((await one.call('POST', '/auth/logout')).status, 204); // leaving deletes it
  await app.db.query(`UPDATE users SET demo_until = now() - interval '1 minute' WHERE demo_until IS NOT NULL`);
  const three = app.visitor();
  await three.call('POST', '/auth/demo'); // starting one removes the ones that are over
  assert.equal((await two.call('GET', '/auth/me')).status, 401);
  assert.equal(await count('users'), users + 1);
  assert.equal(await files(), stored);

  // New samples replace the old ones, but a running demo keeps its files.
  await writeFile(path.join(folder, 'Databases', 'New.md'), 'A new sample.');
  await prepareSamples(app.db, app.storage, folder);
  const kept = (await three.call('GET', '/sources')).json.sources.find((s: { type: string }) => s.type === 'pdf');
  assert.equal((await three.call('GET', `/sources/${kept.id}/file`)).status, 200);
  await three.call('POST', '/auth/logout');
  assert.equal(await files(), stored);
  app.indexer.wake();
  await app.indexer.idle();
  assert.equal(await count('chunks'), passages + 1);
  await rm(folder, { recursive: true });
});

test('a demo works even before the samples are read', async () => {
  const early = await startApp({ demo: true });
  await prepareSamples(early.db, early.storage, SAMPLES);
  const v = early.visitor();
  await v.call('POST', '/auth/demo');
  await early.indexer.idle();
  assert.ok((await v.call('GET', '/sources')).json.sources.every((s: { status: string }) => s.status === 'ready'));
  await early.stop();
});

test('sites without a demo or an email service say so', async () => {
  const plain = await startApp();
  const v = plain.visitor();
  assert.deepEqual((await v.call('GET', '/auth/options')).json, { demo: false });
  assert.equal((await v.call('POST', '/auth/demo')).status, 404);
  assert.equal((await v.call('POST', '/auth/forgot', { email: 'a@example.com' })).status, 503);
  await plain.stop();
});

test('sticky notes are found by their words, only by their owner, and after an edit', async () => {
  const v = await app.user('finder@example.com');
  const other = await app.user('snoop@example.com');
  const source = (await v.call('POST', '/sources/files', pdfForm('Networks.pdf', makePdf(['One', 'Two'])))).json.source.id;
  const url = `/sources/${source}/stickies`;
  const { id } = (await v.call('POST', url, { page: 2, x: 0, y: 0, color: 'green', body: 'Revise the handshake before the viva' })).json.sticky;
  await v.call('POST', url, { page: 1, x: 0, y: 0, color: 'pink', body: '' });
  const find = async (who: typeof v, query: string) => (await who.call('POST', '/search', { query })).json.stickies;
  assert.deepEqual(await find(v, 'handshakes'), [{ id, source_id: source, title: 'Networks', page: 2, color: 'green', body: 'Revise the handshake before the viva' }]);
  assert.deepEqual(await find(other, 'handshakes'), []);
  assert.deepEqual(await find(v, 'banana'), []);
  await v.call('PUT', `${url}/${id}`, { x: 0, y: 0, color: 'green', body: 'Bananas' });
  assert.deepEqual((await find(v, 'banana')).map((s: { body: string }) => s.body), ['Bananas']);
  assert.deepEqual(await find(v, 'handshake'), []);
});
