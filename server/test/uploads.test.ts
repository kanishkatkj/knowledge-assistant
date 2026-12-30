import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { zipSync, strToU8 } from 'fflate';
import sharp from 'sharp';
import { readDocx } from '../src/docx.ts';
import { makePdf, startApp } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
before(async () => { app = await startApp(); });
after(() => app.stop());

const form = (files: [name: string, content: string | Uint8Array][], title?: string) => {
  const f = new FormData();
  if (title) f.append('title', title);
  for (const [name, content] of files) f.append('file', new Blob([content as Uint8Array<ArrayBuffer>]), name);
  return f;
};
const docx = (body: string) => zipSync({
  '[Content_Types].xml': strToU8('<Types/>'),
  'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document><w:body>${body}</w:body></w:document>`),
});
const p = (text: string, style = '') => `<w:p>${style && `<w:pPr>${style}</w:pPr>`}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

function photo(lines: string[], width = 1400, height = 1000) {
  const canvas = createCanvas(width, height);
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, width, height);
  c.fillStyle = '#111';
  c.font = '44px Arial';
  lines.forEach((line, i) => c.fillText(line, 90, 160 + i * 80));
  return canvas.toBuffer('image/png');
}

test('a photo of a page becomes searchable, the right way up and without its location', async () => {
  const v = await app.user('photo@example.com');
  // As a phone saves it: the picture lies on its side, with a note about how it was held.
  const jpeg = await sharp(photo(['A quorum is a majority of all replicas.', 'It keeps the copies in agreement.', 'Every write needs a quorum.']))
    .rotate(270).withExif({ IFD0: { Orientation: '6' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '23/1 4/1 37/1' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const made = await v.call('POST', '/sources/files', form([['IMG_2041.jpg', jpeg]]));
  assert.equal(made.status, 201);
  assert.deepEqual([made.json.source.title, made.json.source.type], ['IMG_2041', 'pdf']);
  await app.indexer.idle();
  const { rows } = await app.db.query<{ text: string; page: number }>('SELECT text, page FROM chunks WHERE source_id = $1', [made.json.source.id]);
  assert.match(rows[0].text, /quorum is a majority of all replicas/i);
  assert.equal(rows[0].page, 1);
  const file = (await v.call('GET', `/sources/${made.json.source.id}/file`)).text;
  assert.ok(file.startsWith('%PDF-'));
  assert.ok(!file.includes('Exif'));
  assert.match(file, /MediaBox\[0 0 842\.00 6/); // wide, as the person saw it
});

test('several pictures become one file with a page for each', async () => {
  const v = await app.user('photos@example.com');
  const pages = [photo(['Caching keeps copies of data nearby.', 'It makes reading faster.']), photo(['Backups protect data from mistakes.', 'Test them every month.'])];
  const made = await v.call('POST', '/sources/files', form([['a.png', pages[0]], ['b.png', pages[1]]], 'Chapter 3'));
  assert.equal(made.json.source.title, 'Chapter 3');
  await app.indexer.idle();
  const { rows } = await app.db.query<{ text: string; page: number }>('SELECT text, page FROM chunks WHERE source_id = $1 ORDER BY page', [made.json.source.id]);
  assert.deepEqual(rows.map((r) => r.page), [1, 2]);
  assert.match(rows[0].text, /caching/i);
  assert.match(rows[1].text, /backups/i);
});

test('a Word file becomes a note that can be found and edited', async () => {
  const v = await app.user('word@example.com');
  const file = docx(p('Unit 1', '<w:pStyle w:val="Heading1"/>') + p('Replicas hold copies of the same data.') + '<w:p><w:r><w:drawing><pic:pic/></w:drawing></w:r></w:p>');
  const made = await v.call('POST', '/sources/files', form([['Résumé notes.docx', file]]));
  assert.equal(made.status, 201);
  assert.deepEqual([made.json.source.type, made.json.source.title], ['note', 'Résumé notes']);
  assert.match(made.json.notice, /without its picture\. To keep it/);
  await app.indexer.idle();
  assert.equal((await v.call('POST', '/search', { query: 'replicas' })).json.results[0].source_id, made.json.source.id);
  assert.equal((await v.call('GET', `/sources/${made.json.source.id}`)).json.source.body, 'Unit 1\nReplicas hold copies of the same data.');
  assert.equal((await v.call('PUT', `/sources/${made.json.source.id}`, { title: 'New', body: 'Changed' })).status, 200);
});

test('Word text keeps lists, tables, equations and special letters', () => {
  const m = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
  const cell = (text: string) => `<w:tc>${p(text)}</w:tc>`;
  const { text, pictures } = readDocx(docx([
    p('Lists', '<w:pStyle w:val="Heading2"/>'),
    p('First &amp; &#8220;best&#x201D;', '<w:numPr/>'),
    p('Second', '<w:numPr/>'),
    `<w:tbl><w:tr>${cell('Name')}${cell('Bits')}</w:tr><w:tr>${cell('IPv4')}${cell('32')}</w:tr></w:tbl>`,
    `<w:p><w:r><w:t>Mean: </w:t></w:r><m:oMath>${m('x=')}<m:f><m:num>${m('a+b')}</m:num><m:den>${m('2')}</m:den></m:f></m:oMath></w:p>`,
    `<w:p><m:oMath><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${m('i=1')}</m:sub><m:sup>${m('n')}</m:sup><m:e><m:sSup><m:e>${m('x')}</m:e><m:sup>${m('2')}</m:sup></m:sSup></m:e></m:nary></m:oMath></w:p>`,
    '<w:p><w:r><w:t>Kept</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del><w:r><w:instrText>PAGE</w:instrText></w:r></w:p>',
    `<w:p><mc:AlternateContent><mc:Choice><w:txbxContent>${p('In a box')}</w:txbxContent></mc:Choice><mc:Fallback>${p('In a box')}</mc:Fallback></mc:AlternateContent></w:p>`,
  ].join('')));
  assert.equal(text, 'Lists\n- First & “best”\n- Second\n\nName | Bits\nIPv4 | 32\n\nMean: x=(a+b)/2\n∑_(i=1)^n x^2\nKept\nIn a box');
  assert.equal(pictures, 0);
});

test('a Word file made to be slow is refused or read quickly', () => {
  const nested = (open: string, close: string, times: number) => open.repeat(times) + close.repeat(times);
  const bodies = [
    `<w:p>${nested('<m:rad><m:deg>', '</m:deg></m:rad>', 90)}</w:p>`, // each level once took twice as long
    nested('<w:p>', '</w:p>', 5000),
    '<a '.repeat(3_000_000),
    '<!--'.repeat(3_000_000),
    "<a b='".repeat(2_000_000),
    p(' '.repeat(5_000_000) + 'x'),
    `<w:tbl><w:tr><w:tc>${p(' '.repeat(5_000_000) + 'x')}</w:tc></w:tr></w:tbl>`,
    '<a/>'.repeat(4_000_000),
  ];
  for (const [i, body] of bodies.entries()) {
    const file = docx(body);
    const start = performance.now();
    try { readDocx(file); } catch (err) { assert.match(String(err), /damaged/); }
    const took = performance.now() - start;
    assert.ok(took < 5000, `file ${i} took ${took} ms`);
  }
});

test('refuses what it cannot use, and says what to do instead', async () => {
  const v = await app.user('refused@example.com');
  const send = async (...files: [string, string | Uint8Array][]) => {
    const { status, json } = await v.call('POST', '/sources/files', form(files));
    assert.equal(status, 400, JSON.stringify(json));
    return json.error as string;
  };
  const png = photo(['x'], 100, 100);
  assert.match(await send(['old.doc', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1])]), /save it as \.docx or PDF/);
  assert.match(await send(['me.heic', '\0\0\0\x18ftypheic\0\0\0\0']), /HEIC/);
  assert.match(await send(['page.png', '<svg xmlns="http://www.w3.org/2000/svg"/>']), /Choose a PDF, a picture/);
  assert.match(await send(['broken.png', png.subarray(0, 60)]), /damaged/);
  assert.match(await send(['a.png', png], ['b.pdf', makePdf(['x'])]), /Only pictures/);
  assert.match(await send(['a.png', png], ['b.png', png.subarray(0, 60)]), /Picture 2 is damaged/);
  assert.match(await send(['sheet.docx', zipSync({ 'xl/workbook.xml': strToU8('<x/>') })]), /could not be read/);
  assert.match(await send(['cut.docx', docx(p('hello')).subarray(0, 80)]), /damaged/);
  assert.match(await send(['empty.docx', docx('<w:p/>')]), /no text/);
  assert.match(await send(['long.docx', docx(p('word '.repeat(50_000)))]), /too long/);
  // 60 MB of nothing in a file of 60 KB
  const bomb = docx(p(' '.repeat(60 * 1024 * 1024)));
  assert.ok(bomb.length < 100_000);
  assert.match(await send(['bomb.docx', bomb]), /could not be read/);
  assert.deepEqual((await v.call('GET', '/sources')).json.sources, []);
});
