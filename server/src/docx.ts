import { unzipSync } from 'fflate';
import { cleanText, UnreadableError } from './extract.ts';

const MAX_TEXT = 20 * 1024 * 1024; // unpacked; a book of 500 pages is around 5 MB

const MAX_TAGS = 1_000_000;
const MAX_DEPTH = 200;

interface Tag {
  name: string;
  attributes: string;
  inside: (Tag | string)[];
}

/**
 * The text of a Word file. A .docx is a zip file with the text in an XML file inside. Tables, lists
 * and equations are written as plain text. Pictures can't be, so they are only counted.
 */
export function readDocx(file: Uint8Array): { text: string; pictures: number } {
  let parts;
  try {
    // Only the text is unpacked, and only if it says it is small. A tiny zip file can hold gigabytes.
    parts = Object.values(unzipSync(file, { filter: (f) => /^word\/document\d*\.xml$/.test(f.name) && f.originalSize <= MAX_TEXT }));
  } catch {
    throw new UnreadableError('This Word file is damaged and could not be read.');
  }
  if (!parts[0]) throw new UnreadableError('This Word file could not be read. Save it as a PDF in Word, and upload that.');
  const root = parseXml(new TextDecoder().decode(parts[0]));
  const text = blocks(root).split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: cleanText(text), pictures: count(root) };
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (text: string) => text.replace(/&(#x?[\da-f]+|\w+);/gi, (all, code: string) => {
  if (code[0] !== '#') return ENTITIES[code] ?? all;
  const number = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return number <= 0x10ffff ? String.fromCodePoint(number) : '';
});

/**
 * Just enough XML for Word files. Nothing in the file can make it open another file or address.
 * No part of the pattern reads past the next <, so a broken file can't make it scan the text over and over.
 */
function parseXml(xml: string): Tag {
  const root: Tag = { name: '', attributes: '', inside: [] };
  const open = [root];
  let count = 0;
  for (const [, comment, close, name, attributes, text] of xml.matchAll(/(<[?!][^<>]*>)|<(\/?)([\w:.-]+)((?:"[^"<]*"|'[^'<]*'|[^"'<>])*)>|([^<]+)/g)) {
    if (comment) continue;
    if (text) open.at(-1)!.inside.push(decode(text));
    else if (close) {
      if (open.length > 1) open.pop();
    } else if (name) {
      const tag: Tag = { name, attributes, inside: [] };
      open.at(-1)!.inside.push(tag);
      if (!attributes.endsWith('/')) open.push(tag);
      if (++count > MAX_TAGS || open.length > MAX_DEPTH) throw new UnreadableError('This Word file is damaged and could not be read.');
    }
  }
  return root;
}

const tags = (tag: Tag) => tag.inside.filter((t) => typeof t !== 'string');
const find = (tag: Tag | undefined, ...path: string[]): Tag | undefined =>
  path.reduce<Tag | undefined>((at, name) => at && tags(at).find((t) => t.name === name), tag);
const value = (tag: Tag | undefined) => /\b[mw]:val=["']([^"']*)/.exec(tag?.attributes ?? '')?.[1];

// Word writes some things twice, for old versions. The second one is skipped.
const SKIP = new Set(['mc:Fallback', 'w:del', 'w:instrText', 'w:pPr', 'w:rPr', 'm:ctrlPr']);

/** Paragraphs and tables, each on lines of their own. */
function blocks(tag: Tag): string {
  let text = '';
  for (const t of tags(tag)) {
    if (SKIP.has(t.name)) continue;
    if (t.name === 'w:p') text += paragraph(t);
    else if (t.name === 'w:tbl') text += `\n${table(t)}\n\n`;
    else text += blocks(t);
  }
  return text;
}

function paragraph(p: Tag) {
  const style = find(p, 'w:pPr');
  const heading = /^(heading|title)/i.test(value(find(style, 'w:pStyle')) ?? '');
  const text = inline(p).trim();
  if (!text) return '\n';
  return `${heading ? '\n' : ''}${find(style, 'w:numPr') && !heading ? '- ' : ''}${text}\n`;
}

/** One line per row, with | between the cells. */
function table(t: Tag): string {
  const rows: string[] = [];
  const collect = (tag: Tag) => {
    for (const row of tags(tag)) {
      if (row.name !== 'w:tr') {
        if (row.name === 'w:sdt' || row.name === 'w:sdtContent') collect(row);
        continue;
      }
      const cells = tags(row).filter((c) => c.name === 'w:tc').map((c) => blocks(c).split('\n').map((line) => line.trim()).filter(Boolean).join(' '));
      if (cells.some(Boolean)) rows.push(cells.join(' | '));
    }
  };
  collect(t);
  return rows.join('\n');
}

const inline = (tag: Tag): string => tags(tag).map(piece).join('');

function piece(t: Tag): string {
  if (SKIP.has(t.name)) return '';
  switch (t.name) {
    case 'w:t': case 'm:t': return t.inside.filter((x) => typeof x === 'string').join('');
    case 'w:tab': return '\t';
    case 'w:br': case 'w:cr': return '\n';
    case 'w:noBreakHyphen': return '-';
    case 'w:p': return `\n${inline(t).trim()}\n`; // a text box inside a paragraph
    case 'w:tbl': return `\n${table(t)}\n`;
    // Equations
    case 'm:oMathPara': return `\n${inline(t)}\n`;
    case 'm:f': return `${group(find(t, 'm:num'))}/${group(find(t, 'm:den'))}`;
    case 'm:sSup': return `${part(t, 'm:e')}^${group(find(t, 'm:sup'))}`;
    case 'm:sSub': return `${part(t, 'm:e')}_${group(find(t, 'm:sub'))}`;
    case 'm:sSubSup': return `${part(t, 'm:e')}_${group(find(t, 'm:sub'))}^${group(find(t, 'm:sup'))}`;
    case 'm:rad': return `${group(find(t, 'm:deg'))}√${group(find(t, 'm:e'))}`;
    case 'm:nary': {
      const [from, to] = [group(find(t, 'm:sub')), group(find(t, 'm:sup'))];
      const sign = value(find(t, 'm:naryPr', 'm:chr')) ?? '∫';
      return `${decode(sign)}${from && `_${from}`}${to && `^${to}`} ${part(t, 'm:e')}`;
    }
    case 'm:d': {
      const sign = (name: string, usual: string) => decode(value(find(t, 'm:dPr', name)) ?? usual);
      return sign('m:begChr', '(') + tags(t).filter((e) => e.name === 'm:e').map(inline).join(sign('m:sepChr', '|')) + sign('m:endChr', ')');
    }
    default: return inline(t);
  }
}

const part = (t: Tag, name: string) => {
  const found = find(t, name);
  return found ? inline(found) : '';
};
/** In brackets, unless it is a single number or word: (a+b)/2 */
function group(t: Tag | undefined) {
  const text = t ? inline(t).trim() : '';
  return /^[\p{L}\p{N}.]*$/u.test(text) ? text : `(${text})`;
}

function count(tag: Tag): number {
  return tags(tag).reduce((n, t) => n + (SKIP.has(t.name) ? 0 : (t.name === 'pic:pic' || t.name === 'v:imagedata' ? 1 : 0) + count(t)), 0);
}
