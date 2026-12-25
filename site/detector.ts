import measured from './measured.json' with { type: 'json' };

/** The detector: hashed words, pairs and triples, weighed by a logistic regression trained in site/train. */
let weights = new Int8Array(0);
export const load = (base64: string): void => {
  weights = Int8Array.from(atob(base64.trim()), (c) => c.charCodeAt(0));
};

export const norm = (t: string): string =>
  t
    .replace(/[\u2019\u2018]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/``|''/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[*_#`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const utf8 = new TextEncoder();
const hash = (s: string): number => {
  let h = 2166136261;
  for (const b of utf8.encode(s)) h = Math.imul(h ^ b, 16777619) >>> 0;
  return (h ^ (h >>> 15)) & 65535;
};

/** Below zero leans human, above zero leans AI. Only its place in the crowd means anything. */
export function score(text: string): number {
  const words = (norm(text).toLowerCase().match(/[a-z]+(?:'[a-z]+)?|[0-9]+|[^\sa-z0-9]/gu) ?? []).map((w) => (/^[0-9]/.test(w) ? '0' : w));
  const seen = new Map<number, number>();
  const add = (gram: string): void => {
    const h = hash(gram);
    seen.set(h, (seen.get(h) ?? 0) + 1);
  };
  words.forEach((w, i) => {
    add(`1${w}`);
    if (i + 1 < words.length) add(`2${w} ${words[i + 1]}`);
    if (i + 2 < words.length) add(`3${w} ${words[i + 1]} ${words[i + 2]}`);
  });
  let dot = 0;
  let length = 0;
  for (const [h, times] of seen) {
    const v = 1 + Math.log(times);
    dot += v * (weights[h] ?? 0);
    length += v * v;
  }
  return (dot * measured.step) / Math.sqrt(length || 1) + measured.bias;
}

export const count = (t: string): number => (t.match(/\S+/g) ?? []).length;

export interface Passage {
  text: string;
  /** False when it is too short, or one very long sentence, to be checked. */
  ok: boolean;
}

/** Whole sentences, gathered into passages of about 140 words, as in training. */
export function passages(raw: string): Passage[] {
  const out: Passage[] = [];
  let cur = '';
  let n = 0;
  const cut = (ok: boolean): void => {
    if (cur.trim()) out.push({ text: cur, ok });
    cur = '';
    n = 0;
  };
  for (const s of raw.split(/(?<=[.!?…])(?=\s)/)) {
    const w = count(s);
    if (w > 180) {
      cut(n >= 100);
      cur = s;
      cut(false);
      continue;
    }
    if (n + w > 180 && n >= 100) cut(true);
    // A new paragraph ends a passage once it is long enough.
    if (n >= 100 && /^\s*\n\s*\n/.test(s)) cut(true);
    cur += s;
    n += w;
    if (n >= 140) cut(true);
  }
  cut(n >= 100);
  return out;
}
