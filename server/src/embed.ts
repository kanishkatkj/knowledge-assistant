import type { FeatureExtractionPipeline } from '@huggingface/transformers';

/** Turns text into 384 numbers. Texts with similar meanings get similar numbers. */
export interface Embedder {
  passages(texts: string[]): Promise<number[][]>;
  query(text: string): Promise<number[]>;
}

const MODEL = 'Xenova/multilingual-e5-small';
const BATCH = 4; // bigger batches are faster but need much more memory

/** Runs a free model inside this process. The first use downloads it into `cacheDir`. */
export function localEmbedder(cacheDir: string): Embedder {
  let loading: Promise<FeatureExtractionPipeline> | undefined;

  function model() {
    loading ??= (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = cacheDir;
      return pipeline('feature-extraction', MODEL, { dtype: 'q8' });
    })().catch((err) => {
      loading = undefined; // e.g. no internet: allow another try later
      throw err;
    });
    return loading;
  }

  async function embed(texts: string[]) {
    const run = await model();
    return (await run(texts, { pooling: 'mean', normalize: true })).tolist() as number[][];
  }

  return {
    // This model was trained with these labels and works worse without them.
    async passages(texts) {
      const result: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        result.push(...(await embed(texts.slice(i, i + BATCH).map((t) => `passage: ${t}`))));
      }
      return result;
    },
    query: async (text) => (await embed([`query: ${text}`]))[0],
  };
}

/** The form pgvector reads, e.g. "[0.1,0.2]" */
export const toVector = (numbers: number[]) => `[${numbers.join(',')}]`;
