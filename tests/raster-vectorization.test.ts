import assert from 'node:assert/strict';
import test from 'node:test';
import { detectManuscriptInk, paintInk, inkTraceRequest, inkPixels } from '../src/services/manuscriptInk.ts';
import { ImageEditingError } from '../src/model/imageEditing.ts';
import { inspectSvgImage } from '../src/services/svgImageEditing.ts';
import { inspectVectorDocument, readVectorPath } from '../src/services/vectorDocumentEditing.ts';
import { buildRasterVectorization } from '../src/services/rasterVectorizationKernel.ts';
import {
  DEFAULT_RASTER_VECTORIZATION_OPTIONS, normalizeRasterVectorizationOptions,
  validateRasterVectorizationRequest, decodeRasterVectorizationReply,
  RASTER_VECTORIZATION_MAX_NODES, RASTER_VECTORIZATION_MAX_PATHS, RASTER_VECTORIZATION_MAX_SVG_BYTES,
  type RasterVectorizationOptions, type RasterVectorizationRequest, type RasterVectorizationResult,
} from '../src/services/rasterVectorizationProtocol.ts';

type Color = [number, number, number, number];
const black: Color = [0, 0, 0, 255], white: Color = [255, 255, 255, 255];
const red: Color = [240, 32, 16, 255], blue: Color = [16, 64, 224, 255];
function pixels(width: number, height: number, color: (x: number, y: number) => Color,
  options: Partial<RasterVectorizationOptions> = {}): RasterVectorizationRequest {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(color(x, y), (y * width + x) * 4);
  return { kind: 'raster-vectorization/1', width, height, sourceWidth: width, sourceHeight: height, rgba,
    options: normalizeRasterVectorizationOptions({ smoothing: 0, minArea: 0, ...options }) };
}
function bitmap(rows: string[], options: Partial<RasterVectorizationOptions> = {}): RasterVectorizationRequest {
  assert.ok(rows.every(row => row.length === rows[0]!.length));
  return pixels(rows[0]!.length, rows.length, (x, y) => rows[y]![x] === '#' ? black : [0, 0, 0, 0], options);
}
function checked(result: RasterVectorizationResult) {
  const info = inspectSvgImage(new TextEncoder().encode(result.svg));
  assert.equal(info.width, result.width); assert.equal(info.height, result.height);
  const paths = inspectVectorDocument(result.svg).elements;
  assert.ok(paths.every(path => path.tag === 'path'));
  assert.equal(paths.length, result.pathCount);
  assert.equal(paths.reduce((total, path) => total + readVectorPath(path.attributes.d!).length, 0), result.nodeCount);
  assert.ok(result.nodeCount <= RASTER_VECTORIZATION_MAX_NODES);
  assert.ok(result.pathCount <= RASTER_VECTORIZATION_MAX_PATHS);
  assert.ok(new TextEncoder().encode(result.svg).length <= RASTER_VECTORIZATION_MAX_SVG_BYTES);
  assert.equal(new Set(paths.map(path => path.id)).size, paths.length);
  assert.doesNotMatch(result.svg, /<image|href=|<script|<foreignObject|data:image/);
  return paths;
}

/** Independent even-odd polygon oracle; Q segments are sampled for smooth fixtures. */
function covers(d: string, x: number, y: number): boolean {
  let crossings = 0, current = { x: 0, y: 0 }, start = current;
  const line = (next: { x: number; y: number }) => {
    if ((current.y > y) !== (next.y > y) && x < (next.x - current.x) * (y - current.y) / (next.y - current.y) + current.x) crossings++;
    current = next;
  };
  for (const command of readVectorPath(d)) {
    if (command.command === 'M') { current = { x: command.x!, y: command.y! }; start = current; }
    else if (command.command === 'L') line({ x: command.x!, y: command.y! });
    else if (command.command === 'Z') line(start);
    else if (command.command === 'Q') {
      const from = current;
      for (let step = 1; step <= 16; step++) {
        const t = step / 16, q = 1 - t;
        line({ x: q * q * from.x + 2 * q * t * command.x1! + t * t * command.x!,
          y: q * q * from.y + 2 * q * t * command.y1! + t * t * command.y! });
      }
    } else assert.fail(`Unexpected tracing command ${command.command}`);
  }
  return crossings % 2 !== 0;
}

test('flat colored components become independent, closed, editable path geometry', () => {
  const input = pixels(16, 8, (x, y) => x < 5 ? red : x > 9 ? blue : y < 4 ? [20, 180, 90, 128] : [255, 0, 255, 0]);
  const before = input.rgba.slice(), result = buildRasterVectorization(input), paths = checked(result);
  assert.equal(result.pathCount, 3); assert.equal(result.colorCount, 3);
  assert.equal(result.omittedPixels, 0);
  assert.deepEqual(input.rgba, before);
  assert.deepEqual(new Set(paths.map(path => path.attributes.fill)), new Set(['#f02010', '#1040e0', '#14b45a']));
  assert.ok(paths.some(path => Math.abs(Number(path.attributes['fill-opacity']) - 128 / 255) < 0.000001));
  for (const path of paths) {
    assert.equal(path.attributes['fill-rule'], 'evenodd');
    assert.equal(path.path!.at(-1)!.command, 'Z');
    assert.equal(path.path!.length, 5, 'Collinear boundary pixels collapse to four rectangle corners');
  }
});

test('donut counters and an island nested within a hole retain their exact pixel mask', () => {
  const rows = ['#######', '#.....#', '#.....#', '#..#..#', '#.....#', '#.....#', '#######'];
  const input = bitmap(rows), result = buildRasterVectorization(input), paths = checked(result);
  assert.equal(paths.length, 2);
  assert.equal(paths[0]!.path!.filter(command => command.command === 'M').length, 2);
  assert.equal(paths[0]!.path!.filter(command => command.command === 'Z').length, 2);
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++)
    assert.equal(paths.some(path => covers(path.attributes.d!, x + 0.5, y + 0.5)), rows[y]![x] === '#', `${x},${y}`);
});

test('diagonal contacts are separate editable objects and do not bridge transparent gaps', () => {
  const paths = checked(buildRasterVectorization(bitmap(['#.', '.#'])));
  assert.equal(paths.length, 2);
  assert.ok(paths.every(path => path.path!.length === 5));
  assert.equal(paths.some(path => covers(path.attributes.d!, 1.5, 0.5)), false);
  assert.equal(paths.some(path => covers(path.attributes.d!, 0.5, 1.5)), false);
});

test('all nonempty 3 by 3 masks retain exact topology, including pinches and diagonal hole contacts', () => {
  for (let mask = 1; mask < 512; mask++) {
    const input = pixels(3, 3, (x, y) => mask & (1 << (y * 3 + x)) ? black : [0, 0, 0, 0]);
    const result = buildRasterVectorization(input), paths = checked(result);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const hits = paths.filter(path => covers(path.attributes.d!, x + 0.5, y + 0.5));
      assert.equal(hits.length, mask & (1 << (y * 3 + x)) ? 1 : 0, `mask=${mask}, ${x},${y}`);
    }
  }
});

test('monochrome uses the threshold, removes light background, and retains source opacity', () => {
  const input = pixels(6, 2, x => [black, white, [128, 128, 128, 255], [129, 129, 129, 255], [0, 0, 0, 128], [0, 0, 0, 16]][x]! as Color,
    { mode: 'monochrome', threshold: 128, alphaThreshold: 16 });
  const paths = checked(buildRasterVectorization(input));
  assert.ok(paths.every(path => path.attributes.fill === '#000000'));
  for (let x = 0; x < 6; x++) assert.equal(paths.some(path => covers(path.attributes.d!, x + 0.5, 0.5)), [0, 2, 4].includes(x));
  assert.ok(paths.some(path => Number(path.attributes['fill-opacity']) < 1));
  assert.throws(() => buildRasterVectorization(pixels(4, 4, () => white, { mode: 'monochrome' })), /No visible shapes/);
});

test('noise removal drops small foreground islands without filling a one-pixel counter', () => {
  const input = bitmap(['###....', '#.#....', '###..#.'], { minArea: 2 });
  const result = buildRasterVectorization(input), paths = checked(result);
  assert.equal(result.omittedPixels, 1); assert.equal(paths.length, 1);
  assert.equal(paths[0]!.path!.filter(command => command.command === 'M').length, 2);
  assert.equal(covers(paths[0]!.attributes.d!, 1.5, 1.5), false);
  assert.throws(() => buildRasterVectorization(bitmap(['#.#'], { minArea: 2 })), /No visible shapes/);
});

test('the original viewport is retained when a smaller working grid is traced', () => {
  const input = bitmap(['##..', '##..', '..##', '..##']);
  input.sourceWidth = 40; input.sourceHeight = 24;
  const result = buildRasterVectorization(input), paths = checked(result);
  assert.equal(result.width, 40); assert.equal(result.height, 24);
  assert.deepEqual(paths[0]!.bounds, { x: 0, y: 0, width: 20, height: 12 });
  assert.deepEqual(paths[1]!.bounds, { x: 20, y: 12, width: 20, height: 12 });
  assert.match(result.svg, /viewBox="0 0 40 24"/);
});

test('contour smoothing emits editable quadratic curves and preserves round counters and sharp corners', () => {
  const input = pixels(64, 64, (x, y) => {
    const distance = Math.hypot(x + 0.5 - 32, y + 0.5 - 32);
    return distance <= 26 && distance >= 9 ? black : [0, 0, 0, 0];
  });
  const exact = buildRasterVectorization(input);
  const smooth = buildRasterVectorization({ ...input, options: { ...input.options, smoothing: 2 } });
  const paths = checked(smooth);
  assert.equal(paths.length, 1);
  assert.ok(paths[0]!.path!.some(command => command.command === 'Q'));
  assert.ok(smooth.nodeCount < exact.nodeCount);
  assert.equal(paths[0]!.path!.filter(command => command.command === 'M').length, 2);
  assert.equal(covers(paths[0]!.attributes.d!, 32, 32), false);
  assert.equal(covers(paths[0]!.attributes.d!, 32, 14), true);
  const rectangle = checked(buildRasterVectorization(bitmap(['#####', '#####', '#####'], { smoothing: 2 })));
  assert.equal(rectangle[0]!.path!.length, 5);
  assert.ok(rectangle[0]!.path!.every(command => command.command !== 'Q'));
});

test('palette reduction and geometry are deterministic and never modify the caller pixel buffer', () => {
  const input = pixels(24, 16, (x, y) => [x * 10, y * 16, (x * 7 + y * 11) % 256, 200 + x % 56], { colors: 4, smoothing: 1 });
  const original = input.rgba.slice();
  const first = buildRasterVectorization(input), second = buildRasterVectorization(input);
  checked(first);
  assert.deepEqual(first, second);
  assert.deepEqual(input.rgba, original);
  assert.ok(first.colorCount <= 4);
});

test('empty, forged, shared, oversized pixel grids and invalid options are rejected before tracing', () => {
  const valid = bitmap(['##', '##']);
  for (const change of [
    { kind: 'unexpected' }, { width: 0 }, { width: 1025 }, { width: 1024, height: 1024 },
    { height: Infinity }, { sourceWidth: 0 }, { sourceWidth: 1 }, { sourceHeight: 40_000_001 },
    { rgba: new Uint8ClampedArray(15) }, { rgba: new Uint8Array(16) },
    { rgba: new Uint8ClampedArray(new SharedArrayBuffer(16)) },
  ]) assert.throws(() => validateRasterVectorizationRequest({ ...valid, ...change } as RasterVectorizationRequest), ImageEditingError);
  for (const change of [
    { mode: 'random' }, { colors: 1 }, { colors: 17 }, { colors: 2.5 }, { threshold: -1 }, { threshold: 256 },
    { smoothing: NaN }, { smoothing: 3 }, { minArea: -1 }, { minArea: 65 }, { alphaThreshold: 255 }, { injected: true },
  ]) assert.throws(() => normalizeRasterVectorizationOptions(change), ImageEditingError);
  assert.deepEqual(normalizeRasterVectorizationOptions(), DEFAULT_RASTER_VECTORIZATION_OPTIONS);
  assert.throws(() => buildRasterVectorization(pixels(2, 2, () => [255, 1, 200, 0])), /No visible shapes/);
});

test('complexity overflow rejects the complete operation instead of returning a truncated SVG', () => {
  const input = pixels(100, 100, (x, y) => (x + y) % 2 ? black : [0, 0, 0, 0]);
  const original = input.rgba.slice();
  assert.throws(() => buildRasterVectorization(input), (error: unknown) => error instanceof ImageEditingError && error.code === 'output-limit');
  assert.deepEqual(input.rgba, original);
  const manyCounters = pixels(140, 140, (x, y) => x % 2 && y % 2 ? [0, 0, 0, 0] : black);
  assert.throws(() => buildRasterVectorization(manyCounters), (error: unknown) => error instanceof ImageEditingError && error.code === 'output-limit');
});

test('worker reply decoding rejects malformed status, metrics and overlong SVG before admission', () => {
  const result = buildRasterVectorization(bitmap(['##', '##']));
  const reply = { kind: 'raster-vectorization/1', status: 'completed', result };
  assert.equal(decodeRasterVectorizationReply(reply), reply);
  for (const malformed of [null, {}, { ...reply, kind: 'wrong' }, { ...reply, result: null },
    ...[{ pathCount: 0 }, { nodeCount: 12_001 }, { colorCount: 17 }, { colorCount: 2 }, { width: Infinity },
      { omittedPixels: -1 }, { svg: 'x'.repeat(RASTER_VECTORIZATION_MAX_SVG_BYTES + 1) }].map(change => ({ ...reply, result: { ...result, ...change } })),
    { kind: 'raster-vectorization/1', status: 'failed', code: 'stale-session', message: 'Unexpected code' },
    { kind: 'raster-vectorization/1', status: 'failed', code: 'invalid-source', message: 'x'.repeat(2049) },
  ]) assert.equal(decodeRasterVectorizationReply(malformed), undefined);
  const failure = { kind: 'raster-vectorization/1', status: 'failed', code: 'output-limit', message: 'Too many nodes' };
  assert.equal(decodeRasterVectorizationReply(failure), failure);
});

test('tracing a selection keeps each thin line at the original offset and scales only the selected grid', () => {
  const heights = [1, 2, 4, 8, 16];
  const sample = pixels(256, 256, (x, y) => x >= 16 && x < 216 &&
    heights.some((h, i) => y >= 20 + i * 40 && y < 20 + i * 40 + h) ? black : white, { mode: 'monochrome' });
  const region = { x: 1024, y: 768, width: 256, height: 256 };
  const request = { ...sample, region, sourceWidth: 4096, sourceHeight: 3072 };
  const result = buildRasterVectorization(request);
  assert.equal(result.pathCount, 5);
  assert.match(result.svg, /viewBox="0 0 4096 3072"/);
  heights.forEach((h, i) => {
    const y = 788 + i * 40;
    assert.ok(result.svg.includes('M1040 ' + y + ' L1240 ' + y + ' L1240 ' + (y + h) + ' L1040 ' + (y + h) + ' Z'));
  });
  const scaled = buildRasterVectorization({ ...request, region: { ...region, width: 512, height: 1024 } });
  assert.match(scaled.svg, /M1056 848 L1456 848 L1456 852 L1056 852 Z/);
  for (const bad of [{ x: -1 }, { y: .5 }, { x: 3841 }, { y: 2900 }, { width: 255 }, { height: Infinity }]) {
    assert.throws(() => buildRasterVectorization({ ...request, region: { ...region, ...bad } }), ImageEditingError);
  }
});

test('manuscript ink adapts to shaded paper, preserves a faint accent and excludes transparent RGB', () => {
  const page = pixels(128, 40, (x, y) => {
    if (y === 0) return [0, 0, 0, 0];
    const ink = (x === 106 && y === 5) || ((x === 25 || x === 106) && y >= 10 && y <= 32);
    const v = 108 + x - (ink ? 26 : 0);
    return [v + 10, v, v - 21, 255];
  });
  const settings = { contrast: 18, radius: 5, minArea: 1 };
  const mask = detectManuscriptInk({ grid: page, settings });
  assert.equal(mask.filter(Boolean).length, 47);
  assert.equal(mask[5 * page.width + 106], 1);
  assert.equal(mask[21 * page.width + 25], 1);
  assert.equal(mask[21 * page.width + 106], 1);
  assert.equal(detectManuscriptInk({ grid: page, settings: { ...settings, contrast: 45 } }).some(Boolean), false);
  assert.equal(detectManuscriptInk({ grid: page, settings: { ...settings, minArea: 2 } }).filter(Boolean).length, 46);
  assert.throws(() => detectManuscriptInk({ grid: page, settings: { ...settings, radius: Infinity } }));
  assert.throws(() => detectManuscriptInk({ grid: { ...page, width: 0 }, settings }));
});

test('manual ink survives re-detection, repairs a pen gap, keeps a letter counter and maps into the page', () => {
  const grid = pixels(32, 24, (x, y) => {
    const letter = x >= 5 && x <= 15 && y >= 6 && y <= 18 && (x === 5 || x === 15 || y === 6 || y === 18);
    return (letter && !(y === 6 && x >= 8 && x <= 11)) || x === 26 && y >= 4 && y <= 10 ? black : white;
  });
  grid.sourceWidth = 160; grid.sourceHeight = 120;
  grid.region = { x: 20, y: 30, width: 64, height: 48 };
  const original = grid.rgba.slice();
  const edits = new Int8Array(grid.width * grid.height);
  paintInk(edits, grid.width, { x: 8, y: 6 }, { x: 11, y: 6 }, 0, 'add');
  paintInk(edits, grid.width, { x: 26, y: 4 }, { x: 26, y: 10 }, 1, 'erase');
  paintInk(edits, grid.width, { x: 12, y: 3 }, { x: 12, y: 3 }, 0, 'add');
  const before = edits.slice();
  for (const contrast of [10, 55]) {
    const mask = detectManuscriptInk({ grid, settings: { contrast, minArea: 3, radius: 5 } });
    const trace = inkTraceRequest(grid, mask, edits, 0);
    const paths = checked(buildRasterVectorization(trace));
    assert.equal(paths.length, 2);
    assert.ok(paths.some(p => covers(p.attributes.d!, 45, 37)), 'manual single-pixel accent');
    assert.ok(paths.some(p => covers(p.attributes.d!, 41, 43)), 'repaired top');
    assert.ok(!paths.some(p => covers(p.attributes.d!, 41, 55)), 'transparent counter');
    assert.ok(!paths.some(p => covers(p.attributes.d!, 73, 43)), 'excluded stain');
    assert.equal(paths[1].path!.filter(p => p.command === 'M').length, 2);
    assert.deepEqual(inkPixels(grid, mask, edits, 'source'), original);
    assert.notDeepEqual(inkPixels(grid, mask, edits, 'overlay'), trace.rgba);
    assert.deepEqual(grid.rgba, original);
    assert.deepEqual(edits, before);
  }
  paintInk(edits, grid.width, { x: 26, y: 4 }, { x: 26, y: 10 }, 1, 'restore');
  const mask = detectManuscriptInk({ grid, settings: { contrast: 15, minArea: 1, radius: 5 } });
  assert.equal(checked(buildRasterVectorization(inkTraceRequest(grid, mask, edits, 0))).length, 3);
});

test('ink brush clips at edges, does not wrap and rejects mismatched masks', () => {
  const grid = pixels(9, 6, () => white);
  const edits = new Int8Array(54);
  paintInk(edits, 9, { x: 0, y: 0 }, { x: 0, y: 5 }, 1, 'add');
  assert.equal(edits.filter(Boolean).length, 12);
  assert.equal(edits[8], 0);
  assert.throws(() => inkTraceRequest(grid, new Uint8Array(4), edits, 1));
  assert.equal(detectManuscriptInk({ grid, settings: { contrast: 1, minArea: 1, radius: 64 } }).some(Boolean), false);
});
