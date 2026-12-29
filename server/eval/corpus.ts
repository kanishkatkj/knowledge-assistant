/** Loads Git's manual, installed with Git, as if it were a shelf of PDFs. Nothing is copied into the project. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitPages } from '../src/chunk.ts';
import { migrate, openDb } from '../src/db.ts';
import { localEmbedder, toVector } from '../src/embed.ts';
import { questions } from './questions.ts';

const manual = execFileSync('git', ['--html-path'], { encoding: 'utf8' }).trim();
const PAGE = 2500; // letters, about one book page

/** The manual's text cut into pages at line breaks. */
async function readDoc(name: string) {
  const file = ['.adoc', '.txt'].map((ext) => path.join(manual, name + ext)).find(existsSync);
  if (!file) throw new Error(`${name} is not in ${manual}. This test needs the text version of Git's manual.`);
  const pages = [''];
  for (const line of (await readFile(file, 'utf8')).replaceAll('\r', '').split('\n')) {
    if (pages[pages.length - 1].length + line.length > PAGE) pages.push('');
    pages[pages.length - 1] += `${line}\n`;
  }
  return pages;
}

const flat = (text: string) => text.replace(/\s+/g, ' ').toLowerCase();
const names = [...new Set(questions.map((q) => q.doc))];
export const docs = new Map(await Promise.all(names.map(async (n) => [n, await readDoc(n)] as const)));

/** For each question, the pages that contain its answer. */
export const rightPages = questions.map((q) => {
  const pages = docs.get(q.doc)!.flatMap((text, i) => (flat(text).includes(flat(q.answer)) ? [i + 1] : []));
  if (pages.length === 0) throw new Error(`"${q.answer}" is not in ${q.doc}`);
  return pages;
});

export const db = await openDb();
await migrate(db);
export const embedder = localEmbedder(fileURLToPath(new URL('../../data/models', import.meta.url)));
export const { rows: [user] } = await db.query<{ id: string }>(
  `INSERT INTO users (email, password_hash) VALUES ('eval', 'x') RETURNING id`,
);
// Turning text into numbers is the slow part, so the results are kept between runs.
const cacheFile = fileURLToPath(new URL('../../data/eval-cache.json', import.meta.url));
const cache: Record<string, number[]> = existsSync(cacheFile) ? JSON.parse(await readFile(cacheFile, 'utf8')) : {};
export async function cached(texts: string[]) {
  const keys = texts.map((t) => createHash('sha256').update(t).digest('hex'));
  const missing = texts.filter((_, i) => !cache[keys[i]]);
  const made = await embedder.passages(missing);
  missing.forEach((t, i) => { cache[createHash('sha256').update(t).digest('hex')] = made[i]; });
  return keys.map((k) => cache[k]);
}

let total = 0;
const started = Date.now();
for (const [name, pages] of docs) {
  const { rows: [source] } = await db.query<{ id: string }>(
    `INSERT INTO sources (user_id, type, title, file_key, status) VALUES ($1, 'pdf', $2, 'x', 'ready') RETURNING id`,
    [user.id, name],
  );
  const chunks = splitPages(pages.map((text, i) => ({ page: i + 1, text })));
  const vectors = await cached(chunks.map((c) => `${name}\n${c.text}`));
  for (const [i, c] of chunks.entries()) {
    await db.query(
      'INSERT INTO chunks (user_id, source_id, position, page, text, embedding) VALUES ($1, $2, $3, $4, $5, $6::vector)',
      [user.id, source.id, i, c.page, c.text, toVector(vectors[i])],
    );
  }
  total += chunks.length;
}
export const saveCache = () => writeFile(cacheFile, JSON.stringify(cache));
await saveCache();
const pageCount = [...docs.values()].reduce((n, p) => n + p.length, 0);
console.log(`${docs.size} documents, ${pageCount} pages, ${total} passages, indexed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
