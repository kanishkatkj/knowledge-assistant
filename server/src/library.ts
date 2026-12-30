import type { Exchange } from './answer.ts';
import type { Db } from './db.ts';

type Kind = 'note' | 'pdf';

const NOTE = /^notes?$/;
const PDF = /^(pdfs?|books?|textbooks?)$/;
const ANY = /^(documents?|docs?|files?|sources?|items?|things?|library)$/;
const COUNT = /\b(how many|number of|total|count)\b/;
const LIST = /\b(list|show|which|what|whats|name|names|titles)\b/;
const FILLER = new Set(
  `how many much number of total count list show which what whats name names titles me tell give all every the a an and or
   is are was there do does did i ive my mine we have has had having got own in inside on to from this that these those here app
   as now right currently current at moment present so far today still saved stored uploaded added upload exactly altogether
   overall please can could you your u hey hi ok okay just only know want see contain contains`.split(/\s+/),
);

/**
 * Recognises questions about the library itself, like "how many PDFs do I have?".
 * Every word has to be one of the known ones. A single other word means the question may be
 * about what the documents say, as in "how many documents does a court need?".
 */
export function aboutLibrary(question: string): { count: boolean; kind?: Kind } | undefined {
  const text = question.toLowerCase().replace(/['’]/g, '');
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const isThing = (w: string) => NOTE.test(w) || PDF.test(w) || ANY.test(w);
  if (!words.some(isThing) || !words.every((w) => isThing(w) || FILLER.has(w))) return undefined;
  const count = COUNT.test(text);
  if (!count) {
    // "What is a library?" is not about this one.
    if (!/\b(my|mine|i|ive|we|here|app|list|show)\b/.test(text)) return undefined;
    // "What is in my notes?" asks what they say, and "which PDF" on its own asks nothing we can list.
    if (!LIST.test(text) || !words.some((w) => w === 'library' || (isThing(w) && w.endsWith('s')))) return undefined;
    if (/\b(in|inside) (all |the |these |those )*(my )?(notes?|pdfs?|books?|textbooks?|documents?|docs?|files?|sources?)\b/.test(text)) return undefined;
    if (/\b(do|does|did) (all |the |these |those )*(my )?(?!i |we )\w+ (have|contain)\b/.test(text) && !/\blibrary (have|contain)\b/.test(text)) return undefined;
  }
  const note = words.some((w) => NOTE.test(w));
  const pdf = words.some((w) => PDF.test(w));
  return { count, kind: note === pdf ? undefined : note ? 'note' : 'pdf' };
}

const SHOWN = 20;

/** Answers from the database. No AI is involved, because small models can't count reliably. */
export async function answerAboutLibrary(db: Db, userId: string, question: string, kind?: Kind): Promise<Exchange> {
  const { rows } = await db.query<{ id: string; title: string; type: Kind; status: string }>(
    'SELECT id, title, type, status FROM sources WHERE user_id = $1 ORDER BY added_at DESC, id',
    [userId],
  );
  const notes = rows.filter((r) => r.type === 'note').length;
  const pdfs = rows.length - notes;
  const asked = kind ? rows.filter((r) => r.type === kind) : rows;
  const say = (answer: string) => ({ question, answer, found: true, citations: [] });
  if (rows.length === 0) return say('Your library is empty. Add a note or upload a file to get started.');
  if (asked.length === 0) {
    return say(kind === 'note' ? `You haven't written any notes in the app yet. You have ${some(pdfs, 'PDF')}.` : `You have no PDFs yet. You have ${some(notes, 'note')}.`);
  }

  const total = kind
    ? some(asked.length, kind === 'pdf' ? 'PDF' : 'note')
    : notes === 0 ? some(pdfs, 'PDF')
    : pdfs === 0 ? some(notes, 'note')
    : `${some(rows.length, 'document')}`;
  const waiting = asked.filter((r) => r.status === 'queued' || r.status === 'processing').length;
  const failed = asked.filter((r) => r.status === 'failed').length;
  const answer = [
    `You have ${total} in your library${!kind && notes > 0 && pdfs > 0 ? `: ${some(pdfs, 'PDF')} and ${some(notes, 'note')}` : ''}.`,
    waiting > 0 && `${waiting} ${waiting === 1 ? 'is' : 'are'} still being read, so I can't answer from ${waiting === 1 ? 'it' : 'them'} yet.`,
    failed > 0 && `${failed} couldn't be read, so I can't answer from ${failed === 1 ? 'it' : 'them'}.`,
    asked.length > SHOWN && `These are the newest ${SHOWN}.`,
  ].filter(Boolean).join(' ');
  return {
    question,
    answer,
    found: true,
    citations: asked.slice(0, SHOWN).map((r, i) => ({ number: i + 1, source_id: r.id, title: r.title, type: r.type, page: null })),
  };
}

const some = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
