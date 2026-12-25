/** What a number is worth. Every score carries one, and the UI prints it beside the number. */
export type VerificationStatus =
  /** The vendor's own production endpoint returned this score. */
  | 'LIVE'
  /** Synthetic. Says nothing about any detector. */
  | 'MOCK'
  /** Came from somewhere else: a published dataset, a proxy or a test server. */
  | 'UNVERIFIED';

export interface DetectorScore {
  detector: string;
  /** 0 to 1. Higher means the detector leans towards "AI". */
  score: number;
  status: VerificationStatus;
  /** When the detector produced the score. Cached and recorded scores keep their first date. */
  measured_at: string;
  /** Model version, if the vendor reports it. */
  version: string | null;
}

export interface DetectorAdapter {
  readonly id: string;
  readonly name: string;
  /** Scores above this count as flagged. */
  readonly threshold: number;
  /** Changes when the same text could score differently. Part of the cache key. */
  readonly fingerprint: string;
  /** Vendor calls are metered. Synthetic and recorded scores are free. */
  readonly metered: boolean;
  /** null when the detector has no score for this text. */
  score(text: string): Promise<DetectorScore | null>;
}

export type DetectorState = 'ready' | 'needs-key' | 'no-public-api';

export interface DetectorInfo {
  id: string;
  name: string;
  state: DetectorState;
  /** Status a score would carry if you ran it now. */
  status: VerificationStatus;
  note: string;
}
