# Experimental early modern handwriting models

Studio can suggest a first reading of a handwritten line, compare all four
unadapted readers on verified lines and adapt one reader to a particular hand.
Use these results for **drafts with line-by-line human review**. The Latin and
German readers make frequent mistakes. The Hungarian starter has only been
tested on computer-generated images. Its performance on historical Hungarian
handwriting is unknown.

## Using the models

In **Line transcription → Transcribe full page**, enable local neural handwriting
recognition and enter a hand name. For left-to-right text, choose a model
and start it before drafting. **My own model** trains from scratch in either
direction. A new selection preserves the other models for that hand, including
their respective undo copies. By default these are session-only. Enable
**Remember HTR models on this device** to restore them from IndexedDB in the
same profile, account and workspace. Disabling it removes those saved copies
after confirmation. Keep a separate checkpoint backup for each active reader.
The project export excludes the weights. Only load or share models
from sources appropriate for the material. Adapted weights can reveal information
about training examples.

- **Compare unadapted models** reads the same eligible verified lines of one hand
  on the current page with each original model. It uses the same contrast and
  line regions across runs. Personal checkpoints are left untouched.
- **Continue training** updates only the selected reader's output layer using
  verified lines. Include older examples to reduce forgetting. Hold back an
  independent page for testing.
- Each training round checks CER automatically. Choose a test page containing
  verified lines for this hand. It cannot be the current or additional training
  page. Keep it out of earlier and later rounds yourself. If the page is missing
  or no test page is chosen, Studio labels the score as training-only. The first
  round from scratch has no baseline. A higher error count on the paired lines
  raises a warning and leaves the decision to undo with the researcher.
- **Test on current page** evaluates the active model. When an undo copy is
  available, the same test also runs on that copy. Check both character error
  rates before deciding whether to keep the new weights. A lower rate is better.
- **Undo last training** restores the previous weights and alphabet. A checkpoint
  file stores only the active version. A version 2 import must match the bundled
  encoder digest, credit, original alphabet prefix, hand and direction. Existing
  version 1 and medieval Latin version 2 checkpoints remain compatible.

The worker includes all four quantized models and expands one encoder at a
time. Reading, testing and retraining use local CPU computation. No scans,
transcriptions or corrections are sent to a recognition service. The browser
needs neither a separate model download nor a Python runtime.

## Provenance and partitions

All three readers start from the unquantized epoch 47 checkpoint of
[OMI Medieval Latin](README.md), trained on HTRomance (CC BY 4.0).
We transferred the seven convolutional blocks and matching output rows,
including the CTC blank. We retrained the full network separately for each
source with AdamW and seed 1551. Only the training labels determine each
alphabet. We retain frequent symbols from the top 125 with at least five
occurrences, exclude control and private-use characters and add a single
unknown symbol. The minimum development CER selects the checkpoint before
batch normalization fusion and per-channel int8 quantization.

| Reader | Training lines | Development lines | Output symbols excluding blank | Selected epoch | Epochs run | Weights |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Bullinger Latin | 3,173 | 280 | 71 | 23 | 28 | CC BY-SA 4.0 |
| Hanse German | 6,315 | 321 | 86 | 22 | 24 | CC BY 4.0 |
| Hungarian synthetic | 3,410 | 230 | 82 | 24 | 24 | CC BY 4.0 |

**Latin letters.** The [Bullinger HTR dataset](https://github.com/pstroe/bullinger-htr/tree/060647418e9103d18a677ec8923175c1cca7065d)
by Phillip Benjamin Ströbel et al. (CC BY-SA 4.0) provides images of
16th-century correspondence. Machine alignment and language identification
can both introduce errors. Some letters mix languages. We selected 24
non-overlapping windows of 160 PNG/text pairs from the sorted Latin filenames
in the first training archive. We split by letter ID modulo ten, reserving
remainder zero for development and one for testing. This yields 119 training,
15 development and 13 test letters. A writer may occur in multiple sets.
We did not use the upstream validation or test archives.

**German Kurrent.** Hanse.Quellen.Lesen! by FGHO provides
[16th-century lines](https://huggingface.co/datasets/fgho/hanse-kurrent-xvi-lines)
and [17th-century pages with PAGE XML](https://huggingface.co/datasets/fgho/hanse-kurrent-xvii-rawxml)
under the MIT license. We used up to 650 eligible lines from each of 14
distinct assembly records. Eleven records with 398 pages contributed training
lines. We reserved the 1554 record (18 pages) for development and the 1577
and 1618 records (18 and 13 pages) for testing. These are individual samples
of Low and High German writing. Their results cannot characterize a century.

For Latin and 16th-century German line images we limited the long side to
740 pixels. For 17th-century German pages we used 1,600 pixels and extracted
rectangles around the scaled line polygons. Each image uses a local paper
estimate and an Otsu contrast threshold. Full-page crops can include strokes
from adjacent lines. We removed empty labels and rectangles, collapsed spaces
and limited labels to 128 symbols. For training we also required three symbols
and a feasible CTC alignment.

**Hungarian synthetic.** The text comes from Kelemen Mikes,
[Törökországi levelek](https://mek.oszk.hu/06100/06150/html/mikeskem0010001.html)
(Hungarian Electronic Library). The 18th-century text supplies words and
accents only. All line images were rendered from handwriting fonts in
[Google Fonts](https://github.com/google/fonts) under the SIL Open Font
License. We partitioned the numbered HTML sections before random sampling,
using remainder one modulo ten for development and zero for testing.
We restricted punctuation and characters, deduplicated phrases and varied
stroke, slant, width and baseline with seed 1552. Training included 3,300
rendered phrases across eleven fonts and 110 accented-vowel exercises.
We tested the same 260 unseen phrases from 20 sections twice, first in
familiar fonts and then in Parisienne, a twelfth font held out entirely.
These two renderings are paired observations.

See the [distribution notice](../../public/third-party/palaeography-htr.txt)
for full attribution and license links. Retain the appropriate attribution,
license and modification information with adaptations. The Studio code
remains MIT licensed. No source scans, transcriptions, font files, personal
corrections or PyTorch checkpoints are distributed with these models.

## Evaluation on pre-segmented lines

The TypeScript reader scores the shipped weights. Character error rate (CER)
is edit distance divided by reference symbols, including spaces. Combining
marks stay with their base after NFC normalization. An unread line costs
one deletion per symbol. The baseline uses the shipped medieval Latin model
on the identical test masks. These results exclude automatic segmentation,
PDF rendering and browser resampling. Compare readers within a row only.

| Source | Lines | Symbols | Edits | CER | Medieval baseline | Exact lines | Unread |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Latin development | 280 | 15,867 | 8,660 | 54.58% | — | 0 | 3 |
| Latin test letters | 346 | 16,495 | 8,742 | 53.00% | 71.78% | 0 | 0 |
| German development | 321 | 12,558 | 5,791 | 46.11% | — | 0 | 6 |
| German 1577 | 273 | 8,970 | 5,120 | 57.08% | 81.26% | 0 | 0 |
| German 1618 | 267 | 13,273 | 9,396 | 70.79% | 79.79% | 1 | 3 |
| Synthetic Hungarian development | 230 | 8,718 | 825 | 9.46% | — | 29 | 0 |
| Synthetic Hungarian, known fonts | 260 | 9,832 | 902 | 9.17% | 77.11% | 50 | 0 |
| Synthetic Hungarian, unseen font | 260 | 9,832 | 1,891 | 19.23% | 79.27% | 1 | 0 |

## One local correction round

A separate experiment used the actual local output-layer trainer on part
of each test set. Only the remaining lines were scored, with the same masks
before and after training. Each trial starts from a fresh reader. For Latin
we used the first third of each letter with at least ten lines, rounded down,
and pooled the results across 12 letters. For German we used the first
available page of each assembly record and tested the other pages. These
groups may contain more than one hand. For synthetic Hungarian we used
32 examples of the previously unseen font and tested the remaining 228.

| Source | Correction lines | Test lines | Symbols | CER before | CER after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Latin letters | 111 | 233 | 10,889 | 53.12% | 53.35% |
| German 1577 | 9 | 264 | 8,705 | 57.05% | 58.24% |
| German 1618 | 22 | 245 | 12,203 | 70.83% | 64.12% |
| Synthetic Hungarian, Parisienne | 32 | 228 | 8,639 | 19.09% | 15.37% |

A round can make recognition worse, as it did on the Latin letters and in the 1577 record.
Keep a separate page for testing on your own material.

## Reproduction

Use the [base model environment](README.md#reproduction) plus PyArrow 26.0.1
for German. Work from the Studio repository root in a disposable checkout.
Set `work` to an external directory. To retrain, first build the original
`$work/tensors/best.pt` using the base instructions. The original source
checkpoint SHA-256 was
`eab18f812cbd304cce7efd55fc31309a56c2bc29f49b8b54bc4628b6597f6580`.
CPU kernels and font rasterization libraries can vary by machine.

1. Save the inputs from [sources.json](sources.json) below `$work/inputs`,
   using the keys as relative paths. Percent-encode special characters in
   the URLs as needed. The scripts check SHA-256 before processing. The
   German inputs are Parquet shards. The Hungarian inputs are the original
   HTML bytes and twelve TTF files under `hu-fonts/`.
2. From the pinned Bullinger repository copy `train.files.png.txt` into
   `$work/bull-crops/`. Join the multipart `train/0-2000-out` ZIP as
   documented upstream. Put the PNG and TXT pairs from `0-2000-out/la/`
   directly in that same directory as the manifest. Only the windows listed
   in `modern.py` are needed. The script verifies their combined digest.
3. Prepare the inputs. Each reader can be built and evaluated independently.

```sh
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
python3 scripts/htr/modern.py la "$work/bull-crops" "$work/la"
python3 scripts/htr/modern.py de "$work/inputs" "$work/de"
python3 scripts/htr/hungarian.py "$work/inputs" "$work/hu"
```

Skip this block to evaluate the shipped models unchanged. Regenerating a
model can invalidate existing checkpoint files.

```sh
for lang in la de hu; do
  epochs=24
  if [ "$lang" = la ]; then epochs=28; fi
  python3 scripts/htr/train.py "$work/$lang" "$work/tensors/best.pt" "$epochs"
done
out=src/modules/palaeography
python3 scripts/htr/export.py "$work/la/best.pt" "$out/bullingerLatin.json" la
python3 scripts/htr/export.py "$work/de/best.pt" "$out/hanseGerman.json" de
python3 scripts/htr/export.py "$work/hu/best.pt" "$out/hungarianSynthetic.json" hu
```

Evaluate a reader and its baseline with the bundled code. During development
add `--dev-only` to restrict the evaluator to the development partition.

```sh
evaluate_reader() {
  python3 scripts/htr/heldout.py "$work/$1" > "$work/$1/held.jsonl"
  node --experimental-strip-types --import ./tests/register-ts-extension-loader.mjs \
    scripts/htr/evaluate.mts "$work/$1/held.jsonl" --model="$2"
}
evaluate_reader la bullinger
evaluate_reader de hanse
evaluate_reader hu mikes
```

SHA-256 of the UTF-8 weight files with LF line endings

| Asset | SHA-256 |
| --- | --- |
| bullingerLatin.json | `d9b72043fc038e32953a60b2ce305fed26c03abdc54f57291d43c959aa92a534` |
| hanseGerman.json | `fe96ea5a9ef19615cdf2af1ae9c9128e1eb609577e2c9d588b3371c2421bf055` |
| hungarianSynthetic.json | `64af7456c2d1c3845f8bf0aee3692b56e9506c29315a2915ec240e078a0b1d70` |
