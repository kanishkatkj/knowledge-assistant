/**
 * Are comparing questions answered better from claims than by a plain search? This is the main
 * promise of the app, so both ways get the same model and the same questions.
 *   npm run eval:synthesis              the library used to choose settings
 *   npm run eval:synthesis -- --check   the one only used for checking
 *
 * A complete answer states the fact from each source, links to both sources, and is right about
 * whether they agree.
 */
import { fileURLToPath } from 'node:url';
import { answerQuestion } from '../src/answer.ts';
import { startComparer } from '../src/compare.ts';
import { localLlm } from '../src/llm.ts';
import { addLibrary } from './add-library.ts';
import { db, embedder, user } from './corpus.ts';
import { backend, coursework, revision } from './libraries.ts';

const library = process.argv.includes('--check') ? coursework : process.argv.includes('--revision') ? revision : backend;
const llm = localLlm(process.env.LLM_FILE ?? fileURLToPath(new URL('../../data/models/Qwen3-4B-Q4_K_M.gguf', import.meta.url)));
if (!llm) throw new Error('Download the AI model first. See the README.');

// Git's manual stays in the library as clutter, but isn't read for claims, to save time.
await db.query(`UPDATE chunks SET claims_step = 'done'`);
await addLibrary(db, embedder, user.id, library.sources);
const comparer = startComparer(db, embedder, llm);
await comparer.idle();

const saysConflict = (text: string) => {
  const t = text.toLowerCase();
  if (/(do not|don't|not) (fully |entirely |completely )?agree|disagree|conflict|contradict|opposite|opposing|differ\b/.test(t)) return !/(do not|don't|no) (disagree|conflict|contradict)/.test(t);
  return false;
};
const table: Record<string, Record<string, number>> = {};
for (const q of library.questions) {
  for (const way of ['plain search', 'claims'] as const) {
    const a = await answerQuestion({ db, embedder, llm, userId: user.id, report: () => {} }, q.ask, [], { compare: way === 'claims' });
    const facts = q.needs.every(([, fact]) => fact.test(a.answer));
    const links = q.needs.every(([title]) => a.citations.some((c) => c.title === title));
    const verdict = a.found && saysConflict(a.answer) === (q.relation === 'conflict');
    const row = (table[way] ??= { 'both facts': 0, 'links to both': 0, 'right verdict': 0, 'all three': 0, of: library.questions.length });
    if (facts) row['both facts']++;
    if (links) row['links to both']++;
    if (verdict) row['right verdict']++;
    if (facts && links && verdict) row['all three']++;
    if (process.argv.includes('--show')) console.log(`\n[${way}] ${q.ask} (${q.relation}) facts ${facts} links ${links} verdict ${verdict}\n${a.answer}`);
  }
}
console.table(table);
process.exit(0);
