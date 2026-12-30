import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.ts';
import { startComparer } from '../src/compare.ts';
import { migrate, openDb } from '../src/db.ts';
import type { Embedder } from '../src/embed.ts';
import { startIndexer } from '../src/indexer.ts';
import type { Llm } from '../src/llm.ts';
import type { Mailer } from '../src/mail.ts';
import { diskStorage, type Storage } from '../src/storage.ts';

/** Stands in for the real model: texts sharing words get similar numbers. */
export const wordEmbedder: Embedder = {
  passages: async (texts) => texts.map(numbersFor),
  query: async (text) => numbersFor(text),
};

function numbersFor(text: string) {
  const numbers = new Array<number>(384).fill(0.001);
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    let hash = 7;
    for (const char of word) hash = (hash * 31 + char.codePointAt(0)!) % 384;
    numbers[hash] += 1;
  }
  return numbers;
}

/** Starts the real app on a free port with an empty in-memory database. */
export async function startApp(options: { authLimit?: number; production?: boolean; webDir?: string; embedder?: Embedder; llm?: Llm; askLimit?: number; compare?: boolean; mailer?: Mailer; appUrl?: string; storageLimit?: number; demo?: boolean; storage?: (real: Storage) => Storage } = {}) {
  const { storage: wrap = (s: Storage) => s, ...appOptions } = options;
  const dir = await mkdtemp(path.join(tmpdir(), 'ka-test-'));
  const db = await openDb();
  await migrate(db);
  const storage = wrap(diskStorage(dir));
  const embedder = options.embedder ?? wordEmbedder;
  const comparer = options.compare && options.llm ? startComparer(db, embedder, options.llm) : undefined;
  const indexer = await startIndexer(db, storage, embedder, 1, comparer?.wake);
  const app = createApp({ db, storage, indexer, authLimit: 1000, ...appOptions, embedder });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  // Node hangs up after 5 quiet seconds, and a busy computer can take longer than that between two requests.
  server.keepAliveTimeout = 60_000;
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
      const json = res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : undefined;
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
    await indexer.stop();
    await comparer?.stop();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
  return { base, indexer, comparer, db, dir, storage, visitor, user, stop };
}

export function pdfForm(name = 'notes.pdf', content: string | Uint8Array<ArrayBuffer> = '%PDF-1.4\ntest') {
  const form = new FormData();
  form.append('file', new Blob([content], { type: 'application/pdf' }), name);
  return form;
}

/** A small but valid PDF with one line of text per page. An empty string gives a page without text. */
export function makePdf(pages: string[]) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  const kids: string[] = [];
  for (const text of pages) {
    const content = text ? `BT /F1 12 Tf 40 200 Td (${text}) Tj ET` : '';
    objects.push(`<</Length ${content.length}>>\nstream\n${content}\nendstream`);
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 300]/Contents ${objects.length} 0 R/Resources<</Font<</F1 3 0 R>>>>>>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<</Type/Pages/Kids[${kids.join(' ')}]/Count ${kids.length}>>`;
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  return `${pdf}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
}
