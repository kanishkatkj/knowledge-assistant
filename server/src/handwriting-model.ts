import { AutoModelForImageTextToText, AutoProcessor, env } from '@huggingface/transformers';
import { HANDWRITING_MODEL } from './handwriting.ts';

/** Loads the model from `dir`. With `download`, fetches what is missing first. */
export async function loadHandwriting(dir: string, download = false) {
  env.cacheDir = dir;
  env.allowRemoteModels = download;
  const local_files_only = !download;
  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(HANDWRITING_MODEL, { local_files_only }),
    AutoModelForImageTextToText.from_pretrained(HANDWRITING_MODEL, { local_files_only, dtype: 'q4f16', device: 'webgpu' }),
  ]);
  return { processor, model };
}
