import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.ts';

test('production limits login attempts and uses HTTPS-only cookies', async () => {
  const app = await startApp({ authLimit: 3, production: true });
  try {
    const v = app.visitor();
    const signup = await v.call('POST', '/auth/signup', { email: 'a@example.com', password: 'correct horse' });
    assert.match(signup.headers.get('set-cookie')!, /Secure/);
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push((await v.call('POST', '/auth/login', { email: 'a@example.com', password: 'wrong password' })).status);
    }
    // The signup used one of the three attempts.
    assert.deepEqual(statuses, [401, 401, 429, 429]);
  } finally {
    await app.stop();
  }
});
