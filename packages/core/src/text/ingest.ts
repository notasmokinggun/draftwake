import mammoth from 'mammoth';
import { normaliseText } from '../record/hash.ts';

export type DocFormat = 'text' | 'md' | 'docx';

export function formatOf(filename: string): DocFormat {
  if (/\.docx$/i.test(filename)) return 'docx';
  if (/\.(?:md|markdown)$/i.test(filename)) return 'md';
  if (/\.(?:txt|text)$/i.test(filename)) return 'text';
  throw new Error(`cannot read ${filename}: use .docx, .md or .txt`);
}

/** Markdown keeps its markup, because the writer edits the same file afterwards. */
export async function ingest(data: Uint8Array, format: DocFormat): Promise<string> {
  if (format !== 'docx') return normaliseText(new TextDecoder('utf-8').decode(data));
  const { value } = await mammoth.extractRawText({ buffer: Buffer.from(data) });
  // mammoth ends every Word paragraph with a blank line.
  return normaliseText(value).replace(/\n\n/g, '\n').replace(/\n+$/, '\n');
}
