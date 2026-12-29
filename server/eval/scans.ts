/**
 * How well are scans read? Turns Git's manual into bad scans, reads them back, and compares.
 * Then asks the search questions again, with the scans in place of the real text.
 *   npm run eval:scans
 */
import { Readable } from 'node:stream';
import { splitPages } from '../src/chunk.ts';
import { toVector } from '../src/embed.ts';
import { readPdf } from '../src/extract.ts';
import { search } from '../src/search.ts';
import type { Storage } from '../src/storage.ts';
import { cached, db, docs, embedder, rightPages, saveCache, user } from './corpus.ts';
import { questions } from './questions.ts';
import { scanPage, scanPdf } from './scan.ts';

const words = (text: string) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const pages = [...docs].flatMap(([name, texts]) => texts.map((text) => ({ name, text })));
const pdf = scanPdf(pages.map((p, i) => scanPage(p.text, [0, 1, -2, 3][i % 4])));
const storage = { read: async (_key: string, r?: { start: number; end: number }) => Readable.from([pdf.subarray(r!.start, r!.end + 1)]) } as Storage;

async function top5() {
  let right = 0;
  for (const [i, q] of questions.entries()) {
    const { rows: [source] } = await db.query<{ id: string }>('SELECT id FROM sources WHERE title = $1', [q.doc]);
    const results = await search(db, embedder, user.id, q.ask);
    if (results.slice(0, 5).some((r) => r.source_id === source.id && rightPages[i].includes(r.page!))) right++;
  }
  return right;
}
const before = await top5();

const started = Date.now();
const read = (await readPdf(storage, 'scan', pdf.length))!;
const seconds = (Date.now() - started) / 1000;

const share = pages.map((p, i) => {
  const left = new Map<string, number>();
  for (const w of words(read.find((r) => r.page === i + 1)?.text ?? '')) left.set(w, (left.get(w) ?? 0) + 1);
  const hits = words(p.text).filter((w) => { const n = left.get(w) ?? 0; left.set(w, n - 1); return n > 0; });
  return hits.length / words(p.text).length;
}).sort((a, b) => a - b);
console.log(`${pages.length} pages read in ${seconds.toFixed(0)}s, ${(seconds / pages.length).toFixed(2)}s each`);
console.log(`words read correctly: ${((share.reduce((a, b) => a + b) / share.length) * 100).toFixed(1)}% (worst page ${(share[0] * 100).toFixed(0)}%)`);

await db.query('DELETE FROM chunks');
let first = 0;
for (const [name, texts] of docs) {
  const own = read.filter((r) => r.page! > first && r.page! <= first + texts.length).map((r) => ({ page: r.page! - first, text: r.text }));
  first += texts.length;
  const chunks = splitPages(own);
  const vectors = await cached(chunks.map((c) => `${name}\n${c.text}`));
  for (const [i, c] of chunks.entries()) {
    await db.query(
      `INSERT INTO chunks (user_id, source_id, position, page, text, embedding)
       SELECT $1, id, $3, $4, $5, $6::vector FROM sources WHERE title = $2`,
      [user.id, name, i, c.page, c.text, toVector(vectors[i])],
    );
  }
}
await saveCache();
console.log(`right page in the top 5: ${before} of ${questions.length} with real text, ${await top5()} with scans`);
process.exit(0);
