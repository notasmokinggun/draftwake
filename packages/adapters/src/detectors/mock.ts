import { sha256Hex } from '@draftwake/core/record';
import type { DetectorAdapter } from '../types.ts';

/** Repeatable synthetic scores derived from a hash of the text. They mean nothing. */
export class MockAdapter implements DetectorAdapter {
  readonly id: string;
  readonly name: string;
  readonly threshold = 0.5;
  readonly fingerprint = 'mock-1';
  readonly metered = false;

  constructor(id = 'mock') {
    this.id = id.startsWith('mock') ? id : `mock:${id}`;
    this.name = this.id === 'mock' ? 'Synthetic scores' : `Synthetic scores for ${this.id.slice(5)}`;
  }

  async score(text: string) {
    return {
      detector: this.id,
      score: parseInt(sha256Hex(`${this.id}\n${text}`).slice(0, 8), 16) / 0xffffffff,
      status: 'MOCK' as const,
      measured_at: new Date().toISOString(),
      version: null,
    };
  }
}
