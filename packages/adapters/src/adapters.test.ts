import { afterEach, describe, expect, it } from 'vitest';
import type { RewriteRequest } from '@draftwake/core';
import { MockAdapter } from './detectors/mock.ts';
import { panel, selectDetectors } from './detectors/panel.ts';
import { recordedDetectors } from './detectors/recorded.ts';
import { vendorDetector } from './detectors/vendor.ts';
import { availableModels, buildPrompt, familyOf, ollamaModel } from './models/ollama.ts';
import { stubServer } from './testing.ts';

let close: (() => Promise<unknown>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});
const stub = async (answer: Parameters<typeof stubServer>[0]) => {
  const s = await stubServer(answer);
  close = s.close;
  return s;
};

describe('vendor adapters', () => {
  it.each([
    ['gptzero', { version: 'v', documents: [{ class_probabilities: { ai: 0.7, human: 0.2, mixed: 0.1 } }] }, 'document', 'x-api-key', 'KEY'],
    ['originality', { results: { ai: { model: 'model-5.0', ai_assisted_percent: 70 } } }, 'content', 'x-oai-api-key', 'KEY'],
    ['sapling', { score: 0.7 }, 'text', 'authorization', 'Bearer KEY'],
  ])('%s sends the documented request and reads the score', async (id, reply, field, header, value) => {
    const s = await stub(() => [200, reply]);
    const out = await vendorDetector(id, { key: 'KEY', origin: s.origin }).score('Some text.');
    expect(out?.score).toBeCloseTo(0.7);
    expect(s.calls[0]?.body[field]).toBe('Some text.');
    expect(s.calls[0]?.headers[header]).toBe(value);
  });

  it('never labels a score LIVE unless the vendor’s own host answered', async () => {
    const s = await stub(() => [200, { score: 0.1 }]);
    const out = await vendorDetector('sapling', { key: 'k', origin: s.origin }).score('x');
    expect(out?.status).toBe('UNVERIFIED');
  });

  it('retries when told to slow down and gives up on a bad key', async () => {
    const s = await stub((_, n) => (n === 1 ? [429, {}] : [200, { score: 0.2 }]));
    const d = vendorDetector('sapling', { key: 'k', origin: s.origin });
    expect((await d.score('x'))?.score).toBe(0.2);
    expect(s.calls).toHaveLength(2);
    await s.close();
    const bad = await stub(() => [401, { msg: 'no' }]);
    await expect(vendorDetector('sapling', { key: 'k', origin: bad.origin }).score('x')).rejects.toThrow(/401/);
    expect(bad.calls).toHaveLength(1);
  });

  it('fails loudly when the answer changes shape', async () => {
    const s = await stub(() => [200, { probability: 0.4 }]);
    await expect(vendorDetector('sapling', { key: 'k', origin: s.origin }).score('x')).rejects.toThrow(/shape/);
  });
});

describe('panel', () => {
  it('gives every detector a status and never swaps in a mock', () => {
    for (const d of panel({})) expect(['LIVE', 'MOCK', 'UNVERIFIED']).toContain(d.status);
    expect(() => selectDetectors(['turnitin'], {})).toThrow(/not available/);
    expect(() => selectDetectors(['gptzero'], {})).toThrow(/GPTZERO_API_KEY/);
    expect(selectDetectors(['gptzero'], { GPTZERO_API_KEY: 'k' })).toHaveLength(1);
  });

  it('labels synthetic scores', async () => {
    const m = new MockAdapter('turnitin');
    const a = await m.score('x');
    expect(a).toMatchObject({ detector: 'mock:turnitin', status: 'MOCK' });
    expect((await m.score('x')).score).toBe(a.score);
  });

  it('replays recorded scores as UNVERIFIED with their own date', async () => {
    const [d] = recordedDetectors({
      source: 's', source_url: 'u', licence: 'MIT', accessed: '2023-03-15',
      scores: { X: { '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881': 0.9 } },
    });
    expect(await d?.score('x')).toMatchObject({ score: 0.9, status: 'UNVERIFIED', measured_at: '2023-03-15T00:00:00.000Z' });
    expect(await d?.score('other')).toBeNull();
  });
});

describe('local models', () => {
  const request: RewriteRequest = { span: 'Edit me.', before: 'Before.', after: '', samples: ['Mine.'], sentence_length: 14, temperature: 0.95, n: 2 };

  it('speaks to Ollama with a new seed per candidate', async () => {
    const s = await stub((c) => [200, c.path === '/api/tags' ? { models: [{ name: 'qwen2.5:7b' }] } : { message: { content: 'Edited.' } }]);
    expect(await ollamaModel('qwen2.5:7b', s.origin).generate(request)).toEqual(['Edited.', 'Edited.']);
    const [a, b] = s.calls.map((c) => c.body.options as { seed: number; temperature: number });
    expect(a?.temperature).toBe(0.95);
    expect(a?.seed).not.toBe(b?.seed);
    expect((await availableModels({ OLLAMA_HOST: s.origin })).map((m) => m.id)).toEqual(['ollama:qwen2.5:7b']);
  });

  it('reports no models when no server is running', async () => {
    expect(await availableModels({ OLLAMA_HOST: 'http://127.0.0.1:9' })).toEqual([]);
  });

  it('refuses models that are not open-weight, and keeps detectors out of the prompt', () => {
    expect(familyOf('mistral-nemo:12b')).toBe('mistral');
    expect(() => familyOf('gpt-4o')).toThrow(/open-weight/);
    const p = buildPrompt(request);
    expect(p.system + p.user).not.toMatch(/detect|\bAI\b|human/i);
  });
});
