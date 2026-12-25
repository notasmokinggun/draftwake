import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

/** Build the static website into site/dist. Its figures come from the committed benchmark. */
const root = join(import.meta.dirname, '..');
const out = join(root, 'site', 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const recorded = JSON.parse(readFileSync(join(root, 'packages', 'eval', 'corpora', 'recorded-liang2023.json'), 'utf8')) as {
  accessed: string;
  scores: Record<string, unknown>;
};
const baseline = JSON.parse(readFileSync(join(root, 'packages', 'eval', 'baseline.json'), 'utf8')) as {
  detectors: Record<string, { cells: Record<string, { hits: number; n: number }> }>;
};
const SHOWN: Record<string, string> = { HFOpenAI: 'OpenAI (HF)', OriginalityAI: 'Originality.ai', Quil: 'Quill.org' };
const fpr = Object.keys(recorded.scores).map((name) => {
  const cells = baseline.detectors[`recorded:${name.toLowerCase()}`]?.cells;
  const a = cells?.['fpr/l1/native'];
  const b = cells?.['fpr/l1/non_native'];
  if (!a || !b) throw new Error(`the baseline has no first-language rates for ${name}`);
  return { name: SHOWN[name] ?? name, native: a.hits / a.n, nonNative: b.hits / b.n, n: [a.n, b.n] };
});

await build({
  entryPoints: [join(root, 'site', 'site.ts'), join(root, 'site', 'site.css')],
  outdir: out,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['chrome110', 'firefox115', 'safari16'],
  external: ['*.woff2'],
  define: { FPR: JSON.stringify(fpr), MEASURED: JSON.stringify(recorded.accessed) },
  logLevel: 'warning',
});
cpSync(join(root, 'site', 'icon.svg'), join(out, 'icon.svg'));
// The page names its files by content, so a browser never pairs a new page with old styles.
const stamp = (f: string) => `${f}?v=${createHash('sha256').update(readFileSync(join(out, f))).digest('hex').slice(0, 10)}`;
const page = readFileSync(join(root, 'site', 'index.html'), 'utf8').replace(/"(site\.(?:css|js))"/g, (_, f: string) => `"${stamp(f)}"`);
writeFileSync(join(out, 'index.html'), page);
const font = (pkg: string, file: string, as: string) =>
  cpSync(join(root, 'node_modules', '@fontsource-variable', pkg, 'files', file), join(out, as));
font('literata', 'literata-latin-wght-normal.woff2', 'literata.woff2');
font('literata', 'literata-latin-wght-italic.woff2', 'literata-italic.woff2');
font('schibsted-grotesk', 'schibsted-grotesk-latin-wght-normal.woff2', 'schibsted.woff2');
const licence = (pkg: string) => readFileSync(join(root, 'node_modules', '@fontsource-variable', pkg, 'LICENSE'), 'utf8').trim();
writeFileSync(join(out, 'licences.txt'), `Literata\n\n${licence('literata')}\n\n\nSchibsted Grotesk\n\n${licence('schibsted-grotesk')}\n`);
// Pages would otherwise run the files through Jekyll.
writeFileSync(join(out, '.nojekyll'), '');
console.log('built site/dist');
