import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

/** Branded Chrome no longer loads unpacked extensions from the command line, so this needs Chromium. */
export function findChromium(): string {
  const shared = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const found = [process.env.DRAFTWAKE_CHROMIUM, chromium.executablePath(), shared && join(shared, 'chromium')].find(
    (p) => p && existsSync(p),
  );
  if (!found) throw new Error('no Chromium found. Run: pnpm exec playwright-core install chromium');
  return found;
}
