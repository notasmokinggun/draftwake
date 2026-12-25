import { WORDNET } from './wordnet-antonyms.ts';

/**
 * Pairs whose swap reverses a claim. Embedding similarity scores these near 1.
 * This short list adds everyday pairs that WordNet leaves out.
 */
const PAIRS = `
accept reject|approve reject|allow forbid|allow prevent|permit prohibit|increase decrease
increase reduce|rise fall|gain lose|win lose|succeed fail|success failure|pass fail|include exclude
support oppose|agree disagree|confirm deny|prove disprove|improve worsen|strengthen weaken
expand shrink|grow shrink|start stop|begin end|open close|buy sell|arrive leave|enter exit
import export|give take|send receive|push pull|remember forget|love hate|like dislike
trust distrust|encourage discourage|enable disable|appear disappear|connect disconnect|lead follow
attack defend|borrow lend|create destroy|build demolish|accelerate slow|raise lower
high low|higher lower|large small|big small|long short|strong weak|fast slow|early late|earlier later
before after|above below|more less|more few|most least|many few|always never|often rarely
frequently seldom|all none|good bad|better worse|best worst|positive negative|true false|right wrong
correct incorrect|safe dangerous|safe unsafe|easy difficult|easy hard|simple complex|cheap expensive
rich poor|hot cold|warm cool|wet dry|light dark|light heavy|old new|old young|ancient modern
public private|internal external|domestic foreign|majority minority|maximum minimum|benefit harm
advantage disadvantage|profit loss|asset liability|cause prevent|significant insignificant
possible impossible|likely unlikely|common rare|same different|similar different|full empty
present absent|legal illegal|healthy sick|alive dead|innocent guilty|optimistic pessimistic
efficient inefficient|effective ineffective|sufficient insufficient|necessary unnecessary
reliable unreliable|stable unstable|equal unequal|visible invisible|voluntary compulsory
male female|man woman|father mother|son daughter|brother sister|north south|east west|left right
top bottom|front back|inside outside|day night|morning evening|summer winter|over under|up down
`;

const MAP = new Map<string, string[]>();
for (const pair of PAIRS.trim().split(/[|\n]/)) {
  const [a, b] = pair.trim().split(' ') as [string, string];
  MAP.set(a, [...(MAP.get(a) ?? []), b]);
  MAP.set(b, [...(MAP.get(b) ?? []), a]);
}
for (const group of WORDNET.trim().split(/[|\n]/)) {
  const [word, ...opposites] = group.split(' ') as [string, ...string[]];
  MAP.set(word, [...new Set([...(MAP.get(word) ?? []), ...opposites])]);
}

export const antonymOf = (lemma: string): string[] => MAP.get(lemma) ?? [];
