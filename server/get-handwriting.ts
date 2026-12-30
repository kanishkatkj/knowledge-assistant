/** Downloads the model that reads handwriting (0.65 GB) and checks that this computer can run it. */
import { fileURLToPath } from 'node:url';
import { loadHandwriting } from './src/handwriting-model.ts';

console.log('Downloading the handwriting reader (0.65 GB). This can take a while.');
await loadHandwriting(process.env.MODEL_DIR ?? fileURLToPath(new URL('../data/models', import.meta.url)), true);
console.log('Done. Restart the app to use it.');
process.exit(0);
