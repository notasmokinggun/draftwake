import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Local copies of the parts of Google Docs and Word for the web that the extension touches.
 * They follow the structure those editors use: Docs draws on a canvas, takes keys in a hidden frame
 * and saves a moment later; Word keeps paragraphs in the page inside a cross-site frame.
 * They are stand-ins. Passing here is not proof against the real services.
 */
export interface StandIns {
  port: number;
  texts: Map<string, string>;
  /** Make the export link answer like a document whose owner blocked downloads. */
  blocked: Set<string>;
  close(): Promise<void>;
}

const docsPage = (id: string, text: string) => `<!doctype html><title>Tides essay - Google Docs</title>
<body><canvas width="600" height="300"></canvas><iframe class="docs-texteventtarget-iframe" style="position:absolute;top:-1000px;width:9px;height:9px"></iframe>
<script>
// Like the real editor, unsaved text survives a reload of the same tab.
let text = sessionStorage.getItem('unsaved') ?? ${JSON.stringify(text)}, timer;
const canvas = document.querySelector('canvas').getContext('2d');
const draw = () => { canvas.clearRect(0,0,600,300); canvas.fillText(text, 5, 20); window.model = text; };
const change = (next) => { text = next; sessionStorage.setItem('unsaved', text); draw(); clearTimeout(timer); timer = setTimeout(save, 1500); };
const save = () => fetch('/save/${id}', {method:'POST', body:text, keepalive:true});
const doc = document.querySelector('iframe').contentDocument;
doc.body.innerHTML = '<div contenteditable="true" role="textbox"></div>';
const box = doc.querySelector('div');
box.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey) return;
  if (e.key.length === 1) change(text + e.key); else if (e.key === 'Enter') change(text + '\\n'); else if (e.key === 'Backspace') change(text.slice(0, -1)); else return;
  e.preventDefault(); e.stopPropagation();
});
box.addEventListener('paste', (e) => { change(text + e.clipboardData.getData('text/plain')); e.preventDefault(); e.stopPropagation(); });
document.querySelector('canvas').addEventListener('click', () => box.focus());
if (sessionStorage.getItem('unsaved') !== null) timer = setTimeout(save, 1500);
draw();
</script>`;

const paragraph = (t: string) =>
  `<div class="OutlineElement"><p class="Paragraph"><span class="TextRun"><span class="NormalTextRun">${t.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</span></span><span class="EOP">&nbsp;</span></p></div>`;

const wordFrame = (id: string, text: string) => `<!doctype html><title>Word</title><body>
<div id="WACViewPanel_EditingElement" contenteditable="true" style="min-height:200px">${text.split('\n').map(paragraph).join('')}</div>
<script>
const box = document.getElementById('WACViewPanel_EditingElement');
const runs = () => [...box.querySelectorAll('.NormalTextRun')];
const save = () => fetch('/save/${id}', {method:'POST', body: runs().map((r) => r.textContent).join('\\n'), keepalive:true});
const type = (t) => { const r = runs().at(-1); r.textContent += t; save(); };
box.addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey) return; if (e.key.length === 1) type(e.key); else return; e.preventDefault(); e.stopPropagation(); });
box.addEventListener('paste', (e) => { type(e.clipboardData.getData('text/plain')); e.preventDefault(); e.stopPropagation(); });
</script>`;

export async function startStandIns(): Promise<StandIns> {
  const dir = mkdtempSync(join(tmpdir(), 'prov-cert-'));
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=stand-in'], { stdio: 'ignore' });
  const texts = new Map<string, string>();
  const blocked = new Set<string>();
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
    const url = new URL(req.url ?? '/', `https://${req.headers.host}`);
    const html = (s: string) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(s);
    const saved = /^\/save\/([\w-]+)$/.exec(url.pathname);
    if (saved) {
      let body = '';
      for await (const c of req) body += String(c);
      texts.set(saved[1] as string, body);
      return void res.writeHead(204).end();
    }
    const doc = /^\/document(?:\/u\/\d+)?\/d\/([\w-]+)\/(edit|export)$/.exec(url.pathname);
    if (url.hostname === 'docs.google.com' && doc) {
      const id = doc[1] as string;
      if (doc[2] === 'edit') return void html(docsPage(id, texts.get(id) ?? ''));
      if (blocked.has(id)) return void res.writeHead(403, { 'content-type': 'text/html' }).end('no');
      // The real export link redirects to another host.
      return void res.writeHead(307, { location: `https://doc-0s-docstext.googleusercontent.com/export/${id}` }).end();
    }
    const out = /^\/export\/([\w-]+)$/.exec(url.pathname);
    if (url.hostname.endsWith('.googleusercontent.com') && out) {
      return void res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(`\uFEFF${(texts.get(out[1] as string) ?? '').replaceAll('\n', '\r\n')}`);
    }
    if (url.hostname === 'onedrive.live.com') {
      const id = url.searchParams.get('id') ?? '';
      return void html(`<!doctype html><title>Word</title><iframe style="width:700px;height:400px" allow="clipboard-read; clipboard-write" src="https://word-edit.officeapps.live.com/we/wordeditorframe.aspx?ui=en-US&WOPISrc=${encodeURIComponent(`https://wopi.onedrive.com/files/${id}`)}&id=${id}"></iframe>`);
    }
    if (url.hostname === 'word-edit.officeapps.live.com' && url.pathname.endsWith('wordeditorframe.aspx')) {
      const id = url.searchParams.get('id') ?? '';
      return void html(wordFrame(id, texts.get(id) ?? ''));
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: (server.address() as AddressInfo).port,
    texts,
    blocked,
    close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}
