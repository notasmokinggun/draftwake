import { describe, expect, it } from 'vitest';
import { Chain, redact, toJsonl } from './chain.ts';
import { entryHash } from './hash.ts';
import { at, sampleChain } from './testing.ts';
import type { Entry } from './types.ts';
import { parseJsonl, verifyChain } from './verify.ts';

describe('chain', () => {
  it('verifies and replays to the final text', () => {
    const chain = sampleChain();
    const v = verifyChain(parseJsonl(toJsonl(chain.entries)));
    expect(v).toMatchObject({ ok: true, replayed: true, divergence: null });
    expect(v.text).toBe(chain.text);
    expect(v.head).toBe(chain.head.hash);
  });

  it('fails at the right index for every byte changed mid-chain', () => {
    const lines = toJsonl(sampleChain().entries).trimEnd().split('\n');
    const mid = Math.floor(lines.length / 2);
    const pasted = lines.findIndex((l) => l.includes('"pasted"'));
    const gap = lines.findIndex((l) => l.includes('"gap"'));
    let mutations = 0;
    for (const target of [mid, pasted, gap]) {
      const bytes = Buffer.from(lines[target] as string, 'utf8');
      for (let b = 0; b < bytes.length; b++) {
        const changed = Buffer.from(bytes);
        changed[b] = (bytes[b] as number) ^ 1;
        const copy = [...lines];
        copy[target] = changed.toString('utf8');
        const v = verifyChain(parseJsonl(copy.join('\n')));
        expect(v.ok, `byte ${b} of entry ${target}`).toBe(false);
        expect(v.divergence?.index, `byte ${b} of entry ${target}`).toBe(target);
        mutations++;
      }
    }
    expect(mutations).toBeGreaterThan(1000);
  });

  it('fails at the next entry when one entry is altered and re-hashed', () => {
    const entries = structuredClone(sampleChain().entries) as Entry[];
    const target = entries[3] as Entry;
    target.ts = at(3.5);
    target.hash = entryHash(target);
    expect(verifyChain(entries).divergence).toEqual({
      index: 4,
      reason: 'entry does not link to the one before it',
    });
  });

  it('catches a removed, repeated or swapped entry', () => {
    const e = sampleChain().entries;
    expect(verifyChain([...e.slice(0, 5), ...e.slice(6)]).divergence?.index).toBe(5);
    expect(verifyChain([...e.slice(0, 5), ...e.slice(4)]).divergence?.index).toBe(5);
    const swapped = [...e];
    [swapped[5], swapped[6]] = [swapped[6] as Entry, swapped[5] as Entry];
    expect(verifyChain(swapped).divergence?.index).toBe(5);
  });

  it('verifies a redacted chain and says the text was not replayed', () => {
    const entries = redact(sampleChain().entries);
    expect(toJsonl(entries)).not.toContain('river');
    expect(verifyChain(entries)).toMatchObject({ ok: true, replayed: false, text: null });
  });

  it('never moves time backwards when the clock does', () => {
    const chain = Chain.create({ doc_id: 'd', title: 't', surface: 'web', ts: at(100) });
    chain.revise({ at: 0, del: 0, ins: 'a', source: 'typed' }, at(5));
    expect(chain.head.ts).toBe(at(100));
    expect(verifyChain(chain.entries).ok).toBe(true);
  });

  it('refuses edits outside the document', () => {
    const chain = sampleChain();
    const n = chain.text.length;
    expect(() => chain.revise({ at: n, del: 1, ins: '', source: 'typed' })).toThrow(RangeError);
  });
});
