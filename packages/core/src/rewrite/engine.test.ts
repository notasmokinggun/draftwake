import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildProfile } from '../voice/profile.ts';
import { K, TEMPERATURE, rewriteSpan, type RewriteModel, type RewriteRequest } from './engine.ts';

const profile = buildProfile(
  'I went out early. The road was wet and I took it slowly. We stopped for tea at the farm. She told me about the flood. I wrote it down. '.repeat(14),
);
const span = 'It is important to note that the committee approved the budget of 400 pounds on Tuesday.';
const text = `We met at noon. ${span} Then we left.`;
const start = text.indexOf(span);
const input = { text, start, end: start + span.length, profile, samples: [] };

function model(family: string, replies: string[]): RewriteModel & { calls: RewriteRequest[] } {
  const calls: RewriteRequest[] = [];
  return {
    id: `${family}:test`,
    family,
    calls,
    async generate(r) {
      calls.push(r);
      return replies;
    },
  };
}

describe('rewriteSpan', () => {
  it('generates once per model, gates, and ranks what is left', async () => {
    const a = model('qwen', [
      'On Tuesday the committee approved the budget of 400 pounds.',
      'On Tuesday the committee approved the budget of 500 pounds.',
      span,
    ]);
    const b = model('mistral', ['<think>hm</think>"The committee rejected the budget of 400 pounds on Tuesday."']);
    const r = await rewriteSpan(input, { models: [a, b] });
    expect(a.calls).toHaveLength(1);
    expect(b.calls).toHaveLength(1);
    expect((a.calls[0]?.n ?? 0) + (b.calls[0]?.n ?? 0)).toBe(K);
    expect(a.calls[0]?.temperature).toBe(TEMPERATURE);
    expect(r.best?.text).toBe('On Tuesday the committee approved the budget of 400 pounds.');
    expect(r.rejected.map((x) => x.reasons.join())).toEqual([
      expect.stringContaining('number'),
      expect.stringContaining('opposite'),
    ]);
  });

  it('returns nothing when no candidate survives, and does not try again', async () => {
    const a = model('qwen', ['Pigs fly.']);
    const b = model('llama', []);
    const r = await rewriteSpan(input, { models: [a, b] });
    expect(r.best).toBeNull();
    expect(a.calls.length + b.calls.length).toBe(2);
  });

  it('keeps going when one model is down, and says so', async () => {
    const down: RewriteModel = {
      id: 'x',
      family: 'llama',
      generate: () => Promise.reject(new Error('connection refused')),
    };
    const r = await rewriteSpan(input, {
      models: [model('qwen', ['On Tuesday the committee approved the budget of 400 pounds.']), down],
    });
    expect(r.errors).toEqual([{ model: 'x', error: 'connection refused' }]);
    expect(r.best).not.toBeNull();
  });

  it('insists on two model families', async () => {
    await expect(rewriteSpan(input, { models: [model('qwen', []), model('qwen', [])] })).rejects.toThrow(/two families/);
  });
});

describe('detectors stay out of rewriting', () => {
  it('no module the engine reaches imports an adapter or mentions a detector score', () => {
    const here = dirname(new URL(import.meta.url).pathname);
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/from '@draftwake\/(?:adapters|eval)'|DetectorAdapter|detector_score/);
      for (const m of src.matchAll(/from '(\.{1,2}\/[^']+)'/g)) visit(resolve(dirname(file), m[1] as string));
    };
    visit(join(here, 'engine.ts'));
    expect(seen.size).toBeGreaterThan(8);
    expect(readdirSync(join(here, '..', '..', '..'))).toContain('adapters');
    const pkg = readFileSync(join(here, '..', '..', 'package.json'), 'utf8');
    expect(pkg).not.toContain('@draftwake/adapters');
  });
});
