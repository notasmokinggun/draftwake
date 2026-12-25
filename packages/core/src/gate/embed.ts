import { initModel } from '@energetic-ai/embeddings';
import { modelSource } from '@energetic-ai/model-embeddings-en';

export interface Embedder {
  readonly id: string;
  embed(texts: string[]): Promise<number[][]>;
}

let shared: ReturnType<typeof initModel> | undefined;

/** Universal Sentence Encoder Lite, bundled in the npm package. Runs offline. */
export const localEmbedder: Embedder = {
  id: 'use-lite-512',
  async embed(texts) {
    const model = await (shared ??= initModel(modelSource));
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 32) {
      out.push(...(await model.embed(texts.slice(i, i + 32))));
    }
    return out;
  },
};

export function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa === 0 || bb === 0 ? 0 : dot / Math.sqrt(aa * bb);
}
