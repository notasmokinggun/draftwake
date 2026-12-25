/**
 * Rebuild packages/core/src/gate/wordnet-antonyms.ts from WordNet 3.0.
 *
 *   node scripts/vendor-antonyms.ts <path to the wordnet-db package>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const from = process.argv[2];
if (!from) throw new Error('usage: node scripts/vendor-antonyms.ts <path to the wordnet-db package>');

interface Synset {
  words: string[];
  opposites: { offset: string; pos: string; source: number; target: number }[];
}
const synsets = new Map<string, Synset>();
for (const [file, pos] of [['noun', 'n'], ['verb', 'v'], ['adj', 'a'], ['adv', 'r']] as const) {
  for (const line of readFileSync(join(from, 'dict', `data.${file}`), 'latin1').split('\n')) {
    if (!/^\d{8} /.test(line)) continue;
    const f = (line.split(' | ')[0] as string).split(' ');
    const count = parseInt(f[3] as string, 16);
    const words = Array.from({ length: count }, (_, i) => (f[4 + i * 2] as string).replace(/\(.*\)$/, ''));
    const start = 4 + count * 2;
    const opposites = Array.from({ length: Number(f[start]) }, (_, i) => f.slice(start + 1 + i * 4, start + 5 + i * 4))
      .filter(([symbol]) => symbol === '!')
      .map(([, offset, p, st]) => ({
        offset: offset as string,
        pos: p as string,
        source: parseInt((st as string).slice(0, 2), 16),
        target: parseInt((st as string).slice(2), 16),
      }));
    synsets.set(`${pos}${f[0]}`, { words, opposites });
  }
}

const map = new Map<string, Set<string>>();
const ok = (w: string) => /^[a-z]{3,}$/.test(w);
for (const s of synsets.values()) {
  for (const o of s.opposites) {
    const t = synsets.get(`${o.pos === 's' ? 'a' : o.pos}${o.offset}`);
    if (!t) continue;
    const a = o.source ? [s.words[o.source - 1] as string] : s.words;
    const b = o.target ? [t.words[o.target - 1] as string] : t.words;
    for (const x of a) for (const y of b) if (ok(x) && ok(y) && x !== y) map.set(x, (map.get(x) ?? new Set()).add(y));
  }
}
const lines = [...map].sort(([a], [b]) => (a < b ? -1 : 1)).map(([w, o]) => `${w} ${[...o].sort().join(' ')}`);
const body: string[] = [];
let cur = '';
for (const l of lines) {
  if (cur && cur.length + l.length > 98) {
    body.push(cur);
    cur = '';
  }
  cur += `${cur ? '|' : ''}${l}`;
}
body.push(cur);
writeFileSync(
  join(import.meta.dirname, '..', 'packages', 'core', 'src', 'gate', 'wordnet-antonyms.ts'),
  `/**
 * Direct antonyms from WordNet 3.0, one group per word: the word, then its opposites.
 * WordNet 3.0 Copyright 2006 by Princeton University. All rights reserved. Licence in NOTICE.md.
 * Rebuild with scripts/vendor-antonyms.ts.
 */
export const WORDNET = \`
${body.join('\n')}
\`;
`,
);
console.log(`${lines.length} words`);
