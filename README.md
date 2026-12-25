# Draftwake

Records how a document was written, measures how often AI detectors are wrong, and points at generic
phrasing. Everything runs on the writer's computer.

The chain records process, not authorship.

The website, https://notasmokinggun.github.io/draftwake/, is **Grey Zone**: an AI detector that shows
which human and AI texts score closest to yours, and where nobody can tell. It lives in `site/`. The
model, the crowd and every figure on it are rebuilt by `site/train/`.

## Position

Draftwake does not lower the chance of a detector flag and does not guarantee human authorship.
You remain responsible for your institution's disclosure rules.

## Install

Needs Node 22.18 or newer and pnpm 10. The browser tests also need `openssl` and Chromium.

```sh
pnpm install
pnpm build
pnpm exec playwright-core install chromium   # tests only
pnpm test
```

| Command | Does |
| --- | --- |
| `pnpm web` | Starts the app at http://127.0.0.1:4317 |
| `pnpm draftwake run essay.docx` | Phrase flags and voice match. `--detectors`, `--rewrite p2.s1`, `--report json` |
| `pnpm draftwake verify report.html` | Walks the chain. Prints `OK` or the first entry that does not fit |
| `pnpm draftwake eval --corpora <path>` | Benchmark on your own corpus |
| `pnpm eval` | Benchmark on the vendored corpus |
| `pnpm eval:gate` | Same, and exits 1 if a number is worse than `packages/eval/baseline.json` |
| `pnpm draftwake samples add old-essay.docx` | Adds your own writing for voice matching |
| `pnpm draftwake credits add 10` | Adds credits |
| `pnpm run ci` | Typecheck, tests and gate |
| `pnpm build:site` | Builds the Grey Zone website into `site/dist`. Pushes to `main` publish it once the phone tests pass |

Extension: run `pnpm build`, open `chrome://extensions`, switch on developer mode, choose "Load unpacked"
and pick `apps/ext/dist`. Paste the pairing code from the app's "Google Docs and Word" page.

Data lives in `~/.draftwake`. Set `DRAFTWAKE_HOME` to move it.

## Architecture

```mermaid
flowchart LR
  subgraph browser[Browser]
    docs[Google Docs / Word] --> ext[apps/ext<br/>capture, own database]
  end
  editor[apps/web<br/>editor] --> chain
  ext -- pairing code --> chain
  subgraph core[packages/core]
    chain[(hash chain<br/>append only)] --> verify[verify]
    chain --> report[HTML report]
    text[span tree] --> flags[phrase flags]
    text --> voice[voice match]
    text --> gen[one rewrite pass<br/>k=6, T=0.95] --> gate{semantic gate} --> rank[rank by voice,<br/>grammar, specificity]
    rank -- accepted: logged as rewritten --> chain
  end
  models[packages/adapters<br/>local open-weight models] --> gen
  detectors[packages/adapters<br/>detectors] --> bench[packages/eval<br/>FPR and FNR]
  detectors --> screen[score shown to the writer]
  cli[apps/cli] --> core
  cli --> bench
```

No arrow runs from detectors to rewriting. `packages/core` does not depend on `packages/adapters`, and
`rewrite/engine.test.ts` fails if that changes.

### The record

One `.jsonl` file per document. Each entry holds `prev_hash`, `content_hash`, `ts`, `source` and `span_id`,
plus a hash over all of its own fields. `verify` recomputes every hash, replays every edit and compares the
rebuilt text with `content_hash`.

- **Sources** are `typed`, `pasted`, `imported` and `rewritten`. The last one marks model output the writer accepted.
- **`seed_origin`** is computed from the log when the document first reaches 300 characters. It is not a stored field, so it cannot be set by hand. It appears at the top of every report.
- **Moved text** keeps its first source. Cutting and pasting your own paragraph stays `typed`, and undoing the deletion of a paste stays `pasted`.
- **Gaps** are entries too: recording switched off, text changed while the page was closed, text with no matching input, a document that could not be read, a partly rendered page.
- **Redacted exports** drop the text and keep hashes and lengths. They still verify. A reader who already holds a guess at the text can test the guess against the hashes.
- **Reports** carry the log inside the HTML. `verify` rebuilds the page from the log and compares the two, so edited numbers are caught.

Weak point: the writer owns the clock and the file. The chain shows a record was not altered after it was made. It
cannot stop someone from building a false one from scratch. An outside timestamp service would narrow that, and
none is wired in.

### Capture in Google Docs and Word

Docs draws on a canvas. The extension listens to key and paste events in the editor's hidden input frame and reads
the text from the document's plain-text export link. Word keeps its text in the page. The two streams are matched:
text explained by keys is `typed`, text that equals a paste is `pasted`, anything else is `imported` with a gap entry.

Co-authors, voice typing, Smart Compose and the paste menu item all arrive without a key or paste event, so they
appear as `imported` with a gap. A record starts at the writer's first input. Documents that are only read are not stored.

### The semantic gate

A rewrite is dropped if embedding cosine is under 0.86 or if a number, name, citation, quotation, negation, hedge,
word polarity or subject/object pair changes. Cosine alone lets most of those through; the table below has the rates.
The gate still misses many reversals that are not in its word lists. The app shows a word diff and waits for the writer.

## Benchmark

<!-- eval:start -->
Run on 2026-12-25 (UTC) over 489 human and 352 AI texts (162,592 words). Every human text is dated before ChatGPT was released. Brackets hold the 95% interval.

**False positives by first language.** Share of human texts flagged as AI.

| Detector | Status | Measured | Native | Non-native | UNKNOWN |
| --- | --- | --- | --- | --- | --- |
| Crossplag (2023, recorded) | UNVERIFIED | 2023-03-15 | 13% (7.1% to 21%, n=88) | 52% (42% to 62%, n=91) | 3.4% (1.5% to 7.8%, n=145) |
| GPTZero (2023, recorded) | UNVERIFIED | 2023-03-15 | 0% (0% to 4.2%, n=88) | 52% (42% to 62%, n=91) | 0.7% (0.1% to 4.0%, n=139) |
| HFOpenAI (2023, recorded) | UNVERIFIED | 2023-03-15 | 9.1% (4.7% to 17%, n=88) | 58% (48% to 68%, n=91) | 1.4% (0.4% to 4.9%, n=145) |
| OriginalityAI (2023, recorded) | UNVERIFIED | 2023-03-15 | 1.1% (0.2% to 6.2%, n=88) | 76% (66% to 83%, n=91) | 7.6% (4.3% to 13%, n=145) |
| Quil (2023, recorded) | UNVERIFIED | 2023-03-15 | 9.1% (4.7% to 17%, n=88) | 75% (65% to 83%, n=91) | no data |
| Sapling (2023, recorded) | UNVERIFIED | 2023-03-15 | 4.5% (1.8% to 11%, n=88) | 68% (58% to 77%, n=91) | no data |
| ZeroGPT (2023, recorded) | UNVERIFIED | 2023-03-15 | 0% (0% to 4.2%, n=88) | 48% (38% to 58%, n=91) | 0% (0% to 2.6%, n=145) |

**False positives by genre.**

| Detector | Status | essay | academic |
| --- | --- | --- | --- |
| Crossplag (2023, recorded) | UNVERIFIED | 32% (26% to 40%, n=179) | 3.4% (1.5% to 7.8%, n=145) |
| GPTZero (2023, recorded) | UNVERIFIED | 26% (20% to 33%, n=179) | 0.7% (0.1% to 4.0%, n=139) |
| HFOpenAI (2023, recorded) | UNVERIFIED | 34% (28% to 41%, n=179) | 1.4% (0.4% to 4.9%, n=145) |
| OriginalityAI (2023, recorded) | UNVERIFIED | 39% (32% to 46%, n=179) | 7.6% (4.3% to 13%, n=145) |
| Quil (2023, recorded) | UNVERIFIED | 42% (35% to 50%, n=179) | no data |
| Sapling (2023, recorded) | UNVERIFIED | 37% (30% to 44%, n=179) | no data |
| ZeroGPT (2023, recorded) | UNVERIFIED | 25% (19% to 31%, n=179) | 0% (0% to 2.6%, n=145) |

**False negatives by genre.** Share of AI texts not flagged. AI text has no first language, so there is no L1 split.

| Detector | Status | essay | academic |
| --- | --- | --- | --- |
| Crossplag (2023, recorded) | UNVERIFIED | 71% (59% to 81%, n=62) | 77% (72% to 82%, n=290) |
| GPTZero (2023, recorded) | UNVERIFIED | 44% (32% to 56%, n=62) | 93% (89% to 95%, n=290) |
| HFOpenAI (2023, recorded) | UNVERIFIED | 71% (59% to 81%, n=62) | 74% (69% to 79%, n=290) |
| OriginalityAI (2023, recorded) | UNVERIFIED | 79% (67% to 87%, n=62) | 57% (51% to 62%, n=290) |
| Quil (2023, recorded) | UNVERIFIED | 71% (59% to 81%, n=62) | 59% (54% to 65%, n=290) |
| Sapling (2023, recorded) | UNVERIFIED | 63% (50% to 74%, n=62) | 57% (51% to 63%, n=290) |
| ZeroGPT (2023, recorded) | UNVERIFIED | 45% (33% to 57%, n=62) | 84% (79% to 88%, n=290) |

No AI texts scored for web, email, fiction. Run `draftwake eval fixtures` with local models to make some.

**Engine checks.** Measured on this code, not on a detector.

| Check | Result | Sample |
| --- | --- | --- |
| Harmful edits of known kinds stopped by the gate | 97% | all rows below but the held-out one |
| Harmful edit: opposite | 95% | 350 edits |
| Harmful edit: negation | 100% | 192 edits |
| Harmful edit: opposite, pairs written without looking at the gate | 19% | 123 edits |
| Harmful edit: roles | 100% | 107 edits |
| Harmful edit: name | 92% | 118 edits |
| Harmful edit: number | 100% | 24 edits |
| Harmful edit: hedge | 91% | 11 edits |
| Same edits, cosine floor alone | 4.1% | all rows above but the held-out one |
| Harmless edit wrongly stopped: cutting a filler opening | 3.0% | 100 edits |
| Harmless edit wrongly stopped: one word or phrase | 0% | 145 edits |
| Own voice scored above another writer | 81% | 2730 pairs, 110 writers |
| Phrase flags per 1,000 words, native | 0.6 | human text |
| Phrase flags per 1,000 words, non-native | 0.2 | human text |
| Phrase flags per 1,000 words, UNKNOWN | 1.2 | human text |
<!-- eval:end -->

How to read it:

- The detector rows replay scores that Liang et al. measured in March 2023 and published. They are marked `UNVERIFIED` because this software did not call the detectors. Vendors have changed their models since. A test checks that the harness reproduces the paper's 61.22% mean false-positive rate on TOEFL essays.
- Only human text from openly licensed corpora dated before 30 November 2022 can count towards a false-positive rate. The loader rejects anything else, and the rate function throws if it is handed AI text.
- First language is `UNKNOWN` unless the source states it. For the eighth-grade set it is the study's label for the group, with no data per writer.
- To measure a live vendor, set its key and run `pnpm eval --detectors gptzero --limit 20`. Calls cost money, are cached by content hash in `.cache/`, and resume after a crash.
- `pnpm draftwake eval fixtures` makes AI texts with local models. They can only count towards false negatives.
- Text-watermark checkers are run by the vendors that insert the marks and are not open to outsiders. They fail differently from statistical classifiers and are not part of this table.

The gate fails on engine and harness regressions. A change in a live vendor's numbers prints `DRIFT` and does not fail.

## Capability matrix

| Part | Status | Tested against |
| --- | --- | --- |
| Hash chain, verify, report | Working | Every byte of three mid-chain entries flipped in turn |
| Web editor | Working | Real Chromium |
| Google Docs capture | `UNVERIFIED` | Real Chromium, local stand-in page. Not yet run against docs.google.com |
| Word capture | `UNVERIFIED` | Real Chromium, local stand-in page. Not yet run against Word for the web |
| Rewrite with Ollama | `UNVERIFIED` | Stub server. Not yet run with real model weights |
| GPTZero, Originality.ai, Sapling | `UNVERIFIED` until you add a key, then `LIVE` | Stub server, request shapes from vendor docs. No key was available |
| Turnitin | `MOCK` only | Sold to institutions, no public API |
| Copilot | `MOCK` only | Microsoft Copilot has no detection endpoint |
| Published 2023 detector scores | `UNVERIFIED` | Study data, replayed |
| Credits | Working | Local ledger file. No payment, and a local user can edit it |

Mock scores appear only when asked for by name (`--detectors mock:turnitin`). An unavailable detector is an error.

## Models

Rewriting uses two open-weight families through [Ollama](https://ollama.com), `qwen2.5:7b` and `mistral:7b` by
default. Change them with `DRAFTWAKE_MODELS`.

- Drafts stay on the machine. Unfinished coursework and unpublished papers should not go to a third party for a style edit.
- You choose the model version, and it does not change until you pull another one.
- Hosted models may put a provider watermark in their output, which would mark a writer's document over one polished sentence. With local models the disclosure sits in the record, as a `rewritten` entry.

Bundled and offline: Universal Sentence Encoder Lite for the gate, Harper for grammar, wink-nlp for tagging.

## Credits

One credit covers 1,000 words of rewriting, or 1,000 words sent to one vendor detector. Recording, verifying,
exporting and reviewing are free. Failed calls are refunded. Flat and unlimited plans are refused in `parsePlan`.

## Text in this repository

Test strings and interface text were written by Claude. None of it is a sample of this tool's output.
Corpus texts and their licences are listed in [NOTICE.md](NOTICE.md). Edits used to test the gate are made at run
time from the licensed human texts.
