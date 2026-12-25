import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { countWords, sha256Hex } from '@draftwake/core';
import { GENRES, OPEN_LICENCES, type CorpusText, type Genre, type L1 } from './schema.ts';

export const SEED = join(import.meta.dirname, '..', 'corpora', 'seed');
export const RECORDED = join(import.meta.dirname, '..', 'corpora', 'recorded-liang2023.json');

/** ChatGPT was released on this date. Later text cannot be assumed to be human. */
export const LAST_SAFE_DATE = '2022-11-30';

export class CorpusError extends Error {
  constructor(where: string, why: string) {
    super(`${where}: ${why}`);
    this.name = 'CorpusError';
  }
}

/** Check one record. Human records face the stricter rules, because FPR rests on them. */
export function parseRecord(raw: unknown, where: string): CorpusText {
  const r = (raw ?? {}) as Partial<Record<keyof CorpusText, unknown>>;
  const need = (k: keyof CorpusText): string => {
    const v = r[k];
    if (typeof v !== 'string' || v.trim() === '') throw new CorpusError(where, `"${k}" is missing`);
    return v;
  };
  const optional = (k: keyof CorpusText) => (typeof r[k] === 'string' && r[k] !== '' ? (r[k] as string) : null);

  const label = need('label');
  if (label !== 'human' && label !== 'ai') throw new CorpusError(where, `label "${label}" is not human or ai`);
  const genre = need('genre');
  if (!(GENRES as readonly string[]).includes(genre)) throw new CorpusError(where, `unknown genre "${genre}"`);

  const out: CorpusText = {
    id: need('id'),
    label,
    genre: genre as Genre,
    // Missing metadata stays missing. Nothing is inferred from the text, a name or a country.
    l1: r.l1 === 'native' || r.l1 === 'non_native' ? (r.l1 as L1) : 'UNKNOWN',
    l1_basis: optional('l1_basis'),
    licence: optional('licence') ?? 'unstated',
    source: optional('source') ?? 'unstated',
    source_url: optional('source_url') ?? '',
    written_before: optional('written_before'),
    generator: optional('generator'),
    text: need('text'),
  };

  if (out.label === 'ai' && !out.generator) throw new CorpusError(where, 'an AI text must name its "generator"');
  if (out.label === 'human') {
    if (out.generator) throw new CorpusError(where, 'a text with a "generator" cannot be labelled human');
    if (!(OPEN_LICENCES as readonly string[]).includes(out.licence)) {
      throw new CorpusError(where, `licence "${out.licence}" is not on the open list (${OPEN_LICENCES.join(', ')})`);
    }
    if (out.written_before && out.written_before.slice(0, 10) > LAST_SAFE_DATE) {
      throw new CorpusError(where, `dated ${out.written_before}, after ${LAST_SAFE_DATE}, so it cannot count as human`);
    }
  }
  return out;
}

/** Load every .jsonl file in the given folders or files. */
export function loadCorpora(paths: readonly string[]): CorpusText[] {
  const files = paths.flatMap((p) =>
    statSync(p).isDirectory()
      ? readdirSync(p)
          .filter((f) => f.endsWith('.jsonl'))
          .sort()
          .map((f) => join(p, f))
      : [p],
  );
  if (files.length === 0) throw new CorpusError(paths.join(', '), 'no .jsonl files found');
  const texts = files.flatMap((f) =>
    readFileSync(f, 'utf8')
      .split('\n')
      .flatMap((line, i) => {
        if (line.trim() === '') return [];
        let raw: unknown;
        try {
          raw = JSON.parse(line);
        } catch {
          throw new CorpusError(`${f}:${i + 1}`, 'not valid JSON');
        }
        return [parseRecord(raw, `${f}:${i + 1}`)];
      }),
  );
  const ai = new Set(texts.filter((t) => t.label === 'ai').map((t) => sha256Hex(t.text.trim())));
  const leaked = texts.find((t) => t.label === 'human' && ai.has(sha256Hex(t.text.trim())));
  if (leaked) throw new CorpusError(leaked.id, 'the same text is also labelled ai');
  const ids = new Set<string>();
  for (const t of texts) {
    if (ids.has(t.id)) throw new CorpusError(t.id, 'this id appears twice');
    ids.add(t.id);
  }
  return texts;
}

export interface CorpusSummary {
  human: number;
  ai: number;
  words: number;
  undated_human: number;
}

export const describeCorpora = (texts: readonly CorpusText[]): CorpusSummary => ({
  human: texts.filter((t) => t.label === 'human').length,
  ai: texts.filter((t) => t.label === 'ai').length,
  words: texts.reduce((n, t) => n + countWords(t.text), 0),
  undated_human: texts.filter((t) => t.label === 'human' && t.written_before === null).length,
});

/** Same order every run, unrelated to file order. */
export const shuffled = <T extends { id: string }>(xs: readonly T[], salt = ''): T[] =>
  [...xs]
    .map((x) => [sha256Hex(salt + x.id), x] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([, x]) => x);
