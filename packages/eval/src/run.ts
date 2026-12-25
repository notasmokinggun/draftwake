import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordedDetectors, type DetectorAdapter, type RecordedScores } from '@draftwake/adapters';
import { compare, toBaseline, type Baseline, type GateOutcome } from './baseline.ts';
import { runBench } from './bench.ts';
import { ScoreCache } from './cache.ts';
import { RECORDED, SEED, describeCorpora, loadCorpora, shuffled } from './corpora.ts';
import { measureFlags, measureGate, measureVoice } from './engine-metrics.ts';
import type { EvalReport } from './report.ts';
import { GENRES, type CorpusText } from './schema.ts';

export const ROOT = join(import.meta.dirname, '..');
export const BASELINE = join(ROOT, 'baseline.json');
export const REPORTS = join(ROOT, 'reports');

export interface EvalOptions {
  /** Folders or .jsonl files. The vendored seed corpus when empty. */
  corpora?: string[];
  /** Extra detectors, such as live vendors. The recorded study scores always run. */
  detectors?: DetectorAdapter[];
  cacheFile?: string;
  /** At most this many texts per label, genre and L1. Keeps live runs affordable. */
  limit?: number;
  engine?: boolean;
  progress?: (detector: string, done: number, total: number) => void;
}

function capped(texts: CorpusText[], limit: number | undefined): CorpusText[] {
  if (!limit) return texts;
  const seen = new Map<string, number>();
  return shuffled(texts, 'limit').filter((t) => {
    const k = `${t.label}/${t.genre}/${t.l1}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
    return (seen.get(k) as number) <= limit;
  });
}

export async function evaluate(options: EvalOptions = {}): Promise<EvalReport> {
  const paths = options.corpora?.length ? options.corpora : [SEED];
  const all = loadCorpora(paths);
  const texts = capped(all, options.limit);
  const recorded = existsSync(RECORDED)
    ? recordedDetectors(JSON.parse(readFileSync(RECORDED, 'utf8')) as RecordedScores)
    : [];
  const cache = new ScoreCache(options.cacheFile ?? join(process.cwd(), '.cache', 'detector-calls.jsonl'));
  // Recorded scores only exist for the study's own texts, so skip them on another corpus.
  const usable = texts.some((t) => t.id.startsWith('liang2023/')) ? recorded : [];
  const bench = await runBench(texts, [...usable, ...(options.detectors ?? [])], cache, options.progress);
  return {
    generated_at: new Date().toISOString(),
    corpora: paths,
    corpus: describeCorpora(texts),
    bench,
    engine:
      options.engine === false
        ? null
        : { gate: await measureGate(texts), flags: measureFlags(texts), voice: measureVoice(texts) },
  };
}

export function saveReport(r: EvalReport): string {
  mkdirSync(REPORTS, { recursive: true });
  const file = join(REPORTS, 'latest.json');
  writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
  return file;
}
export const latestReport = (): EvalReport | null =>
  existsSync(join(REPORTS, 'latest.json'))
    ? (JSON.parse(readFileSync(join(REPORTS, 'latest.json'), 'utf8')) as EvalReport)
    : null;

export const readBaseline = (): Baseline => JSON.parse(readFileSync(BASELINE, 'utf8')) as Baseline;
export const writeBaseline = (r: EvalReport): void =>
  writeFileSync(BASELINE, `${JSON.stringify(toBaseline(r), null, 2)}\n`);
export const checkBaseline = (r: EvalReport): GateOutcome => compare(readBaseline(), toBaseline(r));

export { GENRES };
