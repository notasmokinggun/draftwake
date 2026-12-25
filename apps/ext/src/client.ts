import { mergeInput, noInput, type ObservedInput } from '@draftwake/core/record';
import type { DocRef, Message, Status } from './messages.ts';

export interface EditorPage {
  /** null while the page is still loading, or when it holds no document. */
  ref(): DocRef | null;
  /** Documents that receive the writer's key presses. */
  inputDocuments(): Document[];
  /** Text on the page, null when the background fetches it, undefined when it was not found. */
  read(): string | null | undefined;
  mayBePartial: boolean;
}

const BATCH = 400;
const AFTER_INPUT = 3000;
const LONGEST_WAIT = 10_000;
const SETTLED = 14_000;
const IDLE_CHECK = 120_000;

/** Runs in the editor page. Watches input, asks for snapshots and shows the recording label. */
export function startCapture(page: EditorPage): void {
  let current: DocRef | null = null;
  let batch: ObservedInput = noInput();
  let batchTimer: ReturnType<typeof setTimeout> | undefined;
  let soon: ReturnType<typeof setTimeout> | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let waitingSince = 0;
  let unreadable = false;
  const hooked = new WeakSet<Document>();
  const label = makeLabel((on) => void tell({ type: 'toggle', on }));

  async function tell(m: Message): Promise<void> {
    try {
      const status = (await chrome.runtime.sendMessage(m)) as Status | null;
      if (status) label.show(status.on, status.problem);
    } catch {
      // The extension was updated or removed under this page. Nothing is being recorded.
      label.show(false, 'Recording stopped. Reload the page to start it again.');
    }
  }

  function flush(): void {
    clearTimeout(batchTimer);
    batchTimer = undefined;
    if (!current || (batch.typed === 0 && batch.deletes === 0 && batch.pastes.length === 0)) return;
    const input = batch;
    batch = noInput();
    void tell({ type: 'input', doc: current, input });
  }

  function snapshot(): void {
    clearTimeout(soon);
    soon = undefined;
    if (!current) return;
    flush();
    const text = page.read();
    if (text === undefined) {
      if (!unreadable) void tell({ type: 'unreadable', doc: current });
      unreadable = true;
      return;
    }
    unreadable = false;
    void tell({ type: 'snapshot', doc: current, text, mayBePartial: page.mayBePartial });
  }

  function saw(input: Partial<ObservedInput>): void {
    batch = mergeInput(batch, { ...noInput(), ...input });
    batchTimer ??= setTimeout(flush, BATCH);
    const now = Date.now();
    if (soon === undefined) waitingSince = now;
    clearTimeout(soon);
    soon = setTimeout(snapshot, Math.max(0, Math.min(AFTER_INPUT, waitingSince + LONGEST_WAIT - now)));
    clearTimeout(settle);
    settle = setTimeout(snapshot, SETTLED);
  }

  function hook(doc: Document): void {
    if (hooked.has(doc)) return;
    hooked.add(doc);
    // Capture phase, because editors stop these events from bubbling. Script-made events are ignored.
    const on = <E extends Event>(type: string, fn: (e: E) => void) =>
      doc.addEventListener(type, (e) => { if (e.isTrusted) fn(e as E); }, true);
    on<KeyboardEvent>('keydown', (e) => {
      const command = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (command && /^[xzy]$/i.test(e.key)) saw({ deletes: 1 });
      else if (command || e.isComposing) return;
      else if (e.key === 'Backspace' || e.key === 'Delete') saw({ deletes: 1 });
      else if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Tab') saw({ typed: 1 });
    });
    on<CompositionEvent>('compositionend', (e) => saw({ typed: e.data.length }));
    on<ClipboardEvent>('paste', (e) => saw({ pastes: [e.clipboardData?.getData('text/plain') ?? ''] }));
    on<DragEvent>('drop', (e) => saw({ pastes: [e.dataTransfer?.getData('text/plain') ?? ''], deletes: 1 }));
  }

  function look(): void {
    for (const d of page.inputDocuments()) hook(d);
    const ref = page.ref();
    if (!ref || ref.doc_id === current?.doc_id) {
      if (ref && current) current = ref;
      return;
    }
    flush();
    current = ref;
    void tell({ type: 'open', doc: ref }).then(snapshot);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.on || !current) return;
    void tell({ type: 'open', doc: current }).then(() => {
      if (changes.on?.newValue === true) snapshot();
    });
  });
  addEventListener('pagehide', () => {
    if (batch.typed || batch.deletes || batch.pastes.length || soon !== undefined) snapshot();
  });
  look();
  setInterval(look, 1000);
  setInterval(() => { if (!document.hidden) snapshot(); }, IDLE_CHECK);
}

/** Always on screen, so nobody is recorded without knowing it. */
function makeLabel(toggle: (on: boolean) => void) {
  const host = document.createElement('div');
  host.id = 'draftwake-label';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    button{position:fixed;left:12px;bottom:12px;z-index:2147483647;display:flex;gap:7px;align-items:center;
      font:12px/1 system-ui,sans-serif;padding:7px 10px;border-radius:4px;border:1px solid #b9c1c9;background:#fff;color:#1b2126;cursor:pointer}
    i{width:9px;height:9px;border-radius:50%;background:#8b939c}
    button[aria-pressed=true] i{background:#c5281c}
    button:focus-visible{outline:2px solid #1f5f8b;outline-offset:2px}
  </style><button type="button" aria-pressed="false" hidden><i></i><span></span></button>`;
  const button = root.querySelector('button') as HTMLButtonElement;
  const text = root.querySelector('span') as HTMLSpanElement;
  button.addEventListener('click', (e) => {
    if (e.isTrusted) toggle(button.getAttribute('aria-pressed') !== 'true');
  });
  document.documentElement.append(host);
  return {
    show(on: boolean, problem: string | null) {
      button.hidden = false;
      button.setAttribute('aria-pressed', String(on));
      text.textContent = problem ?? (on ? 'Draftwake is recording' : 'Draftwake is off');
      button.title = on ? 'Click to stop recording. The record will show a gap.' : 'Click to start recording.';
    },
  };
}
