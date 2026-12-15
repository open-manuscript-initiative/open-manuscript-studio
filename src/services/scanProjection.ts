import { ImageEditingError, type ImageEditRecipe } from '../model/imageEditing';
import { pageProjection } from '../model/scanCorrection';
import type { ImageEditingRenderPlan } from './imageEditingWorkerProtocol';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Inverse-map the actual output tile to the original. Never allocate a full
 * rectified intermediate (a 600 dpi scan may exceed the final PNG budget).
 * Read overlapping source tiles so bilinear samples agree at every seam. */
export async function paintScan(context: Context, source: CanvasImageSource, recipe: ImageEditRecipe,
  plan: ImageEditingRenderPlan, checkpoint?: () => Promise<void>, offset = { x: 0, y: 0 }) {
  const page = plan.page!;
  const { crop, rotatedWidth, rotatedHeight } = plan.geometry;
  const m = pageProjection(page.source, page.corners);
  const radians = recipe.rotation * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians);
  const sx = rotatedWidth / plan.width, sy = rotatedHeight / plan.height;
  const fx = recipe.flipX ? -1 : 1, fy = recipe.flipY ? -1 : 1;
  const samples = Math.min(3, Math.ceil(Math.max(sx, sy)));
  const area = samples * samples;
  const { width, height } = context.canvas;

  const side = 512;
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(side + 1, side + 1) : document.createElement('canvas');
  canvas.width = canvas.height = side + 1;
  const reader = canvas.getContext('2d', { willReadFrequently: true }) as Context | null;
  if (!reader) throw new ImageEditingError('unsupported-browser', 'Cannot sample this page.');
  const tiles = new Map<number, Uint8ClampedArray>();
  const columns = Math.ceil(page.source.width / side);
  let current = -1, pixels: Uint8ClampedArray;
  function readTile(tx: number, ty: number, key: number) {
    const cached = tiles.get(key);
    if (cached) return cached;
    reader!.clearRect(0, 0, side + 1, side + 1);
    reader!.drawImage(source, -tx * side, -ty * side);
    const data = reader!.getImageData(0, 0, side + 1, side + 1).data;
    if (tiles.size >= 8) tiles.delete(tiles.keys().next().value!);
    tiles.set(key, data);
    return data;
  }

  // Supersample reductions. Interpolate premultiplied colours, then divide
  // once so ink against transparent paper has no dark fringe.
  const sum = new Float64Array(4);
  function add(i: number, weight: number) {
    const a = pixels[i + 3] * weight;
    sum[0] += pixels[i] * a; sum[1] += pixels[i + 1] * a; sum[2] += pixels[i + 2] * a; sum[3] += a;
  }
  function sample(px: number, py: number) {
    const dx = px * sx - rotatedWidth / 2, dy = py * sy - rotatedHeight / 2;
    const x = crop.width / 2 + fx * (cos * dx + sin * dy);
    const y = crop.height / 2 + fy * (cos * dy - sin * dx);
    if (x < 0 || y < 0 || x >= crop.width || y >= crop.height) return;
    const u = (crop.x + x) / page.width, v = (crop.y + y) / page.height;
    const z = m.g * u + m.h * v + 1;
    const ox = Math.max(0, Math.min(page.source.width - 1, (m.xx * u + m.xy * v + m.x) / z - .5));
    const oy = Math.max(0, Math.min(page.source.height - 1, (m.yx * u + m.yy * v + m.y) / z - .5));
    const ix = Math.floor(ox), iy = Math.floor(oy);
    const tx = Math.floor(ix / side), ty = Math.floor(iy / side);
    const key = ty * columns + tx;
    if (key !== current) { pixels = readTile(tx, ty, key); current = key; }
    const i = ((iy % side) * (side + 1) + ix % side) * 4;
    const ax = ox - ix, ay = oy - iy;
    add(i, (1 - ax) * (1 - ay)); add(i + 4, ax * (1 - ay));
    add(i + (side + 1) * 4, (1 - ax) * ay); add(i + (side + 2) * 4, ax * ay);
  }
  try {
    let count = 0;
    for (let top = 0; top < height; top += 128) {
      for (let left = 0; left < width; left += 128) {
        const w = Math.min(128, width - left), h = Math.min(128, height - top);
        const block = context.createImageData(w, h);
        const data = block.data;
        for (let y = 0, i = 0; y < h; y++) {
          for (let x = 0; x < w; x++, i += 4) {
            sum[0] = sum[1] = sum[2] = sum[3] = 0;
            for (let j = 0; j < samples; j++) for (let k = 0; k < samples; k++) {
              sample(offset.x + left + x + (k + .5) / samples, offset.y + top + y + (j + .5) / samples);
            }
            const alpha = sum[3];
            if (alpha > 0) {
              data[i] = sum[0] / alpha; data[i + 1] = sum[1] / alpha; data[i + 2] = sum[2] / alpha; data[i + 3] = alpha / area;
            }
          }
        }
        context.putImageData(block, left, top);
        count += w * h * area;
        if (checkpoint && count >= 131072) { count = 0; await checkpoint(); }
      }
    }
  } finally {
    tiles.clear();
    canvas.width = canvas.height = 0;
  }
}
