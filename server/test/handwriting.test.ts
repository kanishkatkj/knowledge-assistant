import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { scanPage, scanPdf } from '../eval/scan.ts';
import { migrate, openDb } from '../src/db.ts';
import { NEEDS_HANDWRITING, readPdf } from '../src/extract.ts';
import { localHandwriting, openHandwriting, tidy } from '../src/handwriting.ts';
import { startIndexer } from '../src/indexer.ts';
import { plainMath } from '../src/math.ts';
import { diskStorage, type Storage } from '../src/storage.ts';
import { takeTurns } from '../src/turns.ts';
import { wordEmbedder } from './helpers.ts';

let dir: string;
before(async () => { dir = await mkdtemp(path.join(tmpdir(), 'ka-hand-')); });
after(() => rm(dir, { recursive: true, force: true }));

test('formulas become text that can be read and searched', () => {
  const cases: [string, string][] = [
    ['The eqn $f(x) = 0$ has $n$ roots.', 'The eqn f(x) = 0 has n roots.'],
    ['$$x_{n+1} = x_n - \\frac{(x_n - x_{n-1})}{(f_n - f_{n-1})} f_n$$', 'x_(n+1) = x_n - (x_n - x_(n-1))/(f_n - f_(n-1)) f_n'],
    ['$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$', 'x = (-b ± √(b^2 - 4ac))/2a'],
    ['$\\textcircled{2}$ $|\\phi\'(x)| < 1 \\Rightarrow \\sqrt[3]{x} \\leq \\alpha$', "(2) |φ'(x)| < 1 ⇒ 3√x ≤ α"],
    ['$\\begin{cases} a & b \\\\ c \\end{cases}$', 'a b\nc'],
    ['\\(\\text{if } \\bar{x} \\in A\\)', 'if x\u0304 ∈ A'],
    ['It costs $5, not $6.', 'It costs $5, not $6.'],
    ['C:\\frac stays', 'C:\\frac stays'],
  ];
  for (const [from, to] of cases) assert.equal(plainMath(from), to);
  for (const broken of ['$\\frac{a$', '$x^$', '$\\$', '$}$', `$${'{'.repeat(5000)}$`, `$${'\\frac{'.repeat(5000)}$`, `$${'^'.repeat(5000)}$`]) plainMath(broken);
});

test('drops answers that are not text, and lines the model got stuck on', () => {
  assert.equal(tidy('```markdown\n\n```'), '');
  assert.equal(tidy('V'), '');
  assert.equal(tidy('Secant method\n\n\nor,\nor,\nor,\nis fast'), 'Secant method\n\nor,\nis fast');
});

test('only pages the normal reader cannot read go to the handwriting reader', async () => {
  const given: number[] = [];
  let closed = 0;
  const open = () => ({
    async read(image: Uint8Array) {
      given.push(image.length);
      if (given.length === 1) throw new Error('graphics card is full'); // it tries once more
      return 'Descartes rule of signs';
    },
    close() { closed++; },
  });
  const pdf = scanPdf([scanPage('Photosynthesis turns sunlight into sugar.\nRoots bring water up from the soil.'), scanPage('')]);
  const read = (handwriting?: typeof open, wanted?: () => Promise<boolean>) => readPdf(
    { read: async (_key, r) => Readable.from([pdf.subarray(r!.start, r!.end + 1)]) } as Storage, 'x', pdf.length, wanted, handwriting);
  const pages = await read(open);
  assert.match(pages![0].text, /Photosynthesis/);
  assert.deepEqual(pages![1], { page: 2, text: 'Descartes rule of signs' });
  assert.deepEqual([given.length, closed], [2, 1]);
  assert.equal((await read())!.length, 1);
});

test('a reader that breaks does not take the app with it, and the next page starts a new one', async () => {
  const script = path.join(dir, 'worker.mjs');
  await writeFile(script, `process.on('message', (image) => {
    if (image[0] === 1) process.exit(5);
    if (image[0] === 2) process.send({ error: 'out of memory' });
    if (image[0] === 3) process.send({ text: 'Newton Raphson method $x^2$ by process ' + process.pid });
    // 4: never answers
  });`);
  const reader = openHandwriting(dir, script);
  const results = await Promise.allSettled([1, 3, 3, 2, 3].map((n) => reader.read(new Uint8Array([n]))));
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled', 'fulfilled', 'rejected', 'fulfilled']);
  const texts = results.map((r) => (r.status === 'fulfilled' ? r.value : ''));
  assert.match(texts[1], /^Newton Raphson method x\^2 by process/);
  assert.equal(texts[1], texts[2]);
  assert.notEqual(texts[2], texts[4]);
  const stuck = reader.read(new Uint8Array([4]));
  const next = reader.read(new Uint8Array([3]));
  setTimeout(() => reader.close(), 300);
  assert.deepEqual(await Promise.all([stuck, next]), ['', '']);
});

test('files that failed before the reader was installed are read by themselves', async () => {
  const db = await openDb();
  await migrate(db);
  const storage = diskStorage(dir);
  const file = path.join(dir, 'notes.pdf');
  await writeFile(file, scanPdf([scanPage('')]));
  const { size } = await stat(file);
  const { rows: [user] } = await db.query<{ id: string }>(`INSERT INTO users (email, password_hash) VALUES ('a@example.com', 'x') RETURNING id`);
  const add = (title: string, problem: string) => db.query(
    `INSERT INTO sources (user_id, type, title, file_key, file_size, status, problem, attempts) VALUES ($1, 'pdf', $2, 'notes.pdf', $3, 'failed', $4, 1)`, [user.id, title, size, problem]);
  await add('Notes', "No readable text was found. Handwriting and very blurry scans don't work yet.");
  await add('Locked', 'This PDF is locked with a password.');
  const states = async () => (await db.query<{ title: string; status: string; problem: string | null }>('SELECT title, status, problem FROM sources ORDER BY title')).rows;
  const run = async (answer?: string) => {
    const indexer = await startIndexer(db, storage, wordEmbedder, 1, undefined, answer === undefined ? undefined : () => ({ read: async () => answer, close() {} }));
    await indexer.idle();
    await indexer.stop();
  };
  await run();
  assert.deepEqual((await states()).map((s) => s.status), ['failed', 'failed']);
  await run('Descartes rule of signs');
  assert.deepEqual((await states()).map((s) => s.status), ['failed', 'ready']);

  // A page without any text fails once more, but not again at every start.
  await db.query(`UPDATE sources SET status = 'failed', problem = $1 WHERE title = 'Notes'`, [`${NEEDS_HANDWRITING} needs an extra download, see the README.`]);
  await run('');
  assert.equal((await states())[1].problem, 'No readable text was found.');
  await run('Descartes rule of signs');
  assert.equal((await states())[1].status, 'failed');
  await db.close();
});

test('work in the background waits while handwriting is read', async () => {
  const done: string[] = [];
  const turns = takeTurns(
    { async write({ user }) { done.push(user); return user; }, async fill() { return {} as never; } },
    () => ({ read: async () => 'text', close() {} }),
  );
  const ask = (user: string, signal?: AbortSignal) => turns.llm.write({ system: '', user, maxTokens: 1, signal });
  const settle = () => new Promise((r) => setTimeout(r, 20));
  await ask('before');
  const [first, second] = [turns.open(), turns.open()];
  const waiting = ask('during');
  first.close();
  first.close(); // closing twice counts once
  await settle();
  assert.deepEqual(done, ['before']);
  // Stopping the server doesn't wait for the page.
  const controller = new AbortController();
  const stopped = ask('stopped', controller.signal);
  controller.abort();
  await assert.rejects(stopped);
  second.close();
  await waiting;
  assert.deepEqual(done, ['before', 'during']);
});

test('without the model, the app works as before', () => {
  assert.equal(localHandwriting(dir), undefined);
});
