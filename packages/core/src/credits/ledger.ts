/** One credit covers 1,000 words. Amounts are held in words, so nothing is rounded. */
export const WORDS_PER_CREDIT = 1000;

export type Metered = 'rewrite' | 'measure';

export interface LedgerRow {
  ts: string;
  kind: 'grant' | 'charge' | 'refund';
  words: number;
  note: string;
}

export interface LedgerStore {
  read(): LedgerRow[];
  append(row: LedgerRow): void;
}

export class InsufficientCredits extends Error {
  readonly needed: number;
  readonly balance: number;
  constructor(neededWords: number, balanceWords: number) {
    const f = (w: number) => (w / WORDS_PER_CREDIT).toFixed(2);
    super(`this needs ${f(neededWords)} credits and you have ${f(balanceWords)}`);
    this.name = 'InsufficientCredits';
    this.needed = neededWords;
    this.balance = balanceWords;
  }
}

export interface Plan {
  kind: 'credits';
  credits: number;
}

/** Only credit packs exist. A flat or unlimited plan is refused here, at the one entry point. */
export function parsePlan(input: unknown): Plan {
  const p = (input ?? {}) as { kind?: unknown; credits?: unknown };
  if (p.kind !== 'credits') {
    throw new Error(`plan "${String(p.kind)}" is not offered: usage is sold in credits of 1,000 words`);
  }
  if (typeof p.credits !== 'number' || !Number.isFinite(p.credits) || p.credits <= 0 || p.credits > 1e6) {
    throw new Error('a credit pack needs a positive number of credits, up to 1,000,000');
  }
  return { kind: 'credits', credits: p.credits };
}

/** Append-only. Capture, verification and export are free and never touch it. */
export class Ledger {
  readonly #store: LedgerStore;
  constructor(store: LedgerStore) {
    this.#store = store;
  }

  get balanceWords(): number {
    return this.#store
      .read()
      .reduce((sum, r) => sum + (r.kind === 'charge' ? -r.words : r.words), 0);
  }
  get credits(): number {
    return this.balanceWords / WORDS_PER_CREDIT;
  }

  #row(kind: LedgerRow['kind'], words: number, note: string) {
    this.#store.append({ ts: new Date().toISOString(), kind, words, note });
  }

  grant(plan: unknown, note = 'credit pack'): void {
    this.#row('grant', Math.round(parsePlan(plan).credits * WORDS_PER_CREDIT), note);
  }

  /** Charge first, then run. If the work throws, the charge is refunded. */
  async spend<T>(what: Metered, words: number, note: string, run: () => Promise<T>): Promise<T> {
    const balance = this.balanceWords;
    if (words > balance) throw new InsufficientCredits(words, balance);
    if (words > 0) this.#row('charge', words, `${what}: ${note}`);
    try {
      return await run();
    } catch (e) {
      if (words > 0) this.#row('refund', words, `${what} failed: ${note}`);
      throw e;
    }
  }
}

export function memoryLedgerStore(): LedgerStore {
  const rows: LedgerRow[] = [];
  return { read: () => rows, append: (r) => void rows.push(r) };
}
