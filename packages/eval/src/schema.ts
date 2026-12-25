export const GENRES = ['essay', 'academic', 'web', 'email', 'fiction'] as const;
export type Genre = (typeof GENRES)[number];
export type L1 = 'native' | 'non_native' | 'UNKNOWN';

export interface CorpusText {
  id: string;
  label: 'human' | 'ai';
  genre: Genre;
  /** UNKNOWN unless the source states it. */
  l1: L1;
  /** Where the L1 label comes from, when there is one. */
  l1_basis: string | null;
  licence: string;
  source: string;
  source_url: string;
  /** Date by which the text existed, or null when the source gives none. */
  written_before: string | null;
  /** AI texts only: the model that wrote it. */
  generator: string | null;
  text: string;
}

/** Licences that allow redistribution of the text. */
export const OPEN_LICENCES = [
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
  'CC-BY-SA-4.0',
  'MIT',
  'public-domain-US',
] as const;
