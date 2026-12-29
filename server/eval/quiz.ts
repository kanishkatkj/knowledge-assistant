/**
 * Writes questions about made-up study material, to read and judge by hand.
 *   npm run eval:quiz               the texts used while writing the instructions
 *   npm run eval:quiz -- --check    other texts, only for checking
 */
import { fileURLToPath } from 'node:url';
import { splitPages } from '../src/chunk.ts';
import { localLlm } from '../src/llm.ts';
import { findTopics, pickTopic, worthAsking, writeQuestion } from '../src/questions.ts';
import { backend, coursework, revision } from './libraries.ts';

const llm = localLlm(process.env.LLM_FILE ?? fileURLToPath(new URL('../../data/models/Qwen3-4B-Q4_K_M.gguf', import.meta.url)));
if (!llm) throw new Error('Download the AI model first. See the README.');

// Text from maths PDFs is messy: formulas lose their layout and exercises are mixed in.
const probability = [{ title: 'Module 4 probability', pages: [
  'Module 4\nRandom variables\nA random variable is a function that assigns a real number to every outcome of a\nrandom experiment. It is discrete if it takes countably many values, and continuous if it can take any\nvalue in an interval. For a discrete random variable the probabilities p(x) are never negative and add up to 1.\nFor a continuous random variable, P(X = a) = 0 for every single value a, so\nP(a < X < b) = P(a ≤ X ≤ b).',
  'Mean and variance\nE(X) = Σ x p(x)\nVar(X) = E(X2) − [E(X)]2\nIf Y = aX + b then E(Y) = aE(X) + b and Var(Y) = a2 Var(X). Adding a constant does not change the variance,\nbecause it moves every value by the same amount. If X and Y are independent, Var(X + Y) = Var(X) + Var(Y).',
  'Poisson distribution\nThe Poisson distribution is the limit of the binomial distribution when n is large, p is small and np = λ stays\nfinite. Its mean and variance are both equal to λ.\nP(X = x) = e−λ λx / x! , x = 0, 1, 2, ...',
  'Question Bank\n1. A die is thrown twice. Find the probability that the sum is 7. (5 marks)\n2. If X is a Poisson variate such that P(X = 1) = P(X = 2), find P(X = 0). (8 marks)\n3. Define moment generating function. (2 marks)\n4. The mean of a binomial distribution is 4 and its variance is 3. Find n and p.',
] }];

const sets = process.argv.includes('--check') ? [...revision.sources, ...coursework.sources] : [...backend.sources, ...probability];
const show = process.argv.includes('--show'); // also prints what was thrown away
const reasons = new Map<string, number>();
const started = Date.now();
let kept = 0;
let tried = 0;
let passages = 0;
let longest = 0;
for (const source of sets) {
  const topics = await findTopics(llm, source.title, source.pages.map((p) => p.slice(0, 500)));
  console.log(`\n== ${source.title}: ${topics.join(', ')}`);
  for (const { text, page } of splitPages(source.pages.map((t, i) => ({ page: i + 1, text: t })))) {
    passages++;
    let q;
    // Like the app: up to three sentences of a passage, until one gives a good question.
    for (const claim of worthAsking(text).slice(0, 3)) {
      tried++;
      q = await writeQuestion(llm, { title: source.title, text }, claim, { onReject: (reason, draft) => {
        reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
        if (show) console.log(`\n-- ${source.title} p.${page}: thrown away, ${reason}\n   "${claim.quote}"${draft ? `\n   ${draft.question}\n   + ${draft.options.join('\n   - ')}` : ''}`);
      } });
      if (q) break;
    }
    if (!q) continue;
    kept++;
    if (q.options.every((o, i) => i === 0 || o.length < q.options[0].length)) longest++;
    console.log(`\n${kept}. [${source.title} p.${page}, ${await pickTopic(llm, q, topics)}] ${q.question}\n   + ${q.options.join('\n   - ')}\n   "${q.quote}"`);
  }
}
console.log(`\n${kept} questions from ${passages} passages and ${tried} tries, ${((Date.now() - started) / 1000 / kept).toFixed(1)}s per question. The right answer is the longest in ${longest}.`);
console.log('Thrown away:', [...reasons].map(([r, n]) => `${n} ${r}`).join(', '));
process.exit(0);
