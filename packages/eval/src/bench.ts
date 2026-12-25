import type { DetectorAdapter } from '@draftwake/adapters';
import type { ScoreCache } from './cache.ts';
import { summariseDetector, type DetectorResult, type Row } from './metrics.ts';
import type { CorpusText } from './schema.ts';

const WORKERS = 4;
/** Stop a detector after this many failures in a row. A bad key should not cost 900 requests. */
const GIVE_UP = 5;

export interface BenchRun {
  results: DetectorResult[];
  /** Detectors that returned nothing usable, with the last error. */
  failed: { detector: string; error: string }[];
}

export async function runBench(
  texts: readonly CorpusText[],
  detectors: readonly DetectorAdapter[],
  cache: ScoreCache,
  progress: (detector: string, done: number, total: number) => void = () => {},
): Promise<BenchRun> {
  const run: BenchRun = { results: [], failed: [] };
  for (const d of detectors) {
    const rows: Row[] = [];
    let next = 0;
    let done = 0;
    let uncovered = 0;
    let errors = 0;
    let streak = 0;
    let last = '';
    const work = async () => {
      while (next < texts.length && streak < GIVE_UP) {
        const t = texts[next++] as CorpusText;
        try {
          const s = await cache.score(d, t.text);
          streak = 0;
          if (s === null) uncovered++;
          else {
            rows.push({
              detector: d.id,
              text_id: t.id,
              label: t.label,
              genre: t.genre,
              l1: t.l1,
              score: s.score,
              flagged: s.score > d.threshold,
              status: s.status,
              measured_at: s.measured_at,
            });
          }
        } catch (e) {
          errors++;
          streak++;
          last = e instanceof Error ? e.message : String(e);
        }
        progress(d.id, ++done, texts.length);
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, work));
    if (streak >= GIVE_UP) {
      // A partial run is biased towards whichever texts came first, so it reports nothing.
      run.failed.push({ detector: d.id, error: `stopped after ${errors} errors: ${last}` });
      continue;
    }
    const r = summariseDetector({ detector: d.id, name: d.name, uncovered, errors }, rows);
    if (r) run.results.push(r);
    else run.failed.push({ detector: d.id, error: last || 'no score for any text' });
  }
  return run;
}
