import type { EvalReport } from './report.ts';
import { L1S, type Rate } from './metrics.ts';
import { GENRES } from './schema.ts';

/** The numbers a change may not make worse. Written by `draftwake eval --write-baseline`. */
export interface Baseline {
  generated_at: string;
  detectors: Record<string, { status: string; cells: Record<string, { hits: number; n: number }> }>;
  engine: {
    gate_catch: Record<string, number>;
    gate_catch_rate: number;
    gate_false_reject_rate: number;
    voice_auc: number;
    flags_by_l1: Record<string, number | null>;
  };
}

export function toBaseline(r: EvalReport): Baseline {
  if (!r.engine) throw new Error('a baseline needs the engine checks');
  const detectors: Baseline['detectors'] = {};
  for (const d of r.bench.results) {
    const cells: Record<string, { hits: number; n: number }> = {};
    const put = (k: string, x: Rate | null) => {
      if (x) cells[k] = { hits: x.hits, n: x.n };
    };
    for (const g of GENRES) {
      put(`fpr/${g}`, d.fpr.by_genre[g]);
      put(`fnr/${g}`, d.fnr.by_genre[g]);
    }
    for (const l of L1S) put(`fpr/l1/${l}`, d.fpr.by_l1[l]);
    detectors[d.detector] = { status: d.status, cells };
  }
  const { gate, voice, flags } = r.engine;
  return {
    generated_at: r.generated_at,
    detectors,
    engine: {
      gate_catch: Object.fromEntries(Object.entries(gate.harmful).map(([k, c]) => [k, c.caught / c.n])),
      gate_catch_rate: gate.catch_rate,
      gate_false_reject_rate: gate.false_reject_rate,
      voice_auc: voice.auc,
      flags_by_l1: flags.human_by_l1,
    },
  };
}

export interface GateOutcome {
  /** Our code got worse. Fails CI. */
  regressions: string[];
  /** A vendor's live detector changed. Reported, because our code did not cause it. */
  drift: string[];
}

const SLACK = 0.01;

export function compare(base: Baseline, now: Baseline): GateOutcome {
  const regressions: string[] = [];
  const drift: string[] = [];
  const worse = (name: string, was: number, is: number, higherIsBetter: boolean, slack = SLACK) => {
    if (higherIsBetter ? is < was - slack : is > was + slack) {
      regressions.push(`${name} went from ${was.toFixed(3)} to ${is.toFixed(3)}`);
    }
  };

  for (const [id, was] of Object.entries(base.detectors)) {
    const is = now.detectors[id];
    if (!is) {
      // Live detectors need keys, which CI may not have.
      if (was.status !== 'LIVE') regressions.push(`${id} is missing from the run`);
      continue;
    }
    for (const [k, c] of Object.entries(was.cells)) {
      const d = is.cells[k];
      const text = `${id} ${k} went from ${c.hits}/${c.n} to ${d ? `${d.hits}/${d.n}` : 'nothing'}`;
      const same = d && d.hits === c.hits && d.n === c.n;
      if (same) continue;
      if (was.status === 'LIVE' && is.status === 'LIVE') drift.push(text);
      // Fixed scores over fixed texts can only move if the harness changed.
      else regressions.push(text);
    }
  }
  const a = base.engine;
  const b = now.engine;
  worse('gate catch rate', a.gate_catch_rate, b.gate_catch_rate, true);
  for (const [k, v] of Object.entries(a.gate_catch)) worse(`gate catch rate for ${k}`, v, b.gate_catch[k] ?? 0, true, 0.03);
  worse('gate false-reject rate', a.gate_false_reject_rate, b.gate_false_reject_rate, false);
  worse('voice AUC', a.voice_auc, b.voice_auc, true);
  for (const [k, v] of Object.entries(a.flags_by_l1)) {
    if (v !== null) worse(`phrase flags per 1,000 words, ${k}`, v, b.flags_by_l1[k] ?? 0, false, 0.2);
  }
  return { regressions, drift };
}
