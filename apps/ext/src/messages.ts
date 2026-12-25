import type { ObservedInput, Surface } from '@draftwake/core/record';

export interface DocRef {
  doc_id: string;
  surface: Surface;
  title: string;
  /** Google Docs only: where the plain-text export lives. */
  export_url: string | null;
}

export type Message =
  /** A page with a document opened or reloaded. */
  | { type: 'open'; doc: DocRef }
  | { type: 'input'; doc: DocRef; input: ObservedInput }
  /** Read the document now. `text` is null when the background has to fetch it. */
  | { type: 'snapshot'; doc: DocRef; text: string | null; mayBePartial: boolean }
  | { type: 'unreadable'; doc: DocRef }
  | { type: 'toggle'; on: boolean }
  | { type: 'sync' };

export interface Status {
  on: boolean;
  entries: number;
  /** Set when the last attempt to read the document failed. */
  problem: string | null;
}
