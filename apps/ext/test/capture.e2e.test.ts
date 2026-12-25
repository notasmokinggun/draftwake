import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Store, verifyFile } from '@draftwake/core';
import { summarise, verifyChain, type Entry } from '@draftwake/core/record';
import { startServer } from '@draftwake/web';
import { findChromium } from '../../../scripts/chromium.ts';
import { startStandIns, type StandIns } from './stand-ins.ts';

const EXT = join(import.meta.dirname, '..', 'dist');

let sites: StandIns;
let ctx: BrowserContext;
let popup: Page;

beforeAll(async () => {
  sites = await startStandIns();
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'prov-chrome-')), {
    executablePath: findChromium(),
    // Playwright's own headless mode picks a build without extension support.
    headless: false,
    acceptDownloads: true,
    args: [
      '--headless=new',
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--no-proxy-server',
      '--ignore-certificate-errors',
      `--host-resolver-rules=${['docs.google.com', '*.googleusercontent.com', 'onedrive.live.com', 'word-edit.officeapps.live.com'].map((h) => `MAP ${h}:443 127.0.0.1:${sites.port}`).join(', ')}`,
    ],
  });
  const worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
  popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`);
});
afterAll(async () => {
  await ctx?.close();
  await sites?.close();
});

/** Read a record straight from the extension's own database. */
async function record(surface: string): Promise<Entry[]> {
  const all = await popup.evaluate(
    () =>
      new Promise<unknown[]>((resolve, reject) => {
        const open = indexedDB.open('draftwake', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('entries').objectStore('entries').getAll();
          get.onsuccess = () => { open.result.close(); resolve(get.result); };
        };
      }),
  );
  return (all as Entry[]).filter((e) => e.doc_id.startsWith(surface));
}
const shape = (es: Entry[]) => es.map((e) => (e.kind === 'revision' ? e.source : e.kind === 'gap' ? e.reason : 'genesis'));
async function until(surface: string, text: string): Promise<Entry[]> {
  await expect
    .poll(async () => verifyChain(await record(surface)).text, { timeout: 30_000, interval: 500 })
    .toBe(text);
  return record(surface);
}
/** Put text on the real clipboard, then press the paste keys, so the event is a trusted one. */
async function paste(page: Page, text: string) {
  await popup.bringToFront();
  await popup.evaluate((t) => {
    const area = document.createElement('textarea');
    area.value = t;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }, text);
  await page.bringToFront();
  await page.keyboard.press('Control+V');
}
const label = (page: Page) => page.locator('#draftwake-label button');

const TYPED = 'The tide came in twice that day. ';
const PASTED = 'Copied from a web page about lunar gravity.';

describe('Google Docs stand-in', () => {
  const url = 'https://docs.google.com/document/u/1/d/DocAbc-123/edit';
  let page: Page;

  it('captures typing and pasting, with a visible label', async () => {
    page = await ctx.newPage();
    await page.goto(url);
    await expect.poll(() => label(page).textContent()).toBe('Draftwake is recording');
    expect(await label(page).isVisible()).toBe(true);
    await page.click('canvas');
    await page.keyboard.type(TYPED, { delay: 15 });
    await paste(page, PASTED);
    const es = await until('gdoc-', TYPED + PASTED);
    expect(shape(es).filter((s) => s !== 'typed')).toEqual(['genesis', 'pasted']);
    expect(summarise(es).final).toMatchObject({ typed: TYPED.length, pasted: PASTED.length });
  });

  it('survives a reload in the middle of typing', async () => {
    const before = (await record('gdoc-')).length;
    await page.keyboard.type(' More of my own', { delay: 15 });
    await page.reload();
    await page.click('canvas');
    await page.keyboard.type(' words here.', { delay: 15 });
    const es = await until('gdoc-', `${TYPED}${PASTED} More of my own words here.`);
    expect(es.length).toBeGreaterThan(before);
    expect(es.map((e) => e.index)).toEqual(es.map((_, i) => i));
    expect(shape(es).filter((s) => s !== 'typed')).toEqual(['genesis', 'pasted']);
  });

  it('logs a gap for edits made elsewhere while the page was closed', async () => {
    await page.close();
    const now = `${sites.texts.get('DocAbc-123')} Added from a phone while this browser was shut.`;
    sites.texts.set('DocAbc-123', now);
    page = await ctx.newPage();
    await page.goto(url);
    expect(shape(await until('gdoc-', now)).slice(-2)).toEqual(['changed_while_closed', 'imported']);
  });

  it('shows when it is off, and logs that time as a gap', async () => {
    await label(page).click();
    await expect.poll(() => label(page).textContent()).toBe('Draftwake is off');
    await page.click('canvas');
    await page.keyboard.type(' Typed with recording off, so unseen.', { delay: 5 });
    await page.waitForTimeout(4500);
    expect(shape(await record('gdoc-')).at(-1)).toBe('capture_off');
    await label(page).click();
    await expect.poll(() => label(page).textContent()).toBe('Draftwake is recording');
    const es = await until('gdoc-', sites.texts.get('DocAbc-123') as string);
    expect(shape(es).slice(-4)).toEqual(['capture_off', 'capture_off', 'changed_while_closed', 'imported']);
  });

  it('logs a gap and says so when the text cannot be read', async () => {
    sites.blocked.add('Locked-1');
    const locked = await ctx.newPage();
    await locked.goto('https://docs.google.com/document/d/Locked-1/edit');
    await expect.poll(() => label(locked).textContent()).toMatch(/answered 403/);
    const mine = async () => shape((await record('gdoc-')).filter((e) => e.doc_id === 'gdoc-Locked-1'));
    expect(await mine()).toEqual([]);
    await locked.click('canvas');
    await locked.keyboard.type('Hello');
    await expect.poll(mine, { timeout: 10_000 }).toEqual(['genesis', 'snapshot_failed']);
    await locked.close();
  });
});

describe('Word stand-in', () => {
  it('captures inside the editor frame and survives a reload', async () => {
    sites.texts.set('W1', 'Line that was already in the file.\n');
    const page = await ctx.newPage();
    await page.goto('https://onedrive.live.com/edit?id=W1');
    const frame = page.frameLocator('iframe');
    await expect.poll(() => frame.locator('#draftwake-label button').textContent()).toBe('Draftwake is recording');
    await page.waitForTimeout(1000);
    expect(await record('word-')).toEqual([]);
    await frame.locator('#WACViewPanel_EditingElement').click();
    await page.keyboard.type(TYPED, { delay: 15 });
    await paste(page, PASTED);
    const text = `Line that was already in the file.\n${TYPED}${PASTED}`;
    await until('word-', text);
    await page.keyboard.type(' And on.', { delay: 15 });
    await page.reload();
    await frame.locator('#WACViewPanel_EditingElement').click();
    await page.keyboard.type(' Still me.', { delay: 15 });
    const es = await until('word-', `${text} And on. Still me.`);
    expect(shape(es).filter((s) => s !== 'typed')).toEqual(['genesis', 'imported', 'pasted']);
    await page.close();
  });
});

describe('with the app closed, then open', () => {
  it('exports a verifiable report from the extension alone', async () => {
    await popup.bringToFront();
    await popup.reload();
    const [file] = await Promise.all([
      popup.waitForEvent('download'),
      popup.locator('article', { hasText: 'Tides essay', hasNotText: '403' }).getByText('Export', { exact: true }).click(),
    ]);
    const v = verifyFile(readFileSync(await file.path(), 'utf8'));
    expect(v).toMatchObject({ ok: true, page: 'matches' });
  });

  it('copies the same records to the app once it runs and is paired', async () => {
    const store = new Store(mkdtempSync(join(tmpdir(), 'prov-app-')));
    const { server } = await startServer({ store, env: {} });
    try {
      expect(store.ids()).toEqual([]);
      await popup.fill('#token', store.token);
      await popup.click('#pair');
      await expect.poll(() => store.ids().length, { timeout: 15_000 }).toBe(3);
      const mine = (await record('gdoc-')).filter((e) => e.doc_id === 'gdoc-DocAbc-123');
      expect(store.load('gdoc-DocAbc-123').head.hash).toBe(mine.at(-1)?.hash);
    } finally {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    }
  });
});
