import { randomBytes, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Ledger, type LedgerRow } from '../credits/ledger.ts';
import { Chain, toJsonl } from '../record/chain.ts';
import type { Entry, Surface } from '../record/types.ts';
import { parseJsonl, verifyChain } from '../record/verify.ts';

export class BrokenRecord extends Error {
  readonly doc_id: string;
  readonly index: number;
  constructor(doc_id: string, index: number, reason: string) {
    super(`record ${doc_id} fails at entry ${index}: ${reason}`);
    this.name = 'BrokenRecord';
    this.doc_id = doc_id;
    this.index = index;
  }
}

export interface SyncResult {
  status: 'stored' | 'unchanged' | 'conflict' | 'invalid';
  entries: number;
  detail?: string;
}

const safeId = (id: string) => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new Error('bad document id');
  return id;
};

/** Plain files in one folder. Each record is a .jsonl file that is only ever appended to. */
export class Store {
  readonly root: string;
  readonly ledger: Ledger;

  constructor(root = process.env.DRAFTWAKE_HOME ?? join(homedir(), '.draftwake')) {
    this.root = root;
    for (const d of ['records', 'corpus']) mkdirSync(join(root, d), { recursive: true, mode: 0o700 });
    const file = join(root, 'ledger.jsonl');
    this.ledger = new Ledger({
      read: () => (existsSync(file) ? (parseJsonl(readFileSync(file, 'utf8')) as LedgerRow[]) : []),
      append: (row) => appendFileSync(file, `${JSON.stringify(row)}\n`, { mode: 0o600 }),
    });
  }

  #path(id: string) {
    return join(this.root, 'records', `${safeId(id)}.jsonl`);
  }

  /** Shared secret that lets the extension write to the local app. */
  get token(): string {
    const file = join(this.root, 'token');
    if (!existsSync(file)) writeFileSync(file, randomBytes(24).toString('base64url'), { mode: 0o600 });
    return readFileSync(file, 'utf8').trim();
  }

  ids(): string[] {
    return readdirSync(join(this.root, 'records'))
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => f.slice(0, -6));
  }

  has(id: string): boolean {
    return existsSync(this.#path(id));
  }

  create(title: string, surface: Surface): Chain {
    const chain = Chain.create({ doc_id: randomUUID(), title, surface });
    this.save(chain, 0);
    return chain;
  }

  raw(id: string): string {
    return readFileSync(this.#path(id), 'utf8');
  }

  /** Load and verify. A record that fails is never extended. */
  load(id: string): Chain {
    const entries = parseJsonl(this.raw(id));
    const v = verifyChain(entries);
    if (!v.ok || v.text === null) {
      throw new BrokenRecord(id, v.divergence?.index ?? 0, v.divergence?.reason ?? 'text is missing');
    }
    return Chain.resume(entries as Entry[], v.text);
  }

  /** Append the entries after `from`. */
  save(chain: Chain, from: number): void {
    const fresh = chain.entries.slice(from);
    if (fresh.length) appendFileSync(this.#path(chain.head.doc_id), toJsonl(fresh), { mode: 0o600 });
  }

  /**
   * Take a copy of a chain kept elsewhere, such as the extension. It must verify, and it must
   * extend what is already here. A chain that forks from the stored one is refused.
   */
  sync(entries: readonly unknown[]): SyncResult {
    const v = verifyChain(entries);
    if (!v.ok || !v.replayed) {
      return { status: 'invalid', entries: 0, detail: v.divergence?.reason ?? 'text is missing' };
    }
    const next = entries as Entry[];
    const id = safeId((next[0] as Entry).doc_id);
    const have = this.has(id) ? (parseJsonl(this.raw(id)) as Entry[]) : [];
    const shared = Math.min(have.length, next.length);
    for (let i = 0; i < shared; i++) {
      if (have[i]?.hash !== next[i]?.hash) {
        return { status: 'conflict', entries: have.length, detail: `differs from the stored record at entry ${i}` };
      }
    }
    if (next.length <= have.length) return { status: 'unchanged', entries: have.length };
    appendFileSync(this.#path(id), toJsonl(next.slice(have.length)), { mode: 0o600 });
    return { status: 'stored', entries: next.length };
  }

  corpusFiles(): { name: string; words: number }[] {
    return readdirSync(join(this.root, 'corpus')).map((name) => ({
      name,
      words: (this.corpusText(name).match(/\S+/g) ?? []).length,
    }));
  }
  corpusText(name?: string): string {
    const dir = join(this.root, 'corpus');
    const files = name ? [name] : readdirSync(dir);
    return files.map((f) => readFileSync(join(dir, f), 'utf8')).join('\n\n');
  }
  addCorpus(name: string, text: string): void {
    const base = name.replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '').slice(0, 80) || 'sample';
    writeFileSync(join(this.root, 'corpus', `${base.replace(/\.(?:txt|md|docx)$/i, '')}.txt`), text, { mode: 0o600 });
  }
  removeCorpus(name: string): void {
    if (this.corpusFiles().some((f) => f.name === name)) rmSync(join(this.root, 'corpus', name));
  }
}
