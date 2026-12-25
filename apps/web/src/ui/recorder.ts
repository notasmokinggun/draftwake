import { singleHunk } from '@draftwake/core/record';
import { ApiError, call, type Doc } from './api.ts';

interface Edit {
  at: number;
  del: number;
  ins: string;
  source: 'typed' | 'pasted' | 'rewritten';
  restored?: boolean;
}

const IDLE = 1200;

/** Turns textarea input into log entries and sends them to the local app in order. */
export class Recorder {
  readonly #box: HTMLTextAreaElement;
  readonly #id: string;
  readonly #onSaved: (doc: Doc) => void;
  readonly #onStatus: (status: string, stuck: boolean) => void;
  #head: string;
  /** Text as of the last edit placed in the queue. */
  #queued: string;
  #queue: Edit[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #sending = false;
  #stuck = false;

  constructor(
    box: HTMLTextAreaElement,
    doc: Doc,
    id: string,
    onSaved: (doc: Doc) => void,
    onStatus: (status: string, stuck: boolean) => void,
  ) {
    this.#box = box;
    this.#id = id;
    this.#head = doc.head;
    this.#queued = doc.text;
    this.#onSaved = onSaved;
    this.#onStatus = onStatus;
    let kind = '';
    let before = doc.text;
    box.addEventListener('beforeinput', (e) => {
      kind = e.inputType;
      before = box.value;
      // Typing up to here must be logged as typing before a paste lands on top of it.
      if (/^(?:insertFrom|history|deleteBy)/.test(kind)) this.#take(before, 'typed');
    });
    box.addEventListener('input', () => {
      if (/^insertFrom(?:Paste|Drop|Yank)/.test(kind)) this.#take(box.value, 'pasted');
      else if (/^history/.test(kind)) this.#take(box.value, 'typed', true);
      else if (/^deleteBy/.test(kind)) this.#take(box.value, 'typed');
      kind = '';
      this.#onStatus('Saving', false);
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.flush(), IDLE);
    });
  }

  #take(now: string, source: Edit['source'], restored = false) {
    const h = singleHunk(this.#queued, now);
    if (!h) return;
    this.#queue.push({ ...h, source, ...(restored ? { restored } : {}) });
    this.#queued = now;
  }

  /** Replace a range with a suggestion the writer accepted. */
  accept(start: number, end: number, text: string) {
    this.#take(this.#box.value, 'typed');
    this.#box.value = this.#box.value.slice(0, start) + text + this.#box.value.slice(end);
    this.#queue.push({ at: start, del: end - start, ins: text, source: 'rewritten' });
    this.#queued = this.#box.value;
    this.#box.setSelectionRange(start + text.length, start + text.length);
    void this.#send();
  }

  flush() {
    clearTimeout(this.#timer);
    this.#take(this.#box.value, 'typed');
    void this.#send();
  }

  async #send(): Promise<void> {
    if (this.#sending || this.#stuck || this.#queue.length === 0) return;
    this.#sending = true;
    const edits = this.#queue.splice(0);
    try {
      const doc = await call<Doc>(`docs/${this.#id}/edits`, { after: this.#head, edits }, JSON.stringify(edits).length < 50_000);
      this.#head = doc.head;
      this.#onSaved(doc);
      if (this.#queue.length === 0) this.#onStatus('Saved', false);
    } catch (e) {
      this.#queue.unshift(...edits);
      if (e instanceof ApiError && e.status !== 0) {
        this.#stuck = true;
        this.#onStatus(`Not recording: ${e.message}. Copy your latest changes, then reload.`, true);
      } else {
        this.#onStatus('Not saved yet. The app is not answering. Trying again.', true);
        setTimeout(() => void this.#send(), 3000);
        this.#sending = false;
        return;
      }
    }
    this.#sending = false;
    if (this.#queue.length) void this.#send();
  }

  get dirty(): boolean {
    return this.#queue.length > 0 || this.#sending || this.#box.value !== this.#queued;
  }
}
