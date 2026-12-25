import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

test('sign up, log out, log in again', async () => {
  const v = app.visitor();
  const signup = await v.call('POST', '/auth/signup', { email: ' Asha@Example.com ', password: 'correct horse' });
  assert.equal(signup.status, 201);
  assert.equal(signup.json.user.email, 'asha@example.com');
  assert.match(signup.headers.get('set-cookie')!, /HttpOnly/);
  assert.equal((await v.call('GET', '/auth/me')).status, 200);

  const oldCookie = v.cookie();
  assert.equal((await v.call('POST', '/auth/logout')).status, 204);
  v.useCookie(oldCookie); // a copied cookie must stop working too
  assert.equal((await v.call('GET', '/auth/me')).status, 401);

  const login = await v.call('POST', '/auth/login', { email: 'asha@example.com', password: 'correct horse' });
  assert.equal(login.status, 200);
  assert.equal(login.json.user.password_hash, undefined);
});

test('wrong password and unknown email give the same answer', async () => {
  await app.user('known@example.com');
  const v = app.visitor();
  const wrong = await v.call('POST', '/auth/login', { email: 'known@example.com', password: 'wrong password' });
  const unknown = await v.call('POST', '/auth/login', { email: 'nobody@example.com', password: 'wrong password' });
  assert.equal(wrong.status, 401);
  assert.deepEqual([unknown.status, unknown.json], [wrong.status, wrong.json]);
});

test('rejects a duplicate email, a bad email and a short password', async () => {
  await app.user('twice@example.com');
  const v = app.visitor();
  assert.equal((await v.call('POST', '/auth/signup', { email: 'TWICE@example.com', password: 'correct horse' })).status, 409);
  assert.equal((await v.call('POST', '/auth/signup', { email: 'nope', password: 'correct horse' })).status, 400);
  assert.equal((await v.call('POST', '/auth/signup', { email: 'a@example.com', password: 'short' })).status, 400);
});

test('stores no readable password or session token', async () => {
  const v = await app.user('secret@example.com');
  const token = v.cookie().split('=')[1];
  const { rows: users } = await app.db.query('SELECT * FROM users');
  const { rows: sessions } = await app.db.query('SELECT * FROM sessions');
  assert.ok(sessions.length > 0);
  assert.ok(!JSON.stringify(users).includes('correct horse'));
  assert.ok(!JSON.stringify(sessions).includes(token));
});

test('an expired session is refused', async () => {
  const v = await app.user('expired@example.com');
  await app.db.query(`UPDATE sessions SET expires_at = now() - interval '1 minute'
    WHERE user_id = (SELECT id FROM users WHERE email = 'expired@example.com')`);
  assert.equal((await v.call('GET', '/auth/me')).status, 401);
});

test('blocks changes sent from another website', async () => {
  const v = await app.user('origin@example.com');
  const res = await v.call('POST', '/sources/notes', { title: 'x', body: '' }, { origin: 'https://evil.example' });
  assert.equal(res.status, 403);
});
