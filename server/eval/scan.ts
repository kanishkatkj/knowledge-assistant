/** Makes a PDF that looks like it came from a cheap scanner: tilted, blurry, noisy pictures of text. */
import { createCanvas } from '@napi-rs/canvas';

const WIDTH = 1240; // A4 at 150 dots per inch
const HEIGHT = 1754;

/** One page as a JPEG. `quality` from 1 (terrible) to 100. */
export function scanPage(text: string, tilt = 1, quality = 40, font = '"Times New Roman", serif') {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const c = canvas.getContext('2d');
  c.fillStyle = '#f4f1ea';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  c.translate(WIDTH / 2, HEIGHT / 2);
  c.rotate((tilt * Math.PI) / 180);
  c.translate(-WIDTH / 2, -HEIGHT / 2);
  c.filter = 'blur(0.7px)';
  c.fillStyle = '#2a2a2e';
  c.font = `21px ${font}`;
  const rows: string[] = [];
  for (const line of text.split('\n')) {
    let row = '';
    for (const word of line.split(/\s+/)) {
      if (row && c.measureText(`${row} ${word}`).width > WIDTH - 200) {
        rows.push(row);
        row = word;
      } else row = row ? `${row} ${word}` : word;
    }
    rows.push(row);
  }
  // Long pages get smaller letters, so nothing falls off the bottom.
  const height = Math.min(27, (HEIGHT - 180) / rows.length);
  c.font = `${height * 0.78}px ${font}`;
  rows.forEach((row, i) => c.fillText(row, 100, 90 + i * height));
  const picture = c.getImageData(0, 0, WIDTH, HEIGHT);
  let seed = 7;
  for (let i = 0; i < picture.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const noise = (seed / 2147483648 - 0.5) * 40;
    for (let j = 0; j < 3; j++) picture.data[i + j] += noise;
  }
  c.putImageData(picture, 0, 0);
  return canvas.toBuffer('image/jpeg', quality);
}

/** Puts pictures into a PDF, one per page, with no text in it. */
export function scanPdf(pictures: Buffer[]) {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let at = parts[0].length;
  const add = (...data: (string | Buffer)[]) => {
    offsets.push(at);
    for (const d of [`${offsets.length} 0 obj\n`, ...data, '\nendobj\n']) {
      parts.push(Buffer.from(d as string));
      at += parts.at(-1)!.length;
    }
  };
  const kids = pictures.map((_, i) => `${i * 3 + 5} 0 R`).join(' ');
  add('<</Type/Catalog/Pages 2 0 R>>');
  add(`<</Type/Pages/Kids[${kids}]/Count ${pictures.length}>>`);
  for (const [i, jpeg] of pictures.entries()) {
    const n = i * 3 + 3;
    add(`<</Type/XObject/Subtype/Image/Width ${WIDTH}/Height ${HEIGHT}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`, jpeg, '\nendstream');
    const draw = 'q 595 0 0 842 0 0 cm /I Do Q';
    add(`<</Length ${draw.length}>>\nstream\n${draw}\nendstream`);
    add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents ${n + 1} 0 R/Resources<</XObject<</I ${n} 0 R>>>>>>`);
  }
  const end = at;
  const rows = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(Buffer.from(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${rows}trailer\n<</Size ${offsets.length + 1}/Root 1 0 R>>\nstartxref\n${end}\n%%EOF`));
  return Buffer.concat(parts);
}
