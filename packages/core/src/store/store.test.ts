import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Chain } from '../record/chain.ts';
import { redact } from '../record/chain.ts';
import { sampleChain, at } from '../record/testing.ts';
import { BrokenRecord, Store } from './store.ts';

const fresh = () => new Store(mkdtempSync(join(tmpdir(), 'prov-')));

describe('store', () => {
  it('appends and reloads', () => {
    const s = fresh();
    const c = s.create('Essay', 'web');
    const n = c.entries.length;
    c.revise({ at: 0, del: 0, ins: 'Hello', source: 'typed' });
    s.save(c, n);
    expect(s.load(c.head.doc_id).text).toBe('Hello');
  });

  it('refuses to extend a record that was changed on disk', () => {
    const s = fresh();
    const c = s.create('Essay', 'web');
    c.revise({ at: 0, del: 0, ins: 'Hello', source: 'pasted' });
    s.save(c, 1);
    const file = join(s.root, 'records', `${c.head.doc_id}.jsonl`);
    writeFileSync(file, readFileSync(file, 'utf8').replace('"pasted"', '"typed"'));
    expect(() => s.load(c.head.doc_id)).toThrow(BrokenRecord);
  });

  it('syncs a chain forward and refuses forks and redacted copies', () => {
    const s = fresh();
    const c = sampleChain();
    expect(s.sync(c.entries.slice(0, 4)).status).toBe('stored');
    expect(s.sync(c.entries)).toEqual({ status: 'stored', entries: c.entries.length });
    expect(s.sync(c.entries.slice(0, 3)).status).toBe('unchanged');
    const fork = Chain.create({ doc_id: 'doc-1', title: 'Other', surface: 'web', ts: at(0) });
    expect(s.sync(fork.entries).status).toBe('conflict');
    expect(s.sync(redact(c.entries)).status).toBe('invalid');
  });

  it('refuses ids that could escape the folder', () => {
    const c = Chain.create({ doc_id: '../../evil', title: 't', surface: 'web' });
    expect(() => fresh().sync(c.entries)).toThrow(/bad document id/);
  });
});
