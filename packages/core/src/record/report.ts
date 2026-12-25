import { redact } from './chain.ts';
import { summarise, type RecordStats } from './stats.ts';
import type { Entry, GapReason, SeedOrigin, Source } from './types.ts';
import { readChainFile, verifyChain, type Verdict } from './verify.ts';

export interface ReportOptions {
  /** Leave the inserted text out. The chain still verifies. */
  redact?: boolean;
  generated_at?: string;
}

/** Raise this whenever the page template changes. Pages from another version are not compared. */
export const PAGE_FORMAT = '2';

const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const num = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');
const day = (ts: string) => ts.slice(0, 10);
const clock = (ts: string) => ts.slice(11, 16);
const stamp = (ts: string) => `${day(ts)} ${clock(ts)}`;
const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  if (m < 1) return 'under 1 min';
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
function percent(n: number, of: number): string {
  if (of === 0) return '0%';
  const p = (n / of) * 100;
  if (n > 0 && p < 1) return 'under 1%';
  if (n < of && p > 99) return 'over 99%';
  return `${Math.round(p)}%`;
}

const COLOUR: Record<Source, string> = {
  typed: '#0b3145',
  pasted: '#b3186d',
  imported: '#8a7a2a',
  rewritten: '#2e7d5b',
};
const LABEL: Record<Source, string> = {
  typed: 'Typed',
  pasted: 'Pasted',
  imported: 'Already there, or source not seen',
  rewritten: 'Written by a model at the writer’s request',
};
const ORDER: Source[] = ['typed', 'pasted', 'imported', 'rewritten'];

const SEED: Record<SeedOrigin, { word: string; meaning: string }> = {
  typed: {
    word: 'typed',
    meaning:
      'The opening text was entered at the keyboard while this record was running. That does not show whether it was being composed or copied by hand from somewhere else.',
  },
  pasted: {
    word: 'pasted',
    meaning:
      'The opening text was pasted in. This record shows what happened to it afterwards. It cannot show who or what wrote it.',
  },
  imported: {
    word: 'imported',
    meaning:
      'The opening text already existed when this record began. The record shows only what changed after that. It cannot show who or what wrote the opening text.',
  },
};

const GAP: Record<GapReason, string> = {
  capture_off: 'The writer switched recording off.',
  changed_while_closed: 'The text changed while recording was not running.',
  unobserved_change:
    'Text changed with no matching typing or paste. A co-author, a voice tool or a built-in assistant can cause this.',
  snapshot_failed: 'The editor did not let the recorder read the document.',
  partial_view: 'The editor showed only part of the document, so changes could not be read.',
};

function growthChart(s: RecordStats): string {
  const W = 720;
  const H = 210;
  const L = 52;
  const B = 28;
  const T = 10;
  const maxLen = Math.max(1, ...s.growth.map((g) => g.length));
  const maxMs = Math.max(1, s.active_ms);
  const x = (ms: number) => (L + (ms / maxMs) * (W - L - 8)).toFixed(1);
  const y = (n: number) => (H - B - (n / maxLen) * (H - B - T)).toFixed(1);
  const parts: string[] = [];
  for (const f of [0, 0.5, 1]) {
    const v = maxLen * f;
    parts.push(
      `<line x1="${L}" x2="${W - 8}" y1="${y(v)}" y2="${y(v)}" stroke="#dde1e6"/>`,
      `<text x="${L - 8}" y="${Number(y(v)) + 4}" text-anchor="end">${num(v)}</text>`,
    );
  }
  let prev = s.growth[0];
  for (const g of s.growth.slice(1)) {
    if (!prev) break;
    if (g.source === null && g.session !== prev.session) {
      parts.push(
        `<line x1="${x(g.active_ms)}" x2="${x(g.active_ms)}" y1="${T}" y2="${H - B}" stroke="#8b939c" stroke-dasharray="2 4"/>`,
      );
    } else {
      const colour = g.source ? COLOUR[g.source] : '#8b939c';
      // Time passes first, then the edit lands, so a paste is drawn as a vertical jump.
      parts.push(
        `<path d="M${x(prev.active_ms)} ${y(prev.length)}H${x(g.active_ms)}V${y(g.length)}" fill="none" stroke="${colour}" stroke-width="2"/>`,
      );
    }
    prev = g;
  }
  parts.push(
    `<text x="${L}" y="${H - 8}">start</text>`,
    `<text x="${W - 8}" y="${H - 8}" text-anchor="end">${minutes(s.active_ms)} of active editing</text>`,
  );
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Document length over active editing time">${parts.join('')}</svg>`;
}

function headline(s: RecordStats): string {
  if (s.final_chars === 0) return 'The document is empty.';
  const parts = ORDER.filter((k) => s.final[k] > 0).map((k) => {
    const p = percent(s.final[k], s.final_chars);
    if (k === 'typed') return `${p} typed`;
    if (k === 'pasted') return `${p} pasted`;
    if (k === 'imported') return `${p} already there or from a source not seen`;
    return `${p} written by a model`;
  });
  return `The final text is ${parts.join(', ')}.`;
}

function render(entries: readonly Entry[], generated_at: string): string {
  const s = summarise(entries);
  const head = (entries[entries.length - 1] as Entry).hash;
  const seed = s.seed_origin ? SEED[s.seed_origin] : null;
  const typedShare = s.added.typed + s.added.pasted;
  const biggest = [...s.pastes].sort((a, b) => b.chars - a.chars)[0];
  const keys = ORDER.filter((k) => s.added[k] > 0);
  const chain = entries.map((e) => JSON.stringify(e).replaceAll('<', '\\u003c')).join('\n');

  const sessions = s.sessions
    .map(
      (n) => `<tr><td>${day(n.start)}</td><td>${clock(n.start)} to ${day(n.end) === day(n.start) ? '' : `${day(n.end)} `}${clock(n.end)}</td><td>${minutes(n.active_ms)}</td>
<td class="n">${num(n.added.typed)}</td><td class="n">${num(n.added.pasted)}</td><td class="n">${num(n.added.imported + n.added.rewritten)}</td><td class="n">${num(n.removed)}</td></tr>`,
    )
    .join('\n');

  const pastes = s.pastes
    .map(
      (p) => `<tr><td>${stamp(p.ts)}</td><td>${p.span_id}</td><td${p.source === 'pasted' ? ' class="s"' : ''}><i style="background:${COLOUR[p.source]}"></i>${LABEL[p.source]}</td><td class="n">${num(p.chars)}</td><td class="n">${percent(p.kept, p.chars)}</td>
<td>${p.text === null ? 'left out of this export' : `${esc(p.text.trim().slice(0, 90))}${p.text.trim().length > 90 ? ' …' : ''}`}</td></tr>`,
    )
    .join('\n');

  const gaps = s.gaps
    .map(
      (g) =>
        `<tr><td>${stamp(g.from_ts)}</td><td>${g.to_ts ? stamp(g.to_ts) : 'still open'}</td><td>${GAP[g.reason]}</td></tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="draftwake-format" content="${PAGE_FORMAT}">
<meta name="draftwake-generated" content="${esc(generated_at)}">
<title>Writing record: ${esc(s.title)}</title>
<style>
body{margin:0;background:#fff;color:#1c2024;font:16px/1.55 Georgia,"Times New Roman",serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.7rem;line-height:1.25;margin:0 0 .25rem;overflow-wrap:anywhere}
h2{font-size:1.15rem;margin:2.4rem 0 .5rem}
p{margin:.5rem 0}
.meta,th,td,svg text,.key,code{font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.meta{color:#59616b;font-size:.86rem}
.seed{margin:1.5rem 0;padding:1.1rem 1.25rem;border:1px solid #aeb5bd}
.seed strong{display:block;font-size:1.35rem;line-height:1.3}
.bar{display:flex;height:1.1rem;margin:.75rem 0 .4rem}
.bar span{min-width:2px}
.key{display:flex;flex-wrap:wrap;gap:.2rem 1.1rem;font-size:.82rem;color:#3d444c}
i{display:inline-block;width:.7rem;height:.7rem;margin-right:.4rem;vertical-align:-1px}
svg{display:block;width:100%;height:auto}
svg text{font-size:11px;fill:#59616b}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:.84rem}
th,td{text-align:left;padding:.4rem .7rem .4rem 0;border-bottom:1px solid #dde1e6;vertical-align:top}
th{color:#59616b;font-weight:600}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
td.s{white-space:nowrap}
li{margin:.4rem 0}
code{font-size:.8rem;overflow-wrap:anywhere;background:#eef1f4;padding:.1rem .3rem}
.text{background:#fff;border:1px solid #dde1e6;padding:1rem 1.25rem;white-space:pre-wrap;overflow-wrap:anywhere}
.text mark{color:inherit;background:none;border-bottom:3px solid}
@media print{body{background:#fff}.seed,.text{border-color:#999}h2{break-after:avoid}}
</style>
</head>
<body><main>
<h1>${esc(s.title)}</h1>
<p class="meta">Writing record, ${stamp(s.first_ts)} to ${stamp(s.last_ts)}. All times are UTC, from the writer’s computer.</p>

<section class="seed" data-seed-origin="${s.seed_origin ?? 'none'}">
<strong>${seed ? `This document started as ${seed.word} text.` : 'This document never held any text.'}</strong>
${seed ? `<p>${seed.meaning}</p>` : ''}
<p>${headline(s)}</p>
</section>

<h2>What the final text is made of</h2>
<div class="bar">${ORDER.filter((k) => s.final[k] > 0)
    .map((k) => `<span style="flex:${s.final[k]};background:${COLOUR[k]}"></span>`)
    .join('')}</div>
<p class="key">${ORDER.filter((k) => s.final[k] > 0)
    .map(
      (k) =>
        `<span><i style="background:${COLOUR[k]}"></i>${LABEL[k]}: ${num(s.final[k])} characters</span>`,
    )
    .join('')}</p>
<p>Over the whole history the writer typed ${num(s.added.typed)} characters and pasted ${num(s.added.pasted)}${typedShare > 0 ? `, so typing was ${percent(s.added.typed, typedShare)} of what the two brought in` : ''}. ${num(s.removed)} characters were removed along the way.${biggest ? ` The largest single insertion was ${num(biggest.chars)} characters on ${stamp(biggest.ts)}.` : ''}</p>

<h2>How the text grew</h2>
<p>Typing climbs in small steps. A paste is a vertical jump. Dashed lines mark breaks of more than 30 minutes.</p>
${growthChart(s)}
<p class="key">${keys.map((k) => `<span><i style="background:${COLOUR[k]}"></i>${LABEL[k]}</span>`).join('')}</p>

<h2>Timeline</h2>
<div class="scroll"><table>
<tr><th>Date</th><th>Time</th><th>Active</th><th class="n">Typed</th><th class="n">Pasted</th><th class="n">Other</th><th class="n">Removed</th></tr>
${sessions || '<tr><td colspan="7">No edits.</td></tr>'}
</table></div>

<h2>Larger insertions</h2>
${
  pastes
    ? `<div class="scroll"><table><tr><th>When</th><th>Where</th><th>Source</th><th class="n">Characters</th><th class="n">Still there</th><th>Starts with</th></tr>
${pastes}</table></div>`
    : '<p>No insertion of 40 characters or more.</p>'
}
${s.small_pastes > 0 ? `<p>${num(s.small_pastes)} shorter insertion${s.small_pastes === 1 ? ' is' : 's are'} counted above and not listed.</p>` : ''}

<h2>Gaps in the record</h2>
${
  gaps
    ? `<p>During these periods the record cannot say what happened.</p><div class="scroll"><table><tr><th>From</th><th>To</th><th>Reason</th></tr>
${gaps}</table></div>`
    : '<p>No gaps were logged. The recorder can miss a gap it did not notice.</p>'
}

<h2>What this does not prove</h2>
<ul>
<li>It does not prove who wrote the words. It records a process: keystrokes, pastes and times.</li>
<li>Typed text can be copied by hand from another screen. The record would look the same as slow writing.</li>
<li>Pasted text has no source attached. It may be the writer’s own notes, a quotation, another person’s work or model output.</li>
<li>It does not show who was at the keyboard.</li>
<li>The record was kept on a computer the writer controls, using that computer’s clock. No outside party witnessed it. Someone with time and technical skill could build a false one.</li>
<li>Passing the check below means the record has not changed since it was made. It does not mean the record is true.</li>
</ul>
<p>You are not obliged to accept this record. A short conversation with the writer about how a passage was developed will often tell you more.</p>

<h2>Check it yourself</h2>
<p>The full log is stored inside this file. Draftwake’s website has a checker that reads it in your browser without uploading it. The command line does the same with <code>draftwake verify this-file.html</code>. Both walk every entry in order, then rebuild this page from the log and compare the two.</p>
<p class="meta">${num(s.entries)} entries. Fingerprint of the last entry: <code>${head}</code></p>

${
  s.runs
    ? `<h2>Final text, marked by source</h2>
<p class="key">Unmarked text was typed. ${ORDER.filter((k) => k !== 'typed' && s.final[k] > 0)
        .map((k) => `<span><i style="background:${COLOUR[k]}"></i>${LABEL[k]}</span>`)
        .join('')}</p>
<div class="text">${s.runs
        .map((r) =>
          r.source === 'typed'
            ? esc(r.text)
            : `<mark style="border-color:${COLOUR[r.source]}">${esc(r.text)}</mark>`,
        )
        .join('')}</div>`
    : '<h2>Final text</h2><p>The writer left the text out of this export. Lengths, times and sources are complete.</p>'
}
</main>
<script type="application/json" id="draftwake-chain">
${chain}
</script>
</body></html>
`;
}

/** Self-contained HTML report. Refuses to describe a chain that does not verify. */
export function renderReport(entries: readonly Entry[], options: ReportOptions = {}): string {
  const verdict = verifyChain(entries);
  if (!verdict.ok) {
    throw new Error(
      `the record fails at entry ${verdict.divergence?.index}: ${verdict.divergence?.reason}`,
    );
  }
  const shown = options.redact ? redact(entries) : entries;
  return render(shown, options.generated_at ?? new Date().toISOString());
}

export interface FileVerdict extends Verdict {
  /**
   * For HTML reports: whether the visible page matches its own log.
   * `not-compared` means another version of the template made the page.
   */
  page: 'matches' | 'differs' | 'not-compared' | null;
}

/**
 * Verify a .jsonl chain or an exported report. For a report, the page is rebuilt from the log and
 * compared, so nobody can edit the visible numbers and leave the log alone.
 */
export function verifyFile(input: string): FileVerdict {
  const raw = input.replace(/\r\n/g, '\n');
  const verdict = verifyChain(readChainFile(raw));
  if (!raw.trimStart().startsWith('<') || !verdict.ok) return { ...verdict, page: null };
  const meta = (name: string) =>
    new RegExp(`<meta name="draftwake-${name}" content="([^"]*)">`).exec(raw)?.[1];
  if (meta('format') !== PAGE_FORMAT) return { ...verdict, page: 'not-compared' };
  const rebuilt = render(readChainFile(raw) as Entry[], meta('generated') ?? '');
  return rebuilt === raw
    ? { ...verdict, page: 'matches' }
    : { ...verdict, ok: false, page: 'differs' };
}
