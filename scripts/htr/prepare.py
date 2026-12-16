"""Build offline line tensors from a checkout of HTRomance-Project/medieval-latin.
Only the resulting model weights are distributed. See the accompanying model card.
The other readers also use the line raster, symbol splitting and tensor writer.
"""
from pathlib import Path
import json
import sys
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image
from scipy.ndimage import grey_closing

TEST_BOOKS = {"bnf-lat-17901", "bnf-nal-1909"}
TEST_LEAVES = {"bnf-lat-15176", "bnf-lat-12449", "bnf-lat-10996", "bnf-lat-14137",
               "bnf-lat-130", "bnf-lat-6337", "bnf-lat-16657", "bnf-nal-632"}


def tokens(text):
    result = []
    for c in unicodedata.normalize("NFC", text.strip()):
        if result and unicodedata.category(c).startswith("M"):
            result[-1] += c
        else:
            result.append(c)
    return result


def partitions(root):
    for folder in sorted((root / "data").iterdir()):
        pages = sorted(folder.glob("*.chocomufin.xml"))
        for i, xml in enumerate(pages):
            if folder.name in TEST_BOOKS:
                split = "book"
            elif folder.name in TEST_LEAVES and i == len(pages) - 1:
                split = "leaf"
            elif i == 0 and len(pages) >= 5 and folder.name not in TEST_LEAVES:
                split = "dev"
            else:
                split = "train"
            yield xml, split


def ink_threshold(difference):
    # Maximize the between-class variance on the whole page, including margins.
    hist = np.bincount(difference.ravel(), minlength=256)
    n = np.cumsum(hist)[:-1]
    total = np.cumsum(hist * np.arange(256))
    score = (n * float(total[-1]) - difference.size * total[:-1]) ** 2 / np.maximum(1, n * (difference.size - n))
    return max(18, int(score.argmax()) + 1)


def prepare(item):
    xml, split = item
    page = ET.parse(xml).find(".//{*}Page")
    img = Image.open(xml.with_name(xml.name.replace(".chocomufin.xml", ".jpg"))).convert("RGB")
    factor = min(1., 1600 / max(img.size))
    img = img.resize(tuple(round(x * factor) for x in img.size), Image.Resampling.LANCZOS)
    gray = np.floor(np.asarray(img) @ np.array([.2126, .7152, .0722]) + .5).astype(np.uint8)
    difference = grey_closing(gray, size=33, mode="nearest").astype(np.int16) - gray
    mask = difference >= ink_threshold(difference)
    sx, sy = img.width / float(page.get("WIDTH")), img.height / float(page.get("HEIGHT"))
    result = []
    for line in page.findall(".//{*}TextLine"):
        text = tokens(line.find("{*}String").get("CONTENT", ""))
        if not text or len(text) > 128:
            continue
        x, y, w, h = [float(line.get(k)) for k in ("HPOS", "VPOS", "WIDTH", "HEIGHT")]
        crop = mask[max(0, round(y * sy)):round((y + h) * sy), max(0, round(x * sx)):round((x + w) * sx)]
        if min(crop.shape, default=0) < 1:
            continue
        result.append((split, str(xml.parent.name + "/" + xml.stem), line.get("ID"), text, crop.astype(np.uint8)))
    return result


def raster(mask):
    rows, cols = np.nonzero(mask)
    if len(cols) < 8:
        return None
    mask = mask[rows.min():rows.max()+1, cols.min():cols.max()+1]
    h, w = mask.shape
    steps = max(3, int(8 * w / h + .5))
    if h < 4 or w < 2 or mask.mean() > .95 or steps > 640:
        return None

    # Integrate the area of each source pixel, including fractional edge pixels.
    def resample(arr, size):
        cumulative = np.pad(np.cumsum(arr, axis=0, dtype=np.float64), ((1, 0), (0, 0)))
        positions = np.linspace(0, arr.shape[0], size + 1)
        low = positions.astype(int)
        frac = (positions - low)[:, None]
        high = np.minimum(low + 1, arr.shape[0])
        integrals = cumulative[low] * (1 - frac) + cumulative[high] * frac
        return np.diff(integrals, axis=0) * (size / arr.shape[0])
    return resample(resample(mask, 24).T, steps * 2).astype(np.float32)


def write_samples(records, output, modern=False):
    output.mkdir(exist_ok=True, parents=True)
    counts = Counter(c for s, _, _, chars, _ in records if s == "train" for c in chars)
    vocab = [c for c, n in counts.most_common(110) if n >= 12] + ["�"]
    if modern:
        vocab = [c for c, n in counts.most_common(125) if n >= 5 and c != "�" and
                 all(not unicodedata.category(x).startswith("C") for x in c)] + ["�"]
    print(len(vocab), vocab, flush=True)
    labels = {c: i + 1 for i, c in enumerate(vocab)}
    manifest, matrices, masks = [], [], []
    for split, page, line, chars, crop in records:
        x = raster(crop)
        steps = 0 if x is None else len(x) // 2
        y = [labels.get(c, len(vocab)) for c in chars]
        if split == "train" and (steps < len(y) + sum(a == b for a, b in zip(y, y[1:])) or len(y) < 3):
            continue
        manifest.append([split, page, line, chars, y, steps])
        matrices.append(x if steps else np.empty((0, 24), np.float32))
        if split != "train":
            masks.append(crop)
    print(Counter(r[0] for r in manifest), sum(r[-1] for r in manifest), flush=True)
    (output / "data.json").write_text(json.dumps([vocab, manifest], ensure_ascii=False), encoding="utf-8")
    np.save(output / "lines.npy", np.concatenate(matrices))
    np.savez_compressed(output / "heldout.npz", *masks)


if __name__ == "__main__":
    root, output = map(Path, sys.argv[1:])
    records = []
    with ThreadPoolExecutor(5) as pool:
        for group in pool.map(prepare, partitions(root)):
            records.extend(group)
    write_samples(records, output)
