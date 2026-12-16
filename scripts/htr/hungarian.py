"""Generate a clearly marked Hungarian *synthetic* starter, with no manuscript claims."""
import html
import random
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from check_inputs import check
from prepare import tokens, write_samples

FONTS = ['alexbrush', 'allura', 'badscript', 'caveat', 'courgette', 'dancingscript',
         'greatvibes', 'italianno', 'marckscript', 'petitformalscript', 'pinyonscript']
UNSEEN = 'parisienne'
ACCENTS = 'áéíóöőúüűÁÉÍÓÖŐÚÜŰ'


def render(text, font, rng):
    left, top, right, bottom = font.getbbox(text)
    width, height = right - left + 6, bottom - top + 6
    canvas = Image.new("L", (width, height))
    ImageDraw.Draw(canvas).text((3-left, 3-top), text, font=font, fill=255, stroke_width=rng.choice([0, 0, 1]))
    # Vary stroke width, slant, aspect ratio and baseline, preserving the label.
    slant = rng.uniform(-.24, .24)
    pad = int(abs(slant) * height) + 2
    canvas = canvas.transform((width + 2*pad, height), Image.Transform.AFFINE,
                              (1, slant, -pad - slant * height / 2, 0, 1, 0), Image.Resampling.BILINEAR)
    canvas = canvas.resize((round(canvas.width * rng.uniform(.72, 1.16)), height), Image.Resampling.LANCZOS)
    shift = np.rint(3 + 2.5 * np.sin(np.linspace(0, rng.uniform(2, 8), canvas.width))).astype(int)
    pixels = np.zeros((height + 6, canvas.width), np.uint8)
    pixels[np.arange(height)[:, None] + shift, np.arange(canvas.width)] = np.asarray(canvas)
    return (pixels >= rng.randrange(65, 160)).astype(np.uint8)


def prepare(root):
    rng = random.Random(1552)
    check(root, 'hu')
    raw = (root / 'mikes.html').read_bytes()
    fonts = {name: ImageFont.truetype(root / 'hu-fonts' / (name + '.ttf'), 46)
             for name in FONTS + [UNSEEN]}
    groups = {'train': [], 'dev': [], 'test': []}
    seen = set()
    for i, body in enumerate(raw.decode('iso-8859-2').split('<h3>')[1:], 1):
        split = {0: 'test', 1: 'dev'}.get(i % 10, 'train')
        paragraphs = ' '.join(re.findall(r'<p\b[^>]*>(.*?)</p>', body, flags=re.S | re.I))
        plain = html.unescape(re.sub(r'<[^>]*>', ' ', paragraphs))
        words = re.sub(r'[^A-Za-z0-9áéíóöőúüűÁÉÍÓÖŐÚÜŰ.,:!?; -]', ' ', plain).split()
        while words:
            n = rng.randint(4, 9)
            text, words = ' '.join(words[:n]), words[n:]
            if not (12 <= len(text) <= 56) or text in seen:
                continue
            seen.add(text)
            groups[split].append((str(i), text))
    for split, limit in [('train', 3300), ('dev', 230), ('test', 260)]:
        for j, (letter, text) in enumerate(rng.sample(groups[split], limit)):
            font = rng.choice(FONTS)
            yield split, letter, str(j), tokens(text), render(text, fonts[font], rng)
            if split == 'test':
                yield 'newFont', letter, str(j), tokens(text), render(text, fonts[UNSEEN], rng)
    # Rare capital letters receive explicit coverage, separately from the work.
    for j in range(110):
        text = ' '.join(rng.sample(ACCENTS, len(ACCENTS)))
        yield 'train', 'alphabet', str(j), tokens(text), render(text, fonts[rng.choice(FONTS)], rng)


if __name__ == '__main__':
    write_samples(list(prepare(Path(sys.argv[1]))), Path(sys.argv[2]), modern=True)
