import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { availableModels, panel, readyDetectors, selectDetectors } from '@draftwake/adapters';
import { Store, WORDS_PER_CREDIT, formatOf, ingest, verifyFile } from '@draftwake/core';
import {
  checkBaseline,
  evaluate,
  loadCorpora,
  makeFixtures,
  markdown,
  saveReport,
  SEED,
  writeBaseline,
} from '@draftwake/eval';
import { PORT, measure, review, rewriteOne, startServer, type Measurement } from '@draftwake/web';

const HELP = `draftwake <command>

  run <file>                 review a .md, .txt or .docx file: phrase flags and voice match
      --detectors <ids>      also measure with these detectors, comma separated, or "ready"
      --rewrite <span>       one suggested rewrite for one sentence, for example p2.s1
      --report json|text     output format (default text)

  verify <file>              walk a record (.jsonl) or an exported report (.html)
                             prints OK or the first entry that does not fit
      --head <hash>          also require this fingerprint for the last entry

  eval                       benchmark: false positives and false negatives by genre and L1
      --corpora <path>       folder or .jsonl file to use instead of the seed corpus (repeatable)
      --detectors <ids>      add live detectors, or "mock". Live calls cost money
      --limit <n>            at most n texts per bucket
      --gate                 fail if a number is worse than the committed baseline
      --write-baseline       replace the baseline
      --write-readme         put the table into README.md
  eval fixtures              make AI texts with local models, for false negatives only
      --per-genre <n>        texts per genre (default 10)

  serve                      start the local app
      --port <n>             default ${PORT}
  samples [add <file>]       show or add samples of your own writing, for voice matching
  detectors                  list detectors and their status
  credits [add <n>]          show or add credits. One credit covers 1,000 words
`;

class Usage extends Error {}
const print = (s: string) => process.stdout.write(`${s}\n`);
const list = (s: string | undefined) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

async function run(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { detectors: { type: 'string' }, rewrite: { type: 'string' }, report: { type: 'string', default: 'text' } },
  });
  const file = positionals[0];
  if (!file) throw new Usage('run needs a file');
  if (values.report !== 'json' && values.report !== 'text') throw new Usage('--report is json or text');
  const store = new Store();
  const text = await ingest(readFileSync(file), formatOf(file));
  const r = review(text, store.corpusText());
  const detectors = values.detectors === 'ready' ? readyDetectors() : selectDetectors(list(values.detectors));
  if (values.detectors === 'ready' && detectors.length === 0) throw new Error('no detector has a key. See: draftwake detectors');
  const measured: Measurement | null = detectors.length ? await measure(store, text, detectors, basename(file)) : null;
  const rewrite = values.rewrite ? await rewriteOne(store, text, values.rewrite, await availableModels()) : null;

  if (values.report === 'json') {
    print(
      JSON.stringify(
        {
          file: basename(file),
          generated_at: new Date().toISOString(),
          // A bare file has no history, so its origin is what the record would log on import.
          seed_origin: 'imported',
          words: r.words,
          flags: r.flags,
          voice: r.voice,
          voice_note: r.voice_note,
          detectors: measured,
          rewrite,
          credits_left: store.ledger.credits,
        },
        null,
        2,
      ),
    );
    return 0;
  }
  print(`${basename(file)}: ${r.words} words. Seed origin: imported (a file carries no writing history).`);
  print(r.voice ? `Voice match: ${r.voice.score.toFixed(2)} against ${r.voice.corpus_words} words of your writing.` : `Voice match: none. ${r.voice_note}`);
  print(r.flags.length ? `\nPhrases to look at (${r.flags.length}):` : '\nNo generic phrases found.');
  for (const f of r.flags) print(`  ${f.span_id.padEnd(8)} "${f.text.replace(/\s+/g, ' ').slice(0, 60)}"  ${f.reason}`);
  if (measured) {
    print('\nDetector scores (0 to 1, higher leans towards AI):');
    for (const s of measured.scores) {
      print(`  ${s.name.padEnd(28)} ${s.score.toFixed(2)}  ${s.status}  ${s.measured_at.slice(0, 10)}  ${s.score > s.threshold ? 'flagged' : 'not flagged'}`);
    }
    for (const e of measured.errors) print(`  ${e.detector}: ${e.error}`);
  }
  if (rewrite) {
    print(`\nRewrite of ${rewrite.span.id}, one pass:`);
    print(`  now:       ${rewrite.original.text}`);
    print(`  suggested: ${rewrite.best ? rewrite.best.text : 'nothing passed the checks and beat the original'}`);
    print(`  ${rewrite.ranked.length} passed the fact check, ${rewrite.rejected.length} did not. Read it before you use it.`);
  }
  return 0;
}

function verify(argv: string[]): number {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { head: { type: 'string' } } });
  const file = positionals[0];
  if (!file) throw new Usage('verify needs a file');
  const v = verifyFile(readFileSync(file, 'utf8'));
  if (v.divergence) {
    print(`FAIL at entry ${v.divergence.index}: ${v.divergence.reason}`);
    return 1;
  }
  if (v.page === 'differs') {
    print('FAIL: the page does not match the record inside it. The record itself is intact, so the visible text was edited.');
    return 1;
  }
  if (values.head && values.head !== v.head) {
    print(`FAIL: the last entry is ${v.head}, not ${values.head}`);
    return 1;
  }
  print(`OK: ${v.checked} entries. Last entry ${v.head}`);
  if (!v.replayed) print('The draft text was left out of this export, so lengths and links were checked but not the wording.');
  if (v.page === 'matches') print('The page matches the record inside it.');
  if (v.page === 'not-compared') print('WARNING: another version made this page, so the visible page was NOT checked against the record.');
  print('This shows the record is unchanged. It does not show who wrote the text.');
  return 0;
}

const START = '<!-- eval:start -->';
const END = '<!-- eval:end -->';

async function evalCommand(argv: string[]): Promise<number> {
  if (argv[0] === 'fixtures') {
    const { values } = parseArgs({ args: argv.slice(1), options: { 'per-genre': { type: 'string', default: '10' } } });
    const dir = resolve('.cache', 'ai-fixtures');
    const base = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
    const made = await makeFixtures(loadCorpora([SEED]), await availableModels(), dir, Number(values['per-genre']), /^https?:/.test(base) ? base : `http://${base}`);
    print(`${made.length} AI texts written to ${dir}`);
    print(`Use them with: draftwake eval --corpora ${SEED} --corpora ${dir} --detectors <ids>`);
    return 0;
  }
  const { values } = parseArgs({
    args: argv,
    options: {
      corpora: { type: 'string', multiple: true },
      detectors: { type: 'string' },
      limit: { type: 'string' },
      gate: { type: 'boolean' },
      'write-baseline': { type: 'boolean' },
      'write-readme': { type: 'boolean' },
    },
  });
  const custom = Boolean(values.corpora?.length || values.limit);
  if (custom && (values.gate || values['write-baseline'])) throw new Usage('the baseline covers the whole seed corpus, so drop --corpora and --limit');
  const limit = values.limit === undefined ? undefined : Number(values.limit);
  if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) throw new Usage('--limit is a whole number above 0');

  const tty = process.stderr.isTTY;
  const report = await evaluate({
    corpora: values.corpora ?? [],
    detectors: selectDetectors(list(values.detectors)),
    ...(limit ? { limit } : {}),
    ...(tty ? { progress: (d, n, of) => void process.stderr.write(`\r${d} ${n}/${of}\x1b[K`) } : {}),
  });
  if (tty) process.stderr.write('\r\x1b[K');
  const table = markdown(report);
  print(table);
  print(`Full numbers: ${saveReport(report)}`);

  if (values['write-readme']) {
    const readme = join(import.meta.dirname, '..', '..', '..', 'README.md');
    const old = readFileSync(readme, 'utf8');
    if (!old.includes(START) || !old.includes(END)) throw new Error('README.md has no eval markers');
    writeFileSync(readme, `${old.slice(0, old.indexOf(START) + START.length)}\n${table}${old.slice(old.indexOf(END))}`);
    print('README.md updated.');
  }
  if (values['write-baseline']) {
    writeBaseline(report);
    print('Baseline replaced.');
  }
  if (values.gate) {
    const { regressions, drift } = checkBaseline(report);
    for (const d of drift) print(`DRIFT ${d}`);
    for (const r of regressions) print(`REGRESSION ${r}`);
    print(regressions.length ? 'Gate: FAIL' : 'Gate: pass');
    return regressions.length ? 1 : 0;
  }
  return 0;
}

async function serve(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { port: { type: 'string', default: String(PORT) } } });
  if (!existsSync(join(import.meta.dirname, '..', '..', 'web', 'dist', 'index.html'))) throw new Error('build the app first: pnpm build');
  const { server, url, store } = await startServer({ port: Number(values.port) });
  print(`Draftwake is running at ${url}`);
  print(`Records are kept in ${store.root}`);
  await new Promise((r) => server.once('close', r));
  return 0;
}

function credits(argv: string[]): number {
  const store = new Store();
  if (argv[0] === 'add') store.ledger.grant({ kind: 'credits', credits: Number(argv[1]) });
  else if (argv[0]) throw new Usage('credits takes: add <n>');
  print(`${store.ledger.credits.toFixed(2)} credits. One credit covers ${WORDS_PER_CREDIT.toLocaleString('en-US')} words.`);
  return 0;
}

async function samples(argv: string[]): Promise<number> {
  const store = new Store();
  if (argv[0] === 'add') {
    const file = argv[1];
    if (!file) throw new Usage('samples add needs a file');
    store.addCorpus(basename(file), await ingest(readFileSync(file), formatOf(file)));
  } else if (argv[0]) throw new Usage('samples takes: add <file>');
  const files = store.corpusFiles();
  for (const f of files) print(`${String(f.words).padStart(7)} words  ${f.name}`);
  if (files.length === 0) print('No samples yet.');
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'run':
        return await run(rest);
      case 'verify':
        return verify(rest);
      case 'eval':
        return await evalCommand(rest);
      case 'serve':
        return await serve(rest);
      case 'credits':
        return credits(rest);
      case 'samples':
        return await samples(rest);
      case 'detectors':
        for (const d of panel()) print(`${d.name.padEnd(16)} ${d.status.padEnd(11)} ${d.note}`);
        return 0;
      case undefined:
      case 'help':
      case '--help':
      case '-h':
        print(HELP);
        return 0;
      default:
        throw new Usage(`unknown command "${command}"`);
    }
  } catch (e) {
    const usage = e instanceof Usage || (e instanceof Error && 'code' in e && String(e.code).startsWith('ERR_PARSE_ARGS'));
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n${usage ? '\nRun "draftwake help" for usage.\n' : ''}`);
    return 2;
  }
}
