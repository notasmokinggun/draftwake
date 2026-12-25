# Third-party text and data

Every text under `packages/eval/corpora/seed` carries its own licence, source and URL fields.

| File | Texts | Licence | Source |
| --- | --- | --- | --- |
| `liang2023.jsonl`, `../recorded-liang2023.json` | 324 human, 352 AI | MIT, as declared by the repository | Liang et al. 2023, *GPT detectors are biased against non-native English writers*, github.com/Weixin-Liang/ChatGPT-Detector-Bias |
| `18f.jsonl` | human | CC0 1.0 | 18F blog, US General Services Administration |
| `elife.jsonl` | human | CC BY 3.0 or 4.0, per text | eLife articles, DOI in each `source` field |
| `ewt-email.jsonl` | human | CC BY-SA 4.0 | Universal Dependencies English EWT, email section. Changes: excerpted, addresses and phone numbers masked |
| `fiction.jsonl` | human | Public domain in the US | O. Henry; Chekhov translated by Constance Garnett. Transcribed by Standard Ebooks |

`packages/core/src/text/frequency.ts` is a word list counted from the same treebank (CC BY-SA 4.0).

**Check before you redistribute commercially.** The MIT licence on the Liang et al. data was applied
by the study's authors. They did not write the TOEFL essays (from a public forum), the eighth-grade
essays (from the Hewlett Foundation ASAP set) or the course abstracts inside it, and the repository does
not document permission from the people who did. The study's 70 college essays are not vendored for the
same reason: they came from two commercial advice sites. Delete `liang2023.jsonl` and
`recorded-liang2023.json` if that is not acceptable to you. The harness runs without them, but the
native and non-native buckets will be empty.

## The Grey Zone website

`site/crowd.json` and `site/samples.json` hold texts from other people. `site/texts.txt` lists the source and
licence of each group and is published with the site. The learner essays (PELIC) are **non-commercial only**:
replace them before charging for anything built on this.

`site/model.txt` holds 65,536 hashed weights and no text. It was trained on those sets plus others that may not
be redistributed (BAWE, TOEFL11, Lang-8, Reuters, r/WritingPrompts and student essays, through Ghostbuster data).

## WordNet 3.0

`packages/core/src/gate/wordnet-antonyms.ts` is derived from WordNet 3.0 under this licence:

```text
WordNet Release 3.0

This software and database is being provided to you, the LICENSEE, by
Princeton University under the following license.  By obtaining, using
and/or copying this software and database, you agree that you have
read, understood, and will comply with these terms and conditions.:

Permission to use, copy, modify and distribute this software and
database and its documentation for any purpose and without fee or
royalty is hereby granted, provided that you agree to comply with
the following copyright notice and statements, including the disclaimer,
and that the same appear on ALL copies of the software, database and
documentation, including modifications that you make for internal
use or for distribution.

WordNet 3.0 Copyright 2006 by Princeton University.  All rights reserved.

THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR
IMPLIED.  BY WAY OF EXAMPLE, BUT NOT LIMITATION, PRINCETON
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT-
ABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE
OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT
INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR
OTHER RIGHTS.

The name of Princeton University or Princeton may not be used in
advertising or publicity pertaining to distribution of the software
and/or database.  Title to copyright in this software, database and
any associated documentation shall at all times remain with
Princeton University and LICENSEE agrees to preserve same.
```
