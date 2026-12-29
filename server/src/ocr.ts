import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import type { Scheduler } from 'tesseract.js';

// Real text scored above 70 in tests, and drawings or upside-down pages below 35.
const MIN_CONFIDENCE = 55;
// At most half the processor, so the rest of the app stays quick.
const SIZE = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));

/** Reads the text in pictures of pages. Runs on this machine, in separate threads. */
export interface PageReader {
  /** How many pages it reads at the same time. */
  size: number;
  /** Gives an empty text when nothing on the page is readable. */
  read(image: Uint8Array): Promise<string>;
  close(): Promise<void>;
}

export async function openReader(size = SIZE): Promise<PageReader> {
  const { createScheduler, createWorker } = await import('tesseract.js');
  const packageDir = path.dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json'));
  const scheduler: Scheduler = createScheduler();
  const workers = await Promise.all(Array.from({ length: size }, () =>
    createWorker('eng', 1, { langPath: path.join(packageDir, '4.0.0_best_int'), cacheMethod: 'none', errorHandler: () => {} })));
  for (const worker of workers) scheduler.addWorker(worker);
  const active = new Set<Promise<string>>();
  let closed = false;

  async function readPicture(image: Uint8Array) {
    const picture = await loadImage(Buffer.from(image));
    const ink = findInk(picture);
    if (!ink) return '';
    // Upside down looks the same to that check, so the other way round is tried second.
    for (const degrees of ink.sideways ? [90, 270] : [0, 180]) {
      if (closed) return '';
      const { data } = await scheduler.addJob('recognize', cutOut(picture, ink, degrees), { rotateAuto: true });
      if (data.confidence >= MIN_CONFIDENCE) return data.text;
    }
    return '';
  }

  return {
    size,
    read(image) {
      const job = readPicture(image).finally(() => active.delete(job));
      active.add(job);
      return job;
    },
    async close() {
      closed = true;
      // Closing in the middle of a page makes the library throw where nothing can catch it.
      await Promise.allSettled(active);
      await scheduler.terminate();
    },
  };
}

interface Ink {
  left: number;
  top: number;
  width: number;
  height: number;
  sideways: boolean;
}

/** The part of the page with ink, turned. On nearly empty pages the reader is very slow, because it studies every speckle. */
function cutOut(picture: Image, ink: Ink, degrees: number) {
  const flat = degrees % 180 === 0;
  const canvas = createCanvas(flat ? ink.width : ink.height, flat ? ink.height : ink.width);
  const c = canvas.getContext('2d');
  c.translate(canvas.width / 2, canvas.height / 2);
  c.rotate((degrees * Math.PI) / 180);
  c.drawImage(picture, ink.left, ink.top, ink.width, ink.height, -ink.width / 2, -ink.height / 2, ink.width, ink.height);
  return canvas.toBuffer('image/jpeg', 90);
}

/** Finds where the ink is and which way the lines run. Gives nothing for a blank page. */
function findInk(picture: Image): Ink | undefined {
  const scale = 800 / Math.max(picture.width, picture.height);
  const width = Math.round(picture.width * scale);
  const height = Math.round(picture.height * scale);
  const canvas = createCanvas(width, height);
  const c = canvas.getContext('2d');
  c.drawImage(picture, 0, 0, width, height);
  const { data } = c.getImageData(0, 0, width, height);
  const at = (x: number, y: number) => data[(y * width + x) * 4 + 1];

  // Shrinking the picture smooths out dust and speckles, so anything still dark is ink.
  let sum = 0;
  for (let i = 1; i < data.length; i += 4) sum += data[i];
  const dark = sum / (width * height) - 30;
  let count = 0;
  let [left, top, right, bottom] = [width, height, 0, 0];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (at(x, y) >= dark) continue;
      count++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (count < 30) return undefined;
  const MARGIN = 12;
  left = Math.max(0, left - MARGIN);
  top = Math.max(0, top - MARGIN);
  const box = {
    left: Math.round(left / scale),
    top: Math.round(top / scale),
    width: Math.round((Math.min(width, right + MARGIN) - left) / scale),
    height: Math.round((Math.min(height, bottom + MARGIN) - top) / scale),
  };

  // Lines of text make stripes. If brightness changes more from left to right than from top to
  // bottom, the stripes stand upright, so the page lies on its side.
  // Measured in small squares, because on a tilted page a long stripe blurs into the next one.
  const SQUARE = 80;
  let down = 0;
  let across = 0;
  for (let top = 0; top + SQUARE <= height; top += SQUARE) {
    for (let left = 0; left + SQUARE <= width; left += SQUARE) {
      const rows = new Array<number>(SQUARE).fill(0);
      const columns = new Array<number>(SQUARE).fill(0);
      for (let y = 0; y < SQUARE; y++) {
        for (let x = 0; x < SQUARE; x++) {
          rows[y] += at(left + x, top + y);
          columns[x] += at(left + x, top + y);
        }
      }
      down += spread(rows);
      across += spread(columns);
    }
  }
  return { ...box, sideways: across > down };
}

function spread(values: number[]) {
  const mean = values.reduce((a, b) => a + b) / values.length;
  return values.reduce((sum, v) => sum + (v - mean) ** 2, 0);
}
