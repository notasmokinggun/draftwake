import { Chain } from './chain.ts';

/** Fixed clock for tests: `at(5)` is five seconds after the start. */
export const at = (seconds: number) =>
  new Date(Date.UTC(2026, 0, 5, 9, 0, 0) + seconds * 1000).toISOString();

/** Type `text` into the chain in small steps, as a person would. */
export function typeInto(chain: Chain, text: string, startSecond: number): number {
  let t = startSecond;
  for (const word of text.match(/\S+\s*/g) ?? []) {
    chain.revise({ at: chain.text.length, del: 0, ins: word, source: 'typed' }, at(t));
    t += 1;
  }
  return t;
}

export function sampleChain(): Chain {
  const chain = Chain.create({ doc_id: 'doc-1', title: 'Field notes', surface: 'web', ts: at(0) });
  const t = typeInto(chain, 'The river was high on the first morning. We measured it twice.\n', 1);
  chain.revise(
    { at: chain.text.length, del: 0, ins: 'Gauge reading 2.4 m, naïve estimate 2.1 m 🌊.', source: 'pasted' },
    at(t),
  );
  chain.gap({ reason: 'capture_off', from_ts: at(t), to_ts: at(t + 60) }, at(t + 60));
  chain.revise({ at: 4, del: 5, ins: 'stream', source: 'typed' }, at(t + 70));
  return chain;
}

