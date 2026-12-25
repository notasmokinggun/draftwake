import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findChromium } from '../scripts/chromium.ts';

const dist = join(import.meta.dirname, 'dist');
const TYPES: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', woff2: 'font/woff2' };
let server: Server;
let url: string;

beforeAll(async () => {
  execFileSync(process.execPath, [join(import.meta.dirname, '..', 'scripts', 'build-site.ts')]);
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

/** What is wrong with the header and the page's width right now. Empty when nothing is. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > W || innerWidth > W) out.push(`the page is ${document.documentElement.scrollWidth}px wide`);
    const button = document.querySelector('.nav__toggle') as HTMLElement;
    const b = button.getBoundingClientRect();
    if (b.width > 0) {
      if (b.width < 44 || b.height < 44) out.push(`the menu button is ${b.width} by ${b.height}`);
      if (b.left < 0 || b.right > W - 16 || b.top < 0) out.push(`the menu button ends at ${b.right}`);
      const spots = [[b.left + 3, b.top + 3], [b.right - 3, b.top + 3], [b.left + 3, b.bottom - 3], [b.right - 3, b.bottom - 3]] as const;
      if (spots.some(([x, y]) => !button.contains(document.elementFromPoint(x, y)))) out.push('something covers the menu button');
    } else if (getComputedStyle(document.querySelector('.nav__links') as Element).position === 'fixed') {
      out.push('the menu has no button');
    }
    for (const e of document.querySelectorAll('.nav__logo, .nav > .wrap > .btn')) {
      const r = e.getBoundingClientRect();
      if (r.width && b.width && r.right > b.left) out.push(`${e.className} runs under the menu button`);
    }
    for (const e of document.querySelectorAll('main *')) {
      if (e.closest('.sr, #file, iframe') || e.closest('.window--page > div')) continue;
      const r = e.getBoundingClientRect();
      if (r.width && (r.right > W + 0.5 || r.left < -0.5)) out.push(`${e.tagName}.${e.getAttribute('class') ?? ''} runs from ${Math.round(r.left)} to ${Math.round(r.right)}`);
    }
    return out.slice(0, 4);
  });

const inChromium = (size = 16) =>
  chromium.launch({ executablePath: findChromium(), args: ['--no-proxy-server', `--blink-settings=defaultFontSize=${size}`] });
// iPhones run WebKit. The publish workflow installs it and sets this.
const withWebkit = process.env.SITE_WEBKIT === '1';
const engines: [name: string, size: number, launch: () => Promise<Browser>][] = [
  // A phone's own text-size setting changes the browser's default font size.
  ...[16, 20, 24, 32].map((size): [string, number, () => Promise<Browser>] => ['Chromium', size, () => inChromium(size)]),
  ...(withWebkit ? [['WebKit', 16, () => webkit.launch()] as [string, number, () => Promise<Browser>]] : []),
];

describe('the site on every phone', () => {
  it.each(engines)('%s: keeps the menu button whole and the page in width at %ipx text', async (_, size, launch) => {
    const browser = await launch();
    try {
      for (const fonts of [true, false]) {
        const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 780 }, reducedMotion: 'reduce' });
        if (!fonts) await page.route('**/*.woff2', (r) => r.abort());
        await page.goto(url);
        await page.evaluate(() => document.fonts.ready);
        const bad: string[] = [];
        const sweep = async (state: string, step: number, to: number) => {
          for (let w = size === 16 ? 240 : 320; w <= to; w += step) {
            await page.setViewportSize({ width: w, height: 780 });
            for (const f of await faults(page)) bad.push(`${state}, ${w}px: ${f}`);
          }
        };
        await sweep('at rest', 1, 480);
        await sweep('at rest', 8, 1100);
        await page.locator('#draft').fill('A sentence written by a tester, long enough to matter.');
        await page.locator('#tamper').click();
        await page.locator('#own').click();
        await sweep('after use', 4, 480);
        await page.setViewportSize({ width: 320, height: 480 });
        await page.evaluate(() => scrollTo(0, 0));
        await page.locator('.nav__toggle').click();
        await sweep('menu open', 4, 480);
        expect(bad).toEqual([]);
        await page.close();
      }
    } finally {
      await browser.close();
    }
  });

  it('reaches every menu link on a short, wide screen', async () => {
    const browser = await inChromium();
    try {
      const page = await browser.newPage({ isMobile: true, hasTouch: true, viewport: { width: 568, height: 260 } });
      await page.goto(url);
      await page.locator('.nav__toggle').click();
      const last = page.locator('.nav__links a').last();
      await last.scrollIntoViewIfNeeded();
      expect((await last.boundingBox())!.y + 40).toBeLessThan(260);
      await last.click();
      expect(await page.locator('.nav__toggle').getAttribute('aria-expanded')).toBe('false');
    } finally {
      await browser.close();
    }
  });
});
