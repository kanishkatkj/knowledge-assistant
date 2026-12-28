import { extractText, getDocumentProxy } from 'unpdf';

export interface Page {
  /** null for notes, which have no pages */
  page: number | null;
  text: string;
}

/** A problem that trying again won't fix. The message is shown to the user. */
export class UnreadableError extends Error {}

const MAX_PAGES = 2000;

/** Removes characters that Postgres refuses to store as text. */
export const cleanText = (text: string) => text.replaceAll('\u0000', '').toWellFormed();

export async function readPdf(data: Buffer): Promise<Page[]> {
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(data));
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
