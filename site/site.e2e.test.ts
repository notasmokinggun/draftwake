import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../scripts/chromium.ts';
import { load, passages, score } from './detector.ts';
import measured from './measured.json' with { type: 'json' };

const here = import.meta.dirname;
const dist = join(here, 'dist');
const read = (f: string) => readFileSync(join(here, f), 'utf8');
const TYPES: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', woff2: 'font/woff2' };
let server: Server;
let url: string;

beforeAll(async () => {
  execFileSync(process.execPath, [join(here, '..', 'scripts', 'build-site.ts')]);
  server = createServer((req, res) => {
    const name = new URL(req.url ?? '/', 'http://x').pathname.slice(1) || 'index.html';
    try {
      res.setHeader('content-type', TYPES[name.split('.').pop() ?? ''] ?? 'text/plain').end(readFileSync(join(dist, name)));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe('the detector', () => {
  load(read('model.txt'));

  it('scores exactly as it did in training', () => {
    for (const f of measured.fixtures) expect(score(f.text)).toBeCloseTo(f.score, 9);
  });

  it('cuts text at sentences and long enough paragraphs, and leaves scraps unchecked', () => {
    const sentence = 'This one plain sentence has exactly ten words in it. ';
    const cut = passages(`${sentence.repeat(11)}\n\n${sentence.repeat(14)}${sentence.repeat(3)}`);
    expect(cut.map((p) => [p.text.trim().split(/\s+/).length, p.ok])).toEqual([[110, true], [140, true], [30, false]]);
  });

  it('puts figures on the page that match the tests', () => {
    const page = read('index.html');
    const crowd = JSON.parse(read('crowd.json')) as { ai: number; text?: string }[];
    const [people, ai] = measured.tests.all;
    if (!people || !ai) throw new Error('no totals');
    expect(page).toContain(`${crowd.length.toLocaleString('en')} real`);
    expect(crowd.filter((r) => r.ai).length).toBe(crowd.length / 2);
    expect(crowd.every((r) => !r.ai || r.text)).toBe(true);
    expect(measured.runs).toBe(9);
    expect(Math.round((people.n + ai.n) / 500) * 500).toBe(7500);
    expect(Math.round(100 / people.ai)).toBeGreaterThan(170);
    expect(Math.round(100 / people.ai)).toBeLessThan(230);
    expect(Math.round(100 / ai.human)).toBeGreaterThan(170);
    expect(Math.round(100 / ai.human)).toBeLessThan(230);
    expect(measured.tests.people[0]).toMatchObject({ ai: 0, high: 0 });
    expect(measured.tests.ai.at(-1)).toMatchObject({ n: 12, ai: 0, high: 0 });
  });
});

/** Everything that runs off the side, or a control too small to tap. Empty when all is well. */
const faults = (page: Page) =>
  page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const W = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > W || innerWidth > W) out.push(`the page is ${document.documentElement.scrollWidth}px wide`);
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('.row p, #pop, svg')) continue;
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > W + 1 || r.left < -1)) out.push(`${e.tagName}#${e.id}.${e.getAttribute('class') ?? ''} runs from ${Math.round(r.left)} to ${Math.round(r.right)}`);
      if (!r.width || !e.matches('button, select, .brand a')) continue;
      if (r.height < 35) out.push(`"${e.textContent}" is ${r.height}px tall`);
      // A label squeezed into a sliver breaks inside words, so it takes more lines than it has words.
      if (!e.matches('button') || e.closest('#pins') || e.matches('[data-n]')) continue;
      const label = (e.textContent ?? '').trim();
      const lines = (r.height - 4) / parseFloat(getComputedStyle(e).lineHeight);
      if (r.width < 60 || e.scrollWidth > e.clientWidth + 1 || lines > Math.max(3, label.split(' ').length + 1)) out.push(`"${label}" is squeezed`);
    }
    return out.slice(0, 4);
  });

const inChromium = (size = 16) =>
  chromium.launch({ executablePath: findChromium(), args: ['--no-proxy-server', `--blink-settings=defaultFontSize=${size}`] });
// iPhones run WebKit. The publish workflow installs it and sets this.
const engines: [name: string, size: number, launch: () => Promise<Browser>][] = [
  // A phone's own text-size setting changes the browser's default font size.
  ...[16, 20, 24, 32].map((size): [string, number, () => Promise<Browser>] => ['Chromium', size, () => inChromium(size)]),
  ...(process.env.SITE_WEBKIT === '1' ? [['WebKit', 16, () => webkit.launch()] as [string, number, () => Promise<Browser>]] : []),
];
const ready = (page: Page) => page.waitForFunction(() => document.querySelectorAll('#pins button').length > 0);

describe('the site on every phone', () => {
  it.each(engines)('%s: keeps everything on screen at %ipx text', async (_, size, launch) => {
    const browser = await launch();
    try {
      for (const fonts of [true, false]) {
        const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 780 }, reducedMotion: 'reduce' });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        if (!fonts) await page.route('**/*.woff2', (r) => r.abort());
        await page.goto(url);
        await ready(page);
        const bad: string[] = [];
        const sweep = async (state: string, step: number, to: number) => {
          for (let w = size === 16 ? 240 : 320; w <= to; w += step) {
            await page.setViewportSize({ width: w, height: 780 });
            for (const f of await faults(page)) bad.push(`${state}, ${w}px: ${f}`);
          }
        };
        await sweep('at rest', 2, 480);
        await sweep('at rest', 20, 1300);
        await page.setViewportSize({ width: 360, height: 780 });
        await page.locator('#read button[data-n]').nth(2).click();
        await page.locator('#hide').click();
        await sweep('guessing', 8, 480);
        await page.locator('#own').click();
        await page.locator('#draft').fill('Too short.');
        await page.locator('#go').click();
        await sweep('writing', 8, 480);
        expect(bad).toEqual([]);
        expect(errors).toEqual([]);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }, 180_000);
});

describe('checking a text', () => {
  it('answers under the passage on a phone, moves with the starting guess, and sends nothing anywhere', async () => {
    const browser = await inChromium();
    try {
      const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
      const asked: string[] = [];
      page.on('request', (r) => asked.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`));
      await page.goto(url);
      await ready(page);
      const loaded = asked.length;
      expect(asked.every((r) => r.startsWith(`GET ${url}`))).toBe(true);

      await page.locator('[data-own]').first().click();
      expect(await page.evaluate(() => { const r = document.getElementById('draft')!.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight / 2; })).toBe(true);
      await page.locator('#go').click();
      expect(await page.locator('#problem').innerText()).toBe('Paste some writing first.');
      await page.locator('#draft').fill(measured.fixtures.map((f) => f.text).join('\n\n'));
      await page.locator('#go').click();
      expect(await page.locator('#read button[data-n]').count()).toBe(measured.fixtures.length);
      await page.locator('#read button[data-n]').nth(1).click();
      expect(await page.evaluate(() => document.querySelectorAll('#read button[data-n]')[1]?.nextElementSibling?.id)).toBe('panel');
      expect(await page.locator('#verdict').innerText()).toContain('Passage 2');

      const chance = async (v: number) => {
        await page.locator('#prior').fill(String(v));
        return Number(/chance of AI (?:under |over )?(\d+)/.exec(await page.locator('#say').innerText())?.[1]);
      };
      expect(await chance(10)).toBeLessThan(await chance(90));
      expect(asked.length).toBe(loaded);
    } finally {
      await browser.close();
    }
  });
});
