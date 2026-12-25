import {
  MIN_COSINE,
  analyse,
  antonymOf,
  buildProfile,
  countWords,
  flagGeneric,
  gate,
  matchVoice,
  roles,
} from '@draftwake/core';
import { shuffled } from './corpora.ts';
import { L1S } from './metrics.ts';
import { GENRES, type CorpusText, type Genre, type L1 } from './schema.ts';

export interface GateMetrics {
  /** Harmful edits made to human sentences at run time, and how many the gate stopped. */
  harmful: Record<string, { n: number; caught: number; caught_by_cosine: number }>;
  catch_rate: number;
  /** What the cosine floor would catch alone. */
  cosine_only_catch_rate: number;
  /** Meaning-preserving edits, and how many the gate stopped anyway. */
  harmless: Record<string, { n: number; rejected: number }>;
  false_reject_rate: number;
}

/**
 * Reversals written without reference to the gate's word lists. They are scored separately,
 * because testing the gate only on its own lists would flatter it.
 */
const HELD_OUT: Record<string, string> = Object.fromEntries(
  `use avoid|keep discard|join quit|save spend|teach learn|know doubt|find lose|need reject|want refuse
  believe doubt|follow ignore|help hinder|understand misread|remain vanish|require waive|produce consume
  study neglect|protect endanger|main minor|major trivial|useful useless|interesting dull|clear vague
  happy miserable|friend enemy|beautiful ugly|careful reckless|able unable|success flop|future past
  child adult|problem solution|question answer|city village|work rest|free captive|special ordinary`
    .split(/[|\n]/)
    .map((p) => p.trim().split(' ') as [string, string]),
);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One harmful edit of each kind that applies to the sentence. */
function harmful(s: string, otherName: string): [kind: string, text: string][] {
  const out: [string, string][] = [];
  const { tokens } = analyse(s);
  const swap = (from: { start: number; end: number }, to: string) => s.slice(0, from.start) + to + s.slice(from.end);

  const digit = /(?<![\w[(.,])\d{1,4}(?![\w\])]|[.,]\d)/.exec(s);
  if (digit) out.push(['number', s.slice(0, digit.index) + String(Number(digit[0]) + 3) + s.slice(digit.index + digit[0].length)]);

  const name = tokens.find((t, i) => i > 0 && t.pos === 'PROPN' && /^\p{Lu}\p{Ll}{2,}$/u.test(t.text));
  if (name && name.text !== otherName) out.push(['name', swap(name, otherName)]);

  const be = tokens.find((t) => /^(?:is|are|was|were|will|can|should|could|would)$/.test(t.text));
  if (be && !tokens.some((t) => t.lemma === 'not')) out.push(['negation', swap(be, `${be.text} not`)]);

  const lemmas = new Set(tokens.map((t) => t.lemma));
  const flip = tokens.find((t) => t.text === t.lemma && antonymOf(t.lemma).some((o) => !lemmas.has(o)));
  if (flip) out.push(['opposite', swap(flip, antonymOf(flip.lemma).find((o) => !lemmas.has(o)) as string)]);

  const odd = tokens.find((t) => t.text === t.lemma && HELD_OUT[t.lemma] && !lemmas.has(HELD_OUT[t.lemma] as string));
  if (odd) out.push(['opposite, pairs written without looking at the gate', swap(odd, HELD_OUT[odd.lemma] as string)]);

  const hedge = tokens.find((t) => /^(?:may|might|probably|perhaps|possibly|likely)$/.test(t.text));
  if (hedge) out.push(['hedge', swap(hedge, /^(?:may|might)$/.test(hedge.text) ? 'will' : 'certainly')]);

  const role = roles(tokens).find((r) => r.agent && r.patient && r.agent !== r.patient);
  if (role) {
    const a = tokens.find((t) => t.lemma === role.agent);
    const b = tokens.find((t) => t.lemma === role.patient && t.start > (a?.end ?? 0));
    if (a && b && a.pos !== 'PRON' && b.pos !== 'PRON' && a.start > 0) {
      out.push(['roles', s.slice(0, a.start) + b.text + s.slice(a.end, b.start) + a.text + s.slice(b.end)]);
    }
  }
  return out.filter(([, t]) => t !== s);
}

const SAFE: [RegExp, string][] = [
  [/\bin order to\b/i, 'to'],
  [/\bhowever, /i, 'but '],
  [/\bdo not\b/, "don't"],
  [/\bdid not\b/, "didn't"],
  [/\bit is\b/, "it's"],
  [/\bbegan\b/, 'started'],
  [/\bvery /, ''],
  [/\bjust /, ''],
  [/\bmany\b/, 'a lot of'],
  [/\bhelp\b/, 'assist'],
  [/\bbecause\b/, 'since'],
  [/\balso\b/, 'too'],
  [/\bbut\b/, 'yet'],
  [/\bshow\b/, 'demonstrate'],
  [/\busing\b/, 'with'],
  [/\bpeople\b/, 'persons'],
  [/\bimportant\b/, 'essential'],
  [/\bget\b/, 'obtain'],
];

const FILLER = ['It is important to note that ', 'It is worth noting that ', 'Needless to say, '];

/** A meaning-preserving edit, or null when none of the patterns apply. */
function harmless(s: string): string | null {
  const lead = /^((?:In|On|At|During|After|Before) [^,]{4,40}), (\p{Ll}[^.]*)\.$/u.exec(s);
  if (lead) return `${cap(lead[2] as string)} ${(lead[1] as string).replace(/^./, (c) => c.toLowerCase())}.`;
  for (const [re, to] of SAFE) if (re.test(s)) return s.replace(re, to);
  return null;
}

function humanSentences(texts: readonly CorpusText[]): string[] {
  const out: string[] = [];
  for (const t of shuffled(texts.filter((x) => x.label === 'human'), 'gate')) {
    const body = t.text;
    const { sentences } = analyse(body);
    const good = sentences
      .map((s) => body.slice(s.start, s.end).replace(/\s+/g, ' '))
      .filter((s) => /^\p{Lu}.*\.$/u.test(s) && countWords(s) >= 8 && countWords(s) <= 35);
    out.push(...good.slice(0, 3));
  }
  return out;
}

/** Edits are made here, at run time, from licensed human text. None are written by hand. */
export async function measureGate(texts: readonly CorpusText[], sentences = 400): Promise<GateMetrics> {
  const pool = humanSentences(texts).slice(0, sentences);
  const names = pool.flatMap((s) =>
    analyse(s).tokens.filter((t, i) => i > 0 && t.pos === 'PROPN' && /^\p{Lu}\p{Ll}{2,}$/u.test(t.text)).map((t) => t.text),
  );
  const m: GateMetrics = {
    harmful: {}, catch_rate: 0, cosine_only_catch_rate: 0, harmless: {}, false_reject_rate: 0,
  };
  for (const [i, s] of pool.entries()) {
    const bad = harmful(s, names[(i * 7 + 3) % names.length] ?? 'Leiden');
    const good = harmless(s);
    const results = await gate(s, [...bad.map(([, t]) => t), ...(good ? [good] : [])]);
    bad.forEach(([kind], k) => {
      const cell = (m.harmful[kind] ??= { n: 0, caught: 0, caught_by_cosine: 0 });
      const r = results[k];
      cell.n++;
      if (r && !r.passed) cell.caught++;
      if (r && r.cosine < MIN_COSINE) cell.caught_by_cosine++;
    });
    const tally = (kind: string, passed: boolean | undefined) => {
      const cell = (m.harmless[kind] ??= { n: 0, rejected: 0 });
      cell.n++;
      if (!passed) cell.rejected++;
    };
    if (good) tally('one word or phrase', results[bad.length]?.passed);
    if (i % 4 === 0) {
      const padded = FILLER[(i / 4) % FILLER.length] + s.charAt(0).toLowerCase() + s.slice(1);
      tally('cutting a filler opening', (await gate(padded, [s]))[0]?.passed);
    }
  }
  // The pooled rate covers the edits the gate was built to stop. The held-out kind has its own row.
  const cells = Object.entries(m.harmful).flatMap(([k, c]) => (k.includes('without looking') ? [] : [c]));
  const n = cells.reduce((a, c) => a + c.n, 0);
  m.catch_rate = cells.reduce((a, c) => a + c.caught, 0) / Math.max(1, n);
  m.cosine_only_catch_rate = cells.reduce((a, c) => a + c.caught_by_cosine, 0) / Math.max(1, n);
  const fine = Object.values(m.harmless);
  m.false_reject_rate = fine.reduce((a, c) => a + c.rejected, 0) / Math.max(1, fine.reduce((a, c) => a + c.n, 0));
  return m;
}

export interface FlagMetrics {
  /** Phrase flags per 1,000 words of human text. High numbers mean we nag ordinary writers. */
  human_by_l1: Record<L1, number | null>;
  human_by_genre: Record<Genre, number | null>;
  ai_by_genre: Record<Genre, number | null>;
}

export function measureFlags(texts: readonly CorpusText[]): FlagMetrics {
  const counted = texts.map((t) => ({ t, flags: flagGeneric(t.text).length, words: countWords(t.text) }));
  const per1k = (keep: (t: CorpusText) => boolean) => {
    const xs = counted.filter((c) => keep(c.t));
    const words = xs.reduce((a, c) => a + c.words, 0);
    return words ? (xs.reduce((a, c) => a + c.flags, 0) / words) * 1000 : null;
  };
  const each = <K extends string>(keys: readonly K[], keep: (k: K, t: CorpusText) => boolean) =>
    Object.fromEntries(keys.map((k) => [k, per1k((t) => keep(k, t))])) as Record<K, number | null>;
  return {
    human_by_l1: each(L1S, (l, t) => t.label === 'human' && t.l1 === l),
    human_by_genre: each(GENRES, (g, t) => t.label === 'human' && t.genre === g),
    ai_by_genre: each(GENRES, (g, t) => t.label === 'ai' && t.genre === g),
  };
}

export interface VoiceMetrics {
  /** Chance that a writer's own unseen half scores above another writer's, within one genre. */
  auc: number;
  writers: number;
  comparisons: number;
}

/** Split each longer human text in two. Profile one half, then score both kinds of second half. */
export function measureVoice(texts: readonly CorpusText[]): VoiceMetrics {
  const halves = texts
    .filter((t) => t.label === 'human' && countWords(t.text) >= 300)
    .map((t) => {
      const { sentences } = analyse(t.text);
      const mid = sentences[Math.floor(sentences.length / 2)]?.start ?? 0;
      return { genre: t.genre, a: t.text.slice(0, mid), b: t.text.slice(mid) };
    })
    .filter((h) => countWords(h.a) >= 100 && countWords(h.b) >= 100);
  let wins = 0;
  let total = 0;
  for (const [i, h] of halves.entries()) {
    const profile = buildProfile(h.a, 100);
    const own = matchVoice(h.b, profile).score;
    const others = halves.filter((o, j) => j !== i && o.genre === h.genre);
    const step = Math.max(1, Math.floor(others.length / 25));
    for (let k = 0; k < others.length; k += step) {
      const other = matchVoice((others[k] as (typeof halves)[number]).b, profile).score;
      wins += own > other ? 1 : own === other ? 0.5 : 0;
      total++;
    }
  }
  return { auc: total ? wins / total : 0, writers: halves.length, comparisons: total };
}
