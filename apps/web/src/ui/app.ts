import type { EvalReport, Rate } from '@draftwake/eval';
import { call, type AppState, type Doc, type Measurement, type Review, type Suggestion } from './api.ts';
import { Recorder } from './recorder.ts';

type Child = Node | string | null | false | undefined;
type Props = Record<string, string | boolean | EventListener | undefined>;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (typeof v === 'boolean') el.toggleAttribute(k, v);
    else if (v !== undefined) el.setAttribute(k, v);
  }
  el.append(...kids.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
  return el;
}
const $ = (id: string) => document.getElementById(id) as HTMLElement;
const nav = $('nav');
const main = $('main');
const side = $('side');

let state: AppState;
let place: { kind: 'doc'; id: string } | { kind: 'samples' | 'benchmark' | 'extension' | 'credits' | 'start' } = { kind: 'start' };
let recorder: Recorder | null = null;
let toastTimer: ReturnType<typeof setTimeout>;

function toast(message: string) {
  $('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').textContent = ''), 6000);
}
/** Run an action from a button. Errors reach the writer in words. */
const act = (fn: () => Promise<void>): EventListener => (e) => {
  const b = e.currentTarget;
  if (b instanceof HTMLButtonElement) b.disabled = true;
  void fn()
    .catch((err: unknown) => toast(err instanceof Error ? err.message : String(err)))
    .finally(() => {
      if (b instanceof HTMLButtonElement) b.disabled = false;
    });
};

const ORIGIN_WORD = { typed: 'typed', pasted: 'pasted', imported: 'imported' } as const;
const SOURCE_LABEL = { typed: 'typed', pasted: 'pasted', imported: 'imported, or source not seen', rewritten: 'written by a model' } as const;
const n = (x: number) => Math.round(x).toLocaleString('en-US');
const when = (ts: string) => (ts ? new Date(ts).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function pickFile(then: (f: File) => Promise<void>) {
  const input = h('input', { type: 'file', accept: '.docx,.md,.markdown,.txt' });
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) void then(f).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)));
  };
  input.click();
}

async function refresh() {
  state = await call<AppState>('state');
  drawNav();
}

function drawNav() {
  const here = (kind: string, id?: string) => (place.kind === kind && (!id || (place.kind === 'doc' && place.id === id)) ? 'true' : 'false');
  const go = (p: typeof place) => () => void open(p);
  nav.replaceChildren(
    h('div', { class: 'brand' }, 'Draftwake'),
    h(
      'div',
      { class: 'row' },
      h('button', { class: 'go', onclick: act(newDoc) }, 'New document'),
      h('button', { onclick: () => pickFile(importDoc) }, 'Import'),
    ),
    h(
      'ul',
      { class: 'list' },
      ...state.docs.map((d) =>
        h(
          'li',
          {},
          h(
            'button',
            { class: 'item', 'aria-current': here('doc', d.id), onclick: go({ kind: 'doc', id: d.id }) },
            h('span', {}, d.title),
            h(
              'span',
              { class: d.broken ? 'bad small' : 'soft small' },
              d.broken ? 'record is damaged' : d.seed_origin ? `started ${ORIGIN_WORD[d.seed_origin]}` : 'empty',
            ),
          ),
        ),
      ),
    ),
    ...(
      [
        ['samples', 'Your writing samples'],
        ['benchmark', 'Detector benchmark'],
        ['extension', 'Google Docs and Word'],
        ['credits', `Credits: ${state.credits.toFixed(2)}`],
      ] as const
    ).map(([kind, label]) => h('button', { class: 'place', 'aria-current': here(kind), onclick: go({ kind }) }, label)),
  );
}

async function newDoc() {
  const { id } = await call<{ id: string }>('docs', { title: `Untitled, ${new Date().toLocaleDateString()}` });
  await refresh();
  await open({ kind: 'doc', id });
}
async function importDoc(file: File) {
  const { id } = await call<{ id: string }>('docs', { title: file.name.replace(/\.\w+$/, ''), name: file.name, file: await toBase64(file) });
  await refresh();
  await open({ kind: 'doc', id });
}

async function open(p: typeof place) {
  recorder?.flush();
  recorder = null;
  place = p;
  side.hidden = true;
  drawNav();
  try {
    if (p.kind === 'doc') await openDoc(p.id);
    else if (p.kind === 'samples') drawSamples();
    else if (p.kind === 'benchmark') drawBenchmark(await call<EvalReport | null>('benchmark'));
    else if (p.kind === 'extension') drawExtension();
    else if (p.kind === 'credits') drawCredits();
    else drawStart();
  } catch (e) {
    main.replaceChildren(page(h('h1', {}, 'This could not be opened'), h('p', { class: 'bad' }, e instanceof Error ? e.message : String(e))));
  }
}
const page = (...kids: Child[]) => h('div', { class: 'inner' }, ...kids);

function drawStart() {
  main.replaceChildren(
    page(
      h('h1', {}, 'Keep a record while you write'),
      h('p', {}, 'Write here, or in Google Docs or Word with the browser extension. Typing, pastes and times are logged on this computer. If your work is questioned, export the record.'),
      h('p', { class: 'soft' }, 'The record shows how a text was made. It does not prove who wrote it.'),
      h('div', { class: 'row' }, h('button', { class: 'go', onclick: act(newDoc) }, 'New document'), h('button', { onclick: () => pickFile(importDoc) }, 'Import a file')),
    ),
  );
}

async function openDoc(id: string) {
  let doc = await call<Doc>(`docs/${id}`);
  let review: Review | null = null;
  let suggestion: Suggestion | null = null;
  let picked: { start: number; end: number; id: string } | null = null;
  let measured: Measurement | null = null;
  let tab: 'phrases' | 'detectors' | 'record' = 'phrases';
  const external = doc.surface === 'google-docs' || doc.surface === 'word';

  const box = h('textarea', { 'aria-label': 'Document text', spellcheck: 'true', placeholder: 'Start writing', readonly: external });
  box.value = doc.text;
  const mirror = h('div', { class: 'mirror', 'aria-hidden': 'true' });
  const saved = h('span', { class: 'soft small', role: 'status' }, external ? 'Read only. This text is recorded in your browser.' : 'Recording');
  const origin = h('section', { class: 'origin' });

  const drawOrigin = () => {
    const kinds = (['typed', 'pasted', 'imported', 'rewritten'] as const).filter((k) => doc.final[k] > 0);
    const bar = h('div', { class: 'bar' });
    for (const k of kinds) {
      const i = h('i', { class: `s-${k}` });
      i.style.flex = String(doc.final[k]);
      bar.append(i);
    }
    origin.replaceChildren(
      h('strong', {}, doc.seed_origin ? `Started as ${ORIGIN_WORD[doc.seed_origin]} text` : 'Nothing written yet'),
      doc.final_chars ? bar : '',
      h('div', { class: 'key' }, ...kinds.map((k) => h('span', {}, h('i', { class: `s-${k}` }), `${Math.round((doc.final[k] / doc.final_chars) * 100)}% ${SOURCE_LABEL[k]}`))),
    );
  };

  const drawMirror = () => {
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
    const text = box.value;
    const marks = picked ? [{ ...picked, pick: true }] : (review?.flags ?? []).map((f) => ({ ...f, pick: false }));
    const out: Node[] = [];
    let at = 0;
    for (const m of marks) {
      if (m.start < at || m.end > text.length) continue;
      out.push(document.createTextNode(text.slice(at, m.start)), h('mark', { class: m.pick ? 'pick' : '' }, text.slice(m.start, m.end)));
      at = m.end;
    }
    out.push(document.createTextNode(`${text.slice(at)}\n`));
    mirror.replaceChildren(...out);
  };

  let reviewing: ReturnType<typeof setTimeout>;
  const runReview = async () => {
    const text = box.value;
    const r = await call<Review>('review', { text });
    if (text !== box.value) return;
    review = r;
    drawMirror();
    if (tab === 'phrases') drawSide();
  };
  const stale = () => {
    review = null;
    picked = null;
    suggestion = null;
    drawMirror();
    clearTimeout(reviewing);
    reviewing = setTimeout(() => void runReview().catch(() => {}), 900);
  };

  const pick = (pos: number) => {
    const s = review?.sentences.find((x) => pos >= x.start && pos <= x.end);
    picked = s ?? null;
    suggestion = null;
    drawMirror();
    if (tab === 'phrases') drawSide();
  };

  function phrases(): Child[] {
    if (!review) return [h('p', { class: 'soft' }, box.value.trim() ? 'Reading.' : 'Notes on your phrasing appear here.')];
    const families = new Set(state.models.map((m) => m.family)).size;
    const out: Child[] = [];
    out.push(
      h('h2', {}, 'Voice match'),
      review.voice
        ? h('p', {}, `${Math.round(review.voice.score * 100)} of 100 against ${n(review.voice.corpus_words)} words of yours.`)
        : h('p', { class: 'soft' }, review.voice_note ?? ''),
      ...(review.voice?.furthest ?? []).map((f) => h('p', { class: 'small soft' }, `${FEATURE[f.feature]}: you usually have ${show(f.feature, f.yours)}, here ${show(f.feature, f.here)}`)),
    );
    if (picked && !external) {
      const p = picked;
      out.push(
        h('h2', {}, 'This sentence'),
        suggestion
          ? suggestion.best
            ? h(
                'div',
                {},
                h('div', { class: 'suggest' }, ...wordDiff(suggestion.original.text, suggestion.best.text)),
                h('p', { class: 'small soft' }, 'Check that it still says what you mean. The fact check misses some reversals. If you accept, the record will say a model wrote it.'),
                h(
                  'div',
                  { class: 'row' },
                  h('button', { class: 'go', onclick: () => {
                    if (!suggestion?.best) return;
                    recorder?.accept(suggestion.span.start, suggestion.span.end, suggestion.best.text);
                    stale();
                  } }, 'Accept'),
                  h('button', { onclick: () => { suggestion = null; drawSide(); } }, 'Keep mine'),
                ),
              )
            : h(
                'div',
                {},
                h('p', {}, suggestion.ranked.length ? 'Nothing suggested was better than your sentence.' : 'No suggestion passed the fact check. Your sentence stays as it is.'),
                ...suggestion.rejected.slice(0, 3).map((r) => h('p', { class: 'small soft' }, `"${r.text.slice(0, 80)}" ${r.reasons[0] ?? ''}`)),
              )
          : h(
              'div',
              {},
              h('button', { disabled: families < 2, onclick: act(async () => {
                suggestion = await call<Suggestion>('rewrite', { text: box.value, span_id: p.id });
                await refresh();
                drawSide();
              }) }, 'Rewrite'),
              h('p', { class: 'small soft' }, families < 2 ? 'Rewriting needs two local model families. Start Ollama with qwen2.5:7b and mistral:7b.' : 'One suggestion from local models, matched to your writing. Uses credits.'),
            ),
      );
    }
    out.push(
      h('h2', {}, review.flags.length ? `Generic phrasing (${review.flags.length})` : 'Generic phrasing'),
      ...(review.flags.length
        ? review.flags.map((f) =>
            h('button', { class: 'flag', onclick: () => { box.focus(); box.setSelectionRange(f.start, f.end); pick(f.start); } }, h('q', {}, f.text.trim().slice(0, 70)), h('br'), h('span', { class: 'small soft' }, f.reason)),
          )
        : [h('p', { class: 'soft' }, 'None found.')]),
    );
    if (!external) out.push(h('p', { class: 'small soft' }, 'Click a sentence in the text to work on it.'));
    return out;
  }

  function detectors(): Child[] {
    const words = review?.words ?? 0;
    const ready = state.detectors.filter((d) => d.state === 'ready');
    return [
      h('p', { class: 'small soft' }, 'A measurement only. Scores are never used to rewrite your text. Detectors flag human writers by mistake, non-native writers most of all. The benchmark has the numbers.'),
      h(
        'table',
        {},
        ...state.detectors.map((d) => {
          const s = measured?.scores.find((x) => x.detector === d.id);
          const err = measured?.errors.find((x) => x.detector === d.id);
          return h('tr', {}, h('td', {}, d.name, h('br'), h('span', { class: err ? 'small bad' : 'small soft' }, err ? err.error : s ? `measured ${when(s.measured_at)}` : d.note)), h('td', {}, s ? `${s.score.toFixed(2)} ` : '', chip(s ? s.status : d.status)));
        }),
      ),
      h('p', {}, h('button', { disabled: ready.length === 0 || words === 0, onclick: act(async () => {
        measured = await call<Measurement>('measure', { text: box.value, detectors: ready.map((d) => d.id) });
        await refresh();
        drawSide();
      }) }, ready.length ? `Measure (${((words * ready.length) / 1000).toFixed(2)} credits)` : 'Measure')),
      ready.length === 0 && h('p', { class: 'small soft' }, 'No detector has an API key. No score is shown, because an invented one would mislead you.'),
    ];
  }

  function record(): Child[] {
    const bare = h('input', { type: 'checkbox', id: 'bare' });
    const verdict = h('p', { role: 'status' });
    return [
      h('dl', {}, ...([['Entries', n(doc.entries)], ['Sessions', n(doc.sessions)], ['Active time', `${n(doc.active_ms / 60000)} min`], ['Typed', n(doc.added.typed)], ['Pasted', n(doc.added.pasted)], ['Removed', n(doc.removed)], ['Gaps', n(doc.gaps)]] as const).flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)])),
      h('button', { onclick: act(async () => {
        const v = await call<{ ok: boolean; checked: number; divergence: { index: number; reason: string } | null }>(`docs/${id}/verify`);
        verdict.textContent = v.ok ? `OK: ${v.checked} entries, unchanged since they were written.` : `Fails at entry ${v.divergence?.index}: ${v.divergence?.reason}`;
      }) }, 'Check the record'),
      verdict,
      h('h2', {}, 'Export'),
      h('p', { class: 'small soft' }, 'One HTML file that opens anywhere. The log is inside it, including text you deleted.'),
      h('p', {}, h('label', { for: 'bare' }, bare, ' Leave my draft text out')),
      h('button', { class: 'go', onclick: () => {
        recorder?.flush();
        location.assign(`/api/docs/${id}/report${bare.checked ? '?redact=1' : ''}`);
      } }, 'Export report'),
    ];
  }

  function drawSide() {
    side.hidden = false;
    side.replaceChildren(
      h('div', { class: 'tabs', role: 'tablist' }, ...([['phrases', 'Phrasing'], ['detectors', 'Detectors'], ['record', 'Record']] as const).map(([k, label]) => h('button', { role: 'tab', 'aria-selected': String(tab === k), onclick: () => { tab = k; drawSide(); } }, label))),
      ...(tab === 'phrases' ? phrases() : tab === 'detectors' ? detectors() : record()).filter((c): c is Node | string => Boolean(c)),
    );
  }

  if (!external) {
    recorder = new Recorder(
      box,
      doc,
      id,
      (d) => {
        doc = d;
        drawOrigin();
        if (tab === 'record') drawSide();
      },
      (s, stuck) => {
        saved.textContent = s;
        saved.className = stuck ? 'bad small' : 'soft small';
      },
    );
  }
  box.addEventListener('input', stale);
  box.addEventListener('click', () => pick(box.selectionStart));
  main.replaceChildren(page(h('h1', {}, doc.title), saved, origin, h('div', { class: 'paper' }, mirror, box)));
  drawOrigin();
  drawMirror();
  drawSide();
  await runReview();
}

const FEATURE: Record<string, string> = {
  sentence_length: 'Words per sentence', sentence_spread: 'Variation in sentence length', word_length: 'Letters per word',
  common_words: 'Share of very common words', rare_words: 'Share of rare words', variety: 'Word variety', commas: 'Commas per 100 words',
  stops: 'Colons and semicolons per 100 words', dashes: 'Dashes per 100 words', questions: 'Questions per sentence',
  contractions: 'Contractions per 100 words', first_person: '"I" and "we" per 100 words', function_words: 'Mix of small words',
};

const show = (feature: string, x: number) =>
  /^(?:common_words|rare_words|variety)$/.test(feature) ? `${Math.round(x * 100)}%` : x.toFixed(1);

function wordDiff(a: string, b: string): Node[] {
  const A = a.split(/(\s+)/);
  const B = b.split(/(\s+)/);
  const t = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0));
  const cellAt = (i: number, j: number) => t[i]?.[j] ?? 0;
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) (t[i] as number[])[j] = A[i] === B[j] ? cellAt(i + 1, j + 1) + 1 : Math.max(cellAt(i + 1, j), cellAt(i, j + 1));
  const out: Node[] = [];
  let i = 0;
  let j = 0;
  while (i < A.length || j < B.length) {
    if (i < A.length && A[i] === B[j]) {
      out.push(document.createTextNode(A[i] as string));
      i++;
      j++;
    } else if (j >= B.length || (i < A.length && cellAt(i + 1, j) >= cellAt(i, j + 1))) out.push(h('del', {}, A[i++] as string));
    else out.push(h('ins', {}, B[j++] as string));
  }
  return out;
}

const chip = (s: string) => h('span', { class: `status ${s}` }, s);

function drawSamples() {
  main.replaceChildren(
    page(
      h('h1', {}, 'Your writing samples'),
      h('p', {}, 'Add past writing of your own, at least 300 words in all. Voice matching compares new text with it. The files stay on this computer.'),
      h('p', {}, h('button', { class: 'go', onclick: () => pickFile(async (f) => {
        await call('corpus', { name: f.name, file: await toBase64(f) });
        await refresh();
        drawSamples();
      }) }, 'Add a file')),
      state.corpus.length
        ? h('table', {}, ...state.corpus.map((c) => h('tr', {}, h('td', {}, c.name), h('td', {}, `${n(c.words)} words`), h('td', {}, h('button', { onclick: act(async () => {
            await call('corpus/remove', { name: c.name });
            await refresh();
            drawSamples();
          }) }, 'Remove')))))
        : h('p', { class: 'soft' }, 'No samples yet.'),
    ),
  );
}

function drawBenchmark(r: EvalReport | null) {
  if (!r) {
    main.replaceChildren(page(h('h1', {}, 'Detector benchmark'), h('p', {}, 'No run yet. Run ', h('code', {}, 'pnpm eval'), ' in the repository, then reload.')));
    return;
  }
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const cell = (x: Rate | null) => (x ? h('td', { title: `${x.hits} of ${x.n}` }, pct(x.rate), h('br'), h('span', { class: 'small soft' }, `${pct(x.low)} to ${pct(x.high)}, n=${x.n}`)) : h('td', { class: 'soft' }, 'no data'));
  const grid = (head: string[], rows: (d: EvalReport['bench']['results'][number]) => HTMLElement[]) =>
    h('div', { class: 'scroll' }, h('table', {}, h('tr', {}, ...['Detector', ...head].map((x) => h('th', {}, x))), ...r.bench.results.map((d) => h('tr', {}, h('td', {}, d.name, h('br'), chip(d.status), h('span', { class: 'small soft' }, ` ${d.measured[1].slice(0, 10)}`)), ...rows(d)))));
  const genres = ['essay', 'academic', 'web', 'email', 'fiction'] as const;
  main.replaceChildren(
    page(
      h('h1', {}, 'Detector benchmark'),
      h('p', { class: 'soft' }, `Computed ${when(r.generated_at)} from ${n(r.corpus.human)} human and ${n(r.corpus.ai)} AI texts. Ranges are 95% intervals.`),
      h('h2', {}, 'Human text flagged as AI, by first language'),
      grid(['Native', 'Non-native', 'UNKNOWN'], (d) => [cell(d.fpr.by_l1.native), cell(d.fpr.by_l1.non_native), cell(d.fpr.by_l1.UNKNOWN)]),
      h('h2', {}, 'Human text flagged as AI, by genre'),
      grid([...genres], (d) => genres.map((g) => cell(d.fpr.by_genre[g]))),
      h('h2', {}, 'AI text not flagged, by genre'),
      grid([...genres], (d) => genres.map((g) => cell(d.fnr.by_genre[g]))),
    ),
  );
}

function drawExtension() {
  main.replaceChildren(
    page(
      h('h1', {}, 'Google Docs and Word'),
      h('p', {}, 'The browser extension records while you write in Google Docs and Word for the web. It keeps its own log, so this app can be closed. Records copy over when both are open.'),
      h('ol', {},
        h('li', {}, 'In Chrome, open the extensions page and switch on developer mode.'),
        h('li', {}, 'Choose "Load unpacked" and pick the folder ', h('code', {}, 'apps/ext/dist'), '.'),
        h('li', {}, 'Open the extension and paste this pairing code: ', h('code', {}, state.token)),
      ),
      h('p', { class: 'soft' }, 'Anyone with the code can add records to this app from this computer. It gives no access to read them.'),
    ),
  );
}

function drawCredits() {
  const amount = h('input', { type: 'number', min: '1', max: '1000000', step: '1', value: '10', id: 'amount' });
  main.replaceChildren(
    page(
      h('h1', {}, `${state.credits.toFixed(2)} credits`),
      h('p', {}, 'One credit covers 1,000 words of rewriting, or 1,000 words sent to one detector. Recording, checking and exporting are free.'),
      h('div', { class: 'row' }, h('label', { for: 'amount' }, 'Add credits'), amount, h('button', { class: 'go', onclick: act(async () => {
        await call('credits', { kind: 'credits', credits: Number(amount.value) });
        await refresh();
        drawCredits();
      }) }, 'Add')),
      h('p', { class: 'small soft' }, 'No payment is taken. The ledger is a file on this computer.'),
    ),
  );
}

addEventListener('pagehide', () => recorder?.flush());
addEventListener('beforeunload', (e) => {
  if (recorder?.dirty) {
    recorder.flush();
    e.preventDefault();
  }
});
await refresh().then(() => open(state.docs[0] && !state.docs[0].broken ? { kind: 'doc', id: state.docs[0].id } : { kind: 'start' }));
