import {
  buildProfile,
  countWords,
  findSpan,
  flagGeneric,
  matchVoice,
  pickSamples,
  rewriteSpan,
  sentencesOf,
  spanTree,
  type Flag,
  type RewriteModel,
  type RewriteResult,
  type Store,
  type VoiceMatch,
  type VoiceProfile,
} from '@draftwake/core';
import type { DetectorAdapter, DetectorScore } from '@draftwake/adapters';

export interface Review {
  words: number;
  sentences: { id: string; start: number; end: number }[];
  flags: (Flag & { span_id: string })[];
  voice: (VoiceMatch & { corpus_words: number }) | null;
  /** Why there is no voice score, when there is none. */
  voice_note: string | null;
}

export function profileFrom(corpus: string): { profile: VoiceProfile } | { note: string } {
  if (corpus.trim() === '') return { note: 'Add some of your own past writing to get a voice match.' };
  try {
    return { profile: buildProfile(corpus) };
  } catch (e) {
    return { note: e instanceof Error ? e.message : String(e) };
  }
}

/** Free. Points at things and changes nothing. */
export function review(text: string, corpus: string): Review {
  const sentences = sentencesOf(spanTree(text)).map(({ id, start, end }) => ({ id, start, end }));
  const at = (pos: number) => sentences.find((s) => pos >= s.start && pos < s.end)?.id ?? 'doc';
  const voice = profileFrom(corpus);
  return {
    words: countWords(text),
    sentences,
    flags: flagGeneric(text).map((f) => ({ ...f, span_id: at(f.start) })),
    voice:
      'profile' in voice && countWords(text) >= 20
        ? { ...matchVoice(text, voice.profile), corpus_words: voice.profile.words }
        : null,
    voice_note: 'note' in voice ? voice.note : countWords(text) < 20 ? 'Too short to compare.' : null,
  };
}

export interface Measurement {
  scores: (DetectorScore & { name: string; threshold: number })[];
  errors: { detector: string; error: string }[];
  credits_spent: number;
}

/** Metered per vendor call. Scores go back to the reader and nowhere else. */
export async function measure(
  store: Store,
  text: string,
  detectors: readonly DetectorAdapter[],
  note: string,
): Promise<Measurement> {
  const words = countWords(text);
  if (words === 0) throw new Error('there is no text to measure');
  const out: Measurement = { scores: [], errors: [], credits_spent: 0 };
  for (const d of detectors) {
    const cost = d.metered ? words : 0;
    try {
      const s = await store.ledger.spend('measure', cost, `${d.id}, ${note}`, async () => {
        const got = await d.score(text);
        if (!got) throw new Error('no score for this text');
        return got;
      });
      out.scores.push({ ...s, name: d.name, threshold: d.threshold });
      out.credits_spent += cost / 1000;
    } catch (e) {
      if (e instanceof Error && e.name === 'InsufficientCredits') throw e;
      out.errors.push({ detector: d.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

/** Metered. One pass over one span, started by the writer. The result is a suggestion. */
export async function rewriteOne(
  store: Store,
  text: string,
  spanId: string,
  models: readonly RewriteModel[],
): Promise<RewriteResult & { span: { id: string; start: number; end: number } }> {
  const span = findSpan(spanTree(text), spanId);
  if (!span || (span.kind !== 'sentence' && span.kind !== 'paragraph')) {
    throw new Error(`there is no sentence or paragraph "${spanId}"`);
  }
  const corpus = store.corpusText();
  const voice = profileFrom(corpus);
  if ('note' in voice) throw new Error(voice.note);
  if (new Set(models.map((m) => m.family)).size < 2) {
    throw new Error(
      'Rewriting needs two local model families. Start Ollama, then run: ollama pull qwen2.5:7b && ollama pull mistral:7b',
    );
  }
  const result = await store.ledger.spend('rewrite', countWords(span.text), spanId, async () => {
    const r = await rewriteSpan(
      { text, start: span.start, end: span.end, profile: voice.profile, samples: pickSamples(corpus) },
      { models },
    );
    if (r.errors.length === models.length) throw new Error(`no local model answered: ${r.errors[0]?.error}`);
    return r;
  });
  return { ...result, span: { id: span.id, start: span.start, end: span.end } };
}
