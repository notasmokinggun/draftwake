import {
  Chain,
  applySnapshot,
  mergeInput,
  noInput,
  normaliseText,
  type Entry,
  type ObservedInput,
} from '@draftwake/core/record';
import type { Db, DocState } from './db.ts';
import type { DocRef } from './messages.ts';

/** Editors save some seconds after a key press. After this long, unmatched input is dropped. */
const SETTLE_MS = 12_000;

/** Memory-only store for what a document looked like when it was opened. */
export interface Baselines {
  get(id: string): Promise<string | undefined>;
  set(id: string, text: string): Promise<void>;
}
const inMemory = (): Baselines => {
  const map = new Map<string, string>();
  return { get: async (id) => map.get(id), set: async (id, text) => void map.set(id, text) };
};

export type SyncAnswer = { ok: true } | { ok: false; note: string };

/** All chain logic of the extension. Knows nothing about the browser, so it runs in tests. */
export class CaptureStore {
  readonly #db: Db;
  readonly #now: () => string;
  readonly #baselines: Baselines;
  readonly #lines = new Map<string, Promise<unknown>>();
  /** Problems with documents that have no record yet. */
  readonly #trouble = new Map<string, string>();

  constructor(db: Db, now: () => string = () => new Date().toISOString(), baselines = inMemory()) {
    this.#db = db;
    this.#now = now;
    this.#baselines = baselines;
  }

  /** One job at a time per document. Two tabs on the same file must not fork the chain. */
  #inLine<T>(id: string, job: () => Promise<T>): Promise<T> {
    const next = (this.#lines.get(id) ?? Promise.resolve()).then(job, job);
    this.#lines.set(id, next.catch(() => {}));
    return next;
  }

  async #load(ref: DocRef): Promise<{ state: DocState; chain: Chain; from: number }> {
    const state = await this.#db.doc(ref.doc_id);
    if (state) {
      const entries: Entry[] = await this.#db.entries(ref.doc_id);
      return { state, chain: Chain.resume(entries, state.text), from: entries.length };
    }
    const now = this.#now();
    const chain = Chain.create({ doc_id: ref.doc_id, title: ref.title, surface: ref.surface, ts: now });
    return {
      chain,
      from: 0,
      state: {
        ...ref, text: '', entries: 0, synced: 0, sync_note: null, pending: noInput(), last_input: null,
        last_seen: now, resumed: true, problem: null,
      },
    };
  }

  async #store(state: DocState, chain: Chain, from: number): Promise<void> {
    state.text = chain.text;
    state.entries = chain.entries.length;
    await this.#db.save(state, chain.entries.slice(from));
  }

  /** Close a gap left open when the writer switched recording off. */
  #reopen(chain: Chain): void {
    const head = chain.head;
    if (head.kind === 'gap' && head.reason === 'capture_off' && head.to_ts === null) {
      const now = this.#now();
      chain.gap({ reason: 'capture_off', from_ts: head.from_ts, to_ts: now }, now);
    }
  }

  opened(ref: DocRef, on: boolean): Promise<void> {
    return this.#inLine(ref.doc_id, async () => {
      if (!on) return this.#markOff(ref.doc_id);
      // DECISION: a record starts with the writer's first input. Opening a document to read it,
      // perhaps somebody else's, must not copy it to disk.
      if (!(await this.#db.doc(ref.doc_id))) return;
      const { state, chain, from } = await this.#load(ref);
      this.#reopen(chain);
      Object.assign(state, { export_url: ref.export_url, resumed: true });
      await this.#store(state, chain, from);
    });
  }

  input(ref: DocRef, input: ObservedInput): Promise<void> {
    return this.#inLine(ref.doc_id, async () => {
      const { state, chain, from } = await this.#load(ref);
      const baseline = from === 0 ? await this.#baselines.get(ref.doc_id) : undefined;
      if (baseline) {
        const now = this.#now();
        applySnapshot(chain, baseline, noInput(), { resumed: true, lastSeen: now, now });
        state.resumed = false;
      }
      state.pending = mergeInput(state.pending, input);
      state.last_input = this.#now();
      await this.#store(state, chain, from);
    });
  }

  snapshot(ref: DocRef, raw: string, mayBePartial: boolean): Promise<void> {
    return this.#inLine(ref.doc_id, async () => {
      this.#trouble.delete(ref.doc_id);
      if (!(await this.#db.doc(ref.doc_id))) return this.#baselines.set(ref.doc_id, normaliseText(raw));
      const { state, chain, from } = await this.#load(ref);
      this.#reopen(chain);
      const now = this.#now();
      const { left } = applySnapshot(chain, normaliseText(raw), state.pending, {
        resumed: state.resumed, lastSeen: state.last_seen, now, mayBePartial,
      });
      const quiet = state.last_input === null || Date.parse(now) - Date.parse(state.last_input) > SETTLE_MS;
      Object.assign(state, { pending: quiet ? noInput() : left, last_seen: now, resumed: false, problem: null });
      await this.#store(state, chain, from);
    });
  }

  /** The editor would not give up its text. Logged once per stretch, not once per attempt. */
  unreadable(ref: DocRef, problem: string): Promise<void> {
    return this.#inLine(ref.doc_id, async () => {
      this.#trouble.set(ref.doc_id, problem);
      if (!(await this.#db.doc(ref.doc_id))) return;
      const { state, chain, from } = await this.#load(ref);
      const head = chain.head;
      if (!(head.kind === 'gap' && head.reason === 'snapshot_failed')) {
        chain.gap({ reason: 'snapshot_failed', from_ts: state.last_seen, to_ts: null }, this.#now());
      }
      state.problem = problem;
      await this.#store(state, chain, from);
    });
  }

  async #markOff(id: string): Promise<void> {
    const known = await this.#db.doc(id);
    if (!known) return;
    const { state, chain, from } = await this.#load(known);
    const head = chain.head;
    if (head.kind === 'gap' && head.reason === 'capture_off' && head.to_ts === null) return;
    const now = this.#now();
    chain.gap({ reason: 'capture_off', from_ts: now, to_ts: null }, now);
    Object.assign(state, { pending: noInput(), resumed: true });
    await this.#store(state, chain, from);
  }

  /** Recording was switched off while these documents were open. */
  async switchedOff(ids: Iterable<string>): Promise<void> {
    for (const id of ids) await this.#inLine(id, () => this.#markOff(id));
  }

  async status(id: string): Promise<{ entries: number; problem: string | null }> {
    const s = await this.#db.doc(id);
    return { entries: s?.entries ?? 0, problem: s?.problem ?? this.#trouble.get(id) ?? null };
  }

  /** Offer every record that has grown to the local app. */
  async sync(send: (entries: Entry[]) => Promise<SyncAnswer>): Promise<void> {
    for (const d of await this.#db.docs()) {
      if (d.synced >= d.entries) continue;
      const entries = await this.#db.entries(d.doc_id);
      const answer = await send(entries);
      await this.#inLine(d.doc_id, async () => {
        const state = await this.#db.doc(d.doc_id);
        if (!state) return;
        if (answer.ok) Object.assign(state, { synced: entries.length, sync_note: null });
        else state.sync_note = answer.note;
        await this.#db.save(state);
      });
    }
  }
}
