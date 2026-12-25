import { cosine, localEmbedder, type Embedder } from './embed.ts';
import { factDiff, type Reject } from './facts.ts';

export const MIN_COSINE = 0.86;

export interface GateResult {
  candidate: string;
  passed: boolean;
  cosine: number;
  rejects: (Reject | { check: 'cosine'; detail: string })[];
}

/** Hard gate. A candidate that changes a fact, or drifts below the cosine floor, is dropped. */
export async function gate(
  source: string,
  candidates: readonly string[],
  embedder: Embedder = localEmbedder,
): Promise<GateResult[]> {
  if (candidates.length === 0) return [];
  const [base, ...rest] = await embedder.embed([source, ...candidates]);
  return candidates.map((candidate, i) => {
    const cos = cosine(base as number[], rest[i] as number[]);
    const rejects: GateResult['rejects'] = factDiff(source, candidate);
    if (cos < MIN_COSINE) {
      rejects.unshift({ check: 'cosine', detail: `${cos.toFixed(3)} is under ${MIN_COSINE}` });
    }
    return { candidate, passed: rejects.length === 0, cosine: cos, rejects };
  });
}
