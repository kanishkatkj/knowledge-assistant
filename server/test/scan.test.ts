import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { scanPage, scanPdf } from '../eval/scan.ts';
import { readPdf } from '../src/extract.ts';
import type { Storage } from '../src/storage.ts';

const LETTER = `Photosynthesis turns sunlight into sugar inside the leaves of green plants.
Roots bring water and minerals up from the soil.
A plant kept in a dark room slowly loses its colour.
Farmers rotate crops so that the soil can recover.`;

const read = (pdf: Buffer, wanted?: () => Promise<boolean>) =>
  readPdf({ read: async (_key, r) => Readable.from([pdf.subarray(r!.start, r!.end + 1)]) } as Storage, 'x', pdf.length, wanted);

test('reads scanned pages, even upside down, and keeps their page numbers', async () => {
  const pages = await read(scanPdf([scanPage(LETTER, 2), scanPage('', 0), scanPage(LETTER, 180)]));
  assert.deepEqual(pages!.map((p) => p.page), [1, 3]); // page 2 is blank
  for (const { text } of pages!) {
    assert.match(text, /turns sunlight into sugar/);
    assert.match(text, /rotate crops so that the soil can recover/);
  }
});

test('stops reading a scan when it is no longer wanted', async () => {
  let asked = 0;
  const pages = await read(scanPdf([scanPage(LETTER), scanPage(LETTER), scanPage(LETTER)]), async () => ++asked < 2);
  assert.equal(pages, undefined);
  assert.equal(asked, 2);
  // Anything still running would throw after the test, and the test runner reports that.
  await new Promise((r) => setTimeout(r, 200));
});
