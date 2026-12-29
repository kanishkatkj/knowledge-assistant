/**
 * Reads made-up syllabuses and checks them against made-up notes, where it is known what is covered.
 *   npm run eval:syllabus               used while writing the instructions
 *   npm run eval:syllabus -- --check    only for checking
 * Add --notes to turn every file into one long note, so a passage is about many topics at once.
 */
import { fileURLToPath } from 'node:url';
import { cutSyllabus, findCoverage, readTopics, type SyllabusTopic } from '../src/coverage.ts';
import { migrate, openDb } from '../src/db.ts';
import { localEmbedder } from '../src/embed.ts';
import { localLlm } from '../src/llm.ts';
import { searchAll } from '../src/search.ts';
import { addLibrary } from './add-library.ts';
import { backend, coursework, revision, type Library } from './libraries.ts';

interface Case {
  sources: Library['sources'];
  text: string;
  /** A word from each topic, and whether the notes explain it. */
  topics: [RegExp, boolean][];
}

const first: Case = {
  sources: [...revision.sources, { title: 'Probability notes', type: 'note', pages: [
    'A random variable is a function that assigns a real number to every outcome of a random experiment. The expected value is the average of all values, weighted by their probabilities. The Poisson distribution counts rare events in a fixed time, and its mean equals its variance. 1. A die is thrown twice. Find the conditional probability that the sum is 7. (5 marks) 2. State and prove Bayes theorem. (8 marks)',
  ] }],
  text: `CSE2001 Computer Systems and Probability        L T P C  3 0 0 3
Course Objectives: 1. To understand operating systems. 2. To apply probability in practice.
Module:1 Operating Systems 7 hours
Threads and processes - Context switching - Deadlock: necessary conditions and prevention -
Paging and fragmentation - CPU scheduling algorithms - Disk scheduling - Semaphores
Module:2 Computer Networks 6 hours
TCP connection establishment, UDP, Domain Name System, HTTPS, Congestion control, Routing algorithms,
IPv6 addressing
Module:3 Probability 8 hours
Random variables; Expectation; Poisson distribution; Normal distribution; Conditional probability; Bayes
theorem; Hypothesis testing
Text Book(s)
1. A. Silberschatz, Operating System Concepts, Wiley, 2018.
2. S. Ross, A First Course in Probability, Pearson.
Mode of Evaluation: CAT, Assignment, Quiz, FAT`,
  topics: [
    [/thread|process/i, true], [/context switch/i, true], [/deadlock/i, true], [/paging|fragmentation/i, true], [/cpu scheduling/i, false], [/disk/i, false], [/semaphore/i, false],
    [/tcp/i, true], [/udp/i, true], [/domain name/i, true], [/https/i, true], [/congestion/i, false], [/routing/i, false], [/ipv6/i, false],
    [/random variable/i, true], [/expectation/i, true], [/poisson/i, true], [/normal dist/i, false], [/conditional/i, false], [/bayes/i, false], [/hypothesis/i, false],
  ],
};

const second: Case = {
  sources: [...coursework.sources, ...backend.sources],
  text: `SYLLABUS
UNIT I - RELATIONAL DATABASES (9 periods)
Normalization up to third normal form. Primary and foreign keys. Joins. Transaction isolation levels. Indexing.
Triggers and stored procedures. B+ tree structure. Two-phase locking.
UNIT II - JAVA PROGRAMMING (9 periods)
String immutability and StringBuilder. ArrayList and LinkedList. HashMap. Garbage collection. Object equality.
Lambda expressions. Generics. Multithreading in Java.
UNIT III - BUILDING WEB SYSTEMS (12 periods)
Caching. Sharding. Load balancing. Message queues. HTTP status codes. Pagination. Docker containers.
OAuth. GraphQL. Unit testing. Code review. Agile and Scrum.
REFERENCES: Date C.J., "An Introduction to Database Systems". Course outcomes: CO1 Design a database. CO2 Write Java programs.`,
  topics: [
    [/normali[sz]ation/i, true], [/key/i, true], [/join/i, true], [/isolation/i, true], [/index/i, true], [/trigger/i, false], [/b\+? ?tree/i, false], [/two-phase/i, false],
    [/string/i, true], [/arraylist|linkedlist/i, true], [/hashmap/i, true], [/garbage/i, true], [/equality/i, true], [/lambda/i, false], [/generics/i, false], [/multithread/i, false],
    [/caching/i, true], [/shard/i, true], [/load balanc/i, true], [/queue/i, true], [/status code/i, true], [/pagination/i, true], [/docker/i, false],
    [/oauth/i, false], [/graphql/i, false], [/unit test/i, true], [/code review/i, true], [/agile|scrum/i, false],
  ],
};

const llm = localLlm(process.env.LLM_FILE ?? fileURLToPath(new URL('../../data/models/Qwen3-4B-Q4_K_M.gguf', import.meta.url)));
if (!llm) throw new Error('Download the AI model first. See the README.');
const { sources, text, topics: expected } = process.argv.includes('--check') ? second : first;
const db = await openDb();
await migrate(db);
const embedder = localEmbedder(fileURLToPath(new URL('../../data/models', import.meta.url)));
const { rows: [user] } = await db.query<{ id: string }>(`INSERT INTO users (email, password_hash) VALUES ('eval', 'x') RETURNING id`);
const asNotes = sources.map((s) => ({ ...s, type: 'note' as const, pages: [s.pages.join('\n\n')] }));
await addLibrary(db, embedder, user.id, process.argv.includes('--notes') ? asNotes : sources);

const started = Date.now();
const topics: SyllabusTopic[] = [];
for (const piece of cutSyllabus(text)) topics.push(...(await readTopics(llm, piece, topics.at(-1)?.unit)));
console.log(`${topics.length} topics read in ${((Date.now() - started) / 1000).toFixed(1)}s`);
for (const [word] of expected) if (!topics.some((t) => word.test(t.name))) console.log(`NOT READ ${word}`);

const checking = Date.now();
let right = 0;
let extra = 0;
for (const topic of topics) {
  const passages = await searchAll(db, embedder, user.id, [topic.name, `${topic.name} ${topic.unit}`], { limit: 4 });
  const { state, passage, quote } = await findCoverage(llm, topic, passages);
  const known = expected.find(([word]) => word.test(topic.name));
  const ok = known && (state === 'covered') === known[1];
  if (ok) right++;
  if (!known) extra++;
  console.log(`${ok ? '     ' : known ? 'WRONG' : 'EXTRA'} ${state.padEnd(9)} [${topic.unit}] ${topic.name}${passage ? ` <- ${passage.title}${passage.page ? ` p.${passage.page}` : ''} "${quote ?? ''}"` : ''}`);
}
console.log(`${right} of ${topics.length - extra} judged right, ${extra} that are not topics, ${((Date.now() - checking) / 1000 / topics.length).toFixed(1)}s per topic`);
process.exit(0);
