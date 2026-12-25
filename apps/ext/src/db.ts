import type { Entry, ObservedInput, Surface } from '@draftwake/core/record';

export interface DocState {
  doc_id: string;
  surface: Surface;
  title: string;
  export_url: string | null;
  /** Current text according to the chain. */
  text: string;
  entries: number;
  /** Entries the local app has confirmed. */
  synced: number;
  sync_note: string | null;
  /** Input seen and not yet matched to text. Kept on disk so a reload does not lose it. */
  pending: ObservedInput;
  last_input: string | null;
  last_seen: string;
  /** True until the first snapshot after the page opened. */
  resumed: boolean;
  problem: string | null;
}

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('database error'));
  });

/** Records live in the extension's own database, so they exist whether or not the app is running. */
export class Db {
  readonly #db: IDBDatabase;
  private constructor(db: IDBDatabase) {
    this.#db = db;
  }

  static async open(name = 'draftwake'): Promise<Db> {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('docs', { keyPath: 'doc_id' });
      req.result.createObjectStore('entries', { keyPath: ['doc_id', 'index'] });
    };
    return new Db(await done(req));
  }

  docs(): Promise<DocState[]> {
    return done(this.#db.transaction('docs').objectStore('docs').getAll() as IDBRequest<DocState[]>);
  }
  doc(id: string): Promise<DocState | undefined> {
    return done(this.#db.transaction('docs').objectStore('docs').get(id) as IDBRequest<DocState | undefined>);
  }
  entries(id: string): Promise<Entry[]> {
    const range = IDBKeyRange.bound([id, 0], [id, Infinity]);
    return done(this.#db.transaction('entries').objectStore('entries').getAll(range) as IDBRequest<Entry[]>);
  }

  /** State and new entries land together or not at all. `add` fails if an index already exists. */
  save(state: DocState, fresh: readonly Entry[] = []): Promise<void> {
    const tx = this.#db.transaction(['docs', 'entries'], 'readwrite');
    tx.objectStore('docs').put(state);
    for (const e of fresh) tx.objectStore('entries').add(e);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('write aborted'));
    });
  }
}
