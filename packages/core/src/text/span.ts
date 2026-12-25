import { analyse, type Token } from './nlp.ts';
import { parseDeps, type Dep } from './parse.ts';

export interface Span {
  id: string;
  kind: 'document' | 'section' | 'paragraph' | 'sentence';
  start: number;
  end: number;
  text: string;
  children: Span[];
  /** Sentences only. Offsets are relative to the sentence. */
  tokens?: Token[];
  deps?: Dep[];
}

/** Document, then sections (Markdown headings), then paragraphs, then sentences. */
export function spanTree(text: string): Span {
  const root: Span = { id: 'doc', kind: 'document', start: 0, end: text.length, text, children: [] };
  let section: Span | null = null;
  let paragraph = 0;
  let sections = 0;
  for (const m of text.matchAll(/[^\n]+/g)) {
    const line = m[0];
    if (line.trim() === '') continue;
    const start = m.index;
    const end = start + line.length;
    paragraph++;
    if (/^#{1,6}\s/.test(line)) {
      section = { id: `h${++sections}`, kind: 'section', start, end, text: line, children: [] };
      root.children.push(section);
      continue;
    }
    const id = `p${paragraph}`;
    const { sentences } = analyse(line);
    const children = sentences.map((s, i): Span => {
      const body = line.slice(s.start, s.end);
      const { tokens } = analyse(body);
      return {
        id: `${id}.s${i + 1}`,
        kind: 'sentence',
        start: start + s.start,
        end: start + s.end,
        text: body,
        children: [],
        tokens,
        deps: parseDeps(tokens),
      };
    });
    (section ?? root).children.push({ id, kind: 'paragraph', start, end, text: line, children });
    if (section) section.end = end;
  }
  return root;
}

export function* walk(span: Span): Generator<Span> {
  yield span;
  for (const c of span.children) yield* walk(c);
}

export const sentencesOf = (tree: Span): Span[] =>
  [...walk(tree)].filter((s) => s.kind === 'sentence');

export function findSpan(tree: Span, id: string): Span | null {
  for (const s of walk(tree)) if (s.id === id) return s;
  return null;
}
