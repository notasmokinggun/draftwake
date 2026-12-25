/** Where inserted text came from. */
// DECISION: the spec lists three sources. `rewritten` is a fourth, because an accepted model
// rewrite is none of typed, pasted or imported, and logging it as `typed` would be false.
export type Source = 'typed' | 'pasted' | 'imported' | 'rewritten';
export const SOURCES: readonly Source[] = ['typed', 'pasted', 'imported', 'rewritten'];

export type SeedOrigin = 'typed' | 'pasted' | 'imported';

export type GapReason =
  /** The writer switched capture off. */
  | 'capture_off'
  /** The text changed while no capture code was running. */
  | 'changed_while_closed'
  /** Text appeared while capture was running, with no matching typing or paste. */
  | 'unobserved_change'
  /** The editor would not give up its text. */
  | 'snapshot_failed'
  /** The editor showed only part of the document. */
  | 'partial_view';

export type Surface = 'web' | 'google-docs' | 'word' | 'cli';

/** A single replacement: at `at`, remove `del` UTF-16 units, insert text of length `ins_len`. */
export interface Op {
  at: number;
  del: number;
  ins_len: number;
  ins_hash: string;
}

interface Common {
  v: 1;
  doc_id: string;
  index: number;
  ts: string;
  prev_hash: string;
  /** SHA-256 of the whole document text after this entry. */
  content_hash: string;
}

export interface GenesisBody extends Common {
  kind: 'genesis';
  title: string;
  surface: Surface;
}

export interface RevisionBody extends Common {
  kind: 'revision';
  source: Source;
  span_id: string;
  op: Op;
}

export interface GapBody extends Common {
  kind: 'gap';
  reason: GapReason;
  from_ts: string;
  /** null while the gap is still open. */
  to_ts: string | null;
}

export type EntryBody = GenesisBody | RevisionBody | GapBody;

/**
 * `hash` covers every field of the entry except `hash` and `text`.
 * `text` is the inserted text. `op.ins_hash` covers it, so an export can drop `text`
 * and the chain still verifies.
 */
export type Entry = EntryBody & { hash: string; text?: string };
export type RevisionEntry = RevisionBody & { hash: string; text?: string };
export type GapEntry = GapBody & { hash: string };
