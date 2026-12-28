import type { Page } from './extract.ts';

export interface Chunk {
  page: number | null;
  text: string;
}

// The search model reads at most 512 tokens and ignores the rest, so stay well below.
const MAX_TOKENS = 300;
const OVERLAP_TOKENS = 50;

/** Rough: about 4 letters per token in English, but one per character in Japanese and Chinese. */
export function estimateTokens(text: string) {
  let tokens = 0;
  for (const char of text) tokens += /[\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(char) ? 1 : 0.25;
  return tokens;
}

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

/** Sentences, with any that are too long (tables, code) cut into pieces that fit. */
function* pieces(text: string) {
  for (const { segment } of sentences.segment(text)) {
    let piece = '';
    let tokens = 0;
    for (const char of segment) {
      piece += char;
      tokens += estimateTokens(char);
      // Prefer to cut at a space, but don't go far past the limit looking for one.
      if (tokens >= MAX_TOKENS - 20 && (/\s/.test(char) || tokens >= MAX_TOKENS)) {
        yield piece;
        piece = '';
        tokens = 0;
      }
    }
    if (piece) yield piece;
  }
}

/**
 * Groups sentences into passages. Neighbours share a little text, so an idea on the
 * boundary is whole in at least one. Passages never cross pages, so each has one page number.
 */
export function splitPages(pages: Page[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const { page, text } of pages) {
    let current: string[] = [];
    let size = 0;
    const save = () => {
      const joined = current.join('').trim();
      if (joined) chunks.push({ page, text: joined });
    };
    for (const piece of pieces(text)) {
      const tokens = estimateTokens(piece);
      if (size + tokens > MAX_TOKENS && current.length > 0) {
        save();
        const kept: string[] = [];
        let keptSize = 0;
        for (const last of current.toReversed()) {
          const lastSize = estimateTokens(last);
          if (keptSize + lastSize > OVERLAP_TOKENS || keptSize + lastSize + tokens > MAX_TOKENS) break;
          kept.unshift(last);
          keptSize += lastSize;
        }
        current = kept;
        size = keptSize;
      }
      current.push(piece);
      size += tokens;
    }
    save();
  }
  return chunks;
}
