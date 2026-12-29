export interface User {
  id: string;
  email: string;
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
  preview?: string | null;
  body?: string | null;
}

export interface SearchResult {
  source_id: string;
  title: string;
  type: 'note' | 'pdf';
  page: number | null;
  /** Matching words are between \u0002 and \u0003. */
  extract: string;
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
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Something went wrong. Try again.');
  return data as T;
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.');

/** Asks a question. `onProgress` gets each piece of the answer as it arrives. */
export async function ask(
  question: string,
  conversation_id: string | undefined,
  signal: AbortSignal,
  onProgress: (event: Progress) => void,
): Promise<Done> {
  const lost = new ApiError(0, 'The connection was lost before the answer was finished. Try again.');
  let res: Response;
  try {
    res = await fetch('/api/conversations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, conversation_id }),
      signal,
    });
  } catch {
    throw lost;
  }
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error ?? 'Something went wrong. Try again.');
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
      const event = JSON.parse(line) as Progress | Done | { type: 'error'; error: string };
      if (event.type === 'done') return event;
      if (event.type === 'error') throw new ApiError(500, event.error);
      onProgress(event);
    }
  }
}
