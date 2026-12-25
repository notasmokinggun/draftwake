import { mkdtempSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Store, summarise } from '@draftwake/core';
import { stubServer } from '../../../packages/adapters/src/testing.ts';
import { findChromium } from '../../../scripts/chromium.ts';
import { startServer } from '../src/server.ts';

const SUGGESTION = 'The pump cooled the tank on Friday after the valve in the north building failed twice.';
let browser: Browser;
let page: Page;
let server: Server;
let url: string;
let store: Store;
let ollama: Awaited<ReturnType<typeof stubServer>>;

beforeAll(async () => {
  // A stand-in for a local model server. It answers every request with one fixed sentence.
  ollama = await stubServer((c) => [
    200,
    c.path === '/api/tags' ? { models: [{ name: 'qwen2.5:7b' }, { name: 'mistral:7b' }] } : { message: { content: SUGGESTION } },
  ]);
  store = new Store(mkdtempSync(join(tmpdir(), 'prov-ui-')));
  store.ledger.grant({ kind: 'credits', credits: 1 });
  store.addCorpus('old.txt', 'I went down to the plant early. The pump was loud and I checked it twice. We wrote the numbers on the wall. '.repeat(18));
  ({ server, url } = await startServer({ store, port: 0, env: { OLLAMA_HOST: ollama.origin } }));
  browser = await chromium.launch({ executablePath: findChromium(), args: ['--no-proxy-server'] });
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  page = await ctx.newPage();
  await page.goto(url);
});
afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  await new Promise((r) => server.close(r));
  await ollama?.close();
});

const chain = () => store.load(store.ids()[0] as string);
const shape = () => chain().entries.map((e) => (e.kind === 'revision' ? e.source : e.kind));
const saved = () => expect.poll(() => page.getByRole('status').first().textContent(), { timeout: 10_000 }).toBe('Saved');

describe('editor', () => {
  it('logs typing and pasting separately', async () => {
    await page.getByRole('main').getByRole('button', { name: 'New document' }).click();
    const box = page.getByLabel('Document text');
    await box.click();
    await page.keyboard.type('It is important to note that the pump cooled the tank on Friday after the valve in the north building failed twice. ');
    await page.evaluate(() => navigator.clipboard.writeText('A line copied from another place entirely.'));
    await page.keyboard.press('Control+V');
    await saved();
    expect(shape()).toEqual(['genesis', 'typed', 'pasted']);
    expect(chain().text).toBe(await box.inputValue());
  });

  it('keeps a paste a paste after undo and redo', async () => {
    await page.keyboard.press('Control+Z');
    await page.keyboard.press('Control+Y');
    await saved();
    expect(summarise(chain().entries).final.pasted).toBe('A line copied from another place entirely.'.length);
  });

  it('suggests one rewrite, and logs an accepted one as rewritten', async () => {
    const before = ollama.calls.filter((c) => c.path === '/api/chat').length;
    await page.getByText('Announces a point instead of making it').click();
    await page.getByRole('button', { name: 'Rewrite' }).click();
    await page.getByRole('button', { name: 'Accept' }).click();
    await saved();
    expect(ollama.calls.filter((c) => c.path === '/api/chat').length - before).toBe(6);
    expect(shape().at(-1)).toBe('rewritten');
    expect(chain().text.startsWith(SUGGESTION)).toBe(true);
    expect(store.ledger.credits).toBeLessThan(1);
  });

  it('shows a status beside every detector and no invented score', async () => {
    await page.getByRole('tab', { name: 'Detectors' }).click();
    const rows = page.locator('aside tr');
    expect(await rows.count()).toBe(5);
    for (const t of await rows.allTextContents()) expect(t).toMatch(/LIVE|MOCK|UNVERIFIED/);
    expect(await page.locator('aside').textContent()).not.toMatch(/\b[01]\.\d\d (?:LIVE|MOCK|UNVERIFIED)/);
  });

  it('checks the record from the page', async () => {
    await page.getByRole('tab', { name: 'Record' }).click();
    await page.getByRole('button', { name: 'Check the record' }).click();
    await expect.poll(() => page.locator('aside').textContent()).toMatch(/OK: \d+ entries/);
  });
});
