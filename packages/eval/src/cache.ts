import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DetectorAdapter, DetectorScore } from '@draftwake/adapters';
import { sha256Hex } from '@draftwake/core';

/** Vendor answers keyed by detector and text hash. Written after every call, so a run can resume. */
export class ScoreCache {
  readonly #file: string;
  readonly #rows = new Map<string, DetectorScore>();

  constructor(file: string) {
    this.#file = file;
    mkdirSync(dirname(file), { recursive: true });
    if (!existsSync(file)) return;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      try {
        const row = JSON.parse(line) as { key: string; score: DetectorScore };
        this.#rows.set(row.key, row.score);
      } catch {
        // A run killed mid-write leaves one short line. That call is made again.
      }
    }
  }

  static key(detector: DetectorAdapter, text: string): string {
    return `${detector.id}|${sha256Hex(`${detector.fingerprint}\n${text}`)}`;
  }

  get size(): number {
    return this.#rows.size;
  }

  async score(detector: DetectorAdapter, text: string): Promise<DetectorScore | null> {
    // Synthetic and recorded scores are free to recompute.
    if (!detector.metered) return detector.score(text);
    const key = ScoreCache.key(detector, text);
    const hit = this.#rows.get(key);
    if (hit) return hit;
    const score = await detector.score(text);
    if (score) {
      this.#rows.set(key, score);
      appendFileSync(this.#file, `\n${JSON.stringify({ key, score })}`);
    }
    return score;
  }
}
