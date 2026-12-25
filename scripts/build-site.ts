import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

/** Build the Grey Zone website into site/dist. The model, the crowd and the figures come from site/train. */
const root = join(import.meta.dirname, '..');
const site = join(root, 'site');
const out = join(site, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Files are named by content, so a browser never pairs a new page with an old model or old styles.
const stamp = (f: string) => `${f}?v=${createHash('sha256').update(readFileSync(join(out, f))).digest('hex').slice(0, 10)}`;
const stamped = (file: string, names: string[]) => {
  let text = readFileSync(join(out, file), 'utf8');
  for (const n of names) {
    if (!text.includes(`"${n}"`)) throw new Error(`${file} does not load ${n}`);
    text = text.replaceAll(`"${n}"`, `"${stamp(n)}"`);
  }
  writeFileSync(join(out, file), text);
};

for (const f of ['icon.svg', 'index.html', 'crowd.json', 'model.txt', 'samples.json']) cpSync(join(site, f), join(out, f));
await build({
  entryPoints: [join(site, 'site.js'), join(site, 'site.css')],
  outdir: out,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['chrome123', 'firefox120', 'safari17.5'],
  external: ['*.woff2'],
  logLevel: 'warning',
});
stamped('site.js', ['crowd.json', 'model.txt', 'samples.json']);
stamped('index.html', ['site.css', 'site.js']);

const fonts = join(root, 'node_modules', '@fontsource-variable');
cpSync(join(fonts, 'familjen-grotesk', 'files', 'familjen-grotesk-latin-wght-normal.woff2'), join(out, 'familjen.woff2'));
cpSync(join(fonts, 'source-serif-4', 'files', 'source-serif-4-latin-wght-normal.woff2'), join(out, 'serif.woff2'));
const licence = (pkg: string) => readFileSync(join(fonts, pkg, 'LICENSE'), 'utf8').trim();
writeFileSync(
  join(out, 'licences.txt'),
  `${readFileSync(join(site, 'texts.txt'), 'utf8').trim()}\n\n\nFont: Familjen Grotesk\n\n${licence('familjen-grotesk')}\n\n\nFont: Source Serif 4\n\n${licence('source-serif-4')}\n`,
);
// Pages would otherwise run the files through Jekyll.
writeFileSync(join(out, '.nojekyll'), '');
console.log('built site/dist');
