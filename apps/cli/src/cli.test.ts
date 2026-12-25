import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderReport } from '@draftwake/core';
import { Chain, toJsonl } from '@draftwake/core/record';

const dir = mkdtempSync(join(tmpdir(), 'prov-cli-'));
const bin = join(import.meta.dirname, '..', 'bin', 'draftwake.mjs');
const cli = (...args: string[]) => {
  const { GPTZERO_API_KEY: _g, ORIGINALITY_API_KEY: _o, SAPLING_API_KEY: _s, ...env } = process.env;
  const r = spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8', cwd: dir, env: { ...env, DRAFTWAKE_HOME: join(dir, 'home'), OLLAMA_HOST: 'http://127.0.0.1:9' },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const file = (name: string, body: string) => {
  writeFileSync(join(dir, name), body);
  return join(dir, name);
};
const chain = Chain.create({ doc_id: 'd', title: 'Essay', surface: 'web' });
for (const [ins, source] of [['One. ', 'typed'], ['Two. ', 'pasted'], ['Three. ', 'typed'], ['Four.', 'typed']] as const) {
  chain.revise({ at: chain.text.length, del: 0, ins, source });
}

describe('draftwake verify', () => {
  it('prints OK for an intact record', () => {
    const r = cli('verify', file('ok.jsonl', toJsonl(chain.entries)));
    expect(r.code).toBe(0);
    expect(r.out).toContain(`OK: 5 entries. Last entry ${chain.head.hash}`);
  });
  it('prints the first divergence when a byte changes mid-chain', () => {
    const lines = toJsonl(chain.entries).split('\n');
    lines[2] = (lines[2] as string).replace('"Two. "', '"Twu. "');
    const r = cli('verify', file('bad.jsonl', lines.join('\n')));
    expect(r.code).toBe(1);
    expect(r.out).toBe('FAIL at entry 2: inserted text does not match its hash\n');
  });
  it('checks a report, its visible page, and a known fingerprint', () => {
    const html = renderReport(chain.entries);
    expect(cli('verify', file('r.html', html)).out).toContain('The page matches the record inside it.');
    const forged = cli('verify', file('f.html', html.replace('72% typed', '99% typed').replace('typed 17', 'typed 99')));
    expect(forged.code).toBe(1);
    expect(forged.out).toContain('the visible text was edited');
    expect(cli('verify', join(dir, 'r.html'), '--head', 'abc').code).toBe(1);
  });
});

describe('draftwake run', () => {
  const doc = file('n.md', 'It is important to note that we tested the pump on 4 May. It held.\n');
  it('reports flags and voice, and changes nothing', () => {
    const r = JSON.parse(cli('run', doc, '--report', 'json').out) as Record<string, unknown>;
    expect(r).toMatchObject({ seed_origin: 'imported', detectors: null, rewrite: null });
    expect(r.flags).toHaveLength(1);
  });
  it('labels every score and never invents one silently', () => {
    expect(cli('run', doc, '--detectors', 'turnitin')).toMatchObject({ code: 2, out: '' });
    expect(cli('run', doc, '--detectors', 'mock').out).toMatch(/Synthetic scores\s+\d\.\d\d {2}MOCK {2}\d{4}-\d\d-\d\d/);
  });
  it('has no evasion options left', () => {
    for (const flag of ['--target', '--no-watermark-stage']) expect(cli('run', doc, flag).code).toBe(2);
    expect(cli('help').out).not.toMatch(/watermark|evad|undetect/i);
  });
  it('explains what a rewrite needs', () => {
    file('mine.txt', 'I went out early. The road was wet and I took it slowly. '.repeat(40));
    cli('samples', 'add', join(dir, 'mine.txt'));
    expect(cli('run', doc, '--rewrite', 'p1.s1').err).toMatch(/two local model families/);
  });
});

describe('draftwake credits', () => {
  it('adds packs and refuses an unlimited one', () => {
    expect(cli('credits', 'add', '3').out).toContain('3.00 credits');
    expect(cli('credits', 'add', 'Infinity').code).toBe(2);
  });
});
