import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MockAdapter, recordedDetectors, type DetectorAdapter, type RecordedScores } from '@draftwake/adapters';
import { compare, type Baseline } from './baseline.ts';
import { runBench } from './bench.ts';
import { ScoreCache } from './cache.ts';
import { RECORDED, SEED, loadCorpora, parseRecord } from './corpora.ts';
import { falseNegativeRate, falsePositiveRate, wilson, type Row } from './metrics.ts';
import { cell, markdown } from './report.ts';
import { GENRES } from './schema.ts';

const dir = () => mkdtempSync(join(tmpdir(), 'prov-eval-'));
const human = {
  id: 'h1', label: 'human', genre: 'essay', licence: 'CC0-1.0', source: 's', source_url: '', written_before: '2015-01-01', text: 'Words.',
};
const seed = loadCorpora([SEED]);

describe('corpus rules', () => {
  it('has human text in every genre, all openly licensed and dated before ChatGPT', () => {
    const people = seed.filter((t) => t.label === 'human');
    expect(people.length).toBeGreaterThanOrEqual(400);
    for (const g of GENRES) expect(people.filter((t) => t.genre === g).length, g).toBeGreaterThan(20);
    expect(people.every((t) => t.written_before !== null)).toBe(true);
  });

  it('refuses anything generated in the human set', () => {
    expect(() => parseRecord({ ...human, generator: 'qwen' }, 'x')).toThrow(/cannot be labelled human/);
    expect(() => parseRecord({ ...human, written_before: '2024-05-01' }, 'x')).toThrow(/cannot count as human/);
    expect(() => parseRecord({ ...human, licence: 'all rights reserved' }, 'x')).toThrow(/open list/);
    const d = dir();
    const ai = { ...human, id: 'a1', label: 'ai', generator: 'qwen' };
    writeFileSync(join(d, 'c.jsonl'), [human, ai].map((r) => JSON.stringify(r)).join('\n'));
    expect(() => loadCorpora([d])).toThrow(/also labelled ai/);
  });

  it('marks a missing first language UNKNOWN and does not guess', () => {
    expect(parseRecord(human, 'x').l1).toBe('UNKNOWN');
    expect(parseRecord({ ...human, l1: 'probably Hindi' }, 'x').l1).toBe('UNKNOWN');
  });
});

describe('rates', () => {
  const row = (label: 'human' | 'ai', flagged: boolean): Row => ({
    detector: 'd', text_id: 't', label, genre: 'essay', l1: 'UNKNOWN', score: 0, flagged, status: 'MOCK', measured_at: '',
  });
  it('cannot be computed from the wrong kind of text', () => {
    expect(() => falsePositiveRate([row('human', true), row('ai', true)])).toThrow(/cannot count/);
    expect(() => falseNegativeRate([row('human', true)])).toThrow(/cannot count/);
  });
  it('gives no rate for an empty bucket', () => {
    expect(falsePositiveRate([])).toBeNull();
    expect(cell(null)).toBe('no data');
  });
  it('computes a Wilson interval', () => {
    const r = wilson(47, 91);
    expect(r.low).toBeCloseTo(0.4154, 3);
    expect(r.high).toBeCloseTo(0.6164, 3);
  });
});

describe('recorded scores', () => {
  it('reproduce the figures Liang et al. published', async () => {
    const detectors = recordedDetectors(JSON.parse(readFileSync(RECORDED, 'utf8')) as RecordedScores);
    const toefl = seed.filter((t) => t.id.includes('/toefl/'));
    const { results } = await runBench(toefl, detectors, new ScoreCache(join(dir(), 'c.jsonl')));
    const rates = results.map((r) => r.fpr.by_l1.non_native?.rate ?? NaN);
    expect(rates).toHaveLength(7);
    expect(((rates.reduce((a, b) => a + b, 0) / 7) * 100).toFixed(2)).toBe('61.22');
    const hits = await Promise.all(
      toefl.map(async (t) => {
        const s = await Promise.all(detectors.map((d) => d.score(t.text)));
        return s.filter((x) => (x?.score ?? 0) > 0.5).length;
      }),
    );
    expect(hits.filter((n) => n === 7)).toHaveLength(18);
    expect(hits.filter((n) => n > 0)).toHaveLength(89);
    expect(results.every((r) => r.status === 'UNVERIFIED')).toBe(true);
  });
});

describe('running', () => {
  function counting(failAt = Infinity) {
    let calls = 0;
    const d: DetectorAdapter = {
      id: 'vendor', name: 'Vendor', threshold: 0.5, fingerprint: 'f1', metered: true,
      async score() {
        if (++calls >= failAt) throw new Error('connection lost');
        return { detector: 'vendor', score: 0.9, status: 'UNVERIFIED', measured_at: '2026-01-01T00:00:00.000Z', version: null };
      },
    };
    return { d, calls: () => calls };
  }
  const texts = seed.slice(0, 40);

  it('resumes after a crash without paying twice', async () => {
    const file = join(dir(), 'c.jsonl');
    const broken = counting(21);
    const first = await runBench(texts, [broken.d], new ScoreCache(file));
    expect(first.results).toEqual([]);
    expect(first.failed[0]?.error).toMatch(/connection lost/);
    appendFileSync(file, '\n{"key":"half a li');
    const again = counting();
    const second = await runBench(texts, [again.d], new ScoreCache(file));
    expect(again.calls()).toBe(20);
    expect(second.results[0]?.fpr.by_genre.academic?.n ?? second.results[0]?.fpr.by_genre.web?.n).toBeGreaterThan(0);
    const third = counting();
    await runBench(texts, [third.d], new ScoreCache(file));
    expect(third.calls()).toBe(0);
  });

  it('asks again when the detector’s fingerprint changes', async () => {
    const file = join(dir(), 'c.jsonl');
    const a = counting();
    await runBench(texts.slice(0, 5), [a.d], new ScoreCache(file));
    await runBench(texts.slice(0, 5), [{ ...a.d, fingerprint: 'f2' }], new ScoreCache(file));
    expect(a.calls()).toBe(10);
  });

  it('prints a status in every detector row', async () => {
    const bench = await runBench(texts, [new MockAdapter()], new ScoreCache(join(dir(), 'c.jsonl')));
    const md = markdown({
      generated_at: '2026-01-02T00:00:00.000Z', corpora: [], bench, engine: null,
      corpus: { human: 1, ai: 0, words: 1, undated_human: 0 },
    });
    const rows = md.split('\n').filter((l) => l.startsWith('| Synthetic'));
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toContain('| MOCK |');
    expect(md).toContain('Run on 2026-01-02');
  });
});

describe('regression gate', () => {
  const base: Baseline = {
    generated_at: '',
    detectors: {
      rec: { status: 'UNVERIFIED', cells: { 'fpr/essay': { hits: 5, n: 10 } } },
      live: { status: 'LIVE', cells: { 'fpr/essay': { hits: 5, n: 10 } } },
    },
    engine: { gate_catch: { number: 1 }, gate_catch_rate: 0.95, gate_false_reject_rate: 0.02, voice_auc: 0.8, flags_by_l1: { non_native: 0.2 } },
  };
  const edit = (f: (b: Baseline) => void) => {
    const b = structuredClone(base);
    f(b);
    return compare(base, b);
  };
  it('passes an identical run', () => expect(compare(base, base)).toEqual({ regressions: [], drift: [] }));
  it('fails when the engine or the harness gets worse', () => {
    expect(edit((b) => (b.engine.gate_catch_rate = 0.9)).regressions).toHaveLength(1);
    expect(edit((b) => (b.engine.voice_auc = 0.7)).regressions).toHaveLength(1);
    expect(edit((b) => (b.engine.flags_by_l1.non_native = 1)).regressions[0]).toMatch(/non_native/);
    expect(edit((b) => (b.detectors.rec!.cells['fpr/essay']!.hits = 4)).regressions).toHaveLength(1);
    expect(edit((b) => delete b.detectors.rec).regressions).toHaveLength(1);
  });
  it('reports a live vendor’s change as drift, and tolerates a missing key', () => {
    expect(edit((b) => (b.detectors.live!.cells['fpr/essay']!.hits = 9))).toMatchObject({ regressions: [], drift: [expect.any(String)] });
    expect(edit((b) => delete b.detectors.live)).toEqual({ regressions: [], drift: [] });
  });
});
