import {
  Chain,
  originOf,
  renderReport,
  singleHunk,
  summarise,
  verifyChain,
  type Entry,
  type RecordStats,
  type Source,
} from '../packages/core/src/record/index.ts';

/** Written into the bundle by scripts/build-site.ts from packages/eval/baseline.json. */
declare const FPR: { name: string; native: number; nonNative: number; n: [number, number] }[];
declare const MEASURED: string;

const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;
const num = (n: number) => n.toLocaleString('en-US');
const pct = (x: number) => `${Math.round(x * 100)}%`;

// ---- The live record. Same code as the app and the extension. ----

const draft = $<HTMLTextAreaElement>('draft');
const svg = $<SVGSVGElement>('wake');
let chain = fresh();
let known = '';
let kind = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let tampered: Entry[] | null = null;

function fresh(): Chain {
  return Chain.create({ doc_id: crypto.randomUUID(), title: 'Written on the Draftwake site', surface: 'web' });
}

function log(source: Source, restored = false): void {
  const h = singleHunk(known, draft.value);
  if (!h) return;
  const pieces = (source === 'pasted' || restored) && h.ins ? originOf(chain.entries, h.ins) : null;
  let { at, del } = h;
  for (const p of pieces ?? [{ text: h.ins, source }]) {
    chain.revise({ at, del, ins: p.text, source: p.source });
    at += p.text.length;
    del = 0;
  }
  known = draft.value;
}

draft.addEventListener('beforeinput', (e) => {
  kind = e.inputType;
  if (/^(?:insertFrom|history|deleteBy)/.test(kind)) log('typed');
});
draft.addEventListener('input', () => {
  tampered = null;
  if (/^insertFrom(?:Paste|Drop|Yank)/.test(kind)) log('pasted');
  else if (/^history/.test(kind)) log('typed', true);
  clearTimeout(timer);
  timer = setTimeout(() => {
    log('typed');
    show();
  }, 350);
  // A long burst still draws as it goes.
  if (Math.abs(draft.value.length - known.length) > 6) log('typed');
  show();
});

/** A made-up history, drawn faintly until the visitor writes something. */
function example(): Entry[] {
  const c = Chain.create({ doc_id: 'example', title: 'Example', surface: 'web', ts: new Date(0).toISOString() });
  let t = 1000;
  const add = (n: number, source: Source, del = 0) => {
    const at = c.text.length - del;
    c.revise({ at, del, ins: 'x'.repeat(n), source }, new Date(t).toISOString());
  };
  const type = (steps: number, size: number) => {
    for (let i = 0; i < steps; i++) {
      add(size + ((i * 7) % 5), 'typed');
      t += 1500 + ((i * 911) % 2600);
    }
  };
  type(34, 5);
  add(0, 'typed', 60);
  type(22, 6);
  add(230, 'pasted');
  t += 9000;
  type(18, 4);
  add(0, 'typed', 90);
  t += 3 * 3600_000;
  type(38, 6);
  return [...c.entries];
}

const NS = 'http://www.w3.org/2000/svg';
function el(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text) e.textContent = text;
  return e;
}

/** The trace, with depth bands below it the way a chart shades water away from a shore. */
function draw(s: RecordStats, isExample: boolean): void {
  const W = svg.clientWidth || 1200;
  const H = svg.clientHeight || 240;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.classList.toggle('example', isExample);
  const pad = Math.max(24, (W - 1152) / 2);
  const span = Math.max(isExample ? 1 : 15_000, s.active_ms);
  const tall = Math.max(isExample ? 1 : 80, ...s.growth.map((g) => g.length));
  const x = (ms: number) => pad + (ms / span) * (W - pad * 2 - 60);
  const y = (n: number) => H - 40 - (n / tall) * (H - 84);

  const line: [number, number][] = [[0, y(0)], [x(0), y(0)]];
  const parts: SVGElement[] = [];
  const marks: SVGElement[] = [];
  let prev = s.growth[0];
  let run = { d: '', c: '' };
  const flush = () => {
    if (run.d) parts.push(el('path', { d: run.d, class: `t ${run.c}` }));
  };
  for (const g of s.growth.slice(1)) {
    if (!prev) break;
    const [x0, y0, x1, y1] = [x(prev.active_ms), y(prev.length), x(g.active_ms), y(g.length)];
    if (g.source === null && g.session !== prev.session) {
      marks.push(el('line', { x1, x2: x1, y1: 12, y2: H, class: 'gapline' }), el('text', { x: x1 + 8, y: 22 }, 'a break'));
    }
    const c = g.source === 'pasted' ? 'p' : g.source === 'imported' ? 'i' : g.source === 'rewritten' ? 'r' : '';
    if (c !== run.c || !run.d) {
      flush();
      run = { d: `M${x0} ${y0}`, c };
    }
    run.d += `H${x1}V${y1}`;
    line.push([x1, y0], [x1, y1]);
    const added = g.length - prev.length;
    if (g.source === 'pasted' && added >= 20) {
      // Beside the jump on the left, where the line has not climbed yet. Near the edge, go above it.
      const left = x1 > pad + 190;
      marks.push(
        el(
          'text',
          { x: left ? x1 - 12 : x1 + 2, y: left ? Math.min(y0 - 14, y1 + 16) : y1 - 22, class: 'p', 'text-anchor': left ? 'end' : 'start' },
          `pasted, ${num(added)} characters`,
        ),
      );
    }
    prev = g;
  }
  flush();
  const end = line[line.length - 1] as [number, number];
  const band = (from: number, to: number, cls: string) => {
    const top = line.map(([a, b]) => `${a} ${b + from}`);
    const low = [...line].reverse().map(([a, b]) => `${a} ${b + to}`);
    return el('path', { d: `M${[...top, ...low].join('L')}Z`, class: cls });
  };
  const depth = H * 0.5;
  marks.push(el('text', { x: end[0] + 10, y: end[1] + 5 }, num(s.final_chars)));
  if (isExample) marks.push(el('text', { x: pad, y: 22 }, 'An example. Yours starts when you type.'));
  svg.replaceChildren(
    band(0, depth * 0.24, 'w1'),
    band(depth * 0.24, depth * 0.56, 'w2'),
    band(depth * 0.56, depth, 'w3'),
    ...parts,
    ...marks,
  );
}

const WORD = { typed: 'typed', pasted: 'pasted', imported: 'imported' } as const;

function show(): void {
  const entries = tampered ?? chain.entries;
  const empty = entries.length === 1;
  const v = verifyChain(entries);
  const s = summarise(empty ? example() : chain.entries);
  draw(s, empty);
  for (const id of ['save', 'tamper', 'clear']) $<HTMLButtonElement>(id).disabled = empty;
  $<HTMLButtonElement>('save').disabled = empty || !v.ok;
  $('tamper').textContent = tampered ? 'Undo the tampering' : 'Tamper with one entry';
  $('verdict').className = v.ok ? 'verdict' : 'verdict bad';

  if (empty) {
    $('origin').textContent = 'Your record will be read out here';
    $('wake-text').textContent = 'The line climbs as you type and jumps when you paste.';
    $('verdict').textContent = '';
    return;
  }
  $('origin').textContent = s.seed_origin ? `This started as ${WORD[s.seed_origin]} text` : 'You removed everything';
  const share = (k: Source) => (s.final_chars ? pct(s.final[k] / s.final_chars) : '0%');
  $('wake-text').textContent = `${share('typed')} of what is left was typed and ${share('pasted')} was pasted. ${num(s.removed)} characters were removed along the way.`;
  $('verdict').textContent = v.ok
    ? `${num(v.checked)} entries, all intact. Last fingerprint ${v.head?.slice(0, 16)}.`
    : `Check fails at entry ${v.divergence?.index}: ${v.divergence?.reason}.`;
}

$('save').addEventListener('click', () => {
  log('typed');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([renderReport(chain.entries)], { type: 'text/html' }));
  a.download = 'draftwake-record.html';
  a.click();
});
$('tamper').addEventListener('click', () => {
  if (tampered) tampered = null;
  else {
    clearTimeout(timer);
    log('typed');
    tampered = structuredClone([...chain.entries]);
    const revisions = tampered.filter((e) => e.kind === 'revision');
    const target = revisions[Math.floor(revisions.length / 2)];
    // Make a past entry claim to be something it was not.
    if (target?.kind === 'revision') target.source = target.source === 'typed' ? 'pasted' : 'typed';
  }
  show();
});
$('clear').addEventListener('click', () => {
  clearTimeout(timer);
  chain = fresh();
  known = '';
  tampered = null;
  draft.value = '';
  show();
  draft.focus();
});

// ---- Detector errors, from the committed benchmark. ----

const rates = [...FPR].sort((a, b) => b.nonNative - a.nonNative);
const lo = Math.min(...rates.map((r) => r.nonNative));
const hi = Math.max(...rates.map((r) => r.nonNative));
const nativeHi = Math.max(...rates.map((r) => r.native));
const year = MEASURED.slice(0, 4);
$('fpr-title').textContent = `In ${year}, detectors flagged ${pct(lo)} to ${pct(hi)} of essays by non-native writers`;
$('fpr-text').textContent = `All of the essays were written by people. The same detectors flagged at most ${pct(nativeHi)} of essays by US eighth graders. That is why Draftwake keeps evidence of the writing and does not chase a score.`;
const plot = $<HTMLElement>('fpr');
const node = (cls: string, text = '') => {
  const d = document.createElement('div');
  d.className = cls;
  d.textContent = text;
  return d;
};
const legend = node('legend');
for (const [cls, text] of [['', 'US eighth graders'], ['nn', 'Non-native writers']] as const) {
  const item = document.createElement('span');
  const i = document.createElement('i');
  if (cls) i.className = cls;
  item.append(i, text);
  legend.append(item);
}
plot.append(legend);
for (const r of rates) {
  const row = node('row');
  const name = document.createElement('span');
  name.textContent = r.name;
  const track = node('track');
  // Leaves room on the right for the last label.
  const at = (v: number) => `${v * 100 * 0.94 + 1}%`;
  const bar = node('span');
  bar.style.left = at(r.native);
  bar.style.width = `${(r.nonNative - r.native) * 94}%`;
  const a = node('dot');
  a.style.left = at(r.native);
  a.title = `${pct(r.native)} of ${r.n[0]} essays`;
  const b = node('dot nn');
  b.style.left = at(r.nonNative);
  b.title = `${pct(r.nonNative)} of ${r.n[1]} essays`;
  const va = node('val', pct(r.native));
  va.style.left = at(r.native);
  const vb = node('val', pct(r.nonNative));
  vb.style.left = at(r.nonNative);
  track.append(bar, a, b, va, vb);
  row.append(name, track);
  plot.append(row);
}
const note = $<HTMLElement>('fpr-note');
const link = document.createElement('a');
link.href = 'https://arxiv.org/abs/2304.02819';
link.textContent = 'Liang et al. 2023';
note.append(
  `Scores recorded in March ${year} and published by `,
  link,
  `, recomputed by the Draftwake benchmark. ${rates[0]?.n[1]} TOEFL essays and ${rates[0]?.n[0]} eighth-grade essays. Vendors have changed their detectors since, so read this as history, not as today's rate.`,
);

$('copy').addEventListener('click', () => {
  void navigator.clipboard.writeText($('cmd').textContent ?? '').then(() => {
    $('copy').textContent = 'Copied';
    setTimeout(() => ($('copy').textContent = 'Copy commands'), 2000);
  });
});

addEventListener('resize', show);
show();
void document.fonts?.ready.then(show);
