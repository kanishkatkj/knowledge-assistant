/**
 * Measures the answers with the real model (needs a graphics card to finish in minutes).
 *   npm run eval:answers             do answers cite the right page, and admit what isn't there?
 *   npm run eval:answers -- --show         also prints every answer
 *   npm run eval:answers -- --other-half   uses the other 25 questions
 */
import { fileURLToPath } from 'node:url';
import { answerQuestion } from '../src/answer.ts';
import { localLlm } from '../src/llm.ts';
import { db, embedder, rightPages, user } from './corpus.ts';
import { questions } from './questions.ts';

const llm = localLlm(process.env.LLM_FILE ?? fileURLToPath(new URL('../../data/models/Qwen3-4B-Q4_K_M.gguf', import.meta.url)));
if (!llm) throw new Error('Download the AI model first. See the README.');
// Change the instructions while looking at one half, then check with the other.
const half = process.argv.includes('--other-half') ? 1 : 0;
const verbose = process.argv.includes('--show');

// Nothing in Git's manual answers these.
const unanswerable = [
  'What is the capital of Japan?', 'How do I bake sourdough bread?', 'What is photosynthesis?', 'How does TCP congestion control work?',
  'What is the difference between SQL joins?', 'How do I center a div in CSS?', 'Who won the 2022 World Cup?', 'How does React useEffect cleanup work?',
  'What is the CAP theorem?', 'How do I set up a Kubernetes cluster?', 'What is the time complexity of quicksort?', 'How do vaccines work?',
  'What does the Python GIL do?', 'How do I create a pull request on GitHub with labels?', 'What is the price of GitHub Enterprise?',
];
const picked = questions.map((q, i) => ({ q, i })).filter(({ i }) => i % 2 === half);
const ask = (question: string) => answerQuestion({ db, embedder, llm, userId: user.id, report: () => {} }, question, []);
const count = { answered: 0, 'cites something': 0, 'cites the right page': 0, 'admits it is not there': 0 };
const started = Date.now();
for (const { q, i } of picked) {
  const a = await ask(q.ask);
  const right = a.citations.some((c) => c.title === q.doc && rightPages[i].includes(c.page!));
  if (a.found) count.answered++;
  if (a.citations.length) count['cites something']++;
  if (right) count['cites the right page']++;
  if (verbose) console.log(`\n[${right ? 'right page' : a.found ? 'other page' : 'not found'}] ${q.ask}\n${a.answer}\n   ${a.citations.map((c) => `[${c.number}] ${c.title} p.${c.page}`).join(', ')}`);
}
for (const question of unanswerable) {
  const a = await ask(question);
  if (!a.found) count['admits it is not there']++;
  else if (verbose) console.log(`\n[SHOULD NOT ANSWER] ${question}\n${a.answer}`);
}
console.log(`${picked.length} answerable:`, count.answered, 'answered,', count['cites something'], 'with citations,', count['cites the right page'], 'cite the right page');
console.log(`${unanswerable.length} unanswerable:`, count['admits it is not there'], 'admitted');
console.log(`${((Date.now() - started) / 1000 / (picked.length + unanswerable.length)).toFixed(1)}s per question`);
await db.close();
process.exit(0);
