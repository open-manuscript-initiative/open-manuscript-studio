import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_IMAGE_EDITS, DEFAULT_RASTER_TONE,
  ImageEditingError,
  applyImageEditTones,
  hasImageEdits,
  imageEditDimensions,
  normalizeImageEditingState,
  normalizeImageEdits,
  sameImageEditGeometry,
  type ImageEditRecipe, type RasterToneRecipe,
} from '../src/model/imageEditing.ts';
import { imageEditingRenderPlan } from '../src/services/imageEditingWorkerProtocol.ts';
import { pageProjection, rectangleCorners, scanSurface, straightenAngle, suggestScanCrop, validCorners, type ScanCorners } from '../src/model/scanCorrection.ts';
import { exceedsImageLimits, largestRasterOutput, printAdvice } from '../src/model/rasterOutput.ts';
import { frameImagePlacement, estimateFrameImageDpi } from '../src/model/publicationLayoutDiagnostics.ts';
import type { PublicationFrame } from '../src/model/publicationFrames.ts';

function edits(change: Partial<ImageEditRecipe> = {}): ImageEditRecipe {
  return normalizeImageEdits({ ...structuredClone(DEFAULT_IMAGE_EDITS), ...change });
}

test('image edit recipes have an independent, neutral default and retain the caller input', () => {
  const input = structuredClone(DEFAULT_IMAGE_EDITS);
  const before = structuredClone(input);
  const normalized = normalizeImageEdits(input);
  assert.deepEqual(normalized, before);
  assert.equal(hasImageEdits(normalized), false);
  assert.notEqual(normalized, input);
  assert.notEqual(normalized.crop, input.crop);
  assert.deepEqual(input, before);
  assert.equal(hasImageEdits(edits({ brightness: 1 })), true);
  assert.equal(hasImageEdits(edits({ flipX: true })), true);
  assert.equal(hasImageEdits(edits({ grayscale: true })), true);
});

test('invalid crop bounds, non-finite adjustments and mistyped values are rejected before rendering', () => {
  const invalid = [
    { crop: null },
    { crop: { x: -0.01, y: 0, width: 1, height: 1 } },
    { crop: { x: 0, y: 0, width: 0, height: 1 } },
    { crop: { x: 0.5, y: 0, width: 0.6, height: 1 } },
    { crop: { x: 0, y: 0.5, width: 1, height: 0.6 } },
    { crop: { x: Number.NaN, y: 0, width: 1, height: 1 } },
    { crop: { x: 0, y: 0, width: Infinity, height: 1 } },
    { rotation: 181 },
    { rotation: -181 },
    { rotation: Number.NaN },
    { rotation: null },
    { brightness: -101 },
    { contrast: 101 },
    { saturation: Infinity },
    { flipX: 'false' },
    { flipY: 1 },
    { grayscale: null },
    { outputWidth: 0 },
    { outputWidth: 4.5 },
    { outputWidth: 16_385 },
    { crop: { x: 0, y: 0, width: 1, height: 1, unknown: true } },
    { remoteUploadUrl: 'https://example.test/image' },
  ];
  for (const change of invalid) {
    assert.throws(() => normalizeImageEdits({ ...DEFAULT_IMAGE_EDITS, ...change }),
      ImageEditingError, JSON.stringify(change));
  }
});

test('crop sizing uses source pixel edges, including fractional normalized coordinates', () => {
  const result = imageEditDimensions(400, 200, edits({
    crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
  }));
  assert.deepEqual(result, {
    width: 200, height: 100,
    crop: { x: 100, y: 50, width: 200, height: 100 },
    rotatedWidth: 200, rotatedHeight: 100,
  });
  const fractional = imageEditDimensions(5, 3, edits({
    crop: { x: 0.2, y: 0, width: 0.6, height: 1 },
  }));
  assert.deepEqual(fractional.crop, { x: 1, y: 0, width: 3, height: 3 });
  assert.deepEqual([fractional.width, fractional.height], [3, 3]);
});

test('quarter turns swap axes exactly and arbitrary rotation expands the pixel bounds', () => {
  for (const rotation of [90, -90]) {
    const result = imageEditDimensions(400, 200, edits({ rotation }));
    assert.deepEqual([result.width, result.height], [200, 400]);
  }
  for (const rotation of [180, -180]) {
    const result = imageEditDimensions(400, 200, edits({ rotation }));
    assert.deepEqual([result.width, result.height], [400, 200]);
  }
  const diagonal = imageEditDimensions(100, 100, edits({ rotation: 45 }));
  assert.deepEqual([diagonal.width, diagonal.height], [142, 142]);
  const mirrored = imageEditDimensions(400, 200, edits({ flipX: true, flipY: true }));
  assert.deepEqual([mirrored.width, mirrored.height], [400, 200]);
});

test('resizing follows the rotated crop proportions and never invents source resolution', () => {
  const resized = imageEditDimensions(400, 200, edits({ rotation: 90, outputWidth: 100 }));
  assert.deepEqual([resized.width, resized.height], [100, 200]);
  assert.deepEqual([resized.rotatedWidth, resized.rotatedHeight], [200, 400]);
  assert.throws(() => imageEditDimensions(400, 200, edits({ outputWidth: 401 })),
    (error: unknown) => error instanceof ImageEditingError && error.code === 'output-limit');
});

test('invalid and oversized source dimensions cannot reach bitmap allocation', () => {
  for (const [width, height] of [[0, 100], [-1, 100], [100, 1.5], [Infinity, 1],
    [Number.NaN, 1], [10_000, 4_001]]) {
    assert.throws(() => imageEditDimensions(width!, height!, edits()), ImageEditingError);
  }
});

test('bounded previews can inspect a large source while full output must fit explicit resource limits', () => {
  const preview = imageEditingRenderPlan(8_000, 4_000, edits(), 1_600);
  assert.deepEqual([preview.width, preview.height], [1_600, 800]);
  assert.throws(() => imageEditingRenderPlan(8_000, 4_000, edits()),
    (error: unknown) => error instanceof ImageEditingError && error.code === 'output-limit');
  const downsampled = imageEditingRenderPlan(8_000, 4_000, edits({ outputWidth: 4_000 }));
  assert.deepEqual([downsampled.width, downsampled.height], [4_000, 2_000]);
  assert.throws(() => imageEditingRenderPlan(20_000, 1, edits()), ImageEditingError);
  for (const limit of [0, -1, 1.5, 1_601, Infinity]) {
    assert.throws(() => imageEditingRenderPlan(400, 200, edits(), limit), ImageEditingError);
  }
});

test('portable editing profiles retain distinct source and derivative identities and validated geometry', () => {
  const state = {
    version: 1,
    source: { assetId: 'original-asset', mediaType: 'image/png', fileName: 'original.png', width: 400, height: 200, displayWidth: 200, displayHeight: 100 },
    recipe: edits({ crop: { x: 0.5, y: 0, width: 0.5, height: 1 }, rotation: 90 }),
    renderedAssetId: 'edited-asset',
  };
  const normalized = normalizeImageEditingState(state);
  assert.deepEqual(normalized, state);
  assert.notEqual(normalized.source, state.source);
  assert.notEqual(normalized.recipe, state.recipe);
  for (const invalid of [
    { ...state, version: 2 },
    { ...state, renderedAssetId: state.source.assetId },
    { ...state, source: { ...state.source, width: 0 } },
    { ...state, source: { ...state.source, mediaType: 'application/pdf' } },
    { ...state, source: { ...state.source, assetId: '../asset\n' } },
    { ...state, source: { ...state.source, width: 10_000, height: 4_001 } },
    { ...state, source: { ...state.source, dataUrl: 'https://example.test/original.png' } },
    { ...state, source: { ...state.source, dataUrl: 'data:image/png;base64,c2VjcmV0' } },
    { ...state, source: { ...state.source, arbitrary: true } },
    { ...state, recipe: edits({ outputWidth: 500 }) },
  ]) assert.throws(() => normalizeImageEditingState(invalid), ImageEditingError);
});

test('vector dimensions retain fractional coordinates and scale up without changing raster rules', () => {
  const recipe = edits({ crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 }, outputWidth: 1000 });
  const result = imageEditDimensions(100.5, 50.25, recipe, { vector: true });
  for (const [key, expected] of Object.entries({ x: 10.05, y: 10.05, width: 50.25, height: 25.125 })) {
    assert.ok(Math.abs(result.crop[key as keyof typeof result.crop] - expected) < 1e-10);
  }
  assert.equal(result.width, 1000);
  assert.ok(Math.abs(result.height - 500) < 1e-10);
  assert.throws(() => imageEditDimensions(100.5, 50.25, recipe), ImageEditingError);
  assert.throws(() => imageEditDimensions(100, 50, recipe), ImageEditingError);
  for (const [width, height] of [[Number.MIN_VALUE, Number.MIN_VALUE], [Infinity, 1], [1, Number.NaN], [0, 1]]) {
    assert.throws(() => imageEditDimensions(width!, height!, edits({ crop: { x: 0, y: 0, width: 0.1, height: 0.1 } }), { vector: true }), ImageEditingError);
  }
});

test('SVG authoring profiles keep independent object drafts and reject invalid vector drafts', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100.5" height="50.25"><path d="M0 0L10 0L0 10Z"/></svg>';
  const state = { version: 1, source: { assetId: 'original-svg', mediaType: 'image/svg+xml', width: 100.5, height: 50.25,
    dataUrl: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` }, recipe: edits({ outputWidth: 402 }),
    renderedAssetId: 'edited-svg', vector: { version: 1, svg } };
  assert.deepEqual(normalizeImageEditingState(state), state);
  for (const vector of [{ version: 2, svg }, { version: 1, svg: '' }, { version: 1, svg, extra: true }]) {
    assert.throws(() => normalizeImageEditingState({ ...state, vector }), ImageEditingError);
  }
});

test('traced SVG profiles retain raster originals while applying vector sizing to their editable artwork', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path d="M0 0L10 0L0 10Z"/></svg>';
  for (const mediaType of ['image/png', 'image/jpeg', 'image/webp']) {
    const state = { version: 1, source: { assetId: 'raster-original', mediaType, width: 100, height: 50 },
      recipe: edits({ crop: { x: .1, y: .1, width: .5, height: .5 }, outputWidth: 1000 }),
      renderedAssetId: 'traced-svg', vector: { version: 1, svg } };
    assert.deepEqual(normalizeImageEditingState(state), state);
    // The original still describes raster pixels even when its derivative is vector.
    assert.throws(() => normalizeImageEditingState({ ...state, source: { ...state.source, width: 100.5 } }), ImageEditingError);
    assert.throws(() => normalizeImageEditingState({ ...state, source: { ...state.source, height: .5 } }), ImageEditingError);
    assert.throws(() => normalizeImageEditingState({ ...state, vector: undefined }), ImageEditingError);
    assert.throws(() => normalizeImageEditingState({ ...state, vector: { version: 1, svg: '' } }), ImageEditingError);
    assert.throws(() => normalizeImageEditingState({ ...state, recipe: edits({ outputWidth: 8000 }) }), ImageEditingError);
    assert.throws(() => normalizeImageEditingState({ ...state, renderedAssetId: state.source.assetId }), ImageEditingError);
  }
});

test('tone changes are distinguishable from coordinate changes for annotated images', () => {
  const original = edits();
  assert.equal(sameImageEditGeometry(original, edits({ brightness: 40, contrast: -12, saturation: 20, grayscale: true })), true);
  for (const changed of [edits({ rotation: 90 }), edits({ flipX: true }), edits({ flipY: true }),
    edits({ outputWidth: 50 }), edits({ crop: { x: 0.25, y: 0, width: 0.75, height: 1 } })]) {
    assert.equal(sameImageEditGeometry(original, changed), false);
  }
});

test('neutral adjustments preserve every channel, including transparent pixels', () => {
  const pixels = new Uint8ClampedArray([0, 100, 255, 0, 17, 91, 143, 127, 255, 255, 255, 255]);
  const original = pixels.slice();
  applyImageEditTones(pixels, edits());
  assert.deepEqual(pixels, original);
});

test('brightness is bounded and does not change alpha', () => {
  const pixels = new Uint8ClampedArray([100, 50, 0, 127, 240, 250, 255, 255]);
  applyImageEditTones(pixels, edits({ brightness: 20 }));
  assert.deepEqual(Array.from(pixels), [151, 101, 51, 127, 255, 255, 255, 255]);
  applyImageEditTones(pixels, edits({ brightness: -100 }));
  assert.deepEqual(Array.from(pixels), [0, 0, 0, 127, 0, 0, 0, 255]);
});

test('contrast operates around the midpoint without altering transparency', () => {
  const pixels = new Uint8ClampedArray([0, 128, 255, 63]);
  applyImageEditTones(pixels, edits({ contrast: -100 }));
  assert.deepEqual(Array.from(pixels), [128, 128, 128, 63]);
  const strong = new Uint8ClampedArray([64, 128, 192, 255]);
  applyImageEditTones(strong, edits({ contrast: 100 }));
  assert.deepEqual(Array.from(strong), [1, 129, 255, 255]);
});

test('grayscale and zero saturation use luminance and preserve alpha', () => {
  const source = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 127, 0, 0, 255, 0]);
  const gray = source.slice();
  const desaturated = source.slice();
  applyImageEditTones(gray, edits({ grayscale: true }));
  applyImageEditTones(desaturated, edits({ saturation: -100 }));
  assert.deepEqual(Array.from(gray), [54, 54, 54, 255, 182, 182, 182, 127, 18, 18, 18, 0]);
  assert.deepEqual(desaturated, gray);
  assert.deepEqual(Array.from(source), [255, 0, 0, 255, 0, 255, 0, 127, 0, 0, 255, 0]);
});

test('the largest suggested raster fits both limits after integer rounding and never enlarges a crop', () => {
  const size = imageEditDimensions(4961, 7016, edits());
  assert.deepEqual(largestRasterOutput(size), { width: 3363, height: 4756 });
  assert.equal(exceedsImageLimits(imageEditDimensions(4961, 7016, edits({ outputWidth: 3364 }))), true);
  for (const [w, h, rotation] of [[4961,7016,90], [5600,4700,32], [20000,20,0], [30,20000,0], [12,7,0]]) {
    const native = imageEditDimensions(w, h, edits({ rotation }));
    const fit = largestRasterOutput(native)!;
    assert.ok(fit.width <= native.width);
    assert.equal(exceedsImageLimits(fit), false);
    assert.equal(imageEditDimensions(w, h, edits({ rotation, outputWidth: fit.width })).height, fit.height);
    if (fit.width < Math.min(native.width, 16384)) {
      assert.ok(exceedsImageLimits(imageEditDimensions(w, h, edits({ rotation, outputWidth: fit.width + 1 }))));
    }
  }
});

test('print advice follows the placed image, crop, resizing and lower transformed axis of the frame', () => {
  const frame = { widthMm: 150, heightMm: 100 } as PublicationFrame;
  const source = { width: 2400, height: 1600 };
  const cropped = imageEditDimensions(source.width, source.height, edits({ crop: { x: .25, y: .25, width: .5, height: .5 } }));
  assert.equal(estimateFrameImageDpi(frame, source), 406.4);
  const placed = frameImagePlacement(frame, cropped)!;
  assert.deepEqual(placed, { width: 150, height: 100, ppi: 203.2 });
  assert.deepEqual(printAdvice(cropped.width, placed.ppi, 300), { low: true, requiredPixels: 1772, maxWidthMm: 101.6 });
  assert.equal(printAdvice(cropped.width, placed.ppi, 200).low, false);
  assert.equal(estimateFrameImageDpi({ ...frame, widthMm: 75 }, cropped), 406.4);
  frame.graphicTransform = { widthMm: 150, heightMm: 200, intrinsicWidthMm: 150, intrinsicHeightMm: 100,
    rotation: 17, offsetXMm: 10, offsetYMm: -7, keepAspectRatio: false };
  assert.deepEqual(frameImagePlacement(frame, cropped), { width: 150, height: 200, ppi: 101.6 });
});

test('deskew measures oriented pixels, respects mirrors and preserves the nearest quarter turn', () => {
  const size = { width: 800, height: 400 };
  const a = { x: .1, y: .1 }, b = { x: .6, y: .2 };
  assert.equal(straightenAngle(a, b, size, edits()), -5.710593);
  assert.equal(straightenAngle(b, a, size, edits()), -5.710593);
  assert.equal(straightenAngle(a, b, size, edits({ rotation: 90 })), 84.289407);
  assert.equal(straightenAngle(a, b, size, edits({ flipY: true })), 5.710593);
  assert.equal(straightenAngle(a, b, size, edits({ flipX: true })), 5.710593);
  assert.equal(straightenAngle(a, { x: .125, y: .6 }, size, edits()), 5.710593);
  assert.equal(straightenAngle(a, a, size, edits()), undefined);
});

test('trim proposes a bounded crop on light, dark and transparent backgrounds and refuses ambiguous borders', () => {
  for (const [grey, alpha] of [[255, 255], [3, 255], [0, 0]]) {
    const data = new Uint8ClampedArray(100 * 80 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([grey, grey, grey, alpha], i);
    const image = { data, width: 100, height: 80 };
    assert.equal(suggestScanCrop(image, 12, 1), undefined);
    for (const [x, y] of [[2, 20], [90, 60], [40, 10]]) data.set([179, 30, 70, 255], (100 * y + x) * 4);
    assert.deepEqual(suggestScanCrop(image, 12, 1), { x: .01, y: 9 / 80, width: .91, height: 53 / 80 });
    assert.deepEqual(suggestScanCrop(image, 12, 5), { x: 0, y: 6 / 80, width: .95, height: 59 / 80 });
    for (let x = 0; x < 100; x++) data.set([128, 128, 128, 255], 4 * x);
    assert.equal(suggestScanCrop(image, 12, 1), undefined);
  }
});

test('inverse perspective maps all corners and the diagonal intersection, then applies crop, rotation and limits', () => {
  const corners: ScanCorners = [{ x: .2, y: .1 }, { x: .8, y: .1 }, { x: 1, y: .9 }, { x: 0, y: .9 }];
  const size = { width: 800, height: 600 };
  assert.deepEqual(scanSurface(size, corners), { width: 800, height: 506 });
  const m = pageProjection(size, corners);
  for (const [i, p] of [...rectangleCorners(edits().crop), { x: .5, y: .5 }].entries()) {
    const x = (m.xx * p.x + m.xy * p.y + m.x) / (1 + m.g * p.x + m.h * p.y);
    const y = (m.yx * p.x + m.yy * p.y + m.y) / (1 + m.g * p.x + m.h * p.y);
    const target = corners[i] ?? { x: .5, y: .4 };
    assert.ok(Math.abs(x - target.x * size.width) < 1e-8 && Math.abs(y - target.y * size.height) < 1e-8);
  }
  const plan = imageEditingRenderPlan(800, 600, edits({ crop: { x: .25, y: 0, width: .5, height: 1 }, rotation: 90 }), 253, corners);
  assert.deepEqual([plan.width, plan.height], [253, 200]);
  assert.throws(() => imageEditingRenderPlan(8000, 4000, edits(), undefined, corners), ImageEditingError);
  assert.throws(() => imageEditingRenderPlan(8000, 5001, edits(), 800, corners), ImageEditingError);
});

test('only strict v2 raster profiles retain a convex scan mapping, independently of v1 and the input', () => {
  const perspective = rectangleCorners({ x: .25, y: .25, width: .5, height: .5 });
  const state = { version: 2, perspective, source: { assetId: 'original', mediaType: 'image/png', width: 400, height: 200 },
    recipe: edits(), renderedAssetId: 'edited' };
  const normalized = normalizeImageEditingState(state);
  assert.deepEqual(normalized, state);
  assert.notEqual(normalized.perspective?.[0], perspective[0]);
  const [a, b, c, d] = perspective;
  for (const bad of [[], [a, b, c], [a, c, b, d], [a, d, c, b], [a, b, b, d], [a, b, { x: .3, y: .3 }, d],
    [a, b, { ...c, x: NaN }, d], [a, b, { ...c, remote: true }, d], [a, b, { ...c, y: 1.01 }, d]]) {
    assert.equal(validCorners(bad), false);
    assert.throws(() => imageEditingRenderPlan(400, 200, edits(), 100, bad as ScanCorners), ImageEditingError);
    assert.throws(() => normalizeImageEditingState({ ...state, perspective: bad }), ImageEditingError);
  }
  for (const change of [{ version: 1 }, { version: 3 }, { perspective: undefined }, { recipe: edits({ outputWidth: 201 }) },
    { source: { ...state.source, mediaType: 'image/svg+xml' } }]) {
    assert.throws(() => normalizeImageEditingState({ ...state, ...change }), ImageEditingError);
  }
});

test('advanced raster levels, gamma, gains and monotone curve preserve alpha and use the documented order', () => {
  const tones = (patch: Partial<RasterToneRecipe>) => edits({ tone: { ...DEFAULT_RASTER_TONE, ...patch } });
  const levels = new Uint8ClampedArray([10, 110, 210, 77, 0, 240, 110, 255]);
  applyImageEditTones(levels, tones({ blackPoint: 10, whitePoint: 210 }));
  assert.deepEqual([...levels], [0, 128, 255, 77, 0, 255, 128, 255]);
  const gamma = new Uint8ClampedArray([64, 0, 255, 123]);
  applyImageEditTones(gamma, tones({ gamma: 2 }));
  assert.deepEqual([...gamma], [128, 0, 255, 123]);
  const balance = new Uint8ClampedArray([100, 100, 100, 200]);
  applyImageEditTones(balance, tones({ redGain: 1.5, greenGain: .5 }));
  assert.deepEqual([...balance], [150, 50, 100, 200]);
  const curve = new Uint8ClampedArray([64, 128, 192, 0, 32, 96, 224, 255]);
  applyImageEditTones(curve, tones({ curve: [32, 96, 224] }));
  assert.deepEqual([...curve], [32, 96, 224, 0, 16, 64, 240, 255]);
  const composed = new Uint8ClampedArray([100, 100, 100, 128]);
  applyImageEditTones(composed, edits({ brightness: 10, tone: {
    ...DEFAULT_RASTER_TONE, redGain: 2, blackPoint: 20, whitePoint: 220, gamma: 1, curve: [32, 128, 192],
  } }));
  assert.deepEqual([...composed], [255, 115, 115, 128]);
  assert.equal(tones({}).tone, undefined);
  assert.equal(hasImageEdits(tones({})), false);
  assert.equal(sameImageEditGeometry(tones({ gamma: 2 }), DEFAULT_IMAGE_EDITS), true);
});

test('advanced raster tone rejects crossing levels, nonmonotone curves, unknown and nonfinite fields', () => {
  for (const patch of [
    { blackPoint: 128, whitePoint: 128 }, { blackPoint: 160, whitePoint: 100 }, { blackPoint: .5 },
    { gamma: 0 }, { gamma: Infinity }, { redGain: 2.01 }, { greenGain: .49 },
    { curve: [64, 128, 127] }, { curve: [64, 128] }, { curve: [64, 128, 256] }, { unknown: 1 },
  ]) assert.throws(() => normalizeImageEdits({ tone: { ...DEFAULT_RASTER_TONE, ...patch } }), ImageEditingError);
  const state = { version: 3, source: { assetId: 'original', mediaType: 'image/png', width: 10, height: 8 },
    renderedAssetId: 'edited', recipe: { tone: { ...DEFAULT_RASTER_TONE, gamma: 2 } } };
  assert.equal(normalizeImageEditingState(state).version, 3);
  assert.equal(normalizeImageEditingState({ ...state, perspective: rectangleCorners(DEFAULT_IMAGE_EDITS.crop) }).version, 3);
  for (const patch of [
    { version: 1 }, { version: 2, perspective: rectangleCorners(DEFAULT_IMAGE_EDITS.crop) }, { recipe: { tone: DEFAULT_RASTER_TONE } },
    { source: { ...state.source, mediaType: 'image/svg+xml' } }, { vector: { version: 1, svg: '<svg/>' } },
  ]) assert.throws(() => normalizeImageEditingState({ ...state, ...patch }), ImageEditingError);
});
