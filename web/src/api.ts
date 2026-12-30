export interface User {
  id: string;
  email: string;
  /** A visitor trying the app with sample files. */
  demo: boolean;
}

export interface Source {
  id: string;
  type: 'note' | 'pdf';
  title: string;
  file_size: number | null;
  status: 'queued' | 'processing' | 'ready' | 'failed';
  problem: string | null;
  added_at: string;
  last_opened_at: string | null;
  category_id: string | null;
  preview?: string | null;
  body?: string | null;
}

export interface Category {
  id: string;
  name: string;
}

export interface SearchResult {
  source_id: string;
  title: string;
  type: 'note' | 'pdf';
  page: number | null;
  /** Matching words are between \u0002 and \u0003. */
  extract: string;
}

export interface FoundSticky {
  id: string;
  source_id: string;
  title: string;
  page: number;
  color: string;
  body: string;
}

export interface Citation {
  number: number;
  source_id: string;
  title: string;
  type: 'note' | 'pdf';
  page: number | null;
  last_page?: number;
}

export interface Exchange {
  question: string;
  answer: string;
  found: boolean;
  citations: Citation[];
}

export interface Side {
  source_id: string;
  title: string;
  type: 'note' | 'pdf';
  page: number | null;
  quote: string;
}

export interface Comparison {
  id: string;
  relation: 'agree' | 'conflict';
  a: Side;
  b: Side;
}

export interface Conversation {
  id: string;
  title: string;
  last_used: string;
}

type Progress =
  | { type: 'status'; text: string }
  | { type: 'citations'; citations: Citation[] }
  | { type: 'text'; text: string };
type Done = { type: 'done'; conversation_id: string; exchange: Exchange };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Calls the API and turns every failure into an ApiError with a readable message. */
export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body && !form ? { 'content-type': 'application/json' } : undefined,
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? failed(res.status));
  return data as T;
}

/** What the file picker offers. The server checks what a file really is. */
export const UPLOADS = '.pdf,.docx,.jpg,.jpeg,.png,.webp,.gif,application/pdf,image/jpeg,image/png,image/webp,image/gif';
export const isPicture = (file: File) => file.type.startsWith('image/');

interface Uploaded {
  source: Source;
  /** Something the person should know, like pictures that were left out. */
  notice?: string;
}

/**
 * Uploads a PDF, a Word file, or pictures that become one PDF. Uses XMLHttpRequest because fetch
 * can't report how much has been sent.
 */
export function uploadFile(files: File[], onProgress: (percent: number) => void, title = ''): Promise<Uploaded> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    if (title) form.append('title', title);
    for (const file of files) form.append('file', file);
    const req = new XMLHttpRequest();
    req.open('POST', '/api/sources/files');
    req.responseType = 'json';
    req.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.floor((e.loaded / e.total) * 100)); };
    req.onload = () => {
      if (req.status === 201) resolve(req.response);
      else reject(new ApiError(req.status, req.response?.error ?? failed(req.status)));
    };
    req.onerror = () => reject(new ApiError(0, 'The upload was interrupted. Check your connection and try again.'));
    req.send(form);
  });
}

/** For replies without a message of their own. 502 to 504 mean the server behind the address isn't answering. */
const failed = (status: number) =>
  status >= 502 && status <= 504 ? "The server can't be reached right now. Try again in a few seconds." : 'Something went wrong. Try again.';

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.');

/** Asks a question. `onProgress` gets each piece of the answer as it arrives. */
export const ask = (
  question: string,
  conversation_id: string | undefined,
  signal: AbortSignal,
  onProgress: (event: Progress) => void,
) => stream<Progress, Done>('/conversations', { question, conversation_id }, signal, onProgress);

type SortProgress = { type: 'progress'; done: number; total: number };

/** Lets the app put files into categories. */
export const sortLibrary = (by: 'subject' | 'kind' | 'rest', signal: AbortSignal, onProgress: (event: SortProgress) => void) =>
  stream<SortProgress, { type: 'done' }>('/categories/organise', { by }, signal, onProgress);

/** For work that takes a while: the server replies with one event per line, and the last one is "done". */
async function stream<P extends { type: string }, D extends { type: 'done' }>(
  path: string,
  body: unknown,
  signal: AbortSignal,
  onProgress: (event: P) => void,
): Promise<D> {
  const lost = new ApiError(0, 'The connection was lost before this was finished. Try again.');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw lost;
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error ?? failed(res.status));
  }
  // One JSON object per line. A piece from the network can end in the middle of a line.
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw lost; });
    if (done) throw lost;
    const lines = (rest + value).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      const event = JSON.parse(line) as P | D | { type: 'error'; error: string };
      if (event.type === 'done') return event as D;
      if (event.type === 'error') throw new ApiError(500, (event as { error: string }).error);
      onProgress(event as P);
    }
  }
}

export type QuizMode = 'choice' | 'cards';

export interface QuizSummary {
  id: string;
  title: string;
  mode: QuizMode;
  created_at: string;
  /** The time limit, when there is one. */
  seconds: number | null;
  finished: boolean;
  total: number;
  answered: number;
  correct: number;
}

export interface Topic {
  topic: string;
  total: number;
  correct: number;
}

/** One question. Everything after `options` only comes once it is answered, or with a flashcard. */
export interface QuizItem {
  id: string;
  question: string;
  topic: string;
  options: string[];
  correct?: boolean | null;
  picked?: number | null;
  answer?: number;
  quote?: string;
  source_id?: string;
  title?: string;
  page?: number | null;
}

interface QuizWanted {
  mode: QuizMode;
  count: number;
  minutes?: number;
  source_ids?: string[];
  first_page?: number;
  last_page?: number;
  review?: true;
  topic?: string;
}

/** Makes a quiz and gives its id. New questions take a few seconds each. */
export const makeQuiz = (wanted: QuizWanted, signal: AbortSignal, onProgress: (event: SortProgress) => void) =>
  stream<SortProgress, { type: 'done'; quiz_id: string }>('/quizzes', wanted, signal, onProgress).then((r) => r.quiz_id);

export interface Syllabus {
  id: string;
  source_id: string;
  title: string;
  checked_at: string | null;
  /** Files were added after the last check. */
  outdated: boolean;
  total: number;
  covered: number;
}

export interface SyllabusTopic {
  id: string;
  unit: string;
  name: string;
  /** Empty when it hasn't been checked, or when the file it was found in is gone. */
  state: 'covered' | 'mentioned' | 'missing' | null;
  source_id: string | null;
  title: string | null;
  page: number | null;
  quote: string | null;
}

type CheckProgress = { type: 'progress'; step: 'read' | 'check'; done: number; total: number };

/** Reads a new syllabus or checks a known one again, and gives its id. */
export const checkSyllabus = (what: { source_id: string } | { id: string }, signal: AbortSignal, onProgress: (event: CheckProgress) => void) =>
  stream<CheckProgress, { type: 'done'; syllabus_id: string }>(
    'id' in what ? `/syllabuses/${what.id}/check` : '/syllabuses', 'id' in what ? {} : what, signal, onProgress,
  ).then((r) => r.syllabus_id);
