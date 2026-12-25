import { renderReport, summarise } from '@draftwake/core/record';
import { Db } from './db.ts';
import type { Message } from './messages.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tell = (m: Message) => chrome.runtime.sendMessage(m) as Promise<unknown>;

function download(html: string, title: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = `${title.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'document'} - writing record.html`;
  a.click();
}

function line(text: string, bad = false): HTMLParagraphElement {
  const p = document.createElement('p');
  p.textContent = text;
  if (bad) p.className = 'bad';
  return p;
}

async function draw(): Promise<void> {
  const { on, token } = await chrome.storage.local.get({ on: true, token: '' });
  $('state').textContent = on ? 'Recording is on' : 'Recording is off';
  $('toggle').textContent = on ? 'Switch off' : 'Switch on';
  $('toggle').onclick = () => void tell({ type: 'toggle', on: !on }).then(draw);
  $<HTMLInputElement>('token').value = String(token);

  const db = await Db.open();
  const docs = (await db.docs()).sort((a, b) => (a.last_seen < b.last_seen ? 1 : -1));
  const box = $('docs');
  box.replaceChildren();
  if (docs.length === 0) box.append(line('No records yet. Open a document in Google Docs or Word.'));
  for (const d of docs) {
    const entries = await db.entries(d.doc_id);
    const s = summarise(entries);
    const row = document.createElement('article');
    const name = document.createElement('b');
    name.textContent = d.title;
    row.append(name, line(`${s.seed_origin ? `Started as ${s.seed_origin} text. ` : ''}${d.entries} entries, ${s.gaps.length} gaps.`));
    if (d.problem) row.append(line(d.problem, true));
    if (d.sync_note) row.append(line(d.sync_note));
    // Exports are made here, so they work with the app closed.
    for (const [label, redact] of [['Export', false], ['Export without my text', true]] as const) {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => download(renderReport(entries, { redact }), d.title);
      row.append(b, ' ');
    }
    box.append(row);
  }
}

$('pair').onclick = () =>
  void chrome.storage.local
    .set({ token: $<HTMLInputElement>('token').value.trim() })
    .then(() => tell({ type: 'sync' }))
    .then(() => {
      $('note').textContent = 'Saved.';
      return draw();
    });
void draw();
