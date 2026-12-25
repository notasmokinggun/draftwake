import { describe, expect, it } from 'vitest';
import { Chain, toJsonl } from './chain.ts';
import { renderReport, verifyFile } from './report.ts';
import { summarise } from './stats.ts';
import { at, sampleChain, typeInto } from './testing.ts';

const start = (title = 'Essay') => Chain.create({ doc_id: 'd', title, surface: 'web', ts: at(0) });
const DRAFT = 'A pasted paragraph that somebody or something else wrote beforehand. '.repeat(20);

describe('seed origin', () => {
  it('is pasted when a draft is pasted in, however much is edited later', () => {
    const c = start();
    c.revise({ at: 0, del: 0, ins: DRAFT, source: 'pasted' }, at(1));
    typeInto(c, 'Now I add a great deal of typing of my own. '.repeat(60), 10);
    expect(summarise(c.entries).seed_origin).toBe('pasted');
  });

  it('is not fooled by typing one character first', () => {
    const c = start();
    c.revise({ at: 0, del: 0, ins: 'A', source: 'typed' }, at(1));
    c.revise({ at: 1, del: 0, ins: DRAFT, source: 'pasted' }, at(2));
    expect(summarise(c.entries).seed_origin).toBe('pasted');
  });

  it('is imported when the document existed first, and null when there was never text', () => {
    const c = start();
    expect(summarise(c.entries).seed_origin).toBeNull();
    c.revise({ at: 0, del: 0, ins: DRAFT, source: 'imported' }, at(1));
    expect(summarise(c.entries).seed_origin).toBe('imported');
  });
});

describe('summary', () => {
  it('attributes surviving characters to their source', () => {
    const c = start();
    typeInto(c, 'abcde fghij', 1);
    c.revise({ at: 5, del: 1, ins: '-PASTE-', source: 'pasted' }, at(20));
    c.revise({ at: 6, del: 2, ins: '', source: 'typed' }, at(21));
    const s = summarise(c.entries);
    expect(c.text).toBe('abcde-STE-fghij');
    expect(s.final).toEqual({ typed: 10, pasted: 5, imported: 0, rewritten: 0 });
    expect(s.removed).toBe(3);
    expect(s.runs?.map((r) => r.text)).toEqual(['abcde', '-STE-', 'fghij']);
  });

  it('gives the same numbers for a redacted chain', () => {
    const full = sampleChain().entries;
    const { runs: _a, pastes: _b, ...x } = summarise(full);
    const bare = full.map(({ text: _t, ...e }) => e as (typeof full)[number]);
    const { runs, pastes: _c, ...y } = summarise(bare);
    expect(runs).toBeNull();
    expect(y).toEqual(x);
  });
});

describe('report', () => {
  const c = start('Tides <script>alert(1)</script> & "more"');
  c.revise({ at: 0, del: 0, ins: DRAFT, source: 'pasted' }, at(1));
  typeInto(c, 'Then some typing </script><img src=x onerror=alert(1)> with \\u003c in it.', 5);
  const html = renderReport(c.entries, { generated_at: at(99) });

  it('names the seed origin before anything else on the page', () => {
    const body = html.slice(html.indexOf('<main>'));
    expect(body.indexOf('This document started as pasted text.')).toBeGreaterThan(0);
    expect(body.indexOf('This document started as')).toBeLessThan(body.indexOf('<h2>'));
    expect(html).toContain('What this does not prove');
  });

  it('makes no network calls and escapes the writer’s text', () => {
    expect(html).not.toMatch(/\b(?:src|href)\s*=\s*["'](?!data:)/i);
    expect(html).not.toMatch(/url\(|@import|https?:\/\//i);
    expect(html).toContain("default-src 'none'");
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toContain('<img');
  });

  it('verifies as a file, also after a mail client changes line endings', () => {
    expect(verifyFile(html)).toMatchObject({ ok: true, page: 'matches', text: c.text });
    expect(verifyFile(html.replaceAll('\n', '\r\n')).page).toBe('matches');
    expect(verifyFile(toJsonl(c.entries))).toMatchObject({ ok: true, page: null });
  });

  it('catches an edit to the visible page that leaves the log alone', () => {
    const forged = html.replace('started as pasted text', 'started as typed text');
    expect(verifyFile(forged)).toMatchObject({ ok: false, page: 'differs' });
  });

  it('leaves the text out when asked and still verifies', () => {
    const bare = renderReport(c.entries, { redact: true, generated_at: at(99) });
    expect(bare).not.toContain('somebody or something');
    expect(verifyFile(bare)).toMatchObject({ ok: true, page: 'matches', replayed: false });
  });

  it('refuses to describe a broken chain', () => {
    const broken = structuredClone([...c.entries]);
    (broken[1] as { ts: string }).ts = at(3);
    expect(() => renderReport(broken)).toThrow(/entry 1/);
  });
});
