/** Checks that questions about "the book I added last week" pick the right source: npm run eval:pick */
import { fileURLToPath } from 'node:url';
import { makePlan } from '../src/answer.ts';
import { localLlm } from '../src/llm.ts';

const llm = localLlm(process.env.LLM_FILE ?? fileURLToPath(new URL('../../data/models/Qwen3-4B-Q4_K_M.gguf', import.meta.url)));
if (!llm) throw new Error('Download the AI model first. See the README.');

const today = new Date('2026-12-30T10:00:00Z'); // a Wednesday
const library = ([
  ['Interview prep ideas', 'note', '2026-12-30'],
  ['Operating Systems lecture 9', 'pdf', '2026-12-29'],
  ['Designing Data-Intensive Applications', 'pdf', '2026-12-23'],
  ['Meeting with my project guide', 'note', '2026-12-22'],
  ['Clean Code', 'pdf', '2026-12-10'],
  ['Japanese grammar', 'note', '2026-12-01'],
] as const).map(([title, type, added], i) => ({ id: String(i), title, type, added, revision: 0 }));

const cases: [question: string, kind: 'find' | 'summary', titles: string[]][] = [
  ['Key takeaways from the book I added last week', 'summary', ['Designing Data-Intensive Applications']],
  ['Summarize my newest note', 'summary', ['Interview prep ideas']],
  ['What did I write in the note I added last week?', 'find', ['Meeting with my project guide']],
  ['Give me an overview of Clean Code', 'summary', ['Clean Code']],
  ['What does Clean Code say about naming variables?', 'find', ['Clean Code']],
  ['Summarize the PDF I added yesterday', 'summary', ['Operating Systems lecture 9']],
  ['What does the operating systems lecture say about deadlock?', 'find', ['Operating Systems lecture 9']],
  ['How do my notes explain replication?', 'find', []],
  ['Main points of my Japanese grammar note', 'summary', ['Japanese grammar']],
  ['Which of my books talks about caching?', 'find', []],
  // Added after the rules were written
  ['What are the key points of the data-intensive book?', 'summary', ['Designing Data-Intensive Applications']],
  ['What did my guide say in our meeting?', 'find', ['Meeting with my project guide']],
  ['Overview of the oldest note', 'summary', ['Japanese grammar']],
  ['Do my notes say anything about deadlines?', 'find', []],
  ['Is there a book that explains process scheduling?', 'find', []],
  ['Main ideas of the PDF from three weeks ago', 'summary', ['Clean Code']],
];

let right = 0;
for (const [question, kind, titles] of cases) {
  const plan = await makePlan({ llm }, question, [], [...library], today);
  const picked = plan.sources.map((s) => s.title);
  const ok = plan.kind === kind && picked.join() === titles.join();
  if (ok) right++;
  else console.log(`WRONG ${question}\n      got ${plan.kind} ${JSON.stringify(picked)}`);
}
console.log(`${right} of ${cases.length} picked correctly`);
process.exit(0);
