import type { BenchRun } from './bench.ts';
import type { CorpusSummary } from './corpora.ts';
import type { FlagMetrics, GateMetrics, VoiceMetrics } from './engine-metrics.ts';
import { L1S, type Rate } from './metrics.ts';
import { GENRES } from './schema.ts';

export interface EvalReport {
  generated_at: string;
  corpora: string[];
  corpus: CorpusSummary;
  bench: BenchRun;
  engine: { gate: GateMetrics; flags: FlagMetrics; voice: VoiceMetrics } | null;
}

const pct = (x: number) => `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0)}%`;
export const cell = (r: Rate | null): string =>
  r ? `${pct(r.rate)} (${pct(r.low)} to ${pct(r.high)}, n=${r.n})` : 'no data';
const one = (x: number | null) => (x === null ? 'no data' : x.toFixed(1));
const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

export function markdown(r: EvalReport): string {
  const day = r.generated_at.slice(0, 10);
  const label = (d: BenchRun['results'][number]) => [d.name, d.status, d.measured[1].slice(0, 10)];
  const has = (g: (typeof GENRES)[number], k: 'fpr' | 'fnr') => r.bench.results.some((d) => d[k].by_genre[g]);
  const fprGenres = GENRES.filter((g) => has(g, 'fpr'));
  const fnrGenres = GENRES.filter((g) => has(g, 'fnr'));
  const out = [
    `Run on ${day} (UTC) over ${r.corpus.human} human and ${r.corpus.ai} AI texts (${r.corpus.words.toLocaleString('en-US')} words).${r.corpus.undated_human ? ` ${r.corpus.undated_human} human texts carry no date in their source.` : ' Every human text is dated before ChatGPT was released.'} Brackets hold the 95% interval.`,
    '',
    '**False positives by first language.** Share of human texts flagged as AI.',
    '',
    table(
      ['Detector', 'Status', 'Measured', 'Native', 'Non-native', 'UNKNOWN'],
      r.bench.results.map((d) => [...label(d), ...L1S.map((l) => cell(d.fpr.by_l1[l]))]),
    ),
    '',
    '**False positives by genre.**',
    '',
    table(
      ['Detector', 'Status', ...fprGenres],
      r.bench.results.map((d) => [d.name, d.status, ...fprGenres.map((g) => cell(d.fpr.by_genre[g]))]),
    ),
    '',
    '**False negatives by genre.** Share of AI texts not flagged. AI text has no first language, so there is no L1 split.',
    '',
    table(
      ['Detector', 'Status', ...fnrGenres],
      r.bench.results.map((d) => [d.name, d.status, ...fnrGenres.map((g) => cell(d.fnr.by_genre[g]))]),
    ),
  ];
  const none = GENRES.filter((g) => !fnrGenres.includes(g));
  if (none.length) out.push('', `No AI texts scored for ${none.join(', ')}. Run \`draftwake eval fixtures\` with local models to make some.`);
  for (const f of r.bench.failed) out.push('', `${f.detector} produced no result: ${f.error}`);
  if (r.engine) {
    const { gate, flags, voice } = r.engine;
    out.push(
      '',
      '**Engine checks.** Measured on this code, not on a detector.',
      '',
      table(
        ['Check', 'Result', 'Sample'],
        [
          ['Harmful edits of known kinds stopped by the gate', pct(gate.catch_rate), 'all rows below but the held-out one'],
          ...Object.entries(gate.harmful).map(([k, c]) => [`Harmful edit: ${k}`, pct(c.caught / c.n), `${c.n} edits`]),
          ['Same edits, cosine floor alone', pct(gate.cosine_only_catch_rate), 'all rows above but the held-out one'],
          ...Object.entries(gate.harmless).map(([k, c]) => [`Harmless edit wrongly stopped: ${k}`, pct(c.rejected / c.n), `${c.n} edits`]),
          ['Own voice scored above another writer', pct(voice.auc), `${voice.comparisons} pairs, ${voice.writers} writers`],
          ['Phrase flags per 1,000 words, native', one(flags.human_by_l1.native), 'human text'],
          ['Phrase flags per 1,000 words, non-native', one(flags.human_by_l1.non_native), 'human text'],
          ['Phrase flags per 1,000 words, UNKNOWN', one(flags.human_by_l1.UNKNOWN), 'human text'],
        ],
      ),
    );
  }
  return out.join('\n') + '\n';
}
