/**
 * Rebuild packages/eval/corpora/seed from the upstream repositories.
 *
 *   node scripts/vendor-corpora.ts <folder with the clones>
 *
 * Upstream commits are pinned below. The script stops if a clone is at another commit.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256Hex } from '../packages/core/src/record/hash.ts';
import { countWords } from '../packages/core/src/text/nlp.ts';
import type { CorpusText } from '../packages/eval/src/schema.ts';

const from = process.argv[2];
if (!from) throw new Error('usage: node scripts/vendor-corpora.ts <folder with the clones>');
const out = join(import.meta.dirname, '..', 'packages', 'eval', 'corpora', 'seed');
mkdirSync(out, { recursive: true });

const PINNED: Record<string, [owner: string, commit: string]> = {
  'ChatGPT-Detector-Bias': ['Weixin-Liang', '1d05ed8242d4694a0ed7b73a79c52be8864470f9'],
  'UD_English-EWT': ['UniversalDependencies', '491be069d36e378f67c29f183699eea88308ea42'],
  '18f.gsa.gov': ['18F', '292605ab095af8e70e2087aca63c2319ce892a4c'],
  'elife-article-xml': ['elifesciences', '3047fb5c159447c04242a5675d74024d6fa4678a'],
  'o-henry_short-fiction': ['standardebooks', 'b95b7a591df2799b11d8d4c60891486ad499ef1d'],
  'anton-chekhov_short-fiction_constance-garnett': ['standardebooks', '6b88dc9de90333dba9f0d9d841c2b0b30dcbc092'],
};
for (const [dir, [, commit]] of Object.entries(PINNED)) {
  const at = execFileSync('git', ['-C', join(from, dir), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (at !== commit) throw new Error(`${dir} is at ${at}, expected ${commit}`);
}
const url = (dir: string, path = '') =>
  `https://github.com/${PINNED[dir]?.[0]}/${dir}/blob/${PINNED[dir]?.[1]}/${path}`;
const read = (...p: string[]) => readFileSync(join(from, ...p), 'utf8');
const write = (name: string, rows: CorpusText[]) => {
  writeFileSync(join(out, `${name}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  console.log(`${name}: ${rows.length} texts, ${rows.reduce((n, r) => n + countWords(r.text), 0)} words`);
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (xml: string) =>
  xml
    .replace(/<[^>]+>/g, '')
    .replace(/&(\w+);/g, (m, e: string) => ENTITIES[e] ?? m)
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/\u2060|\u00ad/g, '')
    .replace(/[ \t\u00a0\n]+/g, ' ')
    .trim();

/** Whole paragraphs up to about `max` words. */
function excerpt(paragraphs: string[], max: number): string {
  const kept: string[] = [];
  let n = 0;
  for (const p of paragraphs) {
    const w = countWords(p);
    if (n > 0 && n + w > max) break;
    kept.push(p);
    n += w;
    if (n >= max) break;
  }
  return kept.join('\n');
}

// Liang et al. 2023. Mixed human and AI texts (the "polished" and "simplified" sets) are left out:
// they belong in neither error rate. The 70 college essays are left out too: they came from
// commercial advice sites, carry no date, and the study does not document permission to share them.
const STUDY = 'ChatGPT-Detector-Bias';
const SETS = [
  { dir: 'Human_Data/TOEFL_real_91', key: 'toefl', genre: 'essay', l1: 'non_native', basis: 'study labels the whole set as non-native writers', before: '2020-12-31', gen: null },
  { dir: 'Human_Data/HewlettStudentEssay_real_88', key: 'us-grade8', genre: 'essay', l1: 'native', basis: 'study uses the whole set as its native comparison; no per-writer data', before: '2012-12-31', gen: null },
  { dir: 'Human_Data/CS224N_real_145', key: 'cs224n', genre: 'academic', l1: 'UNKNOWN', basis: null, before: '2021-03-31', gen: null },
  { dir: 'GPT_Data/CollegeEssay_gpt3_31', key: 'gpt-college', genre: 'essay', l1: 'UNKNOWN', basis: null, before: null, gen: 'ChatGPT-3.5' },
  { dir: 'GPT_Data/CollegeEssay_gpt3PromptEng_31', key: 'gpt-college-edited', genre: 'essay', l1: 'UNKNOWN', basis: null, before: null, gen: 'ChatGPT-3.5, second prompt' },
  { dir: 'GPT_Data/CS224N_gpt3_145', key: 'gpt-abstract', genre: 'academic', l1: 'UNKNOWN', basis: null, before: null, gen: 'ChatGPT-3.5' },
  { dir: 'GPT_Data/CS224N_gpt3PromptEng_145', key: 'gpt-abstract-edited', genre: 'academic', l1: 'UNKNOWN', basis: null, before: null, gen: 'ChatGPT-3.5, second prompt' },
] as const;

const recorded: Record<string, Record<string, number>> = {};
const study: CorpusText[] = [];
for (const s of SETS) {
  const base = `Data_and_Results/${s.dir}`;
  const docs = JSON.parse(read(STUDY, base, 'data.json')) as { document: string }[];
  docs.forEach((d, i) =>
    study.push({
      id: `liang2023/${s.key}/${i + 1}`,
      label: s.gen ? 'ai' : 'human',
      genre: s.genre,
      l1: s.l1,
      l1_basis: s.basis,
      licence: 'MIT',
      source: 'Liang et al. 2023, GPT detectors are biased against non-native English writers',
      source_url: url(STUDY, base),
      written_before: s.before,
      generator: s.gen,
      text: d.document,
    }),
  );
  const known = new Set(docs.map((d) => sha256Hex(d.document)));
  for (const f of readdirSync(join(from, STUDY, base))) {
    if (!f.endsWith('.json') || f === 'data.json' || f === 'name.json') continue;
    const scores = (recorded[f.slice(0, -5)] ??= {});
    // The study's files hold bare NaN where a detector returned nothing. Those texts are skipped.
    const rows = JSON.parse(read(STUDY, base, f).replace(/:\s*NaN\b/g, ': null')) as {
      document: string;
      score: number | null;
    }[];
    for (const r of rows) {
      const h = sha256Hex(r.document);
      if (known.has(h) && r.score !== null) scores[h] = Number(r.score.toPrecision(6));
    }
  }
}
write('liang2023', study);
writeFileSync(
  join(out, '..', 'recorded-liang2023.json'),
  `${JSON.stringify({
    source: 'Liang et al. 2023, published per-text detector outputs',
    source_url: url(STUDY, 'Data_and_Results'),
    licence: 'MIT',
    accessed: '2023-03-15',
    scores: recorded,
  })}\n`,
);

// 18F blog posts written before ChatGPT was released.
const posts = readdirSync(join(from, '18f.gsa.gov', 'content', 'posts'))
  .filter((f) => /^20(?:1[4-9]|2[0-2])-/.test(f) && f < '2022-11')
  .sort();
const web: CorpusText[] = [];
posts.forEach((f, i) => {
  if (i % 7 !== 0) return;
  const raw = read('18f.gsa.gov', 'content', 'posts', f).replace(/^---[\s\S]*?\n---\n/, '');
  const paragraphs = raw
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => !/^(?:#|[-*>|<]|\d+\.|!\[|\{|```|\[\{)/.test(p) && !/\{[%{]|https?:\/\/\S+\s*$/.test(p.replace(/\]\([^)]*\)/g, ']')))
    .map((p) => plain(p.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]{1,3}/g, '')))
    .filter((p) => countWords(p) > 15);
  const text = excerpt(paragraphs, 320);
  if (countWords(text) < 180) return;
  web.push({
    id: `18f/${f.replace(/\.md$/, '')}`, label: 'human', genre: 'web', l1: 'UNKNOWN', l1_basis: null,
    licence: 'CC0-1.0', source: '18F blog, US General Services Administration',
    source_url: url('18f.gsa.gov', `content/posts/${f}`), written_before: f.slice(0, 10), generator: null, text,
  });
});
write('18f', web);

// eLife abstracts and introductions.
const science: CorpusText[] = [];
for (const f of readdirSync(join(from, 'elife')).sort()) {
  const xml = read('elife', f);
  const licence = /creativecommons\.org\/(licenses\/by|publicdomain\/zero)\/(\d\.\d)/.exec(xml);
  const year = /<pub-date[^>]*>[\s\S]*?<year>(\d{4})<\/year>/.exec(xml)?.[1];
  const doi = /<article-id pub-id-type="doi">([^<]+)</.exec(xml)?.[1];
  const abstract = /<abstract>([\s\S]*?)<\/abstract>/.exec(xml)?.[1] ?? '';
  const intro = /<sec[^>]*sec-type="intro"[^>]*>([\s\S]*?)<\/sec>/.exec(xml)?.[1] ?? '';
  if (!licence || !year || !doi || Number(year) > 2021) continue;
  const paragraphs = [abstract, intro]
    .flatMap((s) => [...s.replace(/<object-id[\s\S]*?<\/object-id>/g, '').matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)])
    .map((m) => plain(m[1] as string))
    .filter((p) => countWords(p) > 25 && !/^DOI:/i.test(p));
  const text = excerpt(paragraphs, 330);
  if (countWords(text) < 150) continue;
  science.push({
    id: `elife/${f.replace(/\.xml$/, '')}`, label: 'human', genre: 'academic', l1: 'UNKNOWN', l1_basis: null,
    licence: licence[1]?.startsWith('publicdomain') ? 'CC0-1.0' : `CC-BY-${licence[2]}`,
    source: `eLife ${year}, doi:${doi}`, source_url: url('elife-article-xml', `articles/${f}`),
    written_before: `${year}-12-31`, generator: null, text,
  });
}
write('elife', science);

// Emails from the English Web Treebank. Addresses and phone numbers are masked.
const mail: CorpusText[] = [];
for (const split of ['train', 'dev', 'test']) {
  for (const doc of read('UD_English-EWT', `en_ewt-ud-${split}.conllu`).split(/(?=# newdoc id = )/)) {
    const id = /^# newdoc id = (email-\S+)/.exec(doc)?.[1];
    if (!id) continue;
    const paragraphs = doc
      .split(/(?=# newpar id)/)
      .map((p) => [...p.matchAll(/^# text = (.*)$/gm)].map((m) => m[1]).join(' '))
      .filter(Boolean);
    const text = excerpt(paragraphs, 300)
      .replace(/\S+@\S+/g, '[email]')
      .replace(/https?:\/\/\S+/g, '[link]')
      .replace(/(?:\+?\d[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/g, '[phone]');
    if (countWords(text) < 90) continue;
    // Private chatter in the upstream sample that has no business in a test fixture.
    if (/\b(?:fuck\w*|shit\w*|boobs?|wasted|drunk|sex\w*)\b/i.test(doc)) continue;
    mail.push({
      id: `ewt/${id}`, label: 'human', genre: 'email', l1: 'UNKNOWN', l1_basis: null, licence: 'CC-BY-SA-4.0',
      source: 'Universal Dependencies English EWT, Enron email section',
      source_url: url('UD_English-EWT', `en_ewt-ud-${split}.conllu`), written_before: '2002-12-31', generator: null, text,
    });
  }
}
write('ewt-email', mail);

// Short stories out of copyright in the United States, transcribed by Standard Ebooks.
const stories: CorpusText[] = [];
for (const [dir, author, before, step] of [
  ['o-henry_short-fiction', 'O. Henry', '1910-06-05', 26],
  ['anton-chekhov_short-fiction_constance-garnett', 'Anton Chekhov, translated by Constance Garnett', '1928-12-31', 13],
] as const) {
  const files = readdirSync(join(from, dir, 'src', 'epub', 'text')).sort();
  files.forEach((f, i) => {
    if (i % step !== 3) return;
    const xml = read(dir, 'src', 'epub', 'text', f);
    if (!/se:short-story/.test(xml)) return;
    const paragraphs = [...xml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((m) => plain(m[1] as string));
    const text = excerpt(paragraphs, 320);
    if (countWords(text) < 180) return;
    stories.push({
      id: `se/${dir.split('_')[0]}/${f.replace(/\.xhtml$/, '')}`, label: 'human', genre: 'fiction', l1: 'UNKNOWN',
      l1_basis: null, licence: 'public-domain-US', source: `${author}, via Standard Ebooks`,
      source_url: url(dir, `src/epub/text/${f}`), written_before: before, generator: null, text,
    });
  });
}
write('fiction', stories);
