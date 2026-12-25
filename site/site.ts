import {
  Chain,
  originOf,
  readChainFile,
  renderReport,
  singleHunk,
  summarise,
  verifyChain,
  verifyFile,
  type Entry,
  type RecordStats,
  type Source,
} from '../packages/core/src/record/index.ts';
import { exampleChain } from './example.ts';

/** Written into the bundle by scripts/build-site.ts from packages/eval/baseline.json. */
declare const FPR: { name: string; native: number; nonNative: number; n: [number, number] }[];
declare const MEASURED: string;

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const num = (n: number) => n.toLocaleString('en-US');
const pct = (x: number) => `${Math.round(x * 100)}%`;
const chars = (n: number) => `${num(n)} character${n === 1 ? '' : 's'}`;
const still = matchMedia('(prefers-reduced-motion: reduce)');

// ---- The live record. Same code as the app and the extension. ----

const draft = $<HTMLTextAreaElement>('draft');
const svg = $<SVGSVGElement>('wake');
const sample = exampleChain();
let chain: Chain | null = null;
let known = '';
let kind = '';
let timer: ReturnType<typeof setTimeout> | undefined;
let paper: ReturnType<typeof setTimeout> | undefined;
let tampered: Entry[] | null = null;

const current = () => chain ?? sample;

function log(source: Source, restored = false): void {
  const h = singleHunk(known, draft.value);
  if (!h) return;
  if (!chain) lines.clear();
  chain ??= Chain.create({ doc_id: crypto.randomUUID(), title: 'Written on the Draftwake site', surface: 'web' });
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
  snap = !/^(?:insertFrom|history)/.test(kind);
  if (/^insertFrom(?:Paste|Drop|Yank)/.test(kind)) log('pasted');
  else if (/^history/.test(kind)) log('typed', true);
  // A long burst still draws as it goes.
  if (Math.abs(draft.value.length - known.length) > 6) log('typed');
  clearTimeout(timer);
  timer = setTimeout(() => {
    log('typed');
    show();
  }, 350);
  show();
});

// ---- The line ----

const NS = 'http://www.w3.org/2000/svg';
function el(tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text) e.textContent = text;
  return e;
}

let stats: RecordStats;
/** The scale glides to its target, so the line stretches instead of jumping when it outgrows the frame. */
const scale = { span: 0, tall: 0 };
let frame = 0;
let last = 0;
/** Typing redraws at once. Motion on every key press would make the page feel slow. */
let snap = true;

function aim(): { span: number; tall: number } {
  const live = chain !== null;
  return {
    span: Math.max(live ? 15_000 : 1, stats.active_ms),
    tall: Math.max(live ? 80 : 1, ...stats.growth.map((g) => g.length)),
  };
}
function glide(now: number): void {
  const to = aim();
  const k = snap || still.matches ? 1 : 1 - Math.exp(-(now - last) / 60);
  last = now;
  scale.span += (to.span - scale.span) * k;
  scale.tall += (to.tall - scale.tall) * k;
  const settled = Math.abs(to.span - scale.span) < to.span * 0.002 && Math.abs(to.tall - scale.tall) < 0.3;
  if (settled) Object.assign(scale, to);
  draw();
  frame = settled ? 0 : requestAnimationFrame(glide);
}

/** The trace, with depth bands below it the way a chart shades water away from a shore. */
function draw(): void {
  const s = stats;
  const W = svg.clientWidth || 1200;
  const H = svg.clientHeight || 240;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const x = (ms: number) => 1.5 + (ms / scale.span) * (W - 44);
  const floor = Math.min(36, H * 0.2);
  const y = (n: number) => H - floor - (n / scale.tall) * (H - floor - 26);

  const line: [number, number][] = [[0, y(0)]];
  const parts: SVGElement[] = [];
  const marks: SVGElement[] = [];
  let prev = s.growth[0];
  let run = { d: '', c: '' };
  const jumps: { x: number; top: number; added: number }[] = [];
  const breaks: number[] = [];
  const flush = () => {
    if (run.d) parts.push(el('path', { d: run.d, class: `t ${run.c}` }));
  };
  for (const g of s.growth.slice(1)) {
    if (!prev) break;
    const [x0, y0, x1, y1] = [x(prev.active_ms), y(prev.length), x(g.active_ms), y(g.length)];
    if (g.source === null && g.session !== prev.session) {
      marks.push(el('line', { x1, x2: x1, y1: 4, y2: H, class: 'gapline' }));
      breaks.push(x1);
    }
    const c = g.source === 'pasted' ? 'p' : g.source === 'imported' ? 'i' : g.source === 'rewritten' ? 'r' : '';
    if (c === '') {
      if (!run.d) run = { d: `M${x0} ${y0}`, c };
      run.d += `H${x1}V${y1}`;
    } else {
      // The wait before a paste belongs to the line. Only the jump itself takes the colour.
      run.d = `${run.d || `M${x0} ${y0}`}H${x1}`;
      flush();
      parts.push(el('path', { d: `M${x1} ${y0}V${y1}`, class: `t ${c}` }));
      run = { d: '', c: '' };
    }
    line.push([x1, y0], [x1, y1]);
    const added = g.length - prev.length;
    if (g.source === 'pasted' && added >= 12) {
      jumps.push({ x: x1, top: y1, added });
    }
    prev = g;
  }
  flush();
  const end = line[line.length - 1] as [number, number];
  // A label is drawn only where it fits: inside the chart and clear of the labels before it.
  const taken: [from: number, to: number, y: number][] = [];
  const label = (text: string, from: number, y: number, cls = '') => {
    const to = from + text.length * 6.9;
    if (from < 0 || to > W + 6 || taken.some(([a, b, at]) => from < b + 6 && to > a - 6 && Math.abs(at - y) < 18)) return;
    taken.push([from, to, y]);
    marks.push(el('text', { x: from, y, class: cls }, text));
  };
  label(num(s.final_chars), end[0] + 8, end[1] + 5);
  for (const j of jumps) {
    let text = `pasted, ${chars(j.added)}`;
    if (j.x < text.length * 6.9 + 12 && W < 480) text = `pasted, ${num(j.added)}`;
    const wide = text.length * 6.9;
    // To the left of the jump, above whatever the line does there. Too close to the edge, go right.
    const left = j.x - wide - 12 > 0;
    const [from, to] = left ? [j.x - wide - 12, j.x] : [j.x, j.x + wide];
    const roof = Math.min(...line.filter(([a]) => a >= from && a <= to).map(([, b]) => b), left ? j.top + 26 : j.top);
    label(text, left ? from : Math.min(j.x + 2, W - wide), Math.max(14, roof - 10), 'p');
  }
  for (const at of breaks) label('a break', at - 56, 18);
  const band = (from: number, to: number, cls: string) => {
    const top = line.map(([a, b]) => `${a} ${b + from}`);
    const low = [...line].reverse().map(([a, b]) => `${a} ${b + to}`);
    return el('path', { d: `M${[...top, ...low].join('L')}Z`, class: cls });
  };
  const depth = H * 0.5;
  svg.replaceChildren(band(0, depth * 0.24, 'w1'), band(depth * 0.24, depth * 0.56, 'w2'), band(depth * 0.56, depth, 'w3'), ...parts, ...marks);
}

// ---- The log ----

const DOT: Record<string, string> = { typed: '', rewritten: '', pasted: 'pasted', imported: 'imported' };
const SHOWN = 10;

function describe(e: Entry): [dot: string, text: string] {
  if (e.kind === 'genesis') return ['gap', 'Record started'];
  if (e.kind === 'gap') return ['gap', 'Gap in the record'];
  const { ins_len, del } = e.op;
  if (ins_len === 0) return [DOT[e.source] ?? '', `Removed ${chars(del)}`];
  const did = e.source === 'pasted' ? 'Pasted' : e.source === 'imported' ? 'Found' : 'Typed';
  return [DOT[e.source] ?? '', `${did} ${chars(ins_len)}`];
}

const lines = new Map<number, HTMLTableRowElement>();

function drawLog(entries: readonly Entry[], failed: number | null): void {
  const shownRows = entries.slice(-SHOWN);
  // Rows are kept and updated, so a change of state can be seen happening.
  const rows = shownRows.map((e) => {
    let tr = lines.get(e.index);
    if (!tr) {
      tr = document.createElement('tr');
      for (const cls of ['', 'n wide', '', 'n wide', '']) {
        const td = document.createElement('td');
        if (cls) td.className = cls;
        tr.append(td);
      }
      lines.set(e.index, tr);
    }
    const cells = tr.cells as unknown as [HTMLTableCellElement, HTMLTableCellElement, HTMLTableCellElement, HTMLTableCellElement, HTMLTableCellElement];
    const bad = failed !== null && e.index === failed;
    const after = failed !== null && e.index > failed;
    tr.className = bad ? 'is-bad' : after ? 'is-after' : '';
    tr.style.setProperty('--i', String(after ? e.index - (failed ?? 0) : 0));
    const [dot, text] = describe(e);
    const mark = document.createElement('i');
    if (dot) mark.className = dot;
    cells[0].textContent = String(e.index);
    cells[1].textContent = e.ts.slice(11, 19);
    cells[2].replaceChildren(mark, text);
    cells[3].textContent = e.hash.slice(0, 10);
    cells[4].textContent = bad ? 'Changed' : after ? 'Not read' : 'OK';
    return tr;
  });
  for (const i of lines.keys()) if (i >= entries.length) lines.delete(i);
  const body = $('rows');
  if (body.childElementCount !== rows.length || body.lastElementChild !== rows[rows.length - 1]) {
    body.replaceChildren(...rows);
  }
}

// ---- Everything that follows the text ----

const WORD = { typed: 'typed', pasted: 'pasted', imported: 'imported' } as const;

function show(): void {
  const entries = tampered ?? current().entries;
  const live = chain !== null;
  stats = summarise(current().entries);
  if (scale.span === 0 || live !== wasLive) Object.assign(scale, aim());
  wasLive = live;
  if (!frame) {
    last = performance.now();
    glide(last);
  }

  const v = verifyChain(entries);
  const failed = v.divergence?.index ?? null;
  drawLog(entries, failed);
  const share = (k: Source) => (stats.final_chars ? pct(stats.final[k] / stats.final_chars) : '0%');
  const started = stats.seed_origin ? `started as ${WORD[stats.seed_origin]} text` : 'is empty now';
  $('origin').textContent = live ? `Yours ${started}` : `This example ${started}`;
  $('shares').textContent = `${share('typed')} typed, ${share('pasted')} pasted, ${num(stats.removed)} removed along the way.`;
  $('verdict').classList.toggle('is-bad', !v.ok);
  $('verdict').textContent = v.ok
    ? `${num(v.checked)} entries checked, all intact.`
    : `Stopped at entry ${failed}. Someone changed it after it was logged, so nothing from there on counts.`;
  $('tamper').textContent = tampered ? 'Undo the change' : 'Try changing one entry';
  $<HTMLButtonElement>('clear').disabled = !live;
  clearTimeout(paper);
  paper = setTimeout(drawReport, live ? 500 : 0);
}
let wasLive = false;

let shown = '';
function drawReport(): void {
  const c = current();
  if (shown === c.head.hash) return;
  shown = c.head.hash;
  $<HTMLIFrameElement>('page').srcdoc = renderReport(c.entries, { generated_at: c.head.ts });
}

$('save').addEventListener('click', () => {
  if (chain) log('typed');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([renderReport(current().entries)], { type: 'text/html' }));
  a.download = chain ? 'draftwake-record.html' : 'draftwake-example.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

$('tamper').addEventListener('click', () => {
  if (tampered) tampered = null;
  else {
    clearTimeout(timer);
    if (chain) log('typed');
    tampered = structuredClone([...current().entries]);
    // A few rows up from the end, so the change and what follows it are both in view.
    const target = tampered[Math.max(1, tampered.length - 4)];
    if (target?.kind === 'revision') target.source = target.source === 'typed' ? 'pasted' : 'typed';
  }
  show();
});

$('clear').addEventListener('click', () => {
  clearTimeout(timer);
  chain = null;
  lines.clear();
  known = '';
  tampered = null;
  draft.value = '';
  show();
});

// ---- Detector errors, from the committed benchmark ----

const rates = [...FPR].sort((a, b) => b.nonNative - a.nonNative);
const lo = Math.min(...rates.map((r) => r.nonNative));
const hi = Math.max(...rates.map((r) => r.nonNative));
const nativeHi = Math.max(...rates.map((r) => r.native));
const month = new Date(MEASURED).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const [nNative, nOther] = rates[0]?.n ?? [0, 0];
$('fpr-text').textContent = `People wrote every one of these essays. AI detectors still flagged ${pct(lo)} to ${pct(hi)} of those by non-native writers, and at most ${pct(nativeHi)} of those by US eighth graders.`;
const source = document.createElement('a');
source.href = 'https://arxiv.org/abs/2304.02819';
source.textContent = 'Liang et al.';
$('fpr-source').append(source, ` recorded the scores in ${month}, on ${nOther} and ${nNative} essays. Vendors have changed their detectors since.`);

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
$('fpr').append(legend);
for (const r of rates) {
  const row = node('row');
  const name = document.createElement('span');
  name.textContent = r.name;
  const track = node('track');
  const at = (v: number) => `calc(8px + ${v} * (100% - 8px))`;
  const put = (cls: string, v: number, text = '') => {
    const d = node(cls, text);
    d.style.left = at(v);
    return d;
  };
  const bar = put('link', r.native);
  bar.style.width = `calc(${r.nonNative - r.native} * (100% - 8px))`;
  track.append(bar, put('dot', r.native), put('dot nn', r.nonNative), put('val', r.native, pct(r.native)), put('val', r.nonNative, pct(r.nonNative)));
  row.append(name, track);
  $('fpr').append(row);
}

// ---- Small controls ----

// The check for reports. Same verifier as the command line, run on a file that stays in this page.

const drop = $('drop');
const file = $<HTMLInputElement>('file');

function report(state: 'ok' | 'bad' | '', title: string, why: string, facts: [string, string][] = []): void {
  drop.classList.toggle('is-ok', state === 'ok');
  drop.classList.toggle('is-bad', state === 'bad');
  $('result').textContent = title;
  $('reason').textContent = why;
  $('facts').replaceChildren(
    ...facts.map(([k, v]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = k;
      dd.textContent = v;
      row.append(dt, dd);
      return row;
    }),
  );
}

function check(raw: string): void {
  let entries: Entry[];
  let v: ReturnType<typeof verifyFile>;
  try {
    entries = readChainFile(raw) as Entry[];
    if (typeof entries[0]?.hash !== 'string') throw new Error('no entries');
    v = verifyFile(raw);
  } catch {
    report('bad', 'This is not a Draftwake report', 'Choose the .html or .jsonl file the writer exported.');
    return;
  }
  if (v.divergence) {
    report('bad', `The log breaks at entry ${v.divergence.index}`, `Reason: ${v.divergence.reason}. Nothing from there on can be relied on.`);
    return;
  }
  if (v.page === 'differs') {
    report('bad', 'The visible page was edited', 'The log inside the file is intact, but what the page shows does not match it.');
    return;
  }
  const s = summarise(entries);
  const part = (k: Source) => pct(s.final_chars ? s.final[k] / s.final_chars : 0);
  report(
    'ok',
    'Unchanged since it was logged',
    v.page === 'not-compared'
      ? 'The log is intact. Another version made the page, so what it shows was not compared with the log.'
      : 'This shows the record is intact. It does not show who wrote the text.',
    [
      ['Started as', s.seed_origin ? `${WORD[s.seed_origin]} text` : 'nothing'],
      ['Final text', `${part('typed')} typed, ${part('pasted')} pasted`],
      ['Entries', num(v.checked)],
      ['Gaps', num(s.gaps.length)],
    ],
  );
}

const read = (f: File | undefined) => {
  if (!f) return;
  if (f.size > 50_000_000) report('bad', 'This file is too large to be a report', 'Choose the .html or .jsonl file the writer exported.');
  else void f.text().then(check, () => report('bad', 'This file could not be read', 'Try saving it to your computer first.'));
};
$('choose').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  read(file.files?.[0]);
  file.value = '';
});
$('own').addEventListener('click', () => {
  if (chain) log('typed');
  check(renderReport(current().entries));
});
// A file dropped beside the box would otherwise replace the page.
addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  drop.classList.toggle('is-over', drop.contains(e.target as Node));
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) drop.classList.remove('is-over');
});
addEventListener('drop', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  drop.classList.remove('is-over');
  if (drop.contains(e.target as Node)) read(e.dataTransfer.files[0]);
});

const toggle = document.querySelector('.nav__toggle') as HTMLButtonElement;
const menu = $('menu');
const setMenu = (open: boolean) => {
  toggle.setAttribute('aria-expanded', String(open));
  menu.classList.toggle('is-open', open);
  document.documentElement.style.overflow = open ? 'hidden' : '';
};
toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
menu.addEventListener('click', () => setMenu(false));
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    toggle.focus();
  }
});
matchMedia('(min-width: 64em)').addEventListener('change', () => setMenu(false));

new ResizeObserver(() => draw()).observe(svg);
show();

// The nav marks the section in the middle of the screen.
const links = [...document.querySelectorAll<HTMLAnchorElement>('.nav__links a')];
const middle = new IntersectionObserver((seen) => {
  for (const { target, isIntersecting } of seen) {
    if (isIntersecting) for (const a of links) {
      if (a.hash === `#${target.id}`) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }
  }
}, { rootMargin: '-50% 0px' });
for (const s of document.querySelectorAll('main > section')) middle.observe(s);
