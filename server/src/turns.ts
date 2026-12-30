import type { OpenHandwriting } from './handwriting.ts';
import type { Llm } from './llm.ts';

/**
 * Two models on one graphics card slow each other down so much that a page can take minutes. So work
 * nobody is waiting for, given to the `llm` this returns, pauses while a file is being read.
 */
export function takeTurns(llm: Llm, open: OpenHandwriting): { llm: Llm; open: OpenHandwriting } {
  let reading = 0;
  let free = Promise.withResolvers<void>();

  async function wait(signal?: AbortSignal) {
    while (reading > 0) {
      signal?.throwIfAborted();
      const stopped = Promise.withResolvers<void>();
      signal?.addEventListener('abort', () => stopped.resolve(), { once: true });
      await Promise.race([free.promise, stopped.promise]);
    }
    signal?.throwIfAborted();
  }

  return {
    llm: {
      ...llm,
      write: async (prompt, onText) => { await wait(prompt.signal); return llm.write(prompt, onText); },
      fill: async (prompt, schema) => { await wait(prompt.signal); return llm.fill(prompt, schema); },
    },
    open() {
      const reader = open();
      let closed = false;
      reading++;
      return {
        read: (image) => reader.read(image),
        close() {
          reader.close();
          if (closed) return;
          closed = true;
          if (--reading > 0) return;
          free.resolve();
          free = Promise.withResolvers();
        },
      };
    },
  };
}
