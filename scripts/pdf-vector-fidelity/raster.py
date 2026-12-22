"""Small PNG-only RGB raster operations for synthetic PDF fidelity evidence."""
from __future__ import annotations

from pathlib import Path
import struct

import numpy as np
import png


# Sufficient for the 300 dpi A4 fixtures plus bleed; reject unexpected rasters.
MAX_PIXELS = 16_000_000
MAX_PNG_BYTES = 64 * 1024 * 1024
PNG_HEADER = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"


def _dimensions(width: int, height: int) -> None:
    if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
        raise ValueError("PNG dimensions outside the fixture raster limit")


def require_rgb(image: np.ndarray) -> np.ndarray:
    if image.ndim != 3 or image.shape[2] != 3 or image.dtype != np.uint8:
        raise ValueError("Expected an 8-bit RGB raster")
    _dimensions(image.shape[1], image.shape[0])
    return image


def read_png(path: Path) -> np.ndarray:
    # Only the PNGs produced by Chromium or Poppler are expected. Do not
    # dispatch to a general-purpose decoder or accept signed integer images.
    with path.open("rb") as handle:
        header = handle.read(33)
        if len(header) != 33 or not header.startswith(PNG_HEADER):
            raise ValueError("Expected a PNG image")
        width, height, depth, colour, compression, filtering, interlace = struct.unpack(">IIBBBBB", header[16:29])
        _dimensions(width, height)
        if depth != 8 or colour not in (2, 6) or compression or filtering or interlace:
            raise ValueError("Expected noninterlaced 8-bit RGB/RGBA PNG")
        handle.seek(0, 2)
        if handle.tell() > MAX_PNG_BYTES:
            raise ValueError("PNG exceeds the fixture byte limit")
        handle.seek(0)
        planes = 3 if colour == 2 else 4
        try:
            w, h, rows, info = png.Reader(file=handle).read()
            if (w, h) != (width, height) or info["planes"] != planes or info["bitdepth"] != depth:
                raise ValueError("PNG metadata does not match the header")
            image = np.empty((height, width, 3), dtype=np.uint8)
            count = 0
            for count, row in enumerate(rows, start=1):
                if count > height or len(row) != width * planes:
                    raise ValueError("PNG row dimensions do not match the header")
                image[count - 1] = np.asarray(row, dtype=np.uint8).reshape(width, planes)[:, :3]
            if count != height:
                raise ValueError("PNG row count does not match the header")
        except (png.Error, EOFError) as error:
            raise ValueError("Invalid fixture PNG") from error
    return image


def write_png(path: Path, image: np.ndarray) -> None:
    image = require_rgb(image)
    height, width = image.shape[:2]
    with path.open("wb") as handle:
        png.Writer(width, height, greyscale=False, bitdepth=8).write(
            handle, (row.reshape(-1) for row in image))


def _resize_axis(image: np.ndarray, size: int, axis: int) -> np.ndarray:
    """Separable radius-three Lanczos, antialiased when downsampling.

    Use pixel centres, clip the window at the source boundary and normalise
    weights. Round to eight bits after each pass, preserving the existing
    two-pass raster comparison semantics.
    """
    source = np.moveaxis(image, axis, 0)
    if source.shape[0] == size:
        return image
    scale = source.shape[0] / size
    filter_scale = max(scale, 1.0)
    support = 3 * filter_scale
    result = np.empty((size, *source.shape[1:]), dtype=np.uint8)
    for i in range(size):
        centre = (i + 0.5) * scale
        start = max(0, int(centre - support + 0.5))
        stop = min(source.shape[0], int(centre + support + 0.5))
        distance = (np.arange(start, stop, dtype=np.float64) + 0.5 - centre) / filter_scale
        weights = np.where(np.abs(distance) < 3, np.sinc(distance) * np.sinc(distance / 3), 0.0)
        weights /= weights.sum()
        # Round coefficients to fixed-point, as in an 8-bit Lanczos resampler.
        # Integer accumulation also makes the rounding reproducible across hosts.
        precision = 1 << 22
        fixed = np.where(weights < 0, np.ceil(weights * precision - 0.5),
                         np.floor(weights * precision + 0.5)).astype(np.int64)
        output = np.sum(source[start:stop] * fixed[:, None, None], axis=0, dtype=np.int64)
        result[i] = np.clip((output + precision // 2) // precision, 0, 255)
    return np.moveaxis(result, 0, axis)


def resize_lanczos(image: np.ndarray, width: int, height: int) -> np.ndarray:
    image = require_rgb(image)
    _dimensions(width, height)
    _dimensions(width, image.shape[0])
    return _resize_axis(_resize_axis(image, width, 1), height, 0)


def foreground(image: np.ndarray) -> np.ndarray:
    return require_rgb(image).min(axis=2) < 235


def dilate_two(mask: np.ndarray) -> np.ndarray:
    """5x5 maximum filter (two-pixel boundary allowance)."""
    height, width = mask.shape
    horizontal = np.pad(mask, ((0, 0), (2, 2)), mode="edge")
    wide = np.logical_or.reduce([horizontal[:, offset:offset + width] for offset in range(5)])
    vertical = np.pad(wide, ((2, 2), (0, 0)), mode="edge")
    return np.logical_or.reduce([vertical[offset:offset + height, :] for offset in range(5)])


def probe_median(image: np.ndarray, x: int, y: int) -> list[int]:
    height, width = image.shape[:2]
    patch = image[max(0, y - 2):min(height, y + 3), max(0, x - 2):min(width, x + 3)].reshape(-1, 3)
    middle = len(patch) // 2
    # Upper median, matching the prior histogram-based probe for even patches.
    return np.partition(patch, middle, axis=0)[middle].tolist()
