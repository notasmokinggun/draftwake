import { describe, expect, it } from 'vitest';
import { applySnapshot, type ObservedInput } from './capture.ts';
import { Chain } from './chain.ts';
import { hunks } from './diff.ts';
import { at } from './testing.ts';
import type { Entry } from './types.ts';
import { verifyChain } from './verify.ts';

const apply = (a: string, hs: ReturnType<typeof hunks>) =>
  hs.reduce((t, h) => t.slice(0, h.at) + h.ins + t.slice(h.at + h.del), a);

const seen = (p: Partial<ObservedInput>): ObservedInput => ({
  typed: 0,
  pastes: [],
  deletes: 0,
  ...p,
});
const ctx = { resumed: false, lastSeen: at(0), now: at(10) };
const fresh = (text = '') => {
  const chain = Chain.create({ doc_id: 'd', title: 't', surface: 'google-docs', ts: at(0) });
  if (text) chain.revise({ at: 0, del: 0, ins: text, source: 'typed' }, at(1));
  return chain;
};
const shape = (entries: readonly Entry[]) =>
  entries.map((e) => (e.kind === 'revision' ? e.source : e.kind === 'gap' ? e.reason : e.kind));

describe('hunks', () => {
  it('turns one text into another for random edits', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const bits = ['alpha ', 'beta\n', '🌊', 'é', '\n', 'gamma delta.\n', ' '];
    const make = () => Array.from({ length: rnd(30) }, () => bits[rnd(bits.length)]).join('');
    for (let i = 0; i < 2000; i++) {
      const a = make();
      const b = make();
      const hs = hunks(a, b);
      expect(apply(a, hs)).toBe(b);
      for (const h of hs) expect(h.ins.isWellFormed()).toBe(true);
    }
  });

  it('keeps edits in two paragraphs apart', () => {
    const a = 'One two.\nMiddle stays the same.\nThree four.\n';
    const b = 'One big two.\nMiddle stays the same.\nThree small four.\n';
    expect(hunks(a, b)).toHaveLength(2);
  });
});

describe('applySnapshot', () => {
  it('credits typing that matches the keys seen', () => {
    const c = fresh();
    applySnapshot(c, 'Hello there.', seen({ typed: 12 }), ctx);
    expect(shape(c.entries)).toEqual(['genesis', 'typed']);
  });

  it('separates a paste from the typing around it', () => {
    const c = fresh('Start. ');
    const next = 'Start. I found this: copied words from a page and then wrote on.';
    applySnapshot(c, next, seen({ typed: 40, pastes: ['copied words from a page'] }), ctx);
    expect(shape(c.entries).slice(2)).toEqual(['typed', 'pasted', 'typed']);
    expect(c.text).toBe(next);
  });

  it('matches a paste whose whitespace the editor changed', () => {
    const c = fresh('A');
    applySnapshot(c, 'Aline one\n\nline two', seen({ pastes: ['line one\r\nline two'] }), ctx);
    expect(shape(c.entries).slice(2)).toEqual(['pasted']);
  });

  it('logs a gap and marks text as imported when nothing explains it', () => {
    const c = fresh('Start. ');
    applySnapshot(c, 'Start. ' + 'x'.repeat(400), seen({ typed: 20 }), ctx);
    expect(shape(c.entries).slice(2)).toEqual(['unobserved_change', 'imported']);
  });

  it('logs a gap when the text changed while the page was closed', () => {
    const c = fresh('Start. ');
    applySnapshot(c, 'Start. Edited on a phone meanwhile.', seen({}), { ...ctx, resumed: true });
    expect(shape(c.entries).slice(2)).toEqual(['changed_while_closed', 'imported']);
  });

  it('marks text that existed before the first snapshot as imported, with no gap', () => {
    const c = fresh();
    applySnapshot(c, 'Already here.', seen({}), { ...ctx, resumed: true });
    expect(shape(c.entries)).toEqual(['genesis', 'imported']);
  });

  it('does not read a partly rendered document as a deletion', () => {
    const long = 'A sentence that fills some room. '.repeat(40);
    const c = fresh(long);
    const partial = { ...ctx, mayBePartial: true };
    applySnapshot(c, long.slice(0, 300), seen({ typed: 3 }), partial);
    applySnapshot(c, long.slice(0, 300), seen({}), partial);
    expect(shape(c.entries).slice(2)).toEqual(['partial_view']);
    expect(c.text).toBe(long);
  });

  it('keeps the first source when text is moved or a deletion is undone', () => {
    const mine = 'I wrote this whole sentence myself by hand. ';
    const theirs = 'This sentence came from the clipboard of somebody. ';
    const c = fresh(mine);
    applySnapshot(c, mine + theirs, seen({ pastes: [theirs] }), ctx);
    applySnapshot(c, theirs, seen({ deletes: 1 }), ctx);
    applySnapshot(c, theirs + mine, seen({ pastes: [mine] }), ctx);
    applySnapshot(c, mine, seen({ deletes: 1 }), ctx);
    applySnapshot(c, theirs + mine, seen({}), ctx);
    expect(shape(c.entries).slice(2)).toEqual(['pasted', 'typed', 'typed', 'typed', 'pasted']);
  });

  it('writes chains that verify', () => {
    const c = fresh('Start. ');
    applySnapshot(c, 'Go. ' + 'y'.repeat(90), seen({ typed: 5, deletes: 2 }), ctx);
    expect(verifyChain(c.entries)).toMatchObject({ ok: true, text: c.text });
  });
});
