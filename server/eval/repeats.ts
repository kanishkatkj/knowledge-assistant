/**
 * Does the app notice when two questions ask for the same fact in other words?
 *   npm run eval:repeats               pairs used while writing the instructions
 *   npm run eval:repeats -- --check    only for checking
 */
import { fileURLToPath } from 'node:url';
import { localEmbedder } from '../src/embed.ts';
import { localLlm } from '../src/llm.ts';
import { CLOSE, meaningOf, repeats, type Asked } from '../src/repeats.ts';

type Pair = [same: boolean, question: string, answer: string, question2: string, answer2: string];

const first: Pair[] = [
  [true, 'How does a TCP connection begin?', 'With three messages SYN, SYN-ACK, and ACK', 'What is the first step in establishing a TCP connection?', 'three-way handshake'],
  [true, 'What prevents a deadlock from occurring?', 'Preventing any one of the four conditions', 'What causes deadlock to be impossible?', 'breaking one of the four conditions'],
  [true, 'What is more effective for remembering a chapter?', 'Testing yourself on a chapter', 'Which method helps memory more than rereading?', 'Practice questions'],
  [true, 'Why does paging remove external fragmentation?', 'Any free frame can hold any page', 'What kind of fragmentation does paging eliminate?', 'External fragmentation'],
  [true, 'Which is cheaper, switching threads or processes?', 'Switching threads of one process', 'What costs more than changing threads?', 'Changing from one process to another'],
  [true, 'How many bits does an IPv4 address have?', '32', 'What is the length of an IPv4 address?', '32 bits'],
  [false, 'What does UDP do with packets?', 'Sends packets without checking arrival', 'Why is UDP used for video calls?', 'A late packet is worse than a lost one'],
  [false, 'What are the four conditions required for a deadlock?', 'mutual exclusion, hold and wait, no preemption, circular wait', 'What prevents a deadlock from occurring?', 'Preventing any one of the four conditions'],
  [false, 'How does TCP ensure data is received in order?', 'By numbering bytes', 'How does a TCP connection begin?', 'With three messages SYN, SYN-ACK, and ACK'],
  [false, 'How many bits does an IPv4 address have?', '32', 'How many bits does an IPv6 address have?', '128'],
  [false, 'What does HTTPS encrypt?', 'What you read and send', 'What can the network still see with HTTPS?', 'The domain you are visiting'],
  [false, 'What do threads in one process share?', 'Heap memory', 'Why is switching between threads cheaper?', 'The memory map stays the same'],
];

const second: Pair[] = [
  [true, 'What is the mean of a Poisson distribution with parameter λ?', 'λ', 'In a Poisson distribution, what is the expected value?', 'It equals the parameter λ'],
  [true, 'What does a primary key guarantee?', 'Every row is unique', 'How can each row of a table be identified uniquely?', 'By its primary key'],
  [true, 'What happens to a Java String when you change it?', 'A new object is created', 'Why can a Java String not be modified?', 'Strings are immutable'],
  [true, 'What does a left join do with rows that have no match?', 'It keeps them and fills in NULL', 'Which join keeps all rows of the first table?', 'A left join'],
  [true, 'What does the garbage collector free?', 'Objects that can no longer be reached', 'Which objects are removed from memory automatically in Java?', 'Unreachable objects'],
  [true, 'When should you return status 401?', 'When the caller is not logged in', 'Which status code means the caller has not logged in?', '401'],
  [false, 'When should you return status 401?', 'When the caller is not logged in', 'When should you return status 403?', 'When the caller lacks permission'],
  [false, 'What is the mean of a Poisson distribution?', 'λ', 'What is the variance of a Poisson distribution?', 'λ'],
  [false, 'What is the effect of adding a constant on the variance?', 'It does not change', 'What is the effect of adding a constant on the mean?', 'It grows by the constant'],
  [false, 'How does an index affect reads?', 'It makes them faster', 'How does an index affect inserts?', 'It slows them down'],
  [false, 'How fast does ArrayList find an element by position?', 'In constant time', 'How fast does LinkedList find an element by position?', 'In linear time'],
  [false, 'What does sharding do?', 'Splits one table across several machines', 'When should you add a cache?', 'Before splitting the database'],
];

const root = fileURLToPath(new URL('../../data/models', import.meta.url));
const llm = localLlm(process.env.LLM_FILE ?? `${root}/Qwen3-4B-Q4_K_M.gguf`);
if (!llm) throw new Error('Download the AI model first. See the README.');
const embedder = localEmbedder(root);
let right = 0;
const pairs = process.argv.includes('--check') ? second : first;
for (const [same, question, answer, question2, answer2] of pairs) {
  const [a, b]: Asked[] = [{ question, answer }, { question: question2, answer: answer2 }];
  const [va, vb] = await embedder.passages([meaningOf(a), meaningOf(b)]);
  const close = va.reduce((sum, x, i) => sum + x * vb[i], 0);
  const says = await repeats(llm, a, b);
  const found = close >= CLOSE && says;
  if (found === same) right++;
  console.log(`${found === same ? '     ' : 'WRONG'} ${same ? 'same ' : 'other'} closeness ${close.toFixed(3)} AI ${says ? 'yes' : 'no '} | ${question} | ${question2}`);
}
console.log(`${right} of ${pairs.length} right`);
process.exit(0);
