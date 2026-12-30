import { open } from 'node:fs/promises';
import sharp from 'sharp';
import { UnreadableError } from './extract.ts';

const LONG_SIDE = 3000; // pixels; enough to read small print on a photo of a page
const MAX_PIXELS = 150_000_000;
const PAGE = 842; // the long side of an A4 page, in the units of a PDF

/**
 * Puts pictures in a new PDF at `to`, one on each page. The rest of the app then treats them like any
 * scan. Each one is drawn again, which turns it the right way up and removes hidden details, such as
 * the place where a photo was taken.
 */
export async function picturesToPdf(pictures: string[], to: string): Promise<void> {
  const file = await open(to, 'w');
  try {
    let at = 0;
    const starts: number[] = [];
    const write = async (data: string | Buffer) => {
      const bytes = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
      await file.write(bytes);
      at += bytes.length;
    };
    const object = async (number: number, ...content: (string | Buffer)[]) => {
      starts[number] = at;
      await write(`${number} 0 obj\n`);
      for (const c of content) await write(c);
      await write('\nendobj\n');
    };

    await write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
    await object(1, '<</Type/Catalog/Pages 2 0 R>>');
    // Each page needs three objects: itself, its picture, and the command that draws it.
    for (const [i, path] of pictures.entries()) {
      const { data, info } = await redraw(path, i, pictures.length);
      const scale = PAGE / Math.max(info.width, info.height);
      const size = `${(info.width * scale).toFixed(2)} ${(info.height * scale).toFixed(2)}`;
      const [width, height] = size.split(' ');
      const page = 3 + i * 3;
      const draw = `q ${width} 0 0 ${height} 0 0 cm /P Do Q`;
      await object(page, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${size}]/Contents ${page + 2} 0 R/Resources<</XObject<</P ${page + 1} 0 R>>>>>>`);
      await object(page + 1, `<</Type/XObject/Subtype/Image/Width ${info.width}/Height ${info.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${data.length}>>\nstream\n`, data, '\nendstream');
      await object(page + 2, `<</Length ${draw.length}>>\nstream\n${draw}\nendstream`);
    }
    await object(2, `<</Type/Pages/Kids[${pictures.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]/Count ${pictures.length}>>`);
    const table = at;
    await write(`xref\n0 ${starts.length}\n0000000000 65535 f \n`);
    for (const start of starts.slice(1)) await write(`${String(start).padStart(10, '0')} 00000 n \n`);
    await write(`trailer\n<</Size ${starts.length}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`);
  } finally {
    await file.close();
  }
}

async function redraw(path: string, index: number, total: number) {
  try {
    return await sharp(path, { limitInputPixels: MAX_PIXELS })
      .rotate() // the way the phone was held
      .resize({ width: LONG_SIDE, height: LONG_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' })
      .toColourspace('srgb')
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
  } catch (err) {
    throw new UnreadableError(`${total > 1 ? `Picture ${index + 1}` : 'That picture'} is damaged or far too large.`, { cause: err });
  }
}
