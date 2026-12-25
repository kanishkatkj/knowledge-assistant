import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { migrate, openDb } from '../src/db.ts';
import { diskStorage } from '../src/storage.ts';

/** Starts the real app on a free port with an empty in-memory database. */
export async function startApp(options: { authLimit?: number; production?: boolean; webDir?: string } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ka-test-'));
  const db = await openDb();
  await migrate(db);
  const app = createApp({ db, storage: diskStorage(dir), authLimit: 1000, ...options });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;

  /** A visitor with their own cookie, like a separate browser. */
  function visitor() {
    let cookie = '';
    async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
      const form = body instanceof FormData;
      const res = await fetch(`${base}/api${url}`, {
        method,
        headers: { cookie, ...(body && !form ? { 'content-type': 'application/json' } : {}), ...headers },
        body: form ? body : body ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const text = await res.text();
      const json = res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined;
      return { status: res.status, headers: res.headers, text, json };
    }
    return { call, cookie: () => cookie, useCookie: (c: string) => { cookie = c; } };
  }

  async function user(email: string) {
    const v = visitor();
    const res = await v.call('POST', '/auth/signup', { email, password: 'correct horse' });
    if (res.status !== 201) throw new Error(`signup failed: ${res.text}`);
    return v;
  }

  async function stop() {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
  return { base, db, dir, visitor, user, stop };
}

export function pdfForm(name = 'notes.pdf', content: string | Uint8Array<ArrayBuffer> = '%PDF-1.4\ntest') {
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'application/pdf' }), name);
  return form;
}
