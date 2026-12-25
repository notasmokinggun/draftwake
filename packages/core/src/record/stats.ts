import type { Entry, GapEntry, RevisionEntry, SeedOrigin, Source } from './types.ts';

const TAG: Record<Source, string> = { typed: 't', pasted: 'p', imported: 'i', rewritten: 'r' };
const UNTAG: Record<string, Source> = { t: 'typed', p: 'pasted', i: 'imported', r: 'rewritten' };

/** A pause longer than this starts a new session. */
const SESSION_BREAK_MS = 30 * 60_000;
/** A pause longer than this is not counted as active writing time. */
const IDLE_MS = 2 * 60_000;
/** Seed origin is decided once the document holds about 50 words. */
const SEED_CHARS = 300;
/** Pastes shorter than this are counted but not listed one by one. */
const LISTED_PASTE = 40;

export type Tally = Record<Source, number>;
const zero = (): Tally => ({ typed: 0, pasted: 0, imported: 0, rewritten: 0 });

export interface Session {
  start: string;
  end: string;
  active_ms: number;
  added: Tally;
  removed: number;
}

export interface PasteEvent {
  index: number;
  ts: string;
  span_id: string;
  source: Source;
  chars: number;
  /** Characters of this paste still in the final text. */
  kept: number;
  text: string | null;
}

export interface GrowthPoint {
  active_ms: number;
  length: number;
  source: Source | null;
  session: number;
}

export interface RecordStats {
  title: string;
  doc_id: string;
  surface: string;
  first_ts: string;
  last_ts: string;
  entries: number;
  revisions: number;
  /** null when the document never held any text. */
  seed_origin: SeedOrigin | null;
  /** Characters of the final text by source. */
  final: Tally;
  final_chars: number;
  /** Characters added over the whole history by source. */
  added: Tally;
  removed: number;
  active_ms: number;
  sessions: Session[];
  pastes: PasteEvent[];
  small_pastes: number;
  gaps: GapEntry[];
  growth: GrowthPoint[];
  /** Runs of the final text with their source, or null if the text was left out. */
  runs: { text: string; source: Source }[] | null;
}

/**
 * Where the document started. Computed from the log, never stored as a field someone could set.
 * A single typed character followed by a large paste counts as pasted.
 */
// DECISION: read at 300 characters, because the very first edit alone is trivial to game.
function seedOrigin(tags: string): SeedOrigin | null {
  if (tags === '') return null;
  const count = (t: string) => tags.split(t).length - 1;
  const typed = count('t');
  const imported = count('i');
  const pasted = count('p') + count('r');
  if (typed >= pasted + imported) return 'typed';
  return pasted >= imported ? 'pasted' : 'imported';
}

/** Read the numbers off a verified chain. Works on redacted chains as well. */
export function summarise(entries: readonly Entry[]): RecordStats {
  const first = entries[0];
  if (!first || first.kind !== 'genesis') throw new Error('the chain has no start entry');

  let tags = '';
  // Parallel to `tags`: which entry each surviving character came from.
  let owners: number[] = [];
  let text: string | null = '';
  let seed: SeedOrigin | null | undefined;
  const added = zero();
  let removed = 0;
  let active = 0;
  const sessions: Session[] = [];
  const inserts: PasteEvent[] = [];
  const gaps: GapEntry[] = [];
  const growth: GrowthPoint[] = [];
  let revisions = 0;
  let last: number | null = null;

  for (const e of entries) {
    if (e.kind === 'gap') gaps.push(e);
    if (e.kind !== 'revision') continue;
    const rev = e as RevisionEntry;
    revisions++;
    const { at, del, ins_len } = rev.op;
    const t = Date.parse(rev.ts);

    let session = sessions[sessions.length - 1];
    if (!session || last === null || t - last > SESSION_BREAK_MS) {
      session = { start: rev.ts, end: rev.ts, active_ms: 0, added: zero(), removed: 0 };
      sessions.push(session);
      growth.push({
        active_ms: active,
        length: tags.length,
        source: null,
        session: sessions.length - 1,
      });
    } else {
      const step = Math.min(t - last, IDLE_MS);
      session.active_ms += step;
      active += step;
    }
    session.end = rev.ts;
    last = t;

    tags = tags.slice(0, at) + TAG[rev.source].repeat(ins_len) + tags.slice(at + del);
    owners = owners.slice(0, at).concat(Array<number>(ins_len).fill(rev.index), owners.slice(at + del));
    if (text !== null) {
      text = rev.text === undefined ? null : text.slice(0, at) + rev.text + text.slice(at + del);
    }
    added[rev.source] += ins_len;
    session.added[rev.source] += ins_len;
    removed += del;
    session.removed += del;
    if (rev.source !== 'typed' && ins_len > 0) {
      inserts.push({
        index: rev.index,
        ts: rev.ts,
        span_id: rev.span_id,
        source: rev.source,
        chars: ins_len,
        kept: 0,
        text: rev.text ?? null,
      });
    }
    growth.push({
      active_ms: active,
      length: tags.length,
      source: ins_len > 0 ? rev.source : null,
      session: sessions.length - 1,
    });
    if (seed === undefined && tags.length >= SEED_CHARS) seed = seedOrigin(tags);
  }

  const kept = new Map<number, number>();
  for (const o of owners) kept.set(o, (kept.get(o) ?? 0) + 1);
  for (const p of inserts) p.kept = kept.get(p.index) ?? 0;

  const final = zero();
  let runs: { text: string; source: Source }[] | null = text === null ? null : [];
  for (let i = 0; i < tags.length; ) {
    let j = i;
    while (j < tags.length && tags[j] === tags[i]) j++;
    const source = UNTAG[tags[i] as string] as Source;
    final[source] += j - i;
    if (runs && text !== null) runs.push({ text: text.slice(i, j), source });
    i = j;
  }

  return {
    title: first.title,
    doc_id: first.doc_id,
    surface: first.surface,
    first_ts: first.ts,
    last_ts: (entries[entries.length - 1] as Entry).ts,
    entries: entries.length,
    revisions,
    seed_origin: seed === undefined ? seedOrigin(tags) : seed,
    final,
    final_chars: tags.length,
    added,
    removed,
    active_ms: active,
    sessions,
    pastes: inserts.filter((p) => p.chars >= LISTED_PASTE),
    small_pastes: inserts.filter((p) => p.chars < LISTED_PASTE).length,
    gaps,
    growth,
    runs,
  };
}
