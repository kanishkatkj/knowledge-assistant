/**
 * Does the app find the agreements and conflicts planted in a library, without inventing others?
 *   npm run eval:compare                 a library used to choose settings
 *   npm run eval:compare -- --revision   the other one used for that
 *   npm run eval:compare -- --check      one that was only written for checking
 *   npm run eval:compare -- --git        Git's manual, which shouldn't contradict itself
 */
import { fileURLToPath } from 'node:url';
import { startComparer } from '../src/compare.ts';
import { migrate, openDb } from '../src/db.ts';
import { localEmbedder } from '../src/embed.ts';
import { localLlm } from '../src/llm.ts';
import { addLibrary } from './add-library.ts';
import { backend, coursework, revision, type Library } from './libraries.ts';

const git = process.argv.includes('--git');
const library = process.argv.includes('--check') ? coursework : process.argv.includes('--revision') ? revision : backend;
const models = fileURLToPath(new URL('../../data/models', import.meta.url));
const llm = localLlm(process.env.LLM_FILE ?? `${models}/Qwen3-4B-Q4_K_M.gguf`);
if (!llm) throw new Error('Download the AI model first. See the README.');

let db: Awaited<ReturnType<typeof openDb>>;
let embedder: ReturnType<typeof localEmbedder>;
if (git) {
  const corpus = await import('./corpus.ts');
  ({ db, embedder } = corpus);
  // A few related pages, where the same ideas come up more than once
  await db.query(`DELETE FROM sources WHERE title NOT IN ('git-reset', 'git-stash', 'git-clean')`);
} else {
  db = await openDb();
  await migrate(db);
  embedder = localEmbedder(models);
  const { rows: [user] } = await db.query<{ id: string }>(`INSERT INTO users (email, password_hash) VALUES ('eval', 'x') RETURNING id`);
  await addLibrary(db, embedder, user.id, library.sources);
}

const started = Date.now();
const comparer = startComparer(db, embedder, llm);
// The manual is long, so this looks at what two minutes give.
const timer = git ? setTimeout(() => void comparer.stop(), 120_000) : undefined;
await comparer.idle();
clearTimeout(timer);
if (git) {
  const { rows: [n] } = await db.query<Record<string, number>>(`SELECT (SELECT count(*)::int FROM chunks WHERE claims_step = 'done') AS read,
    (SELECT count(*)::int FROM chunks WHERE claims_step IN ('read', 'match')) AS unread, (SELECT count(*)::int FROM claims WHERE compared) AS compared`);
  console.log(`read ${n.read} passages, ${n.unread} to go; compared ${n.compared} claims`);
}

const { rows: claims } = await db.query<{ title: string; quote: string }>(
  'SELECT s.title, c.quote FROM claims c JOIN sources s ON s.id = c.source_id ORDER BY s.title, c.created_at');
if (process.argv.includes('--claims')) for (const c of claims) console.log(`${c.title}: ${c.quote}`);
const { rows: found } = await db.query<{ relation: string; ta: string; pa: number | null; qa: string; tb: string; pb: number | null; qb: string; closeness: number }>(
  `SELECT p.relation, sa.title AS ta, ka.page AS pa, a.quote AS qa, sb.title AS tb, kb.page AS pb, b.quote AS qb, 1 - (a.embedding <=> b.embedding) AS closeness
   FROM comparisons p JOIN claims a ON a.id = p.claim_a JOIN sources sa ON sa.id = a.source_id JOIN chunks ka ON ka.id = a.chunk_id
   JOIN claims b ON b.id = p.claim_b JOIN sources sb ON sb.id = b.source_id JOIN chunks kb ON kb.id = b.chunk_id ORDER BY p.relation, p.created_at`);

const hits = new Set<Library['pairs'][number]>();
let wrong = 0;
for (const f of found) {
  const expected = git ? undefined : library.pairs.find((p) => {
    const fits = (t: string, page: number | null, q: string, side: [string, number], word: RegExp) => t === side[0] && (page ?? 1) === side[1] && word.test(q);
    return p.relation === f.relation && (
      (fits(f.ta, f.pa, f.qa, p.a, p.words[0]) && fits(f.tb, f.pb, f.qb, p.b, p.words[1])) ||
      (fits(f.tb, f.pb, f.qb, p.a, p.words[0]) && fits(f.ta, f.pa, f.qa, p.b, p.words[1])));
  });
  if (expected) hits.add(expected);
  else {
    wrong++;
    console.log(`not planted: ${f.relation} (${f.closeness.toFixed(3)})\n   ${f.ta}: ${f.qa}\n   ${f.tb}: ${f.qb}`);
  }
}
if (!git) for (const p of library.pairs) if (!hits.has(p)) console.log(`MISSED ${p.relation}: ${p.a.join(' p.')} and ${p.b.join(' p.')} (${p.words[1]})`);
if (process.argv.includes('--claims') && !git) {
  // How close each planted pair is, to choose MIN_SIMILARITY
  for (const p of library.pairs) {
    const { rows } = await db.query<{ closeness: number; a: string; b: string }>(
      `SELECT 1 - (a.embedding <=> b.embedding) AS closeness, a.quote AS a, b.quote AS b FROM claims a JOIN sources sa ON sa.id = a.source_id, claims b JOIN sources sb ON sb.id = b.source_id
       WHERE sa.title = $1 AND sb.title = $2 AND a.quote ~* $3 AND b.quote ~* $4 ORDER BY 1 DESC LIMIT 1`, [p.a[0], p.b[0], p.words[0].source, p.words[1].source]);
    console.log(p.relation, rows[0] ? `${rows[0].closeness.toFixed(3)} ${rows[0].a} <> ${rows[0].b}` : 'claim missing', p.words[1].source);
  }
}
const count = (relation: string, list: { relation: string }[]) => list.filter((x) => x.relation === relation).length;
console.log(`${claims.length} claims in ${((Date.now() - started) / 1000).toFixed(0)}s; ${found.length} comparisons, ${wrong} not planted`);
if (git) console.log(`conflicts: ${count('conflict', found)}, agreements: ${count('agree', found)}`);
else for (const r of ['conflict', 'agree']) console.log(`${r}: found ${count(r, [...hits])} of ${count(r, library.pairs)} planted`);
process.exit(0);
