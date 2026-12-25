import type { Entry, Source } from './types.ts';

/** Shorter strings turn up in any document by chance. */
const MIN = 20;
const TAG: Record<Source, string> = { typed: 't', pasted: 'p', imported: 'i', rewritten: 'r' };
const UNTAG: Record<string, Source> = { t: 'typed', p: 'pasted', i: 'imported', r: 'rewritten' };

/**
 * Text that comes back after a cut, a move or an undo keeps the source it had the first time.
 * Moving your own typed paragraph does not turn it into a paste, and undoing the deletion of a
 * paste does not turn it into typing. Returns null when the text is new to this document.
 */
export function originOf(entries: readonly Entry[], ins: string): { text: string; source: Source }[] | null {
  if (ins.trim().length < MIN) return null;
  let text = '';
  let tags = '';
  const gone: { text: string; tags: string }[] = [];
  for (const e of entries) {
    if (e.kind !== 'revision' || e.text === undefined) continue;
    const { at, del, ins_len } = e.op;
    if (del >= MIN) gone.push({ text: text.slice(at, at + del), tags: tags.slice(at, at + del) });
    text = text.slice(0, at) + e.text + text.slice(at + del);
    tags = tags.slice(0, at) + TAG[e.source].repeat(ins_len) + tags.slice(at + del);
  }
  const needle = ins.trim();
  const lead = ins.indexOf(needle);
  for (const place of [{ text, tags }, ...gone.reverse()]) {
    const i = place.text.indexOf(needle);
    if (i < 0) continue;
    const found = place.tags.slice(i, i + needle.length);
    // Surrounding whitespace takes the source of the text next to it.
    const all = (found[0] as string).repeat(lead) + found + (found[found.length - 1] as string).repeat(ins.length - lead - needle.length);
    const out: { text: string; source: Source }[] = [];
    for (let a = 0; a < all.length; ) {
      let b = a;
      while (b < all.length && all[b] === all[a]) b++;
      out.push({ text: ins.slice(a, b), source: UNTAG[all[a] as string] as Source });
      a = b;
    }
    return out;
  }
  return null;
}
