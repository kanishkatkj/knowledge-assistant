import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startApp } from './helpers.ts';

test('serves the built web app for page addresses, but not for unknown API routes', async () => {
  const webDir = await mkdtemp(path.join(tmpdir(), 'ka-web-'));
  await writeFile(path.join(webDir, 'index.html'), '<h1>web app</h1>');
  const app = await startApp({ webDir });
  try {
    const page = await fetch(`${app.base}/sources/some-id`);
    assert.equal(await page.text(), '<h1>web app</h1>');
    assert.equal((await fetch(`${app.base}/api/nope`)).status, 404);
  } finally {
    await app.stop();
    await rm(webDir, { recursive: true, force: true });
  }
});
