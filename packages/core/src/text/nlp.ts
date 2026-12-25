import winkNLP from 'wink-nlp';
import model from 'wink-eng-lite-web-model';

const nlp = winkNLP(model);
const its = nlp.its;

export interface Token {
  text: string;
  lemma: string;
  pos: string;
  start: number;
  end: number;
  negated: boolean;
}

export interface Analysis {
  tokens: Token[];
  /** Offsets of each sentence in the input. */
  sentences: { start: number; end: number }[];
}

export function analyse(text: string): Analysis {
  const doc = nlp.readDoc(text);
  const words = doc.tokens().out();
  const lemmas = doc.tokens().out(its.lemma as never) as unknown as string[];
  const tags = doc.tokens().out(its.pos as never) as unknown as string[];
  const negs = doc.tokens().out(its.negationFlag as never) as unknown as boolean[];
  const tokens: Token[] = [];
  let at = 0;
  words.forEach((w, i) => {
    const start = text.indexOf(w, at);
    if (start < 0) return;
    at = start + w.length;
    tokens.push({
      text: w,
      lemma: lemmas[i] ?? w.toLowerCase(),
      pos: tags[i] ?? 'X',
      start,
      end: at,
      negated: negs[i] ?? false,
    });
  });
  const sentences: { start: number; end: number }[] = [];
  let from = 0;
  for (const s of doc.sentences().out()) {
    const start = text.indexOf(s, from);
    if (start < 0) continue;
    from = start + s.length;
    sentences.push({ start, end: from });
  }
  return { tokens, sentences };
}

export const words = (text: string): string[] =>
  text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];

export const countWords = (text: string): number => words(text).length;
