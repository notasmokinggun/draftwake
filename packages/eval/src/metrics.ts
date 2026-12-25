import type { VerificationStatus } from '@draftwake/adapters';
import { GENRES, type Genre, type L1 } from './schema.ts';

export interface Row {
  detector: string;
  text_id: string;
  label: 'human' | 'ai';
  genre: Genre;
  l1: L1;
  score: number;
  flagged: boolean;
  status: VerificationStatus;
  measured_at: string;
}

export interface Rate {
  rate: number;
  n: number;
  hits: number;
  /** 95% Wilson interval. */
  low: number;
  high: number;
}

export function wilson(hits: number, n: number): Rate {
  const z = 1.959964;
  const p = hits / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { rate: p, n, hits, low: Math.max(0, mid - half), high: Math.min(1, mid + half) };
}

/** Share of human texts that were flagged. Throws if anything else is passed in. */
export function falsePositiveRate(rows: readonly Row[]): Rate | null {
  const bad = rows.find((r) => r.label !== 'human');
  if (bad) throw new Error(`${bad.text_id} is not human text and cannot count towards a false-positive rate`);
  return rows.length ? wilson(rows.filter((r) => r.flagged).length, rows.length) : null;
}

/** Share of AI texts that were not flagged. Throws if anything else is passed in. */
export function falseNegativeRate(rows: readonly Row[]): Rate | null {
  const bad = rows.find((r) => r.label !== 'ai');
  if (bad) throw new Error(`${bad.text_id} is not AI text and cannot count towards a false-negative rate`);
  return rows.length ? wilson(rows.filter((r) => !r.flagged).length, rows.length) : null;
}

export const L1S: readonly L1[] = ['native', 'non_native', 'UNKNOWN'];

export interface DetectorResult {
  detector: string;
  name: string;
  status: VerificationStatus;
  /** Dates of the oldest and newest score used. */
  measured: [string, string];
  /** Texts the detector had no score for. */
  uncovered: number;
  errors: number;
  fpr: { by_genre: Record<Genre, Rate | null>; by_l1: Record<L1, Rate | null>; by_both: Record<string, Rate> };
  /** AI text has no first language, so this is by genre only. */
  fnr: { by_genre: Record<Genre, Rate | null> };
}

export function summariseDetector(
  meta: Pick<DetectorResult, 'detector' | 'name' | 'uncovered' | 'errors'>,
  rows: readonly Row[],
): DetectorResult | null {
  const first = rows[0];
  if (!first) return null;
  const human = rows.filter((r) => r.label === 'human');
  const ai = rows.filter((r) => r.label === 'ai');
  const statuses = new Set(rows.map((r) => r.status));
  // One weaker score weakens the row.
  const status = statuses.has('MOCK') ? 'MOCK' : statuses.has('UNVERIFIED') ? 'UNVERIFIED' : 'LIVE';
  const dates = rows.map((r) => r.measured_at).sort();
  const by_both: Record<string, Rate> = {};
  for (const g of GENRES) {
    for (const l of L1S) {
      const r = falsePositiveRate(human.filter((x) => x.genre === g && x.l1 === l));
      if (r) by_both[`${g}/${l}`] = r;
    }
  }
  const byGenre = (fn: typeof falsePositiveRate, xs: Row[]) =>
    Object.fromEntries(GENRES.map((g) => [g, fn(xs.filter((x) => x.genre === g))])) as Record<Genre, Rate | null>;
  return {
    ...meta,
    status,
    measured: [dates[0] as string, dates[dates.length - 1] as string],
    fpr: {
      by_genre: byGenre(falsePositiveRate, human),
      by_l1: Object.fromEntries(
        L1S.map((l) => [l, falsePositiveRate(human.filter((x) => x.l1 === l))]),
      ) as Record<L1, Rate | null>,
      by_both,
    },
    fnr: { by_genre: byGenre(falseNegativeRate, ai) },
  };
}
