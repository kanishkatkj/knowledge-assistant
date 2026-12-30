import { RawImage } from '@huggingface/transformers';
import { loadHandwriting } from './handwriting-model.ts';

// Bigger pictures took twice as long and were read slightly worse.
const LONG_SIDE = 1150;
const MAX_TOKENS = 1800;

const loading = loadHandwriting(process.argv[2]);
loading.catch(() => {}); // told to the app when it asks for a page

process.on('message', async (image: Uint8Array<ArrayBuffer>) => {
  try {
    const { processor, model } = await loading;
    let picture = await RawImage.fromBlob(new Blob([image]));
    const scale = LONG_SIDE / Math.max(picture.width, picture.height);
    if (scale < 1) picture = await picture.resize(Math.round(picture.width * scale), Math.round(picture.height * scale));
    const prompt = processor.apply_chat_template(
      [{ role: 'user', content: [{ type: 'image' }, { type: 'text', text: 'Text Recognition:' }] }] as never,
      { add_generation_prompt: true },
    );
    const inputs = await processor(prompt, picture);
    const output = await model.generate({ ...inputs, max_new_tokens: MAX_TOKENS, do_sample: false }) as { slice(...parts: unknown[]): never };
    const [text] = processor.batch_decode(output.slice(null, [inputs.input_ids.dims.at(-1), null]), { skip_special_tokens: true });
    process.send!({ text });
  } catch (err) {
    process.send!({ error: String(err) });
  }
});
process.on('disconnect', () => process.exit()); // the app is gone
