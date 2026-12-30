import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { checkAnswer, howLongAgo, mentionsSource, type Citation } from '../src/answer.ts';
import { aboutLibrary } from '../src/library.ts';
import type { Llm, Prompt } from '../src/llm.ts';
import { makePdf, pdfForm, startApp } from './helpers.ts';

// A stand-in for the AI model: each test decides what it says, and can see what it was asked.
let prompts: Prompt[] = [];
let plan: object = { searches: [] };
let reply: (prompt: Prompt) => string | Promise<string> = () => 'Yes [1].';
const llm: Llm = {
  async write(prompt, onText) {
    prompts.push(prompt);
    const text = await reply(prompt);
    prompt.signal?.throwIfAborted();
    for (const piece of text.match(/.{1,4}/gsu) ?? []) onText?.(piece);
    return text;
  },
  async fill(prompt) {
    prompts.push(prompt);
    return plan as never;
  },
};

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp({ llm }); });
after(() => app.stop());
beforeEach(() => { prompts = []; plan = { searches: [] }; reply = () => 'Yes [1].'; });

type Visitor = Awaited<ReturnType<typeof app.user>>;
async function ask(v: Visitor, question: string, conversation_id?: string) {
  const res = await v.call('POST', '/conversations', { question, conversation_id });
  const events = res.text.trim().split('\n').map((line) => JSON.parse(line));
  return { status: res.status, events, last: events.at(-1) };
}
async function withBook(email: string) {
  const v = await app.user(email);
  const pdf = makePdf(['Caching keeps copies of data nearby.', 'A quorum is a majority of replicas.']);
  const id = (await v.call('POST', '/sources/files', pdfForm('Systems.pdf', pdf))).json.source.id as string;
  await app.indexer.idle();
  return { v, id };
}

test('answers from the right page, streams the text, and saves the conversation', async () => {
  const { v, id } = await withBook('answer@example.com');
  reply = () => 'A quorum is a majority of replicas [1].';
  const { events, last } = await ask(v, 'What is a quorum?');
  assert.match(prompts[0].user, /<passage number="1" source="Systems" page="2">\nA quorum/);
  assert.equal(events.filter((e) => e.type === 'text').map((e) => e.text).join(''), 'A quorum is a majority of replicas [1].');
  assert.deepEqual(last.exchange.citations, [{ number: 1, source_id: id, title: 'Systems', type: 'pdf', page: 2 }]);
  const saved = await v.call('GET', `/conversations/${last.conversation_id}`);
  assert.equal(saved.json.exchanges[0].answer, 'A quorum is a majority of replicas [1].');
  assert.equal((await v.call('GET', '/conversations')).json.conversations[0].title, 'What is a quorum?');
});

test('lists conversations by last use, and renames them', async () => {
  const { v } = await withBook('list@example.com');
  const first = (await ask(v, 'What is a quorum?')).last.conversation_id;
  const second = (await ask(v, 'What is caching?')).last.conversation_id;
  const list = async () => (await v.call('GET', '/conversations')).json.conversations as { id: string; title: string }[];
  assert.deepEqual((await list()).map((c) => c.id), [second, first]);
  await ask(v, 'How big is it?', first);
  assert.deepEqual((await list()).map((c) => c.id), [first, second]);

  assert.equal((await v.call('PUT', `/conversations/${first}`, { title: ' Exam prep ' })).status, 204);
  assert.equal((await list())[0].title, 'Exam prep');
  assert.equal((await v.call('PUT', `/conversations/${first}`, { title: '  ' })).status, 400);
  assert.equal((await v.call('PUT', '/conversations/nonsense', { title: 'x' })).status, 404);
});

test('says so when the answer is not there, without showing the code word', async () => {
  const { v } = await withBook('missing@example.com');
  reply = () => 'NOT_FOUND';
  const { events, last } = await ask(v, 'Who won the cup?');
  assert.equal(last.exchange.found, false);
  assert.ok(!JSON.stringify(events).includes('NOT_FOUND'));
  assert.deepEqual(last.exchange.citations, []);
});

test('counts the library from the database, without the AI', async () => {
  const { v } = await withBook('count@example.com');
  await v.call('POST', '/sources/notes', { title: 'My thoughts', body: 'Something.' });
  await app.indexer.idle();
  prompts = [];
  const all = (await ask(v, 'how many documents does my library has as of now')).last.exchange;
  assert.equal(all.answer, 'You have 2 documents in your library: 1 PDF and 1 note.');
  assert.deepEqual(all.citations.map((c: Citation) => c.title), ['My thoughts', 'Systems']);
  const pdfs = (await ask(v, 'How many PDFs do I have?')).last.exchange;
  assert.equal(pdfs.answer, 'You have 1 PDF in your library.');
  assert.equal(prompts.length, 0);
  const empty = await app.user('count-empty@example.com'); // and nobody else's files are counted
  assert.match((await ask(empty, "What's in my library?")).last.exchange.answer, /library is empty/);
});

test('tells questions about the library from questions about its contents', () => {
  for (const q of ['How many notes have I saved so far?', 'List all my PDFs', 'What files do I have?', 'What does my library contain?', 'Which books have I uploaded?', 'total number of documents']) {
    assert.ok(aboutLibrary(q), q);
  }
  for (const q of [
    'How many documents does a court need?', 'How many replicas are there?', 'What do my notes say about caching?', 'What is in my notes?',
    'How many chapters does the book have?', 'Which of my books talks about caching?', 'What do my notes have in common?', 'List the key points of my notes', 'What is a library?', 'Do I have notes on probability?', 'What do my notes contain?',
  ]) {
    assert.equal(aboutLibrary(q), undefined, q);
  }
});

test('an answer that only repeats the question is not shown', async () => {
  const { v } = await withBook('echo@example.com');
  reply = () => 'What is a quorum [1].';
  const { events, last } = await ask(v, 'What is a quorum?');
  assert.equal(last.exchange.found, false);
  assert.ok(!events.some((e) => e.type === 'text'));
});

test('a follow-up knows what was said before', async () => {
  const { v } = await withBook('follow@example.com');
  const first = await ask(v, 'What is a quorum?');
  prompts = [];
  plan = { searches: ['quorum size'] };
  await ask(v, 'How big is it?', first.last.conversation_id);
  assert.match(prompts[0].user, /What is a quorum\?/);
  assert.equal((await v.call('GET', `/conversations/${first.last.conversation_id}`)).json.exchanges.length, 2);
});

test('key takeaways read the whole source once, then reuse the summaries until it changes', async () => {
  const v = await app.user('summary@example.com');
  const body = 'Replicas copy data. '.repeat(1500);
  const id = (await v.call('POST', '/sources/notes', { title: 'Long note', body })).json.source.id;
  await v.call('POST', '/sources/notes', { title: 'Other', body: 'Unrelated.' });
  await app.indexer.idle();
  plan = { kind: 'summary', sources: [2], searches: ['x'] };
  reply = (p) => (p.system.startsWith('Summarize') ? 'Part summary.' : 'It is about replicas [1].');
  const parts = () => prompts.filter((p) => p.system.startsWith('Summarize')).length;

  const { last } = await ask(v, 'Key takeaways from my long note?');
  assert.ok(parts() >= 3);
  assert.match(prompts[0].user, /2\. Long note \(note, added \d{4}-\d\d-\d\d, today\)/);
  assert.equal(last.exchange.citations[0].source_id, id);

  prompts = [];
  reply = () => 'It is about replicas.'; // no numbers, but there is only one source it can come from
  const plain = await ask(v, 'Key takeaways from my long note?');
  assert.equal(parts(), 0);
  assert.deepEqual(plain.last.exchange.citations, [{ number: 1, source_id: id, title: 'Long note', type: 'note', page: null }]);

  await v.call('PUT', `/sources/${id}`, { title: 'Long note', body: 'Now short.' });
  await app.indexer.idle();
  prompts = [];
  await ask(v, 'Key takeaways from my long note?');
  assert.equal(parts(), 0); // short enough to read as it is
  assert.ok(prompts.at(-1)!.user.includes('Now short.'));
});

test("nobody can use or read another person's sources and conversations", async () => {
  const { v: owner } = await withBook('ask-owner@example.com');
  const { last } = await ask(owner, 'What is a quorum?');
  const other = await app.user('ask-other@example.com');
  await other.call('POST', '/sources/notes', { title: 'Mine', body: 'Nothing about that.' });
  await app.indexer.idle();
  prompts = [];
  await ask(other, 'What is a quorum?');
  assert.ok(!prompts.some((p) => p.user.includes('majority of replicas')));
  assert.equal((await other.call('GET', `/conversations/${last.conversation_id}`)).status, 404);
  assert.equal((await other.call('POST', '/conversations', { question: 'x', conversation_id: last.conversation_id })).status, 404);
  assert.equal((await other.call('PUT', `/conversations/${last.conversation_id}`, { title: 'x' })).status, 404);
  await other.call('DELETE', `/conversations/${last.conversation_id}`);
  assert.equal((await owner.call('GET', `/conversations/${last.conversation_id}`)).status, 200);
});

test('a failure is explained and nothing half-finished is saved', async () => {
  const { v } = await withBook('fail@example.com');
  reply = () => { throw new Error('model crashed (expected in this test)'); };
  const { last } = await ask(v, 'What is a quorum?');
  assert.deepEqual(last, { type: 'error', error: 'The answer could not be written. Try again.' });
  assert.deepEqual((await v.call('GET', '/conversations')).json.conversations, []);
  const empty = await app.user('empty@example.com');
  assert.match((await ask(empty, 'Anything?')).last.error, /Add a note or a PDF first/);
});

test('leaving stops the model', async () => {
  const { v } = await withBook('leave@example.com');
  let stopped = () => {};
  const wasStopped = new Promise<void>((r) => { stopped = r; });
  let begun = () => {};
  const hasBegun = new Promise<void>((r) => { begun = r; });
  reply = (p) => new Promise((_, reject) => {
    p.signal!.addEventListener('abort', () => { stopped(); reject(p.signal!.reason); });
    begun();
  });
  const leave = new AbortController();
  const request = fetch(`${app.base}/api/conversations`, {
    method: 'POST', signal: leave.signal, body: JSON.stringify({ question: 'What is a quorum?' }),
    headers: { 'content-type': 'application/json', cookie: v.cookie() },
  }).then((r) => r.text());
  await hasBegun;
  leave.abort();
  await assert.rejects(request);
  await wasStopped;
});

test('works without a model, and limits questions per person', async () => {
  const none = await startApp();
  const few = await startApp({ llm, askLimit: 1 });
  try {
    const v = await none.user('a@example.com');
    assert.equal((await v.call('GET', '/conversations')).json.available, false);
    assert.equal((await v.call('POST', '/conversations', { question: 'x' })).status, 503);
    const one = await few.user('one@example.com');
    const two = await few.user('two@example.com');
    assert.equal((await one.call('POST', '/conversations', { question: 'x' })).status, 200);
    assert.equal((await one.call('POST', '/conversations', { question: 'x' })).status, 429);
    assert.equal((await two.call('POST', '/conversations', { question: 'x' })).status, 200);
  } finally {
    await none.stop();
    await few.stop();
  }
});

test('references to passages that do not exist are removed', () => {
  const c = (number: number): Citation => ({ number, source_id: 's', title: 't', type: 'pdf', page: number });
  const result = checkAnswer('One [1, 3]. Two [9]. Three [2][9].', [c(1), c(2), c(3)]);
  assert.equal(result.answer, 'One [1][3]. Two. Three [2].');
  assert.deepEqual(result.citations.map((x) => x.number), [1, 2, 3]);
  assert.equal(checkAnswer('', []).found, false);
  assert.equal(checkAnswer('Sounds right, but from where?', [c(1)]).found, false);
  assert.equal(checkAnswer('Made up [9].', [c(1)]).found, false);
  assert.equal(checkAnswer('[2]', [c(2)]).found, false);
  assert.equal(checkAnswer('5', [c(5)]).found, false);
});

test('takeaways cite exact pages for a short PDF and page ranges for a long one', async () => {
  const { v } = await withBook('pages@example.com');
  plan = { kind: 'summary', sources: [1], searches: ['x'] };
  reply = () => 'Copies [1]. Majorities [2].';
  const short = await ask(v, 'Key takeaways from the PDF?');
  assert.deepEqual(short.last.exchange.citations.map((c: Citation) => c.page), [1, 2]);

  const pages = Array.from({ length: 300 }, (_, i) => `Page ${i + 1} is about topic ${i + 1}. ${'It says a lot. '.repeat(6)}`);
  await v.call('POST', '/sources/files', pdfForm('Long.pdf', makePdf(pages)));
  await app.indexer.idle();
  reply = (p) => (p.system.startsWith('Summarize') ? 'A summary.' : 'All of it [1].');
  const long = await ask(v, 'Key takeaways from my newest PDF?');
  const [first] = long.last.exchange.citations;
  assert.equal(first.page, 1);
  assert.ok(first.last_page > 1 && first.last_page < 300);
});

test('"my note" never offers a PDF', async () => {
  const { v } = await withBook('kind@example.com');
  await v.call('POST', '/sources/notes', { title: 'My thoughts', body: 'Something.' });
  await app.indexer.idle();
  prompts = [];
  await ask(v, 'What does my newest note say?');
  assert.match(prompts[0].user, /1\. My thoughts/);
  assert.ok(!prompts[0].user.includes('Systems'));
});

test('dates are described in words', () => {
  const tuesday = new Date('2026-12-29T10:00:00Z');
  assert.equal(howLongAgo('2026-12-29', tuesday), 'today');
  assert.equal(howLongAgo('2026-12-28', tuesday), 'yesterday, this week');
  assert.equal(howLongAgo('2026-12-27', tuesday), 'last week');
  assert.equal(howLongAgo('2026-12-21', tuesday), 'last week');
  assert.equal(howLongAgo('2026-12-20', tuesday), '2 weeks ago');
});

test('titles are only offered when the question points at a source', () => {
  assert.ok(mentionsSource('Key takeaways from the book I added last week', []));
  assert.ok(mentionsSource('What does Clean Code say about names?', ['Clean Code']));
  assert.ok(!mentionsSource('How do I stop one server from getting swamped?', ['Clean Code']));
});
