import { buffer } from 'node:stream/consumers';
import { extractText, getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import type { PDFDataRangeTransport } from 'unpdf/pdfjs';
import type { Storage } from './storage.ts';

export interface Page {
  /** null for notes, which have no pages */
  page: number | null;
  text: string;
}

/** A problem that trying again won't fix. The message is shown to the user. */
export class UnreadableError extends Error {}

const MAX_PAGES = 5000;
const PIECE = 1024 * 1024;

/** Removes characters that Postgres refuses to store as text. */
export const cleanText = (text: string) => text.replaceAll('\u0000', '').toWellFormed();

/** Reads a PDF piece by piece. Pictures are most of a big book, and those pieces are never fetched. */
export async function readPdf(storage: Storage, key: string, size: number): Promise<Page[]> {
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
  return Promise.race([readPages(source), failure.promise]);
}

class StorageError extends Error {}

async function readPages(range: PDFDataRangeTransport) {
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
    const { text } = await extractText(pdf, { mergePages: false });
    const pages = text.map((t, i) => ({ page: i + 1, text: cleanText(t) })).filter((p) => p.text.trim());
    if (pages.length === 0) {
      throw new UnreadableError('This PDF has no text to search. It may be a scan or photos of pages.');
    }
    return pages;
  } finally {
    await pdf.loadingTask.destroy();
  }
}
