import type { Chain, Edit } from './chain.ts';
import { hunks, type Hunk } from './diff.ts';
import { originOf } from './origin.ts';
import type { Entry, GapReason } from './types.ts';

/**
 * What a capture surface saw the writer do since the last snapshot of the document.
 * Editors such as Google Docs draw to a canvas, so text and input arrive separately
 * and have to be matched up.
 */
export interface ObservedInput {
  /** Characters typed, from trusted keyboard and composition events. */
  typed: number;
  /** Text of each paste or drop, from trusted events. */
  pastes: string[];
  /** Delete, backspace, cut or undo presses. */
  deletes: number;
}

export const noInput = (): ObservedInput => ({ typed: 0, pastes: [], deletes: 0 });

export function mergeInput(a: ObservedInput, b: ObservedInput): ObservedInput {
  return {
    typed: a.typed + b.typed,
    pastes: [...a.pastes, ...b.pastes],
    deletes: a.deletes + b.deletes,
  };
}

/** Autocorrect and smart punctuation add a few characters nobody pressed a key for. */
const TYPING_SLACK = 6;
/** A paste shorter than this is too common a string to match on. */
const MIN_PASTE = 3;

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Find `needle` in `hay`, ignoring whitespace differences. Returns offsets into `hay`. */
function findLoose(hay: string, needle: string): [number, number] | null {
  const words = squash(needle)
    .split(' ')
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length === 0 || words[0] === '') return null;
  const edge = (re: RegExp) => (re.test(needle) ? '\\s*' : '');
  const m = new RegExp(edge(/^\s/) + words.join('\\s+') + edge(/\s$/)).exec(hay);
  return m ? [m.index, m.index + m[0].length] : null;
}

interface Piece {
  text: string;
  source: 'typed' | 'pasted' | 'imported';
}

/** Split one inserted run into pasted, typed and unexplained parts. */
function explain(ins: string, input: ObservedInput): Piece[] {
  for (let i = 0; i < input.pastes.length; i++) {
    const paste = input.pastes[i] as string;
    if (squash(paste).length < MIN_PASTE) continue;
    const at = findLoose(ins, paste);
    if (at) {
      input.pastes.splice(i, 1);
      const before = ins.slice(0, at[0]);
      const after = ins.slice(at[1]);
      return [
        ...(before ? explain(before, input) : []),
        { text: ins.slice(at[0], at[1]), source: 'pasted' as const },
        ...(after ? explain(after, input) : []),
      ];
    }
    // The diff can absorb the edges of a paste when they equal the text around it.
    if (squash(ins).length >= MIN_PASTE && squash(paste).includes(squash(ins))) {
      if (squash(ins).length * 2 >= squash(paste).length) input.pastes.splice(i, 1);
      return [{ text: ins, source: 'pasted' }];
    }
  }
  if (ins.length <= input.typed + TYPING_SLACK) {
    input.typed = Math.max(0, input.typed - ins.length);
    return [{ text: ins, source: 'typed' }];
  }
  return [{ text: ins, source: 'imported' }];
}

export interface SnapshotContext {
  /** True for the first snapshot after the page opened or capture was switched back on. */
  resumed: boolean;
  /** When capture last knew the text. */
  lastSeen: string;
  now: string;
  /** Set when the surface can only see part of the document, as Word can on long files. */
  mayBePartial?: boolean;
}

export interface SnapshotResult {
  /** Entries written. */
  written: number;
  /** Input not yet matched to text. An editor may save a few seconds after the keys were pressed. */
  left: ObservedInput;
}

/**
 * Record the step from the chain's current text to `next`. Anything the observed input cannot
 * account for is logged as a gap followed by an `imported` revision.
 */
export function applySnapshot(
  chain: Chain,
  next: string,
  observed: ObservedInput,
  ctx: SnapshotContext,
): SnapshotResult {
  const before = chain.entries.length;
  const prev = chain.text;
  const input: ObservedInput = { ...observed, pastes: [...observed.pastes] };
  const done = () => ({ written: chain.entries.length - before, left: input });
  if (next === prev) return done();

  const lost = prev.length - next.length;
  const partial =
    ctx.mayBePartial === true && observed.deletes === 0 && lost > 200 && lost > prev.length * 0.3;
  if (partial) {
    const head = chain.head;
    if (!(head.kind === 'gap' && head.reason === 'partial_view')) {
      chain.gap({ reason: 'partial_view', from_ts: ctx.lastSeen, to_ts: ctx.now }, ctx.now);
    }
    return done();
  }

  const plan: Edit[] = [];
  let unexplained = false;
  for (const h of hunks(prev, next)) {
    plan.push(...planHunk(h, input, chain.entries, () => (unexplained = true)));
  }

  // Text that was there before capture started has no gap to report: there was no record yet.
  const firstSight = chain.entries.length === 1;
  if (unexplained && !firstSight) {
    const reason: GapReason = ctx.resumed ? 'changed_while_closed' : 'unobserved_change';
    chain.gap({ reason, from_ts: ctx.lastSeen, to_ts: ctx.now }, ctx.now);
  }
  for (const edit of plan) chain.revise(edit, ctx.now);
  return done();
}

function planHunk(
  h: Hunk,
  input: ObservedInput,
  history: readonly Entry[],
  flag: () => void,
): Edit[] {
  if (h.ins === '') {
    const seen = input.deletes > 0 || input.typed > 0;
    if (!seen) flag();
    return [{ at: h.at, del: h.del, ins: '', source: seen ? 'typed' : 'imported' }];
  }
  const edits: Edit[] = [];
  let at = h.at;
  let del = h.del;
  for (const piece of explain(h.ins, input)) {
    const known = piece.source === 'typed' ? null : originOf(history, piece.text);
    if (piece.source === 'imported' && !known) flag();
    for (const p of known ?? [piece]) {
      edits.push({ at, del, ins: p.text, source: p.source });
      at += p.text.length;
      del = 0;
    }
  }
  return edits;
}
