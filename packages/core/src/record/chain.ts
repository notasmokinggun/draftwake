import { ZERO_HASH, entryHash, sha256Hex } from './hash.ts';
import type { Entry, EntryBody, GapReason, Source, Surface } from './types.ts';

/** Paragraph and sentence position of a character offset, for example `p3.s2`. */
export function spanIdAt(text: string, at: number): string {
  const before = text.slice(0, at);
  const paragraph = before.split(/\n+/).length;
  const start = before.lastIndexOf('\n') + 1;
  const sentence = (before.slice(start).match(/[.!?]["')\]]*\s/g)?.length ?? 0) + 1;
  return `p${paragraph}.s${sentence}`;
}

function seal(body: EntryBody, text?: string): Entry {
  const entry = { ...body, hash: entryHash(body) } as Entry;
  if (text !== undefined) entry.text = text;
  return entry;
}

export interface Edit {
  at: number;
  del: number;
  ins: string;
  source: Source;
}

/**
 * Append-only log for one document. Holds the current text so each entry can carry the hash of
 * the whole document. There is no method that edits or removes an entry.
 */
export class Chain {
  readonly #entries: Entry[];
  #text: string;

  private constructor(entries: Entry[], text: string) {
    this.#entries = entries;
    this.#text = text;
  }

  static create(init: { doc_id: string; title: string; surface: Surface; ts?: string }): Chain {
    const body: EntryBody = {
      v: 1,
      kind: 'genesis',
      doc_id: init.doc_id,
      index: 0,
      ts: init.ts ?? new Date().toISOString(),
      title: init.title,
      surface: init.surface,
      prev_hash: ZERO_HASH,
      content_hash: sha256Hex(''),
    };
    return new Chain([seal(body)], '');
  }

  /** Resume from stored entries. The caller verifies first; `text` is the replayed content. */
  static resume(entries: readonly Entry[], text: string): Chain {
    if (entries.length === 0) throw new Error('cannot resume an empty chain');
    return new Chain([...entries], text);
  }

  get entries(): readonly Entry[] {
    return this.#entries;
  }
  get text(): string {
    return this.#text;
  }
  get head(): Entry {
    return this.#entries[this.#entries.length - 1] as Entry;
  }

  #next(ts: string | undefined) {
    const head = this.head;
    const now = ts ?? new Date().toISOString();
    return {
      v: 1 as const,
      doc_id: head.doc_id,
      index: head.index + 1,
      // A clock set backwards must not produce a chain that fails its own order check.
      ts: now < head.ts ? head.ts : now,
      prev_hash: head.hash,
    };
  }

  revise(edit: Edit, ts?: string): Entry {
    const { at, del, ins, source } = edit;
    if (at < 0 || del < 0 || at + del > this.#text.length) {
      throw new RangeError(`edit ${at}+${del} is outside a document of ${this.#text.length}`);
    }
    if (del === 0 && ins === '') throw new Error('empty edit');
    const span_id = spanIdAt(this.#text, at);
    const text = this.#text.slice(0, at) + ins + this.#text.slice(at + del);
    const entry = seal(
      {
        ...this.#next(ts),
        kind: 'revision',
        source,
        span_id,
        op: { at, del, ins_len: ins.length, ins_hash: sha256Hex(ins) },
        content_hash: sha256Hex(text),
      },
      ins,
    );
    this.#text = text;
    this.#entries.push(entry);
    return entry;
  }

  gap(gap: { reason: GapReason; from_ts: string; to_ts: string | null }, ts?: string): Entry {
    const entry = seal({
      ...this.#next(ts),
      kind: 'gap',
      ...gap,
      content_hash: this.head.content_hash,
    });
    this.#entries.push(entry);
    return entry;
  }
}

/** Drop inserted text. Hashes, lengths, times and sources stay, so the chain still verifies. */
export function redact(entries: readonly Entry[]): Entry[] {
  return entries.map((entry) => {
    const { text: _text, ...rest } = entry;
    return rest as Entry;
  });
}

export function toJsonl(entries: readonly Entry[]): string {
  return entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
}
