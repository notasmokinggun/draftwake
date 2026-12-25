import { analyse, type Token } from '../text/nlp.ts';
import { roles } from '../text/parse.ts';
import { antonymOf } from './antonyms.ts';

export interface Reject {
  check:
    | 'number'
    | 'name'
    | 'citation'
    | 'quote'
    | 'negation'
    | 'opposite'
    | 'roles'
    | 'hedge'
    | 'length';
  detail: string;
}

const NUMBER_WORDS: Record<string, string> = Object.fromEntries(
  'zero _ two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'
    .split(' ')
    .map((w, i) => [w, String(i)] as const)
    .filter(([w]) => w !== '_'),
);
for (const [w, n] of [
  ['thirty', '30'],
  ['forty', '40'],
  ['fifty', '50'],
  ['sixty', '60'],
  ['seventy', '70'],
  ['eighty', '80'],
  ['ninety', '90'],
] as const) {
  NUMBER_WORDS[w] = n;
}

const CITATION =
  /\[\d+(?:\s*[,;–-]\s*\d+)*\]|\((?:[^()]*?\b(?:1[5-9]|20)\d\d[a-z]?(?:,\s*pp?\.\s*[\d–-]+)?)\)|\b10\.\d{4,9}\/\S+|https?:\/\/\S+/g;

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

export const citations = (text: string): string[] => (text.match(CITATION) ?? []).map(flat).sort();

export function numbers(text: string): string[] {
  const out: string[] = [];
  const re = /([$€£₹]\s?)?(\d[\d,]*(?:\.\d+)?)(\s?(?:%|per ?cent\b))?|[a-z]+/gi;
  for (const m of text.matchAll(re)) {
    if (m[2]) {
      const value = m[2].replace(/,/g, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
      out.push(`${m[1]?.trim() ?? ''}${value}${m[3] ? '%' : ''}`);
    } else {
      const w = NUMBER_WORDS[m[0].toLowerCase()];
      if (w) out.push(w);
      else if (/^(?:hundred|thousand|million|billion|trillion)$/i.test(m[0])) out.push(m[0].toLowerCase());
    }
  }
  return out.sort();
}

const bare = (s: string) => s.toLowerCase().replace(/['’]s$/, '').replace(/[.'’]/g, '');

/** Capitalised words that are not just sentence openers, plus acronyms and mixed-case terms. */
export function names(tokens: readonly Token[]): string[] {
  const out = new Set<string>();
  tokens.forEach((t, i) => {
    if (!/\p{Lu}/u.test(t.text) || t.text === 'I') return;
    const prev = tokens[i - 1];
    const opens = !prev || /^[.!?:"“”'‘(\n]$/.test(prev.text);
    const inner = /\p{L}\p{Lu}|\p{Lu}\p{L}*\d/u.test(t.text);
    if (inner || !opens) out.add(bare(t.text));
  });
  return [...out];
}

const quotes = (text: string): string[] =>
  [...text.matchAll(/["“]([^"“”]{2,})["”]/g)].map((m) => flat(m[1] as string));

const NEGATORS = new Set([
  'not', 'no', 'never', 'none', 'nobody', 'nothing', 'nowhere', 'neither', 'nor', 'without',
  'cannot', 'hardly', 'scarcely', 'barely',
]);
const negations = (tokens: readonly Token[]) =>
  tokens.filter((t) => NEGATORS.has(t.lemma) || NEGATORS.has(t.text.toLowerCase()) || /^n['’]t$/i.test(t.text)).length;

const HEDGES = new Set([
  'may', 'might', 'perhaps', 'possibly', 'probably', 'likely', 'maybe', 'suggest', 'appear',
  'seem', 'apparently', 'potentially',
]);
const hedged = (tokens: readonly Token[]) => tokens.some((t) => HEDGES.has(t.lemma));

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function listDiff(a: string[], b: string[]): string {
  const rest = [...b];
  const lost = a.filter((x) => {
    const i = rest.indexOf(x);
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
  return [lost.length ? `lost ${lost.join(', ')}` : '', rest.length ? `added ${rest.join(', ')}` : '']
    .filter(Boolean)
    .join('; ');
}

/**
 * Two words that traded places while everything else stayed put, unless they are joined by
 * "and" or "or". The tagger misses some verbs, so this backs up the role check.
 */
function swapped(a: readonly Token[], b: readonly Token[]): [string, string] | null {
  if (a.length !== b.length) return null;
  const at = a.flatMap((t, i) => (t.text.toLowerCase() === b[i]?.text.toLowerCase() ? [] : [i]));
  const [i, j] = at;
  if (at.length !== 2 || i === undefined || j === undefined) return null;
  const word = (ts: readonly Token[], k: number) => ts[k]?.text.toLowerCase() ?? '';
  if (word(a, i) !== word(b, j) || word(a, j) !== word(b, i)) return null;
  const joined = a.slice(i + 1, j).every((t) => /^(?:and|or|,|&)$/i.test(t.text));
  return joined ? null : [word(a, i), word(a, j)];
}

/** Differences in fact between a source sentence and a candidate. Empty means none were found. */
export function factDiff(source: string, candidate: string): Reject[] {
  const out: Reject[] = [];
  const a = analyse(source).tokens;
  const b = analyse(candidate).tokens;

  const na = numbers(source);
  const nb = numbers(candidate);
  if (!sameList(na, nb)) out.push({ check: 'number', detail: listDiff(na, nb) });

  const ca = citations(source);
  const cb = citations(candidate);
  if (!sameList(ca, cb)) out.push({ check: 'citation', detail: listDiff(ca, cb) });

  const wordsIn = (ts: readonly Token[]) => new Set(ts.map((t) => bare(t.text)));
  const wa = wordsIn(a);
  const wb = wordsIn(b);
  const lost = names(a).filter((n) => !wb.has(n));
  const gained = names(b).filter((n) => !wa.has(n));
  if (lost.length || gained.length) out.push({ check: 'name', detail: listDiff(lost, gained) });

  const flatB = flat(candidate);
  const missing = quotes(source).filter((q) => !flatB.includes(q));
  if (missing.length) out.push({ check: 'quote', detail: `changed "${missing[0]}"` });

  const ga = negations(a);
  const gb = negations(b);
  if (ga !== gb) out.push({ check: 'negation', detail: `${ga} negation(s) became ${gb}` });

  const la = new Set(a.map((t) => t.lemma));
  const lb = new Set(b.map((t) => t.lemma));
  for (const w of la) {
    const flipped = lb.has(w) ? undefined : antonymOf(w).find((o) => lb.has(o) && !la.has(o));
    if (flipped) {
      out.push({ check: 'opposite', detail: `"${w}" became "${flipped}"` });
      break;
    }
  }

  if (hedged(a) !== hedged(b)) {
    out.push({ check: 'hedge', detail: hedged(a) ? 'claim became firmer' : 'claim became weaker' });
  }

  const rb = roles(b);
  for (const r of roles(a)) {
    if (!r.agent || !r.patient || r.agent === r.patient) continue;
    if (rb.some((x) => x.agent === r.patient && x.patient === r.agent)) {
      out.push({ check: 'roles', detail: `"${r.agent}" and "${r.patient}" changed places` });
      break;
    }
  }

  const swap = swapped(a, b);
  if (swap && !out.some((r) => r.check === 'roles')) {
    out.push({ check: 'roles', detail: `"${swap[0]}" and "${swap[1]}" changed places` });
  }

  const ratio = candidate.trim().length / Math.max(1, source.trim().length);
  if (ratio < 0.5 || ratio > 1.8) {
    out.push({ check: 'length', detail: `${Math.round(ratio * 100)}% of the original length` });
  }
  return out;
}
