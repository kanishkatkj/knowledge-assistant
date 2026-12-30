import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { cutSyllabus, otherName, readTopics } from '../src/coverage.ts';
import type { Llm, Prompt } from '../src/llm.ts';
import { aboutSyllabus } from '../src/syllabus.ts';
import { makePdf, pdfForm, startApp } from './helpers.ts';

// A stand-in for the AI model. A passage explains a topic when it says "<topic> is".
let invented = '';
const llm: Llm = {
  async write({ system, user }: Prompt) {
    if (system.startsWith('You list what')) {
      return /<syllabus>\n([\s\S]*)\n<\/syllabus>/.exec(user)![1].split('\n').filter(Boolean)
        .map((l) => (/^Unit/.test(l) ? `Unit: ${l}` : `- ${l}`)).join('\n') + invented;
    }
    const topic = /Topic: ([^(\n]+?)(?: \(|\n|$)/.exec(user)![1].toLowerCase();
    const text = user.toLowerCase().split('topic:')[0];
    const sentence = /<passage>\n([\s\S]*)\n<\/passage>/.exec(user)?.[1].split(/(?<=\.) /).find((s) => s.toLowerCase().includes(`${topic} is`));
    if (system.startsWith('Copy the one sentence')) return sentence ?? 'NONE';
    if (system.startsWith('Decide whether a sentence')) return 'yes';
    return text.includes(`${topic} is`) ? 'explains' : text.includes(topic) ? 'mentions' : 'no';
  },
  async fill() { throw new Error('not used'); },
};

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp({ llm }); });
after(() => app.stop());

type Visitor = Awaited<ReturnType<typeof app.user>>;
const note = async (v: Visitor, title: string, body: string) => {
  const id = (await v.call('POST', '/sources/notes', { title, body })).json.source.id as string;
  await app.indexer.idle();
  return id;
};
const last = (text: string) => JSON.parse(text.trim().split('\n').at(-1)!);
const SYLLABUS = 'Unit 1 Storage\nCaching\nSharding\nUnit 2 Voting\nQuorum\nElection';
async function start(email: string) {
  const v = await app.user(email);
  const book = (await v.call('POST', '/sources/files', pdfForm('Book.pdf', makePdf(['Nothing here at all.', 'Caching is keeping copies nearby. Find the sharding key.'])))).json.source.id as string;
  await app.indexer.idle();
  const source = await note(v, 'CSE syllabus', SYLLABUS);
  const made = last((await v.call('POST', '/syllabuses', { source_id: source })).text);
  return { v, book, source, id: made.syllabus_id as string };
}
interface T { id: string; unit: string; name: string; state: string | null; title: string | null; page: number | null; quote: string | null }
const topicsOf = async (v: Visitor, id: string) => (await v.call('GET', `/syllabuses/${id}`)).json.topics as T[];
const states = (topics: T[]) => Object.fromEntries(topics.map((t) => [t.name, t.state]));
const ask = async (v: Visitor, question: string) => last((await v.call('POST', '/conversations', { question })).text).exchange;

test('reads the topics and says which ones the library explains, with the sentence', async () => {
  const { v, id } = await start('syllabus@example.com');
  const topics = await topicsOf(v, id);
  assert.deepEqual(topics.map((t) => [t.unit, t.name]), [['Unit 1 Storage', 'Caching'], ['Unit 1 Storage', 'Sharding'], ['Unit 2 Voting', 'Quorum'], ['Unit 2 Voting', 'Election']]);
  assert.deepEqual(states(topics), { Caching: 'covered', Sharding: 'mentioned', Quorum: 'missing', Election: 'missing' });
  assert.deepEqual([topics[0].title, topics[0].page, topics[0].quote], ['Book', 2, 'Caching is keeping copies nearby.']);
  const [listed] = (await v.call('GET', '/syllabuses')).json.syllabuses;
  assert.deepEqual([listed.title, listed.total, listed.covered, listed.outdated], ['CSE syllabus', 4, 1, false]);
});

test('a new note fills a gap after checking again, and a deleted file opens one', async () => {
  const { v, id, book } = await start('syllabus-again@example.com');
  await note(v, 'Votes', 'A quorum is a majority.');
  assert.equal((await v.call('GET', '/syllabuses')).json.syllabuses[0].outdated, true);
  assert.equal(last((await v.call('POST', `/syllabuses/${id}/check`)).text).type, 'done');
  assert.equal(states(await topicsOf(v, id)).Quorum, 'covered');
  await v.call('DELETE', `/sources/${book}`);
  const after = states(await topicsOf(v, id));
  assert.deepEqual([after.Caching, after.Quorum], [null, 'covered']);
});

test('topics can be added and removed by hand', async () => {
  const { v, id } = await start('syllabus-edit@example.com');
  const added = (await v.call('POST', `/syllabuses/${id}/topics`, { name: 'Copies', unit: 'Unit 1 Storage' })).json.topics as T[];
  assert.deepEqual(added.map((t) => t.name).slice(0, 3).sort(), ['Caching', 'Copies', 'Sharding']);
  assert.equal(states(added).Copies, 'mentioned');
  await v.call('DELETE', `/syllabuses/${id}/topics/${added.find((t) => t.name === 'Copies')!.id}`);
  assert.equal((await topicsOf(v, id)).length, 4);
  assert.equal((await v.call('POST', `/syllabuses/${id}/topics`, { name: ' ' })).status, 400);
});

test('the Ask page answers from the last check', async () => {
  const { v } = await start('syllabus-ask@example.com');
  const all = await ask(v, 'Do I have all the notes to completely study my syllabus?');
  assert.match(all.answer, /^Not yet\. Your notes explain 1 of the 4 topics in CSE syllabus \[1\]\./);
  assert.match(all.answer, /Nothing found on:\*\*\n- Quorum\n- Election/);
  assert.match(all.answer, /Only mentioned, not explained:\*\*\n- Sharding/);
  const unit = await ask(v, 'What am I missing from unit 2 of my syllabus?');
  assert.match(unit.answer, /0 of the 2 topics in “Unit 2 Voting”/);
  assert.ok(!unit.answer.includes('Sharding'));
  const none = await app.user('syllabus-none@example.com');
  assert.match((await ask(none, 'Do my notes cover my syllabus?')).answer, /Open the Syllabus page/);
});

test('tells questions about the coverage from questions about the syllabus itself', () => {
  for (const q of ['Do I have all the notes to completely study my syllabus', 'Which syllabus topics am I missing?', 'How much of my syllabus have I covered?', 'is my syllabus complete']) assert.ok(aboutSyllabus(q), q);
  for (const q of ['What does my syllabus cover?', 'What does the syllabus say about exams?', 'Do I have everything I need?', 'Which book does the syllabus recommend?']) assert.ok(!aboutSyllabus(q), q);
});

test("nobody can use another person's syllabus", async () => {
  const { v: owner, id, source } = await start('syllabus-owner@example.com');
  const other = await app.user('syllabus-other@example.com');
  assert.equal((await other.call('POST', '/syllabuses', { source_id: source })).status, 404);
  assert.equal((await other.call('GET', `/syllabuses/${id}`)).status, 404);
  assert.equal((await other.call('POST', `/syllabuses/${id}/check`)).status, 404);
  assert.equal((await other.call('POST', `/syllabuses/${id}/topics`, { name: 'x' })).status, 404);
  await other.call('DELETE', `/syllabuses/${id}/topics/${(await topicsOf(owner, id))[0].id}`);
  await other.call('DELETE', `/syllabuses/${id}`);
  assert.equal((await topicsOf(owner, id)).length, 4);
  assert.deepEqual((await other.call('GET', '/syllabuses')).json.syllabuses, []);
});

test('topics that are not in the text are left out, and no topic is cut in two', async () => {
  invented = '\n- Quantum computing\n- Voting by election';
  try {
    assert.deepEqual((await readTopics(llm, 'Unit 2 Voting\nElection')).map((t) => t.name), ['Election', 'Voting by election']);
  } finally {
    invented = '';
  }
  const text = Array.from({ length: 200 }, (_, i) => `Topic number ${i} with some words`).join('\n');
  const pieces = cutSyllabus(text);
  assert.ok(pieces.length > 1);
  assert.equal(pieces.join(''), text);
  assert.ok(pieces.every((p) => p.startsWith('Topic number')));
});

test('knows that a short name and a long name are the same topic', () => {
  assert.equal(otherName('Domain Name System', 'DNS answers are kept for hours.'), 'DNS');
  assert.equal(otherName('Analysis of Variance', 'We use AV here.'), 'AV');
  assert.equal(otherName('DNS', 'The Domain Name System finds addresses.'), 'Domain Name System');
  assert.equal(otherName('Domain Name System', 'Nothing about it.'), undefined);
  assert.equal(otherName('UDP', 'Use data packets.'), undefined);
  assert.equal(otherName('Sharding', 'S is a letter.'), undefined);
});

test('a syllabus can be a PDF, and a very long file is refused', async () => {
  const v = await app.user('syllabus-pdf@example.com');
  await note(v, 'Votes', 'A quorum is a majority.');
  const pdf = (await v.call('POST', '/sources/files', pdfForm('Syllabus.pdf', makePdf(['Quorum', 'Election'])))).json.source.id as string;
  await app.indexer.idle();
  const check = async (id: string) => last((await v.call('POST', '/syllabuses', { source_id: id })).text);
  assert.deepEqual(states(await topicsOf(v, (await check(pdf)).syllabus_id)), { Quorum: 'covered', Election: 'missing' });
  const book = await check(await note(v, 'Whole book', Array.from({ length: 3000 }, (_, n) => `Point ${n} is about something.`).join('\n')));
  assert.match(book.error, /too long to be a syllabus/);
});
