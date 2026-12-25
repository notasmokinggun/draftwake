import { analyse, countWords, words } from '../text/nlp.ts';
import { frequencyRank } from '../text/frequency.ts';

export const FEATURES = [
  'sentence_length',
  'sentence_spread',
  'word_length',
  'common_words',
  'rare_words',
  'variety',
  'commas',
  'stops',
  'dashes',
  'questions',
  'contractions',
  'first_person',
  'function_words',
] as const;
export type Feature = (typeof FEATURES)[number];

/** Smallest spread worth trusting per feature, so one uniform sample cannot make it brittle. */
const FLOOR: Record<Feature, number> = {
  sentence_length: 2.5,
  sentence_spread: 2,
  word_length: 0.15,
  common_words: 0.03,
  rare_words: 0.03,
  variety: 0.03,
  commas: 1.2,
  stops: 0.5,
  dashes: 0.4,
  questions: 0.05,
  contractions: 0.6,
  first_person: 1,
  function_words: 0.05,
};

const FUNCTION_WORDS =
  'the a an and or but so because if when while that which who this these those it he she they we you i of to in on at for with from by as is are was were be been have has had do does did not no can will would could should there then than just very also however about into over'.split(
    ' ',
  );

export interface VoiceProfile {
  words: number;
  mean: Record<Feature, number>;
  spread: Record<Feature, number>;
  /** Rate of each function word per 100 words. */
  function_words: number[];
  /** Sentence lengths in words at the 10th, 25th, 50th, 75th and 90th percentile. */
  sentence_quantiles: [number, number, number, number, number];
  /** Share of words in the top 500, 501 to 3,000, and beyond. */
  vocabulary_band: [number, number, number];
}

export const MIN_CORPUS_WORDS = 300;

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: readonly number[]) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

export function sentenceLengths(text: string): number[] {
  return text
    .split('\n')
    .flatMap((line) => (line.trim() ? analyse(line).sentences.map((s) => line.slice(s.start, s.end)) : []))
    .map(countWords)
    .filter((n) => n > 0);
}

function functionRates(ws: readonly string[]): number[] {
  const count = new Map<string, number>();
  for (const w of ws) count.set(w, (count.get(w) ?? 0) + 1);
  return FUNCTION_WORDS.map((w) => ((count.get(w) ?? 0) / Math.max(1, ws.length)) * 100);
}

function distance(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    const y = b[i] as number;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  });
  return aa === 0 || bb === 0 ? 1 : 1 - dot / Math.sqrt(aa * bb);
}

/** Moving-average type-token ratio, which does not fall as the text gets longer. */
function variety(ws: readonly string[]): number {
  const size = Math.min(50, ws.length);
  if (size === 0) return 0;
  const out: number[] = [];
  for (let i = 0; i + size <= ws.length; i += 10) out.push(new Set(ws.slice(i, i + size)).size / size);
  return mean(out);
}

function measure(text: string, reference: readonly number[]): Record<Feature, number> {
  const ws = words(text).map((w) => w.toLowerCase().replace(/’/g, "'"));
  const n = Math.max(1, ws.length);
  const lengths = sentenceLengths(text);
  const per100 = (re: RegExp) => ((text.match(re)?.length ?? 0) / n) * 100;
  const ranks = ws.map((w) => frequencyRank(w.replace(/'.*$/, '')));
  return {
    sentence_length: mean(lengths),
    sentence_spread: sd(lengths),
    word_length: mean(ws.map((w) => w.length)),
    common_words: ranks.filter((r) => r <= 500).length / n,
    rare_words: ranks.filter((r) => r > 3000).length / n,
    variety: variety(ws),
    commas: per100(/,/g),
    stops: per100(/[;:]/g),
    dashes: per100(/[—–]|\s-\s/g),
    questions: (text.match(/[?!]/g)?.length ?? 0) / Math.max(1, lengths.length),
    contractions: per100(/\p{L}['’](?:t|s|re|ve|ll|d|m)\b/giu),
    first_person: per100(/\b(?:I|me|my|mine|we|us|our)\b/g),
    function_words: distance(functionRates(ws), reference),
  };
}

/** Cut a corpus into windows of about 120 words on sentence boundaries. */
function windows(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let n = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    for (const s of analyse(line).sentences) {
      const body = line.slice(s.start, s.end);
      cur.push(body);
      n += countWords(body);
      if (n >= 120) {
        out.push(cur.join(' '));
        cur = [];
        n = 0;
      }
    }
  }
  if (n >= 60 || out.length === 0) out.push(cur.join(' '));
  return out;
}

export function buildProfile(corpus: string, minWords = MIN_CORPUS_WORDS): VoiceProfile {
  const ws = words(corpus).map((w) => w.toLowerCase());
  if (ws.length < minWords) {
    throw new Error(`voice matching needs at least ${minWords} words of your writing, got ${ws.length}`);
  }
  const reference = functionRates(ws);
  const rows = windows(corpus).map((w) => measure(w, reference));
  const pick = (f: Feature) => rows.map((r) => r[f]);
  const of = (fn: (xs: number[]) => number) =>
    Object.fromEntries(FEATURES.map((f) => [f, fn(pick(f))])) as Record<Feature, number>;
  const spread = of(sd);
  for (const f of FEATURES) spread[f] = Math.max(spread[f], FLOOR[f]);

  const lengths = sentenceLengths(corpus).sort((a, b) => a - b);
  const q = (p: number) => lengths[Math.min(lengths.length - 1, Math.floor(p * lengths.length))] ?? 0;
  const ranks = ws.map((w) => frequencyRank(w.replace(/['’].*$/, '')));
  const band = (lo: number, hi: number) => ranks.filter((r) => r > lo && r <= hi).length / ranks.length;
  return {
    words: ws.length,
    mean: of(mean),
    spread,
    function_words: reference,
    sentence_quantiles: [q(0.1), q(0.25), q(0.5), q(0.75), q(0.9)],
    vocabulary_band: [band(0, 500), band(500, 3000), band(3000, Infinity)],
  };
}

export interface VoiceMatch {
  /** 0 to 1. 1 means indistinguishable from the corpus on these features. */
  score: number;
  /** Distance per feature, in spreads of the writer's own variation. */
  distance: Record<Feature, number>;
  /** The features furthest from the corpus, worst first, with both values. */
  furthest: { feature: Feature; yours: number; here: number }[];
}

export function matchVoice(text: string, profile: VoiceProfile): VoiceMatch {
  const got = measure(text, profile.function_words);
  // A short text is noisy on every feature, so its distances count for less.
  const trust = Math.sqrt(Math.min(1, countWords(text) / 120));
  const distance = Object.fromEntries(
    FEATURES.map((f) => [
      f,
      Math.min(4, (Math.abs(got[f] - profile.mean[f]) / profile.spread[f]) * trust),
    ]),
  ) as Record<Feature, number>;
  const furthest = [...FEATURES]
    .sort((a, b) => distance[b] - distance[a])
    .filter((f) => distance[f] > 1.5)
    .slice(0, 3)
    .map((feature) => ({ feature, yours: profile.mean[feature], here: got[feature] }));
  return { score: Math.exp(-mean(Object.values(distance)) / 2), distance, furthest };
}
