# How Grey Zone was trained and tested

Clone these into one folder, then point `DATA` at it:

```sh
git clone --depth 1 https://github.com/vivek3141/ghostbuster-data
git clone --depth 1 https://github.com/jenna-russell/human_detectors
git clone --depth 1 https://github.com/Dongping-Chen/MixSet
git clone --depth 1 https://github.com/liamdugan/human-detection
git clone --depth 1 https://github.com/18F/18f.gsa.gov 18f
```

```sh
pip install numpy scipy scikit-learn
DATA=/path/to/folder python prep.py   # cuts every text into passages: rows.json, mix.json
python export.py                      # trains, measures, writes ../crowd.json, ../model.txt, ../measured.json
```

One run is noisy where a row has few passages: o1-pro moved between 36% and 58%. The figures on the site are the
average of nine runs. Repeat both steps in separate copies with `SEED=1` to `SEED=9`, then run `average.py` on
their `measured.json` files. The model and crowd on the site are the `SEED=7` run.

Passages are split by document and by prompt, so no document, and no pair of answers to one prompt, is in both
training and testing. `now.json` holds the 12 passages by Claude Opus 5.6. They are only ever tested on.

A passage reads like AI when at least 95 of the 100 crowd texts nearest its score are by AI, and like a person
when at most 5 are. Everything between is the grey zone.
