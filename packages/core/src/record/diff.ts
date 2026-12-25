export interface Hunk {
  at: number;
  del: number;
  ins: string;
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** Smallest single replacement that turns `a` into `b`. Never splits a surrogate pair. */
export function singleHunk(a: string, b: string): Hunk | null {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let start = 0;
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  if (start > 0 && isHigh(a.charCodeAt(start - 1))) start--;
  let end = 0;
  while (
    end < max - start &&
    a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)
  ) {
    end++;
  }
  if (end > 0 && isLow(a.charCodeAt(a.length - end))) end--;
  return { at: start, del: a.length - end - start, ins: b.slice(start, b.length - end) };
}

/**
 * Replacements that turn `a` into `b`, ordered last to first so offsets stay valid while applying.
 * Paragraphs are aligned first, so edits in two places do not merge into one large replacement.
 */
export function hunks(a: string, b: string): Hunk[] {
  const whole = singleHunk(a, b);
  if (!whole) return [];
  const midA = a.slice(whole.at, whole.at + whole.del);
  const A = midA.split(/(?<=\n)/);
  const B = whole.ins.split(/(?<=\n)/);
  // DECISION: above this size alignment costs more than it tells us, so keep the single hunk.
  if (A.length < 2 || B.length < 2 || A.length * B.length > 4_000_000) return [whole];

  const width = B.length + 1;
  const lcs = new Uint32Array((A.length + 1) * width);
  for (let i = A.length - 1; i >= 0; i--) {
    for (let j = B.length - 1; j >= 0; j--) {
      lcs[i * width + j] =
        A[i] === B[j]
          ? (lcs[(i + 1) * width + j + 1] as number) + 1
          : Math.max(lcs[(i + 1) * width + j] as number, lcs[i * width + j + 1] as number);
    }
  }

  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  let pos = whole.at;
  let removed = '';
  let added = '';
  let runStart = pos;
  const flush = () => {
    const h = singleHunk(removed, added);
    if (h) out.push({ at: runStart + h.at, del: h.del, ins: h.ins });
    removed = '';
    added = '';
  };
  while (i < A.length || j < B.length) {
    if (i < A.length && j < B.length && A[i] === B[j]) {
      flush();
      pos += (A[i] as string).length;
      runStart = pos;
      i++;
      j++;
    } else if (
      j >= B.length ||
      (i < A.length &&
        (lcs[(i + 1) * width + j] as number) >= (lcs[i * width + j + 1] as number))
    ) {
      removed += A[i] as string;
      pos += (A[i] as string).length;
      i++;
    } else {
      added += B[j] as string;
      j++;
    }
  }
  flush();
  return out.reverse();
}
