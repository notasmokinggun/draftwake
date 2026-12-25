import { describe, expect, it } from 'vitest';
import { InsufficientCredits, Ledger, memoryLedgerStore, parsePlan } from './ledger.ts';

describe('credits', () => {
  it('charges one credit per 1,000 words', async () => {
    const l = new Ledger(memoryLedgerStore());
    l.grant({ kind: 'credits', credits: 2 });
    await l.spend('measure', 1500, 'essay.md', async () => 'ok');
    expect(l.credits).toBe(0.5);
  });
  it('refuses work it cannot cover and does not start it', async () => {
    const l = new Ledger(memoryLedgerStore());
    l.grant({ kind: 'credits', credits: 1 });
    let ran = false;
    await expect(l.spend('rewrite', 1001, 'x', async () => (ran = true))).rejects.toThrow(InsufficientCredits);
    expect(ran).toBe(false);
    expect(l.credits).toBe(1);
  });
  it('refunds work that fails', async () => {
    const l = new Ledger(memoryLedgerStore());
    l.grant({ kind: 'credits', credits: 1 });
    await expect(l.spend('rewrite', 400, 'x', () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(l.credits).toBe(1);
  });
  it.each([{ kind: 'unlimited' }, { kind: 'flat', credits: 10 }, { kind: 'credits', credits: Infinity }, {}, null])(
    'rejects plan %j',
    (plan) => {
      expect(() => parsePlan(plan)).toThrow();
    },
  );
});
