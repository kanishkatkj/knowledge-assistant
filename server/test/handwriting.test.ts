import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { scanPage, scanPdf } from '../eval/scan.ts';
import { readPdf } from '../src/extract.ts';
import { localHandwriting, openHandwriting, tidy } from '../src/handwriting.ts';
import { plainMath } from '../src/math.ts';
import type { Storage } from '../src/storage.ts';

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

test('without the model, the app works as before', () => {
  assert.equal(localHandwriting(dir), undefined);
});
