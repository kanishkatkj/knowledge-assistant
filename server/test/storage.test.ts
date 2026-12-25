import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { migrate, openDb } from '../src/db.ts';
import { s3Storage } from '../src/storage.ts';

test('cloud storage saves, reads and deletes (against a stand-in server)', async () => {
  const files = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const key = req.url!.split('?')[0];
    if (req.method === 'PUT') {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part);
      files.set(key, Buffer.concat(parts));
    } else if (req.method === 'DELETE') {
      files.delete(key);
      res.statusCode = 204;
    }
    res.end(req.method === 'GET' ? files.get(key) : undefined);
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    const storage = s3Storage({
      bucket: 'b', region: 'auto', accessKeyId: 'test', secretAccessKey: 'test',
      endpoint: `http://localhost:${(server.address() as AddressInfo).port}`,
    });
    const data = Buffer.from([37, 80, 68, 70, 0, 255]);
    await storage.put('user/file.pdf', data);
    assert.deepEqual([...files.keys()], ['/b/user/file.pdf']);
    assert.deepEqual(await storage.get('user/file.pdf'), data);
    await storage.delete('user/file.pdf');
    assert.equal(files.size, 0);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('data survives a restart and migrations run only once', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ka-db-'));
  try {
    let db = await openDb(undefined, dir);
    await migrate(db);
    await db.query(`INSERT INTO users (email, password_hash) VALUES ('a@example.com', 'x')`);
    await db.close();
    db = await openDb(undefined, dir);
    await migrate(db);
    assert.equal((await db.query('SELECT * FROM users')).rows.length, 1);
    await db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
