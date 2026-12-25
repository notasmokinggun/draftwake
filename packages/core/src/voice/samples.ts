import { analyse, countWords } from '../text/nlp.ts';

/** Short, typical extracts of the writer's own text, for the model to read as a style guide. */
export function pickSamples(corpus: string, n = 3): string[] {
  const out: { text: string; off: number }[] = [];
  for (const line of corpus.split('\n')) {
    const { sentences } = analyse(line);
    for (let i = 0; i + 2 < sentences.length; i += 3) {
      const a = sentences[i];
      const b = sentences[i + 2];
      if (!a || !b) continue;
      const text = line.slice(a.start, b.end);
      out.push({ text, off: Math.abs(countWords(text) - 55) });
    }
  }
  return out
    .sort((x, y) => x.off - y.off)
    .slice(0, n)
    .map((x) => x.text);
}
