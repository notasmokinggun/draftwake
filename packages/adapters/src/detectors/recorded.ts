import { sha256Hex } from '@draftwake/core/record';
import type { DetectorAdapter } from '../types.ts';

export interface RecordedScores {
  source: string;
  source_url: string;
  licence: string;
  /** Date the study queried the detectors. */
  accessed: string;
  /** Detector, then SHA-256 of the exact text, then score. */
  scores: Record<string, Record<string, number>>;
}

/**
 * Replays scores somebody else measured and published. UNVERIFIED, because this software did not
 * call the detector, and dated, because detectors change.
 */
export function recordedDetectors(data: RecordedScores): DetectorAdapter[] {
  return Object.entries(data.scores).map(([name, scores]) => ({
    id: `recorded:${name.toLowerCase()}`,
    name: `${name} (${data.accessed.slice(0, 4)}, recorded)`,
    threshold: 0.5,
    fingerprint: `recorded-${data.accessed}`,
    metered: false,
    async score(text: string) {
      const score = scores[sha256Hex(text)];
      if (score === undefined) return null;
      return {
        detector: `recorded:${name.toLowerCase()}`,
        score,
        status: 'UNVERIFIED' as const,
        measured_at: `${data.accessed}T00:00:00.000Z`,
        version: null,
      };
    },
  }));
}
