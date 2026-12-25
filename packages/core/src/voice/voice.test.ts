import { describe, expect, it } from 'vitest';
import { flagGeneric } from './flags.ts';
import { buildProfile, matchVoice } from './profile.ts';

const SHORT = 'I went out. It was cold. We didn’t stay long. She laughed at me. I didn’t mind. The bus came late, as usual. We got on. Nobody spoke. '.repeat(12);
const LONG =
  'The administration of the northern provinces, which had hitherto depended upon the irregular attendance of commissioners appointed from the capital, was in that decade placed upon a permanent footing; and the consequences of this alteration, although scarcely remarked at the time, were considerable. '.repeat(9);

describe('voice', () => {
  it('scores a writer’s own text above somebody else’s', () => {
    const p = buildProfile(SHORT);
    const own = matchVoice('We went home. It was dark. I didn’t say much. She slept.', p);
    const other = matchVoice(LONG.slice(0, 600), p);
    expect(own.score).toBeGreaterThan(other.score + 0.2);
    expect(other.furthest.length).toBeGreaterThan(0);
  });
  it('measures rhythm and vocabulary band', () => {
    const a = buildProfile(SHORT);
    const b = buildProfile(LONG);
    expect(a.sentence_quantiles[2]).toBeLessThan(6);
    expect(b.sentence_quantiles[2]).toBeGreaterThan(35);
    expect(b.vocabulary_band[2]).toBeGreaterThan(a.vocabulary_band[2]);
  });
  it('asks for more text instead of guessing', () => {
    expect(() => buildProfile('Too short.')).toThrow(/at least 300 words/);
  });
});

describe('flagGeneric', () => {
  it('highlights the exact span and gives one line of reason', () => {
    const text = 'We tested it. It is important to note that the pump plays a crucial role in cooling.';
    const flags = flagGeneric(text);
    expect(flags.map((f) => f.rule)).toEqual(['throat-clearing', 'wordy']);
    for (const f of flags) {
      expect(text.slice(f.start, f.end)).toBe(f.text);
      expect(f.reason).not.toContain('\n');
      expect(f.reason).not.toMatch(/\bAI\b|detector|human/i);
    }
  });
  it('leaves plain writing alone', () => {
    expect(flagGeneric('We drove to the coast on Friday, ate chips, and slept in the van. It rained.')).toEqual([]);
  });
  it('notices a run of even sentences', () => {
    const even = 'The first team walked slowly along the northern road. '.repeat(6).trim();
    expect(flagGeneric(even).map((f) => f.rule)).toContain('even-rhythm');
  });
});
