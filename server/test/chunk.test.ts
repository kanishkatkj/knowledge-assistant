import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimateTokens, splitPages } from '../src/chunk.ts';

test('short pages stay whole and keep their page numbers', () => {
  assert.deepEqual(splitPages([{ page: 3, text: ' One idea. ' }, { page: 4, text: '  ' }, { page: 5, text: 'Another.' }]), [
    { page: 3, text: 'One idea.' },
    { page: 5, text: 'Another.' },
  ]);
});

test('long text is split without losing any sentence, and neighbours overlap', () => {
  const all = Array.from({ length: 200 }, (_, i) => `Sentence number ${i} says something useful.`);
  const chunks = splitPages([{ page: 1, text: all.join(' ') }]);
  assert.ok(chunks.length > 3);
  for (const c of chunks) assert.ok(estimateTokens(c.text) <= 300);
  for (const s of all) assert.ok(chunks.some((c) => c.text.includes(s)), s);
  for (let i = 1; i < chunks.length; i++) {
    const first = chunks[i].text.slice(0, 40);
    assert.ok(chunks[i - 1].text.includes(first), 'the start of each passage is also in the one before');
  }
});

test('handles Japanese, and text with no spaces or full stops', () => {
  const japanese = splitPages([{ page: 1, text: '分散システムは難しいです。'.repeat(100) }]);
  assert.ok(japanese.length > 3);
  for (const c of japanese) assert.ok(estimateTokens(c.text) <= 300);
  const blob = 'x'.repeat(10_000);
  const pieces = splitPages([{ page: 1, text: blob }]);
  assert.equal(pieces.map((c) => c.text).join(''), blob);
  for (const c of pieces) assert.ok(estimateTokens(c.text) <= 300);
});
