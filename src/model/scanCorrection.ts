/** Pixel-edge coordinates relative to the EXIF-oriented source, clockwise from top left. */
export type ScanPoint = { x: number; y: number };
export type ScanCorners = [ScanPoint, ScanPoint, ScanPoint, ScanPoint];
type Size = { width: number; height: number };
type Rect = Size & ScanPoint;

export function rectangleCorners({ x, y, width, height }: Rect): ScanCorners {
  return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
}

/** Strictly convex, clockwise and well-conditioned. In particular no crossed
 * sides, vanishing edges or projective pole on the output rectangle. */
export function validCorners(points: unknown): points is ScanCorners {
  if (!Array.isArray(points) || points.length !== 4) return false;
  for (const p of points) {
    if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== 2 ||
      !Object.hasOwn(p, 'x') || !Object.hasOwn(p, 'y') ||
      ![p.x, p.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) return false;
  }
  const turns = points.map((a, i) => {
    const b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  });
  return Math.min(...turns) > Math.max(1e-10, Math.max(...turns) * 1e-4);
}

/** Opposing edge lengths give an estimate, not a physical page measurement.
 * Cap area at the source pixel count, even for an oblique, narrow scan. */
export function scanSurface(source: Size, corners?: ScanCorners): Size {
  if (corners === undefined) return { width: source.width, height: source.height };
  if (!validCorners(corners)) throw new RangeError('Invalid scan corners.');
  const [a, b, c, d] = corners;
  const length = (p: ScanPoint, q: ScanPoint) => Math.hypot((q.x - p.x) * source.width, (q.y - p.y) * source.height);
  const w = Math.max(length(a, b), length(d, c)), h = Math.max(length(a, d), length(b, c));
  if (Math.min(length(a, b), length(b, c), length(c, d), length(d, a)) < 1 - 1e-8) {
    throw new RangeError('Scan edges must span at least one pixel.');
  }
  const area = source.width * source.height;
  const scale = Math.min(1, Math.sqrt(area / (w * h)));
  const width = Math.min(area, Math.max(1, Math.round(w * scale)));
  const height = Math.min(Math.floor(area / width), Math.max(1, Math.round(h * scale)));
  return { width, height };
}

/** Inverse sampling transform. Map unit page coordinates to source pixel
 * edges. Unlike bilinear interpolation of corners, this preserves lines. */
export function pageProjection(source: Size, corners: ScanCorners) {
  const [a, b, c, d] = corners;
  const dx = a.x - b.x + c.x - d.x, dy = a.y - b.y + c.y - d.y;
  const det = (b.x - c.x) * (d.y - c.y) - (d.x - c.x) * (b.y - c.y);
  const g = (dx * (d.y - c.y) - dy * (d.x - c.x)) / det;
  const h = ((b.x - c.x) * dy - (b.y - c.y) * dx) / det;
  return {
    xx: (b.x * (1 + g) - a.x) * source.width, xy: (d.x * (1 + h) - a.x) * source.width, x: a.x * source.width,
    yx: (b.y * (1 + g) - a.y) * source.height, yy: (d.y * (1 + h) - a.y) * source.height, y: a.y * source.height,
    g, h,
  };
}

/** Align to the nearest axis while keeping the current quarter turn and mirrors. */
export function straightenAngle(a: ScanPoint, b: ScanPoint, size: Size, edits: { rotation: number; flipX: boolean; flipY: boolean }) {
  const x = (b.x - a.x) * size.width * (edits.flipX ? -1 : 1);
  const y = (b.y - a.y) * size.height * (edits.flipY ? -1 : 1);
  if (Math.hypot(x, y) < 1) return undefined;
  const angle = Math.atan2(y, x) * 180 / Math.PI;
  const next = Math.round((edits.rotation + angle) / 90) * 90 - angle;
  return Math.round((((next + 540) % 360) - 180) * 1e6) / 1e6;
}

/** Find content against a uniform light, dark or transparent surround.
 * Use the median perimeter colour, retain even isolated ink, and return no
 * suggestion on a blank page or inconsistent background. */
export function suggestScanCrop({ width, height, data }: { width: number; height: number; data: Uint8ClampedArray },
  tolerance: number, padding: number): Rect | undefined {
  if (width < 3 || height < 3 || data.length !== width * height * 4) return;
  const perimeter: number[] = [];
  for (let x = 0; x < width; x++) perimeter.push(x * 4, ((height - 1) * width + x) * 4);
  for (let y = 1; y < height - 1; y++) perimeter.push(y * width * 4, ((y + 1) * width - 1) * 4);
  const median = (channel: number) => perimeter.map(i => data[i + channel]).sort((a, b) => a - b)[Math.floor(perimeter.length / 2)];
  const r = median(0), g = median(1), b = median(2), a = median(3);
  const foreground = (i: number) => Math.abs(data[i + 3] - a) > tolerance ||
    Math.min(a, data[i + 3]) * Math.max(Math.abs(data[i] - r), Math.abs(data[i + 1] - g), Math.abs(data[i + 2] - b)) > tolerance * 255;
  if (perimeter.filter(foreground).length > .2 * perimeter.length) return;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (!foreground(i)) continue;
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + 1); bottom = y + 1;
    }
  }
  if (left >= right || top >= bottom) return;
  const pad = Math.ceil(padding * Math.min(width, height) / 100);
  left = Math.max(0, left - pad); top = Math.max(0, top - pad);
  right = Math.min(width, right + pad); bottom = Math.min(height, bottom + pad);
  if (!left && !top && right === width && bottom === height) return;
  return { x: left / width, y: top / height, width: (right - left) / width, height: (bottom - top) / height };
}
