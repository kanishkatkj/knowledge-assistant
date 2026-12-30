import { buffer } from 'node:stream/consumers';
import { extractText, getDocumentProxy, getResolvedPDFJS, inspectPages, renderPageAsImage } from 'unpdf';
import type { PDFDataRangeTransport, PDFDocumentProxy } from 'unpdf/pdfjs';
import type { HandwritingReader, OpenHandwriting } from './handwriting.ts';
import { logError } from './log.ts';
import { openReader, type PageReader } from './ocr.ts';
import type { Storage } from './storage.ts';

export interface Page {
  /** null for notes, which have no pages */
  page: number | null;
  text: string;
}

/** A problem that trying again won't fix. The message is shown to the user. */
export class UnreadableError extends Error {}

export const MAX_PAGES = 5000;
/** Every message for a file that the handwriting reader might be able to read starts like this. */
export const NEEDS_HANDWRITING = 'No readable text was found. Handwriting';
const PIECE = 1024 * 1024;
const LONG_SIDE = 2000; // pixels, about 170 per inch on an A4 page

/** Removes characters that Postgres refuses to store as text. */
export const cleanText = (text: string) => text.replaceAll('\u0000', '').toWellFormed();

/**
 * Reads a PDF piece by piece. Pages that are only pictures, like scans, are read from the picture.
 * What the reader for print can't read goes to the one for handwriting, if there is one.
 * Asks `wanted` between pages, and returns undefined once the answer is no.
 */
export async function readPdf(storage: Storage, key: string, size: number, wanted = async () => true, openHandwriting?: OpenHandwriting): Promise<Page[] | undefined> {
  const pdfjs = await getResolvedPDFJS();
  const source = new pdfjs.PDFDataRangeTransport(size, null);
  // The PDF library waits forever for a piece that fails, so a failure has to end the work from here.
  const failure = Promise.withResolvers<never>();
  failure.promise.catch(() => {});
  source.requestDataRange = (start: number, end: number) => {
    storage.read(key, { start, end: end - 1 }).then(buffer)
      .then((piece) => source.onDataRange(start, new Uint8Array(piece)))
      .catch((err) => failure.reject(new StorageError('A stored file could not be read.', { cause: err })));
  };
  let reader: Promise<PageReader> | undefined;
  let handwriting: HandwritingReader | undefined;
  try {
    return await Promise.race([readPages(source, wanted, () => (reader ??= openReader()), openHandwriting && (() => (handwriting ??= openHandwriting()))), failure.promise]);
  } finally {
    handwriting?.close();
    await (await reader?.catch(() => undefined))?.close();
  }
}

class StorageError extends Error {}

async function readPages(range: PDFDataRangeTransport, wanted: () => Promise<boolean>, reader: () => Promise<PageReader>, handwriting?: () => HandwritingReader) {
  let pdf;
  try {
    pdf = await getDocumentProxy({ range, rangeChunkSize: PIECE, disableAutoFetch: true, disableStream: true });
  } catch (err) {
    const locked = err instanceof Error && err.name === 'PasswordException';
    throw new UnreadableError(
      locked ? 'This PDF is locked with a password.' : 'This PDF is damaged and could not be read.',
    );
  }
  try {
    if (pdf.numPages > MAX_PAGES) throw new UnreadableError(`This PDF has more than ${MAX_PAGES} pages.`);
    const pages: Page[] = [];
    const reading = new Set<Promise<void>>();
    let failed: unknown;
    const readPicture = async (read: PageReader['read'], picture: Uint8Array) => {
      const print = await read(picture);
      if (print || !handwriting || !(await wanted())) return print;
      // The graphics card can be full for a moment, so one failure isn't the end.
      return handwriting().read(picture).catch(() => handwriting().read(picture));
    };
    for (let page = 1; page <= pdf.numPages; page++) {
      if (!(await wanted())) return undefined;
      const { text: [text] } = await extractText(pdf, { pages: [page] });
      const entry = { page, text: cleanText(text) };
      pages.push(entry);
      if (!(await isScan(pdf, page, text))) continue;
      const { size, read } = await reader();
      const picture = await drawPage(pdf, page);
      if (!picture) continue;
      // Wait for a free place, so pictures don't pile up in memory.
      if (reading.size >= size) await Promise.race(reading);
      const job: Promise<void> = readPicture(read, picture)
        .then((found) => { if (found.length > entry.text.length) entry.text = cleanText(found); })
        .catch((err) => { failed = err; logError(`Page ${page} could not be read:`, err); })
        .finally(() => reading.delete(job));
      reading.add(job);
    }
    await Promise.all(reading);
    if (!(await wanted())) return undefined; // stopped while the last pages were being read
    const readable = pages.filter((p) => p.text.trim());
    if (readable.length === 0) {
      if (failed) throw failed; // worth another try later
      throw new UnreadableError(handwriting ? 'No readable text was found.' : `${NEEDS_HANDWRITING} needs an extra download, see the README.`);
    }
    return readable;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/** A page with little or no text that is mostly covered by a picture. Scanner apps often add a line of their own. */
async function isScan(pdf: PDFDocumentProxy, page: number, text: string) {
  if ((text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) > 100) return false;
  try {
    const { pages: [look] } = await inspectPages(pdf, { pages: [page] });
    return look.imageCoverage > 0.4;
  } catch {
    return false; // a broken page shouldn't cost the person the rest of the book
  }
}

async function drawPage(pdf: PDFDocumentProxy, number: number) {
  try {
    const page = await pdf.getPage(number);
    const { width, height } = page.getViewport({ scale: 1 });
    const picture = await renderPageAsImage(pdf, number, {
      scale: LONG_SIDE / Math.max(width, height),
      format: 'jpeg', // saving as PNG takes five times as long
      quality: 0.9,
      canvasImport: () => import('@napi-rs/canvas'),
    });
    page.cleanup();
    return picture;
  } catch (err) {
    logError(`Page ${number} could not be drawn:`, err);
    return undefined;
  }
}
