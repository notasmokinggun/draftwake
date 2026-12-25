import { describe, expect, it } from 'vitest';
import { factDiff } from './facts.ts';
import { gate, MIN_COSINE } from './gate.ts';
import { analyse } from '../text/nlp.ts';
import { roles } from '../text/parse.ts';

const checks = (a: string, b: string) => factDiff(a, b).map((r) => r.check);

describe('factDiff', () => {
  const src = 'In 2019 the Leiden team tested 4,200 samples and found 12% were contaminated [3].';

  it('passes a rewording that keeps every fact', () => {
    expect(
      checks(src, 'The Leiden team tested 4200 samples in 2019, and 12 percent were contaminated [3].'),
    ).toEqual([]);
    expect(checks('We ran two trials.', 'We ran 2 trials.')).toEqual([]);
  });

  it.each([
    ['number', src, src.replace('4,200', '4,300')],
    ['number', src, src.replace('12%', '12')],
    ['name', src, src.replace('Leiden', 'Utrecht')],
    ['name', src, src.replace('the Leiden team', 'the team')],
    ['citation', src, src.replace(' [3]', '')],
    ['citation', 'It fell (Okafor, 2020).', 'It fell (Okafor & Lee, 2020).'],
    ['quote', 'She said "never again" and left.', 'She said "not again" and left.'],
    ['negation', 'The drug did help.', "The drug didn't help."],
    ['opposite', 'The board approved the plan.', 'The board rejected the plan.'],
    ['hedge', 'The drug may cause nausea.', 'The drug causes nausea.'],
    ['roles', 'The dog bit the man.', 'The man bit the dog.'],
    ['length', 'The meeting ran long because nobody had read the notes.', 'It ran long.'],
  ])('rejects a changed %s', (check, a, b) => {
    expect(checks(a, b)).toContain(check);
  });

  it('treats a passive as the same roles', () => {
    expect(roles(analyse('The man was bitten by the dog.').tokens)).toEqual([
      { agent: 'dog', verb: 'bite', patient: 'man' },
    ]);
    expect(checks('The dog bit the man.', 'The man was bitten by the dog.')).not.toContain('roles');
  });
});

describe('gate', () => {
  it('rejects what cosine alone would pass', async () => {
    const src = 'The committee approved the budget on Tuesday after a long debate.';
    const [same, flipped, unrelated] = await gate(src, [
      'After a long debate, the committee approved the budget on Tuesday.',
      'The committee rejected the budget on Tuesday after a long debate.',
      'My sister grows tomatoes in the garden behind the old school building.',
    ]);
    expect(same).toMatchObject({ passed: true });
    expect(flipped?.cosine).toBeGreaterThan(MIN_COSINE);
    expect(flipped).toMatchObject({ passed: false });
    expect(unrelated?.rejects.map((r) => r.check)).toContain('cosine');
  });
});
