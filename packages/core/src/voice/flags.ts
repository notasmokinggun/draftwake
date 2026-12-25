import { countWords } from '../text/nlp.ts';
import { sentencesOf, spanTree } from '../text/span.ts';

export interface Flag {
  rule: string;
  start: number;
  end: number;
  text: string;
  /** One line, about the writing. Never a guess at who wrote it. */
  reason: string;
}

interface Rule {
  rule: string;
  re: RegExp;
  reason: string;
}

const RULES: Rule[] = [
  {
    rule: 'stock-verb',
    re: /\b(?:delv(?:e|es|ed|ing) into|underscor(?:e|es|ed|ing)|leverag(?:e|es|ed|ing)|foster(?:s|ed|ing)?|harness(?:es|ed|ing)?|navigat(?:e|es|ing) the|embark(?:s|ed|ing)? on|shed(?:s|ding)? light on|pav(?:e|es|ed|ing) the way)\b/gi,
    reason: 'Stock verb. Say what actually happens.',
  },
  {
    rule: 'stock-praise',
    re: /\b(?:crucial role|pivotal role|vital role|key role|game[- ]chang(?:er|ing)|cutting[- ]edge|seamless(?:ly)?|groundbreaking|ever[- ]evolving|ever[- ]changing|transformative|invaluable|unparalleled|multifaceted)\b/gi,
    reason: 'Praise without evidence. Name the effect or give a number.',
  },
  {
    rule: 'stock-image',
    re: /\b(?:rich tapestry|tapestry of|testament to|beacon of|treasure trove|double[- ]edged sword|tip of the iceberg|at the end of the day|in today['’]s (?:\w+[- ]){0,2}(?:world|age|society|landscape|era))\b/gi,
    reason: 'Worn image. A plain statement carries more.',
  },
  {
    rule: 'throat-clearing',
    re: /\b(?:it is (?:important|worth|crucial|essential) (?:to note|noting|to remember|to mention)(?: that)?|it['’]s (?:important|worth) (?:to note|noting)(?: that)?|needless to say|it goes without saying|as we all know)\b/gi,
    reason: 'Announces a point instead of making it. Cut to the point.',
  },
  {
    rule: 'wordy',
    re: /\b(?:in order to|due to the fact that|a (?:wide|broad) (?:range|array|variety) of|a (?:plethora|myriad) of|plays a (?:\w+ )?role in|has the ability to|with regards? to|in the event that|at this point in time)\b/gi,
    reason: 'Longer than it needs to be.',
  },
  {
    rule: 'not-just',
    re: /\bnot (?:just|only|merely|simply)\b[^.!?\n]{2,80}?(?:,|;|—|–)?\s*(?:but(?: also)?|it['’]s|it is|they['’]re)\b/gi,
    reason: 'Sets up a contrast nobody raised. State the second half.',
  },
  {
    rule: 'dash-pair',
    re: /—[^—.!?\n]{3,80}—/g,
    reason: 'Aside between dashes. Try a separate sentence.',
  },
  {
    rule: 'bold-lead',
    re: /^\s*(?:[-*•]|\d+\.)\s+\*\*[^*\n]+\*\*\s*[:.–—-]/gm,
    reason: 'Label then restatement. A sentence may be enough.',
  },
];

const TRIPLE = /\b(\p{L}{4,}), (\p{L}{4,}),? and (\p{L}{4,})\b/gu;

/** Highlight generic phrasing. Points only. It never proposes a replacement. */
export function flagGeneric(text: string): Flag[] {
  const flags: Flag[] = [];
  const add = (rule: string, start: number, end: number, reason: string) =>
    flags.push({ rule, start, end, text: text.slice(start, end), reason });

  for (const { rule, re, reason } of RULES) {
    for (const m of text.matchAll(re)) {
      const lead = m[0].length - m[0].trimStart().length;
      add(rule, m.index + lead, m.index + m[0].length, reason);
    }
  }

  // Two rules can match the same words. Keep the longer match.
  flags.sort((a, b) => b.end - b.start - (a.end - a.start));
  const kept = flags.filter(
    (f, i) => !flags.slice(0, i).some((g) => f.start < g.end && g.start < f.end),
  );
  flags.splice(0, flags.length, ...kept);

  // One list of three is ordinary English. A habit of them is what reads as filler.
  const triples = [...text.matchAll(TRIPLE)];
  if (triples.length >= 3 && triples.length / Math.max(1, countWords(text)) > 1 / 80) {
    for (const m of triples) {
      add('triples', m.index, m.index + m[0].length, `One of ${triples.length} lists of three here. Keep the items that matter.`);
    }
  }

  // Runs of sentences with nearly the same length.
  const tree = spanTree(text);
  const groups = new Map<string, ReturnType<typeof sentencesOf>>();
  for (const s of sentencesOf(tree)) {
    const p = s.id.split('.')[0] as string;
    groups.set(p, [...(groups.get(p) ?? []), s]);
  }
  for (const group of groups.values()) {
    let run: typeof group = [];
    const close = () => {
      const first = run[0];
      const last = run[run.length - 1];
      if (run.length >= 5 && first && last) {
        add('even-rhythm', first.start, last.end, `${run.length} sentences in a row of about the same length. Vary one.`);
      }
      run = [];
    };
    for (const s of group) {
      const n = countWords(s.text);
      const base = run[0] ? countWords(run[0].text) : n;
      if (n < 8 || Math.abs(n - base) > 2) close();
      if (n >= 8) run.push(s);
    }
    close();
  }
  return flags.sort((a, b) => a.start - b.start || b.end - a.end);
}
