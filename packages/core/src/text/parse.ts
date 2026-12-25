import type { Token } from './nlp.ts';

export interface Dep {
  /** Index of the head token, or -1 for the root. */
  head: number;
  rel: 'root' | 'subj' | 'subj:pass' | 'obj' | 'agent' | 'obl' | 'mod' | 'aux' | 'conj' | 'punct';
}

/** Who did what to whom, with passives turned round. Lemmas, lower case. */
export interface Role {
  agent: string | null;
  verb: string;
  patient: string | null;
}

const NOMINAL = new Set(['NOUN', 'PROPN', 'PRON']);

/**
 * Shallow dependency parse over part-of-speech tags.
 */
// DECISION: no maintained npm package ships a real English dependency parser, and a Python
// sidecar would break the install. Rules find verbs, subjects and objects, which is all the
// gate needs. Long nested clauses will be attached wrongly.
export function parseDeps(tokens: readonly Token[]): Dep[] {
  const deps: Dep[] = tokens.map(() => ({ head: -1, rel: 'mod' }));
  const set = (i: number, head: number, rel: Dep['rel']) => (deps[i] = { head, rel });
  const pos = (i: number) => tokens[i]?.pos ?? '';
  const isHead = (i: number) => NOMINAL.has(pos(i)) && !NOMINAL.has(pos(i + 1));

  const verbs = tokens.flatMap((t, i) => (t.pos === 'VERB' ? [i] : []));
  if (verbs.length === 0) verbs.push(...tokens.flatMap((t, i) => (t.pos === 'AUX' ? [i] : [])).slice(0, 1));
  const root = verbs[0] ?? tokens.findIndex((t) => NOMINAL.has(t.pos));
  if (root < 0) return deps;

  let prevVerb = -1;
  for (const v of verbs) {
    set(v, v === root ? -1 : root, v === root ? 'root' : 'conj');
    let passive = false;
    let i = v - 1;
    for (; i > prevVerb && !NOMINAL.has(pos(i)); i--) {
      if (pos(i) === 'AUX' || pos(i) === 'PART') set(i, v, 'aux');
      if (pos(i) === 'AUX' && tokens[i]?.lemma === 'be' && /(?:ed|en|wn|ne|it|ht|lt|pt|ut|de)$/.test(tokens[v]?.text ?? '')) {
        passive = true;
      }
    }
    // Walk back over "of the X" and "in the X" to the head of the subject phrase.
    while (i > prevVerb) {
      let k = i;
      while (k - 1 > prevVerb && !['ADP', 'VERB', 'PUNCT', 'CCONJ', 'SCONJ'].includes(pos(k - 1))) k--;
      if (pos(k - 1) === 'ADP' && k - 2 > prevVerb && NOMINAL.has(pos(k - 2))) {
        set(i, k - 2, 'obl');
        i = k - 2;
      } else break;
    }
    if (i > prevVerb && NOMINAL.has(pos(i))) set(i, v, passive ? 'subj:pass' : 'subj');

    const next = verbs.find((x) => x > v) ?? tokens.length;
    let prep: string | null = null;
    let object = false;
    for (let j = v + 1; j < next; j++) {
      if (pos(j) === 'ADP') prep = tokens[j]?.lemma ?? null;
      if (/^[,;:.]$/.test(tokens[j]?.text ?? '')) break;
      if (!isHead(j)) continue;
      if (prep === null && !object && !passive) {
        set(j, v, 'obj');
        object = true;
      } else if (passive && prep === 'by') set(j, v, 'agent');
      else set(j, v, 'obl');
      prep = null;
    }
    prevVerb = v;
  }
  tokens.forEach((t, i) => {
    if (t.pos === 'PUNCT') set(i, root, 'punct');
  });
  return deps;
}

export function roles(tokens: readonly Token[]): Role[] {
  const deps = parseDeps(tokens);
  const out = new Map<number, Role>();
  deps.forEach((d, i) => {
    if (d.head < 0) return;
    const verb = tokens[d.head];
    const word = tokens[i];
    if (!verb || !word || verb.pos !== 'VERB') return;
    const role = out.get(d.head) ?? { agent: null, verb: verb.lemma, patient: null };
    if (d.rel === 'subj' || d.rel === 'agent') role.agent = word.lemma;
    if (d.rel === 'obj' || d.rel === 'subj:pass') role.patient = word.lemma;
    out.set(d.head, role);
  });
  return [...out.values()];
}
