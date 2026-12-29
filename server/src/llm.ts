import { existsSync } from 'node:fs';
import { logError } from './log.ts';

export interface Prompt {
  system: string;
  user: string;
  maxTokens: number;
  signal?: AbortSignal;
  /** Always pick the likeliest word, for judging and sorting instead of writing. */
  exact?: boolean;
}

/** An AI model that writes text. The rest of the app doesn't know which one it is. */
export interface Llm {
  /** Writes an answer, passing on each piece as it is written. */
  write(prompt: Prompt, onText?: (text: string) => void): Promise<string>;
  /** Fills in a form: the reply always has the shape of `schema`. Several times slower per word than `write`. */
  fill<T>(prompt: Prompt, schema: object): Promise<T>;
  /** Gets ready before the first question. Returns true once there is nothing to wait for. */
  warmUp?(): boolean;
}

/** Passages, history and the answer must all fit in this many tokens. */
export const CONTEXT_TOKENS = 12_000;

/** Runs a downloaded model on this computer, on the graphics card if it has one. */
export function localLlm(file: string): Llm | undefined {
  if (!existsSync(file)) return undefined;
  let loading: ReturnType<typeof load> | undefined;
  let loaded = false;

  async function load() {
    const { getLlama, LlamaChatSession, QwenChatWrapper } = await import('node-llama-cpp');
    const llama = await getLlama({ logLevel: 'error' as never });
    if (!llama.gpu) console.warn('No usable graphics card, so answers will be very slow. See the README.');
    const model = await llama.loadModel({ modelPath: file });
    const context = await model.createContext({ contextSize: CONTEXT_TOKENS });
    const sequence = context.getSequence();
    // Skips the model's long "thinking" text, which is slow and not needed for reading passages.
    const chatWrapper = new QwenChatWrapper({ thoughts: 'discourage' });
    loaded = true;
    return { llama, newChat: (systemPrompt: string) =>
      new LlamaChatSession({ contextSequence: sequence, systemPrompt, chatWrapper, autoDisposeSequence: false }) };
  }

  const ready = () => (loading ??= load().catch((err) => { loading = undefined; throw err; }));

  // The graphics card handles one request at a time, so the others wait in line.
  let line: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = line.then(work);
    line = result.catch(() => {});
    return result;
  }

  return {
    warmUp() {
      ready().catch((err) => logError('Loading the AI model failed:', err));
      return loaded;
    },
    write: (prompt, onText) =>
      inTurn(async () => {
        prompt.signal?.throwIfAborted();
        const chat = (await ready()).newChat(prompt.system);
        try {
          return await chat.prompt(prompt.user, {
            maxTokens: prompt.maxTokens, signal: prompt.signal, temperature: prompt.exact ? 0 : 0.2, onTextChunk: onText,
          });
        } finally {
          chat.dispose();
        }
      }),
    fill: <T>(prompt: Prompt, schema: object) =>
      inTurn(async () => {
        prompt.signal?.throwIfAborted();
        const { llama, newChat } = await ready();
        const grammar = await llama.createGrammarForJsonSchema(schema as never);
        const chat = newChat(prompt.system);
        try {
          const text = await chat.prompt(prompt.user, {
            maxTokens: prompt.maxTokens, signal: prompt.signal, temperature: 0, grammar: grammar as never,
          });
          return JSON.parse(text) as T;
        } finally {
          chat.dispose();
        }
      }),
  };
}
