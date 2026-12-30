import { fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { plainMath } from './math.ts';

export const HANDWRITING_MODEL = 'onnx-community/GLM-OCR-ONNX';
const PAGE_LIMIT_MS = 10 * 60_000; // a page takes seconds, unless the graphics card is very busy

/** Reads pages the normal reader can't, one at a time. Slower, and it needs a graphics card. */
export interface HandwritingReader {
  /** Gives an empty text when there is no writing on the page. */
  read(image: Uint8Array): Promise<string>;
  /** Frees the graphics card. */
  close(): void;
}

export type OpenHandwriting = () => HandwritingReader;

/** Gives nothing if the model isn't in the folder. */
export function localHandwriting(modelDir: string): OpenHandwriting | undefined {
  const file = path.join(modelDir, HANDWRITING_MODEL, 'onnx/decoder_model_merged_q4f16.onnx_data');
  return existsSync(file) ? () => openHandwriting(modelDir) : undefined;
}

/**
 * The model runs in a process of its own. If the graphics card fails, that process dies and the app
 * doesn't. Ending it is also the surest way to give back the memory the other model needs.
 */
export function openHandwriting(modelDir: string, script = path.join(import.meta.dirname, 'handwriting-worker.ts')): HandwritingReader {
  let child: ChildProcess | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let closed = false;

  function ask(image: Uint8Array) {
    if (closed) return Promise.resolve('');
    child ??= fork(script, [modelDir], { serialization: 'advanced' });
    const worker = child;
    return new Promise<string>((resolve, reject) => {
      const done = (finish: () => void) => {
        clearTimeout(timer);
        worker.off('message', onMessage).off('exit', onExit).off('error', onExit);
        finish();
      };
      const fail = (problem: string) => done(() => {
        worker.kill();
        if (child === worker) child = undefined; // the next page starts a new one
        if (closed) resolve('');
        else reject(new Error(problem));
      });
      const onMessage = (m: { text?: string; error?: string }) =>
        m.error === undefined ? done(() => resolve(tidy(m.text ?? ''))) : fail(m.error);
      const onExit = () => fail('The handwriting reader stopped.');
      const timer = setTimeout(() => fail('The handwriting reader took too long.'), PAGE_LIMIT_MS);
      worker.on('message', onMessage).on('exit', onExit).on('error', onExit);
      worker.send(image, (err) => { if (err) onExit(); });
    });
  }

  return {
    read(image) {
      const job = last.then(() => ask(image));
      last = job.catch(() => {});
      return job;
    },
    close() {
      closed = true;
      child?.kill();
    },
  };
}

/** Plain text, without the marks a model adds and without lines it got stuck on. */
export function tidy(answer: string) {
  const lines: string[] = [];
  for (const line of plainMath(answer.replace(/^```\w*$/gm, '')).split('\n').map((l) => l.trim())) {
    if (line && line === lines.at(-1)) continue;
    if (line || lines.at(-1)) lines.push(line);
  }
  const text = lines.join('\n').trim();
  // On a drawing it answers with a letter or two.
  return (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 10 ? '' : text;
}
