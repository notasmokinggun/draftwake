import { LocalLinter } from 'harper.js';
import { binaryInlined } from 'harper.js/binaryInlined';

export interface GrammarChecker {
  /** Number of grammar problems found. Style and taste are not counted. */
  errors(text: string): Promise<number>;
}

const COUNTED = new Set([
  'Agreement',
  'BoundaryError',
  'Capitalization',
  'Grammar',
  'Punctuation',
  'Repetition',
  'Spelling',
  'Typo',
  'Usage',
]);

let linter: LocalLinter | undefined;

/** Harper, compiled to WebAssembly and bundled in the package. Runs offline. */
export const localGrammar: GrammarChecker = {
  async errors(text) {
    linter ??= new LocalLinter({ binary: binaryInlined });
    const lints = await linter.lint(text);
    return lints.filter((l) => COUNTED.has(l.lint_kind())).length;
  },
};
