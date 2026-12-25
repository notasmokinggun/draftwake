import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const root = join(import.meta.dirname, '..');
const fresh = (dir: string) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
};
const shared = { bundle: true, target: 'chrome120', logLevel: 'warning', legalComments: 'none' } as const;

const web = fresh(join(root, 'apps', 'web', 'dist'));
const ui = join(root, 'apps', 'web', 'src', 'ui');
await build({ ...shared, format: 'esm', entryPoints: [join(ui, 'app.ts'), join(ui, 'app.css')], outdir: web });
cpSync(join(ui, 'index.html'), join(web, 'index.html'));

const ext = fresh(join(root, 'apps', 'ext', 'dist'));
const src = join(root, 'apps', 'ext', 'src');
await build({
  ...shared,
  format: 'iife',
  entryPoints: ['background', 'docs', 'word', 'popup'].map((n) => join(src, `${n}.ts`)),
  outdir: ext,
});
for (const f of ['manifest.json', 'popup.html', 'popup.css', 'icon128.png']) cpSync(join(src, f), join(ext, f));
console.log('built apps/web/dist and apps/ext/dist');
