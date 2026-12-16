"""Offline material for the early modern readers. See MODERN.md for data revisions."""
import hashlib
import io
import sys
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import grey_closing

from check_inputs import check
from prepare import ink_threshold, tokens, write_samples


def threshold(image, edge):
    factor = min(1., edge / max(image.size))
    image = image.convert("RGB").resize(tuple(max(1, round(x * factor)) for x in image.size), Image.Resampling.LANCZOS)
    gray = np.floor(np.asarray(image) @ np.array([.2126, .7152, .0722]) + .5).astype(np.uint8)
    diff = grey_closing(gray, size=33, mode="nearest").astype(np.int16) - gray
    return (diff >= ink_threshold(diff)).astype(np.uint8)


def record(split, page, line, text, mask):
    chars = tokens(" ".join((text or "").split()))
    if chars and len(chars) <= 128 and mask.size:
        yield split, page, line, chars, mask


def hanse(source):
    import pyarrow.parquet as pq
    path, split, century = source
    result = []
    for batch in pq.ParquetFile(path).iter_batches(batch_size=8):
        for row in batch.to_pylist():
            page = row['project_name'] + '/' + row['filename']
            image = Image.open(io.BytesIO(row['image']['bytes']))
            if century == 16:
                result.extend(record(split, page, row['line_id'], row['text'], threshold(image, 740)))
                continue
            xml = ET.fromstring(row['xml_content']).find('.//{*}Page')
            mask = threshold(image, 1600)
            scale = [mask.shape[1] / int(xml.get('imageWidth')), mask.shape[0] / int(xml.get('imageHeight'))]
            for line in xml.findall('.//{*}TextLine'):
                text = line.findtext('{*}TextEquiv/{*}Unicode')
                if not text:
                    continue
                points = line.find('{*}Coords').get('points').split()
                xy = np.array([p.split(',') for p in points], float) * scale
                x, y = np.maximum(0, xy.min(axis=0).round().astype(int))
                right, bottom = xy.max(axis=0).round().astype(int)
                result.extend(record(split, page, line.get('id'), text, mask[y:bottom, x:right]))
    return result


def german(root):
    # Disjoint assembly records for development and independent evaluation.
    jobs = [(root / f'hanse-kurrent-xvi-lines-{i}.pq', split, 16)
            for i, split in [(28, 'train'), (29, 'train'), (32, 'train'), (37, 'dev'), (39, 'train'),
                             (40, 'train'), (41, 'train'), (42, 'test16'), (46, 'train'), (47, 'train')]]
    jobs += [(root / f'hanse-kurrent-xvii-rawxml-{i}.pq', split, 17)
             for i, split in [(7, 'train'), (21, 'test17'), (30, 'train'), (33, 'train')]]
    with ThreadPoolExecutor(4) as pool:
        for group in pool.map(hanse, jobs):
            yield from group[:650]


def bullinger(path):
    # Never split two lines from the same letter between sets.
    letter = path.stem.split('_')[0]
    split = {0: 'dev', 1: 'test16'}.get(int(letter) % 10, 'train')
    return list(record(split, letter, path.stem, path.with_suffix('.txt').read_text(encoding='utf-8-sig'),
                       threshold(Image.open(path), 740)))


def latin(root):
    # Ordered starts of 24 non-overlapping 160-line windows. The upstream
    # manifest is small. Only the corresponding PNG and text pairs are needed.
    index = (root / "train.files.png.txt").read_text(encoding="utf-8").splitlines()
    files = sorted(Path(name).name for name in index if name.startswith("0-2000-out/la/") and name.endswith(".png"))
    if len(files) != 26353:
        raise ValueError("Wrong Bullinger manifest")
    starts = [494, 1483, 2472, 3461, 4588, 5852, 7116, 8380, 9574, 10699, 11824, 12949,
              14094, 15260, 16426, 17592, 18787, 20012, 21238, 22463, 23485, 24304, 25124, 25943]
    selected = [root / name for start in starts for name in files[start:start+160]]
    fingerprint = hashlib.sha256()
    for image in selected:
        for path in (image, image.with_suffix('.txt')):
            fingerprint.update(path.name.encode())
            fingerprint.update(hashlib.sha256(path.read_bytes()).digest())
    if fingerprint.hexdigest() != 'd567dd07628c2a317d1c189cdcb61bac77941ceb8dda8750e1bf50d9ac581a12':
        raise ValueError("Wrong Bullinger images or transcriptions")
    with ThreadPoolExecutor(4) as pool:
        for group in pool.map(bullinger, selected):
            yield from group


if __name__ == '__main__':
    language, root, output = sys.argv[1:]
    if language == 'de':
        check(Path(root), language)
    rows = list({'de': german, 'la': latin}[language](Path(root)))
    write_samples(rows, Path(output), modern=True)
