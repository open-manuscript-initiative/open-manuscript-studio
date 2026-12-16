# OMI Medieval Latin

See also the [early modern reader models](MODERN.md) for Latin correspondence, German Kurrent and the synthetic Hungarian starter.

This experimental reader supplies a first diplomatic draft for left-to-right
medieval Latin manuscript lines, even before a researcher has transcribed a line.
The worker uses a bundled model and runs on the user's device. It makes no
request to a model host or recognition service. Keep the existing line-by-line
review step, including for seemingly familiar words.

## Source and redistribution

Anthony Glaise, Thibault Clérice, Federico Boschetti, Franz Fischer and Alix
Chagué, [HTRomance, Medieval Latin corpus of ground-truth for Handwritten Text
Recognition and Layout Segmentation](https://doi.org/10.5281/zenodo.8288817).
Transcriptions by Anthony Glaise. Images from Bibliothèque nationale de France,
Gallica. The [pinned corpus metadata](https://github.com/HTRomance-Project/medieval-latin/blob/fe25eb9ffaa37a32333fe0e3f4093ff4dd8186db/htr-united.yml)
specifies [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

Studio trained the weights from scratch on cropped, binarized lines and the
normalized ALTO transcriptions. The distributed weights carry the same CC BY
4.0 license. The code remains MIT licensed. The distribution includes a
[credit notice](../../public/third-party/palaeography-htr.txt). Keep attribution
and identify further changes when sharing an adaptation. Scans, line masks,
corpus text, private corrections and training checkpoints are excluded from
the distribution.

## What runs locally

- The Latin option starts a separate model for the selected hand. The classic
  train-from-scratch path and version 1 files remain available in either direction.
- The default Latin setting uses one Otsu threshold per page on the difference
  between local paper and ink, with a minimum contrast of 18. Turn it off to
  use manual contrast for faint strokes. The same choice applies to drafts,
  evaluation, training and the optional reference page.
- A 24-pixel-high line raster feeds seven temporal convolutions with SiLU,
  followed by a 96-feature linear projection and greedy CTC decoding.
  Batch normalization is fused and each output channel has its own int8
  scale. There is no dictionary or automatic abbreviation expansion.
- The base alphabet has 110 frequent symbols plus an out-of-vocabulary class.
  A predicted unknown becomes an explicit `[…]` gap in drafts. U+F1AC is a
  MUFI abbreviation sign and may require a compatible font. Scores count
  an unknown as one symbol. Unresolved gaps cannot become training data.
- Continuing training updates the output layer only. A round uses up to 96
  verified lines, 32,768 frames and 100,000 frame presentations. Short rounds
  of roughly 24 Adam updates limit overfitting. New classes get a larger initial
  learning rate. The alphabet can grow to 160 entries. The fixed encoder
  cannot learn entirely new visual features.
- Version 2 files include the projection, alphabet, attribution, local round
  count, hand, direction and SHA-256 identity of the bundled network. A different
  encoder, alphabet prefix or direction is rejected. Keep a separate checkpoint backup
  even when using [optional device storage](MODERN.md#using-the-models).
  Learned weights may carry information
  about the training material. Keep them private when working on restricted scans.

## Evaluation

The partition is deterministic by manuscript directory and sorted ALTO file
name. We reserved two complete manuscripts for testing. We also reserved the
last file in eight other directories for a separate test on new leaves. The
last file in bnf-lat-6337 has no transcribed text, leaving seven scored leaves.
Development uses the first file of each remaining directory with at least five
pages. The training partition has 6,748 lines on 103 pages from 25 manuscripts.
Only training labels determine the alphabet. Development data informed
checkpoint selection and local adaptation settings.

Character error rate (CER) is total edit distance divided by total reference
symbols. Lower is better. Spaces count and combining marks stay with their base.
The following results use Studio's quantized TypeScript reader and annotated
line boxes. Missing predictions count as deletions. The measurements do not
assess automatic page segmentation, browser image resampling or archival PDF
rendering. Performance on early modern Hungarian hands is unknown.

| Partition | Pages | Lines | Symbols | Edits | CER | Exact lines | Unread |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Development | 10 | 785 | 25,306 | 7,513 | 29.69% | 4 | 16 |
| New leaves of training manuscripts | 7 | 477 | 19,650 | 6,341 | 32.27% | 0 | 5 |
| Two unseen manuscripts | 20 | 687 | 26,237 | 12,600 | 48.02% | 0 | 1 |

Every test line had at least one error. These are drafts for manual correction.
The selected checkpoint is epoch 47. The SHA-256 digest of `medievalLatin.json`
is `9070c988f78d5bd0c2dc3f5efd597ef595161575d73789d7013094539a18c30d`.

The separate adaptation experiment treats each held-out manuscript as a
single hand for this simulation. It uses the first annotated page as verified
corrections and applies one local training round. Both scores use exactly the
same remaining pages. A manuscript can contain multiple hands. Use a separate
test page from your own material and undo training if the score worsens.

| Manuscript | Correction lines | Other lines | Symbols scored | CER before | CER after |
| --- | ---: | ---: | ---: | ---: | ---: |
| bnf-lat-17901 | 46 | 421 | 16,158 | 41.64% | 40.30% |
| bnf-nal-1909 | 22 | 198 | 7,309 | 59.82% | 55.67% |
| Combined | 68 | 619 | 23,467 | 47.30% | 45.09% |

## Reproduction

The following commands are for offline model development. Studio and CI
have no Python or PyTorch dependency. Run from the repository root with Node 24,
the usual Studio dependencies, Python 3.12 and a separate environment with
NumPy 2.3.5, Pillow 13.0.0, SciPy 1.17.0, PyTorch 2.9.1 (CPU) and RapidFuzz 3.14.7.
Use an external working directory for data. Rebuilding the model changes the
bundled asset and may invalidate existing version 2 checkpoints. Use a disposable
checkout. CPU implementations can vary in their floating-point results.

```sh
work=$(mktemp -d)
git clone https://github.com/HTRomance-Project/medieval-latin.git "$work/latin"
git -C "$work/latin" checkout fe25eb9ffaa37a32333fe0e3f4093ff4dd8186db
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=4 PYTHONDONTWRITEBYTECODE=1
python3 scripts/htr/prepare.py "$work/latin" "$work/tensors"

# Skip these two commands to evaluate the shipped model as-is.
python3 scripts/htr/train.py "$work/tensors"
python3 scripts/htr/export.py "$work/tensors/best.pt" src/modules/palaeography/medievalLatin.json

python3 scripts/htr/heldout.py "$work/tensors" > "$work/heldout.jsonl"
node --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs \
  scripts/htr/evaluate.mts "$work/heldout.jsonl"
```

Preparation reads only `.chocomufin.xml` labels and their matching JPEGs.
It drops empty text, lines over 128 symbols and empty rectangles. The training
partition also excludes fewer than three symbols, unusable ink and lines that
cannot align under CTC. The 50-epoch AdamW run uses seed 1551 and retains the
lowest development CER before quantization. During development pass
`--dev-only` to the evaluator to leave the test partitions untouched.
