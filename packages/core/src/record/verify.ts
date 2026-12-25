import { ZERO_HASH, entryHash, sha256Hex } from './hash.ts';
import type { Entry } from './types.ts';

export interface Verdict {
  ok: boolean;
  /** Entries that passed before the walk stopped. */
  checked: number;
  /** Hash of the last good entry. Two people can compare it to confirm they hold the same record. */
  head: string | null;
  /** False when the export left out the inserted text, so content could not be replayed. */
  replayed: boolean;
  /** Final document text, when it could be replayed. */
  text: string | null;
  divergence: { index: number; reason: string } | null;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x);

const isIso = (x: unknown): x is string =>
  typeof x === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(x) && !Number.isNaN(Date.parse(x));

/** Walk the chain from the start and stop at the first entry that does not fit. */
export function verifyChain(input: readonly unknown[]): Verdict {
  let prev: Entry | null = null;
  let text = '';
  let length = 0;
  let replayed = true;

  const fail = (index: number, reason: string): Verdict => ({
    ok: false,
    checked: index,
    head: prev?.hash ?? null,
    replayed,
    text: null,
    divergence: { index, reason },
  });

  if (input.length === 0) return fail(0, 'the chain is empty');

  for (let i = 0; i < input.length; i++) {
    const raw = input[i];
    if (!isObject(raw)) return fail(i, 'entry is not a readable record');
    if (typeof raw.hash !== 'string') return fail(i, 'entry has no hash');
    if (entryHash(raw) !== raw.hash) return fail(i, 'entry does not match its own hash');
    const entry = raw as unknown as Entry;
    if (entry.v !== 1) return fail(i, `unknown record version ${String(entry.v)}`);
    if (entry.index !== i) return fail(i, `entry says it is number ${entry.index}`);
    if (!isIso(entry.ts)) return fail(i, 'timestamp is not valid');

    if (prev === null) {
      if (entry.kind !== 'genesis') return fail(i, 'the first entry is not a start entry');
      if (entry.prev_hash !== ZERO_HASH) return fail(i, 'the start entry points at an earlier one');
      if (entry.content_hash !== sha256Hex('')) return fail(i, 'the start entry is not empty');
      prev = entry;
      continue;
    }

    if (entry.kind === 'genesis') return fail(i, 'a second start entry');
    if (entry.prev_hash !== prev.hash) return fail(i, 'entry does not link to the one before it');
    if (entry.doc_id !== prev.doc_id) return fail(i, 'entry belongs to another document');
    if (entry.ts < prev.ts) return fail(i, 'timestamp runs backwards');

    if (entry.kind === 'gap') {
      if (entry.content_hash !== prev.content_hash) return fail(i, 'a gap entry changed the text');
      if (raw.text !== undefined) return fail(i, 'a gap entry carries text');
    } else if (entry.kind === 'revision') {
      const { at, del, ins_len, ins_hash } = entry.op;
      if (at < 0 || del < 0 || at + del > length) return fail(i, 'edit falls outside the document');
      length += ins_len - del;
      if (raw.text === undefined) {
        replayed = false;
      } else {
        if (typeof raw.text !== 'string') return fail(i, 'inserted text is not readable');
        if (raw.text.length !== ins_len || sha256Hex(raw.text) !== ins_hash) {
          return fail(i, 'inserted text does not match its hash');
        }
        if (replayed) {
          text = text.slice(0, at) + raw.text + text.slice(at + del);
          if (sha256Hex(text) !== entry.content_hash) {
            return fail(i, 'replayed document does not match the recorded hash');
          }
        }
      }
    } else {
      return fail(i, 'unknown entry kind');
    }
    prev = entry;
  }

  return {
    ok: true,
    checked: input.length,
    head: prev?.hash ?? null,
    replayed,
    text: replayed ? text : null,
    divergence: null,
  };
}

/** Parse a .jsonl chain. A line that is not JSON becomes `undefined` and fails at its own index. */
export function parseJsonl(raw: string): unknown[] {
  const lines = raw.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => {
    try {
      return JSON.parse(line) as unknown;
    } catch {
      return undefined;
    }
  });
}

const MARK = /<script type="application\/json" id="draftwake-chain">([\s\S]*?)<\/script>/;

/** Read a chain from a .jsonl file or from an exported HTML report. */
export function readChainFile(raw: string): unknown[] {
  if (!raw.trimStart().startsWith('<')) return parseJsonl(raw);
  const found = MARK.exec(raw);
  if (!found?.[1]) throw new Error('this HTML file holds no Draftwake record');
  return parseJsonl(found[1].trim());
}
