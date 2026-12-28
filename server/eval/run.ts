/**
 * Measures how often search finds the right page, for each kind of search alone and combined.
 *   npm run eval            uses the manual installed with Git
 *   npm run eval -- --misses   also lists the questions the combined search got wrong
 */
import { search, type Weights } from '../src/search.ts';
import { db, embedder, rightPages, user } from './corpus.ts';
import { questions } from './questions.ts';

const kinds = ['own words', 'exact'] as const;
const methods: Record<string, Weights> = {
  'words only': { meaning: 0, words: 1 },
  'meaning only': { meaning: 1, words: 0 },
  combined: { meaning: 1, words: 1 },
};
const table: Record<string, Record<string, string>> = {};
for (const [method, weights] of Object.entries(methods)) {
  const places: number[] = [];
  for (const [i, q] of questions.entries()) {
    const results = await search(db, embedder, user.id, q.ask, 5, weights);
    places.push(results.findIndex((r) => r.title === q.doc && rightPages[i].includes(r.page!)));
    if (method === 'combined' && places[i] === -1 && process.argv.includes('--misses')) {
      console.log(`missed: ${q.ask}\n   want ${q.doc} p.${rightPages[i]}; got ${results.map((r) => `${r.title} p.${r.page}`).join(', ')}`);
    }
  }
  const share = (test: (place: number, i: number) => boolean, of: (i: number) => boolean) => {
    const set = places.map((p, i) => [p, i] as const).filter(([, i]) => of(i));
    return `${set.filter(([p, i]) => test(p, i)).length}/${set.length}`;
  };
  table[method] = {
    'right page is first': share((p) => p === 0, () => true),
    'in the top 5': share((p) => p >= 0, () => true),
    ...Object.fromEntries(kinds.map((k) => [`top 5, ${k}`, share((p) => p >= 0, (i) => questions[i].kind === k)])),
  };
}
console.table(table);
await db.close();
