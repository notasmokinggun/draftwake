import { localEmbedder, type Embedder } from '../gate/embed.ts';
import { gate, type GateResult } from '../gate/gate.ts';
import { analyse, countWords } from '../text/nlp.ts';
import { frequencyRank } from '../text/frequency.ts';
import { flagGeneric } from '../voice/flags.ts';
import { matchVoice, type VoiceProfile } from '../voice/profile.ts';
import { localGrammar, type GrammarChecker } from './grammar.ts';

// This file must not import a detector or accept a detector score. `engine.test.ts` checks it.

export interface RewriteRequest {
  /** The sentence or paragraph to rewrite. */
  span: string;
  before: string;
  after: string;
  /** Short extracts of the writer's own text. */
  samples: string[];
  /** Median sentence length to aim for, in words. */
  sentence_length: number;
  temperature: number;
  n: number;
}

/** A locally served open-weight model. */
export interface RewriteModel {
  readonly id: string;
  /** Model family, for example `qwen`. Two families must be present. */
  readonly family: string;
  generate(request: RewriteRequest): Promise<string[]>;
}

export interface Ranked {
  text: string;
  model: string;
  voice: number;
  grammar: number;
  specificity: number;
  score: number;
  cosine: number;
}

export interface RewriteResult {
  original: { text: string; voice: number; grammar: number; specificity: number; score: number };
  /** null when nothing survived the gate or nothing beat the original. */
  best: Ranked | null;
  ranked: Ranked[];
  rejected: { text: string; model: string; reasons: string[] }[];
  /** Models that failed to answer. */
  errors: { model: string; error: string }[];
}

export const K = 6;
export const TEMPERATURE = 0.95;
const WEIGHTS = { voice: 0.5, grammar: 0.3, specificity: 0.2 } as const;

/** Share of words that carry content a reader could check, less generic phrases. */
export function specificity(text: string): number {
  const { tokens } = analyse(text);
  const n = Math.max(1, countWords(text));
  const concrete = tokens.filter(
    (t) =>
      t.pos === 'NUM' ||
      t.pos === 'PROPN' ||
      ((t.pos === 'NOUN' || t.pos === 'VERB') && frequencyRank(t.text) > 1500),
  ).length;
  const generic = flagGeneric(text).reduce((sum, f) => sum + Math.min(4, countWords(f.text)), 0);
  return Math.max(0, Math.min(1, 0.5 + (concrete - generic) / n));
}

export interface EngineDeps {
  models: readonly RewriteModel[];
  embedder?: Embedder;
  grammar?: GrammarChecker;
}

const tidy = (s: string) =>
  s
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .trim()
    .replace(/^["“]([\s\S]*)["”]$/, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .trim();

/**
 * One pass: generate, gate, rank. There is no loop and no retry, and the caller decides whether
 * to accept. Ranking uses voice match, grammar and specificity.
 */
export async function rewriteSpan(
  input: { text: string; start: number; end: number; profile: VoiceProfile; samples: string[] },
  deps: EngineDeps,
): Promise<RewriteResult> {
  const families = new Set(deps.models.map((m) => m.family));
  if (families.size < 2) {
    throw new Error('rewriting needs local models from at least two families, for example qwen and mistral');
  }
  const embedder = deps.embedder ?? localEmbedder;
  const grammar = deps.grammar ?? localGrammar;
  const { text, start, end, profile } = input;
  const span = text.slice(start, end);
  if (span.trim() === '') throw new Error('nothing selected to rewrite');
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = text.indexOf('\n', end) < 0 ? text.length : text.indexOf('\n', end);
  const before = text.slice(lineStart, start);
  const after = text.slice(end, lineEnd);

  const share = deps.models.map(
    (_, i) => Math.floor(K / deps.models.length) + (i < K % deps.models.length ? 1 : 0),
  );
  const errors: RewriteResult['errors'] = [];
  const batches = await Promise.all(
    deps.models.map(async (m, i) => {
      const n = share[i] as number;
      if (n === 0) return [];
      try {
        const out = await m.generate({
          span,
          before,
          after,
          samples: input.samples,
          sentence_length: profile.sentence_quantiles[2],
          temperature: TEMPERATURE,
          n,
        });
        return out.map((t) => ({ text: tidy(t), model: m.id }));
      } catch (e) {
        errors.push({ model: m.id, error: e instanceof Error ? e.message : String(e) });
        return [];
      }
    }),
  );
  const seen = new Set<string>([span.trim()]);
  const candidates = batches.flat().filter((c) => {
    if (c.text === '' || seen.has(c.text)) return false;
    seen.add(c.text);
    return true;
  });

  // Voice is a matter of rhythm, so a candidate is scored inside its paragraph.
  const rate = async (body: string) => {
    const voice = matchVoice(before + body + after, profile).score;
    const mistakes = await grammar.errors(body);
    const g = Math.exp(-mistakes / Math.max(1, analyse(body).sentences.length));
    const spec = specificity(body);
    return {
      voice,
      grammar: g,
      specificity: spec,
      score: WEIGHTS.voice * voice + WEIGHTS.grammar * g + WEIGHTS.specificity * spec,
    };
  };

  const original = { text: span, ...(await rate(span)) };
  const gated: GateResult[] = await gate(span, candidates.map((c) => c.text), embedder);
  const ranked: Ranked[] = [];
  const rejected: RewriteResult['rejected'] = [];
  for (const [i, g] of gated.entries()) {
    const { text: body, model } = candidates[i] as { text: string; model: string };
    if (g.passed) ranked.push({ text: body, model, cosine: g.cosine, ...(await rate(body)) });
    else rejected.push({ text: body, model, reasons: g.rejects.map((r) => `${r.check}: ${r.detail}`) });
  }
  ranked.sort((a, b) => b.score - a.score);
  const top = ranked[0];
  return { original, best: top && top.score > original.score ? top : null, ranked, rejected, errors };
}
