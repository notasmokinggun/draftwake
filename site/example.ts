import { Chain, type Source } from '../packages/core/src/record/index.ts';

/**
 * The record shown until the visitor writes something: a short essay with typing, a paste, a break
 * and a cut. Built with the same code as a real one.
 */
export function exampleChain(): Chain {
  let t = Date.UTC(2026, 0, 5, 9, 0, 0);
  const now = () => new Date(t).toISOString();
  const c = Chain.create({ doc_id: 'example', title: 'Example: tide gauges', surface: 'web', ts: now() });
  const put = (ins: string, source: Source, del = 0) => c.revise({ at: c.text.length - del, del, ins, source }, now());
  const type = (text: string) => {
    for (const w of text.match(/\S+\s*/g) ?? []) {
      t += 900 + ((w.length * 977) % 2600);
      put(w, 'typed');
    }
  };
  type('Tide gauges are simple machines. A float sits in a pipe, a pen moves with it, and a drum of paper turns once a day. ');
  type('The first one I saw was bolted to the harbour wall and nobody could tell me who read it any more, which bothered me. ');
  t += 6000;
  put('', 'typed', 48);
  type('and still in use. ');
  t += 9000;
  put('Mean sea level is worked out by averaging hourly readings over a long period, often nineteen years. ', 'pasted');
  t += 12_000;
  type('That is a long time to wait for one number. ');
  t += 3 * 3600_000;
  type('It also means that one bad winter hardly shows, which is the part I want to write about. A gauge does not notice a storm the way a town does.');
  return c;
}
