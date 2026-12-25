import { mkdtempSync } from 'node:fs';
import { request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Store, verifyFile } from '@draftwake/core';
import { Chain } from '@draftwake/core/record';
import { startServer } from './server.ts';

let server: Server;
let url: string;
let store: Store;
beforeAll(async () => {
  ({ server, url, store } = await startServer({ store: new Store(mkdtempSync(join(tmpdir(), 'prov-web-'))), port: 0, env: {} }));
});
afterAll(() => new Promise((r) => server.close(r)));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${url}/api/${path}`, { method: 'POST', headers: { origin: url, ...headers }, body: JSON.stringify(body) });

/** fetch() will not let a caller set Host, so this goes through node:http. */
const withHost = (host: string) =>
  new Promise<number>((resolve, reject) => {
    request(`${url}/api/state`, { headers: { host } }, (res) => (res.resume(), resolve(res.statusCode ?? 0))).on('error', reject).end();
  });

describe('who may talk to the local app', () => {
  it('refuses other sites, rebound host names and missing origins', async () => {
    expect((await post('docs', { title: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await fetch(`${url}/api/state`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await fetch(`${url}/api/docs`, { method: 'POST', body: '{}' })).status).toBe(403);
    expect(await withHost('evil.example')).toBe(421);
  });
  it('takes records only with the pairing code', async () => {
    const c = Chain.create({ doc_id: 'gdoc-9', title: 't', surface: 'google-docs' });
    c.revise({ at: 0, del: 0, ins: 'Hi', source: 'typed' });
    const send = (token: string) =>
      fetch(`${url}/api/sync`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ entries: c.entries }) });
    expect((await send('guess')).status).toBe(401);
    expect(store.has('gdoc-9')).toBe(false);
    expect((await send(store.token)).status).toBe(200);
    expect(store.load('gdoc-9').text).toBe('Hi');
  });
  it('serves nothing outside its own folder', async () => {
    expect((await fetch(`${url}/..%2f..%2fpackage.json`)).status).toBe(404);
  });
});

describe('documents', () => {
  it('logs edits, refuses a stale tab, and exports a report that verifies', async () => {
    const { id } = (await (await post('docs', { title: 'Essay' })).json()) as { id: string };
    const { head } = (await (await fetch(`${url}/api/docs/${id}`)).json()) as { head: string };
    const draft = 'A long pasted paragraph with enough words in it to count.';
    const ok = await post(`docs/${id}/edits`, {
      after: head,
      edits: [
        { at: 0, del: 0, ins: 'Mine. ', source: 'typed' },
        { at: 6, del: 0, ins: draft, source: 'pasted' },
        { at: 6, del: draft.length, ins: '', source: 'typed' },
        { at: 6, del: 0, ins: draft, source: 'typed', restored: true },
      ],
    });
    // Undoing the deletion of a paste must not turn it into typing.
    expect(((await ok.json()) as { final: unknown }).final).toMatchObject({ typed: 6, pasted: draft.length });
    expect((await post(`docs/${id}/edits`, { after: head, edits: [] })).status).toBe(409);
    const html = await (await fetch(`${url}/api/docs/${id}/report`)).text();
    expect(verifyFile(html)).toMatchObject({ ok: true, page: 'matches' });
    expect(html).toContain('This document started as pasted text.');
  });
  it('writes nothing when one edit in a batch is bad', async () => {
    const { id } = (await (await post('docs', { title: 'E' })).json()) as { id: string };
    const { head } = (await (await fetch(`${url}/api/docs/${id}`)).json()) as { head: string };
    const res = await post(`docs/${id}/edits`, { after: head, edits: [{ at: 0, del: 0, ins: 'a', source: 'typed' }, { at: 99, del: 0, ins: 'b', source: 'typed' }] });
    expect(res.status).toBe(400);
    expect(store.load(id).entries).toHaveLength(1);
  });
  it('imports a file as imported text', async () => {
    const file = Buffer.from('# Old draft\n\nWritten earlier.\n').toString('base64');
    const { id } = (await (await post('docs', { title: 'Old', name: 'old.md', file })).json()) as { id: string };
    expect(await (await fetch(`${url}/api/docs/${id}`)).json()).toMatchObject({ seed_origin: 'imported' });
  });
});

describe('metering', () => {
  it('sells credit packs only, and asks for credits before measuring', async () => {
    expect((await post('credits', { kind: 'unlimited' })).status).toBe(400);
    const { startServer: again } = await import('./server.ts');
    const other = await again({ store: new Store(mkdtempSync(join(tmpdir(), 'prov-web-'))), port: 0, env: { SAPLING_API_KEY: 'k' } });
    const res = await fetch(`${other.url}/api/measure`, { method: 'POST', headers: { origin: other.url }, body: JSON.stringify({ text: 'Some words here.', detectors: ['sapling'] }) });
    expect(res.status).toBe(402);
    await new Promise((r) => other.server.close(r));
  });
});
