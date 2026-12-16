import { scanSurface, validCorners, type ScanCorners } from './scanCorrection';
import { normalizeWordPictureLayout, type WordPictureLayout } from './wordPictureLayout';

export const IMAGE_EDIT_MAX_SOURCE_BYTES = 32 * 1024 * 1024;
export const IMAGE_EDIT_MAX_SOURCE_PIXELS = 40_000_000;
export const IMAGE_EDIT_MAX_OUTPUT_PIXELS = 16_000_000;
export const IMAGE_EDIT_MAX_OUTPUT_EDGE = 16_384;
export const IMAGE_EDIT_MAX_OUTPUT_BYTES = 25 * 1024 * 1024;
export const IMAGE_EDIT_MAX_PREVIEW_EDGE = 1_600;

export type ImageEditingErrorCode =
  | 'invalid-recipe' | 'invalid-state' | 'invalid-source' | 'unsupported-source'
  | 'source-limit' | 'output-limit' | 'decode-failed' | 'render-failed'
  | 'cancelled' | 'timeout' | 'busy' | 'unsupported-browser'
  | 'source-unavailable' | 'source-mismatch' | 'unsupported-format' | 'stale-session' | 'geometry-locked';

export class ImageEditingError extends Error {
  readonly code: ImageEditingErrorCode;
  constructor(code: ImageEditingErrorCode, message: string) {
    super(message);
    this.name = 'ImageEditingError';
    this.code = code;
  }
}

export interface RasterToneRecipe {
  blackPoint: number;
  whitePoint: number;
  /** Values above 1 brighten midtones. */
  gamma: number;
  redGain: number;
  greenGain: number;
  blueGain: number;
  /** Output values at fixed input points 64, 128 and 192. */
  curve: readonly [number, number, number];
}

export const DEFAULT_RASTER_TONE: Readonly<RasterToneRecipe> = Object.freeze({
  blackPoint: 0, whitePoint: 255, gamma: 1, redGain: 1, greenGain: 1, blueGain: 1,
  curve: Object.freeze([64, 128, 192] as const),
});

/** Crop is relative to the EXIF-oriented original, before flips and rotation. */
export interface ImageEditRecipe {
  crop: { x: number; y: number; width: number; height: number };
  /** Degrees clockwise, with a transparent bounding rectangle. */
  rotation: number;
  flipX: boolean;
  flipY: boolean;
  brightness: number;
  contrast: number;
  saturation: number;
  grayscale: boolean;
  /** Advanced raster-only tone controls; absent for identity. */
  tone?: RasterToneRecipe;
  /** Width after rotation. Omitted means no intentional resampling. */
  outputWidth?: number;
}

/** Physical SVG viewport in CSS pixels, separate from the immutable source. */
export interface VectorArtboard { width: number; height: number }

export function normalizeVectorArtboard(value: unknown): VectorArtboard {
  if (!record(value)) throw new ImageEditingError('invalid-state', 'Invalid artboard.');
  exactKeys(value, ['width', 'height'], 'invalid-state');
  const width = boundedNumber(value.width, 1, IMAGE_EDIT_MAX_OUTPUT_EDGE, 'Artboard width', 'invalid-state');
  const height = boundedNumber(value.height, 1, IMAGE_EDIT_MAX_OUTPUT_EDGE, 'Artboard height', 'invalid-state');
  if (width * height > IMAGE_EDIT_MAX_OUTPUT_PIXELS) throw new ImageEditingError('output-limit', 'The artboard is too large.');
  return { width, height };
}

export interface ImageEditingState {
  version: 1 | 2 | 3;
  /** Required in v2 and optional in v3. Crop and traced paths use the rectified page. */
  perspective?: ScanCorners;
  source: {
    assetId: string;
    mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';
    fileName?: string;
    width: number;
    height: number;
    displayWidth?: number;
    displayHeight?: number;
    wordPicture?: WordPictureLayout;
    /** Authoring JSON fallback. Public exports must exclude this entire profile. */
    dataUrl?: string;
  };
  recipe: ImageEditRecipe;
  renderedAssetId: string;
  /** Editable vector artwork before global crop, transforms and tone controls.
   * Raster tracing keeps its immutable raster source and stores the traced SVG here. */
  vector?: { version: 1; svg: string };
}

export const DEFAULT_IMAGE_EDITS: Readonly<ImageEditRecipe> = Object.freeze({
  crop: Object.freeze({ x: 0, y: 0, width: 1, height: 1 }),
  rotation: 0, flipX: false, flipY: false,
  brightness: 0, contrast: 0, saturation: 0, grayscale: false,
});

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], code: ImageEditingErrorCode): void {
  if (Object.keys(value).some(key => !keys.includes(key))) {
    throw new ImageEditingError(code, 'The image editing profile contains an unknown field.');
  }
}

function boundedNumber(value: unknown, min: number, max: number, label: string,
  code: ImageEditingErrorCode = 'invalid-recipe'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new ImageEditingError(code, `${label} must be a finite number between ${min} and ${max}.`);
  }
  return Object.is(value, -0) ? 0 : value;
}

function flag(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new ImageEditingError('invalid-recipe', `${label} must be a boolean.`);
  return value;
}

/** Missing controls use defaults; provided controls are never silently clamped. */
export function normalizeImageEdits(value: unknown): ImageEditRecipe {
  if (value === undefined) value = {};
  if (!record(value)) throw new ImageEditingError('invalid-recipe', 'Image edits must be an object.');
  exactKeys(value, ['crop', 'rotation', 'flipX', 'flipY', 'brightness', 'contrast', 'saturation', 'grayscale', 'outputWidth', 'tone'], 'invalid-recipe');
  const rawCrop = value.crop === undefined ? DEFAULT_IMAGE_EDITS.crop : value.crop;
  if (!record(rawCrop)) throw new ImageEditingError('invalid-recipe', 'The crop rectangle is invalid.');
  exactKeys(rawCrop, ['x', 'y', 'width', 'height'], 'invalid-recipe');
  const crop = {
    x: boundedNumber(rawCrop.x, 0, 1, 'Crop x'),
    y: boundedNumber(rawCrop.y, 0, 1, 'Crop y'),
    width: boundedNumber(rawCrop.width, 0, 1, 'Crop width'),
    height: boundedNumber(rawCrop.height, 0, 1, 'Crop height'),
  };
  // Permit only floating-point addition noise at the far edge, not an actual
  // out-of-bounds rectangle. Canonicalize that noise for stable persistence.
  if (crop.width <= 0 || crop.height <= 0 || crop.x >= 1 || crop.y >= 1 ||
      crop.x + crop.width > 1 + Number.EPSILON * 4 || crop.y + crop.height > 1 + Number.EPSILON * 4) {
    throw new ImageEditingError('invalid-recipe', 'The crop must have positive area and stay inside the source image.');
  }
  crop.width = Math.min(crop.width, 1 - crop.x);
  crop.height = Math.min(crop.height, 1 - crop.y);
  let rotation = boundedNumber(value.rotation === undefined ? 0 : value.rotation, -180, 180, 'Rotation');
  if (rotation === -180) rotation = 180;
  const result: ImageEditRecipe = {
    crop, rotation,
    flipX: flag(value.flipX === undefined ? false : value.flipX, 'Horizontal flip'),
    flipY: flag(value.flipY === undefined ? false : value.flipY, 'Vertical flip'),
    brightness: boundedNumber(value.brightness === undefined ? 0 : value.brightness, -100, 100, 'Brightness'),
    contrast: boundedNumber(value.contrast === undefined ? 0 : value.contrast, -100, 100, 'Contrast'),
    saturation: boundedNumber(value.saturation === undefined ? 0 : value.saturation, -100, 100, 'Saturation'),
    grayscale: flag(value.grayscale === undefined ? false : value.grayscale, 'Grayscale'),
  };
  if (value.tone !== undefined) {
    const tone = normalizeRasterTone(value.tone);
    if (tone) result.tone = tone;
  }
  if (value.outputWidth !== undefined) {
    const width = boundedNumber(value.outputWidth, 1, IMAGE_EDIT_MAX_OUTPUT_EDGE, 'Output width');
    if (!Number.isSafeInteger(width)) throw new ImageEditingError('invalid-recipe', 'Output width must be a whole number of pixels.');
    result.outputWidth = width;
  }
  return result;
}

/** Validate the v3 controls without silently clipping or sorting an imported recipe.
 * Identity has no persisted tone field and keeps legacy profile compatibility. */
export function normalizeRasterTone(value: unknown): RasterToneRecipe | undefined {
  if (!record(value)) throw new ImageEditingError('invalid-recipe', 'Raster tone controls must be an object.');
  exactKeys(value, ['blackPoint', 'whitePoint', 'gamma', 'redGain', 'greenGain', 'blueGain', 'curve'], 'invalid-recipe');
  const whole = (value: unknown, min: number, max: number, name: string) => {
    const n = boundedNumber(value, min, max, name);
    if (!Number.isInteger(n)) throw new ImageEditingError('invalid-recipe', name + ' must be a whole number.');
    return n;
  };
  const blackPoint = whole(value.blackPoint, 0, 254, 'Black point');
  const whitePoint = whole(value.whitePoint, 1, 255, 'White point');
  if (blackPoint >= whitePoint) throw new ImageEditingError('invalid-recipe', 'Black point must be below white point.');
  if (!Array.isArray(value.curve) || value.curve.length !== 3) throw new ImageEditingError('invalid-recipe', 'Expected three tone curve ordinates.');
  const curve = [whole(value.curve[0], 0, 255, 'Curve shadows'), whole(value.curve[1], 0, 255, 'Curve midtones'),
    whole(value.curve[2], 0, 255, 'Curve highlights')] as const;
  if (curve[0] > curve[1] || curve[1] > curve[2]) throw new ImageEditingError('invalid-recipe', 'Tone curve must be nondecreasing.');
  const tone = { blackPoint, whitePoint, gamma: boundedNumber(value.gamma, .1, 5, 'Midtone gamma'),
    redGain: boundedNumber(value.redGain, .5, 2, 'Red gain'),
    greenGain: boundedNumber(value.greenGain, .5, 2, 'Green gain'),
    blueGain: boundedNumber(value.blueGain, .5, 2, 'Blue gain'), curve };
  return JSON.stringify(tone) === JSON.stringify(DEFAULT_RASTER_TONE) ? undefined : tone;
}

/** Compose each advanced channel once into a floating-point lookup table.
 * Gains precede input levels, gamma and the piecewise-linear curve; legacy
 * brightness/contrast/saturation then run on the resulting display RGB. */
function rasterToneLookup(tone: RasterToneRecipe): Float64Array[] {
  const x = [0, 64, 128, 192, 255];
  const y = [0, ...tone.curve, 255];
  return [tone.redGain, tone.greenGain, tone.blueGain].map(gain => Float64Array.from({ length: 256 }, (_, sample) => {
    const normalized = Math.max(0, Math.min(1, (sample * gain - tone.blackPoint) / (tone.whitePoint - tone.blackPoint)));
    const input = 255 * Math.pow(normalized, 1 / tone.gamma);
    const segment = Math.min(3, Math.floor(input / 64));
    return y[segment]! + (input - x[segment]!) * (y[segment + 1]! - y[segment]!) / (x[segment + 1]! - x[segment]!);
  }));
}

export function validateImageEditSourceDimensions(width: number, height: number, options: { vector?: boolean } = {}): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 ||
      (!options.vector && (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)))) {
    throw new ImageEditingError('invalid-source', 'The source image dimensions are invalid.');
  }
  if (width * height > IMAGE_EDIT_MAX_SOURCE_PIXELS) {
    throw new ImageEditingError('source-limit', 'Image editing supports sources up to 40 megapixels.');
  }
}

export interface ImageEditDimensions {
  width: number;
  height: number;
  crop: { x: number; y: number; width: number; height: number };
  rotatedWidth: number;
  rotatedHeight: number;
}

/** Raster crop edges round independently, preserving at least one source pixel.
 * Vector coordinates remain continuous and may be enlarged without resampling.
 * Output limits are checked at rendering, so a large source can still preview. */
export function imageEditDimensions(sourceWidth: number, sourceHeight: number, edits: ImageEditRecipe,
  options: { vector?: boolean } = {}): ImageEditDimensions {
  validateImageEditSourceDimensions(sourceWidth, sourceHeight, options);
  const recipe = normalizeImageEdits(edits);
  const x = options.vector ? recipe.crop.x * sourceWidth : Math.min(sourceWidth - 1, Math.round(recipe.crop.x * sourceWidth));
  const y = options.vector ? recipe.crop.y * sourceHeight : Math.min(sourceHeight - 1, Math.round(recipe.crop.y * sourceHeight));
  const right = options.vector ? (recipe.crop.x + recipe.crop.width) * sourceWidth
    : Math.max(x + 1, Math.min(sourceWidth, Math.round((recipe.crop.x + recipe.crop.width) * sourceWidth)));
  const bottom = options.vector ? (recipe.crop.y + recipe.crop.height) * sourceHeight
    : Math.max(y + 1, Math.min(sourceHeight, Math.round((recipe.crop.y + recipe.crop.height) * sourceHeight)));
  const crop = { x, y, width: right - x, height: bottom - y };
  const radians = recipe.rotation * Math.PI / 180;
  const snap = (n: number) => Math.abs(n) < 1e-12 ? 0 : Math.abs(1 - Math.abs(n)) < 1e-12 ? 1 : Math.abs(n);
  const cos = snap(Math.cos(radians)), sin = snap(Math.sin(radians));
  const rotatedWidth = options.vector ? crop.width * cos + crop.height * sin : Math.max(1, Math.ceil(crop.width * cos + crop.height * sin));
  const rotatedHeight = options.vector ? crop.height * cos + crop.width * sin : Math.max(1, Math.ceil(crop.height * cos + crop.width * sin));
  if (![rotatedWidth, rotatedHeight].every(value => Number.isFinite(value) && value > 0)) {
    throw new ImageEditingError('output-limit', 'The edited image has invalid output dimensions.');
  }
  if (!options.vector && recipe.outputWidth !== undefined && recipe.outputWidth > rotatedWidth) {
    throw new ImageEditingError('output-limit', 'Image editing cannot enlarge the source. Choose a smaller output width.');
  }
  const width = recipe.outputWidth ?? rotatedWidth;
  const height = options.vector ? rotatedHeight * width / rotatedWidth : Math.max(1, Math.round(rotatedHeight * width / rotatedWidth));
  if (![width, height].every(value => Number.isFinite(value) && value > 0)) {
    throw new ImageEditingError('output-limit', 'The edited image has invalid output dimensions.');
  }
  return { width, height, crop, rotatedWidth, rotatedHeight };
}

export function sameImageEditGeometry(a: ImageEditRecipe, b: ImageEditRecipe): boolean {
  const left = normalizeImageEdits(a), right = normalizeImageEdits(b);
  return left.crop.x === right.crop.x && left.crop.y === right.crop.y &&
    left.crop.width === right.crop.width && left.crop.height === right.crop.height &&
    left.rotation === right.rotation && left.flipX === right.flipX && left.flipY === right.flipY &&
    left.outputWidth === right.outputWidth;
}

export function hasImageEdits(value: ImageEditRecipe): boolean {
  const recipe = normalizeImageEdits(value);
  return !sameImageEditGeometry(recipe, DEFAULT_IMAGE_EDITS) || hasImageEditTones(recipe);
}

export function hasImageEditTones(recipe: ImageEditRecipe): boolean {
  return recipe.brightness !== 0 || recipe.contrast !== 0 || recipe.saturation !== 0 || recipe.grayscale || recipe.tone !== undefined;
}

/** Deterministic RGB adjustment shared by previews and committed PNGs.
 * Optional v3 corrections precede contrast (linear around 127.5), brightness (±255), then saturation uses
 * Rec.709 luma coefficients. Clamp/round once at the end; never change alpha.
 * Pixel values are display RGB, not an ICC-preserving print conversion. */
export function applyImageEditTones(data: Uint8ClampedArray, edits: ImageEditRecipe): void {
  const recipe = normalizeImageEdits(edits);
  if (data.length % 4 !== 0) throw new RangeError('Image pixel data must contain complete RGBA pixels.');
  if (!hasImageEditTones(recipe)) return;
  const contrast = 1 + recipe.contrast / 100;
  const brightness = recipe.brightness / 100 * 255;
  const saturation = recipe.grayscale ? 0 : 1 + recipe.saturation / 100;
  const channel = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const lookup = recipe.tone ? rasterToneLookup(recipe.tone) : undefined;
  for (let i = 0; i < data.length; i += 4) {
    const r = ((lookup?.[0]?.[data[i]!] ?? data[i]!) - 127.5) * contrast + 127.5 + brightness;
    const g = ((lookup?.[1]?.[data[i + 1]!] ?? data[i + 1]!) - 127.5) * contrast + 127.5 + brightness;
    const b = ((lookup?.[2]?.[data[i + 2]!] ?? data[i + 2]!) - 127.5) * contrast + 127.5 + brightness;
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    data[i] = channel(luma + (r - luma) * saturation);
    data[i + 1] = channel(luma + (g - luma) * saturation);
    data[i + 2] = channel(luma + (b - luma) * saturation);
  }
}

function assetId(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 256 || value.trim() !== value || hasControlCharacters(value)) {
    throw new ImageEditingError('invalid-state', 'An image editing asset identifier is invalid.');
  }
  return value;
}

function hasControlCharacters(value: string): boolean {
  return [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

function authoringDataUrl(value: unknown, mediaType: string): string {
  const prefix = `data:${mediaType};base64,`;
  if (typeof value !== 'string' || !value.startsWith(prefix) || value.length > prefix.length + Math.ceil(IMAGE_EDIT_MAX_SOURCE_BYTES / 3) * 4) {
    throw new ImageEditingError('invalid-state', 'The preserved image data URL is invalid or exceeds 32 MiB.');
  }
  const encoded = value.slice(prefix.length);
  if (!encoded.length || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new ImageEditingError('invalid-state', 'The preserved image must contain valid base64 data.');
  }
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  if (encoded.length / 4 * 3 - padding > IMAGE_EDIT_MAX_SOURCE_BYTES) {
    throw new ImageEditingError('invalid-state', 'The preserved image exceeds 32 MiB.');
  }
  // SVG XML is admitted by the bounded vector parser at import/render/export
  // boundaries. This portable model checks encoding without a service cycle.
  if (mediaType === 'image/svg+xml') return value;
  // Check its signature without allocating another full decoded source.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const header: number[] = [];
  for (let i = 0; i < Math.min(encoded.length, 20); i += 4) {
    const a = alphabet.indexOf(encoded[i]!), b = alphabet.indexOf(encoded[i + 1]!);
    const c = alphabet.indexOf(encoded[i + 2]!), d = alphabet.indexOf(encoded[i + 3]!);
    header.push((a << 2) | (b >> 4));
    if (c >= 0) header.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) header.push(((c & 3) << 6) | d);
  }
  const isPng = [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => header[i] === n);
  const isJpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const isWebp = header.slice(0, 4).map(n => String.fromCharCode(n)).join('') === 'RIFF' &&
    header.slice(8, 12).map(n => String.fromCharCode(n)).join('') === 'WEBP';
  if (!(mediaType === 'image/png' ? isPng : mediaType === 'image/jpeg' ? isJpeg : isWebp)) {
    throw new ImageEditingError('invalid-state', 'The preserved image bytes do not match their media type.');
  }
  return value;
}

export function normalizeImageEditingState(value: unknown,
  inspectVector?: (svg: string, original: VectorArtboard) => VectorArtboard): ImageEditingState {
  if (!record(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3) || !record(value.source) || !record(value.recipe)) {
    throw new ImageEditingError('invalid-state', 'The image editing profile must have a supported version, a source and a recipe.');
  }
  const keys = ['version', 'source', 'recipe', 'renderedAssetId'];
  if (value.version !== 3) keys.push('vector');
  if (value.version !== 1) keys.push('perspective');
  if (value.version !== 3 && value.recipe.tone !== undefined) {
    throw new ImageEditingError('invalid-state', 'Advanced tone requires image authoring v3.');
  }
  exactKeys(value, keys, 'invalid-state');
  const source = value.source;
  exactKeys(source, ['assetId', 'mediaType', 'fileName', 'width', 'height', 'displayWidth', 'displayHeight', 'wordPicture', 'dataUrl'], 'invalid-state');
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(String(source.mediaType))) {
    throw new ImageEditingError('invalid-state', 'Only PNG, JPEG, WebP and SVG originals can have an image editing profile.');
  }
  const vectorSource = source.mediaType === 'image/svg+xml';
  const width = boundedNumber(source.width, vectorSource ? Number.MIN_VALUE : 1, IMAGE_EDIT_MAX_SOURCE_PIXELS, 'Source width', 'invalid-state');
  const height = boundedNumber(source.height, vectorSource ? Number.MIN_VALUE : 1, IMAGE_EDIT_MAX_SOURCE_PIXELS, 'Source height', 'invalid-state');
  if ((!vectorSource && (!Number.isSafeInteger(width) || !Number.isSafeInteger(height))) || width * height > IMAGE_EDIT_MAX_SOURCE_PIXELS) {
    throw new ImageEditingError('invalid-state', 'The preserved source dimensions are invalid or exceed 40 megapixels.');
  }
  const normalized: ImageEditingState = {
    version: value.version,
    source: { assetId: assetId(source.assetId), mediaType: source.mediaType as ImageEditingState['source']['mediaType'], width, height },
    recipe: normalizeImageEdits(value.recipe),
    renderedAssetId: assetId(value.renderedAssetId),
  };
  if (value.version === 3 && (vectorSource || !normalized.recipe.tone)) {
    throw new ImageEditingError('invalid-state', 'V3 requires a raster and nonidentity tone controls.');
  }
  if (normalized.source.assetId === normalized.renderedAssetId) {
    throw new ImageEditingError('invalid-state', 'An edited image must retain its original as a separate asset.');
  }
  if (source.fileName !== undefined) {
    if (typeof source.fileName !== 'string' || source.fileName.length > 512 || hasControlCharacters(source.fileName)) {
      throw new ImageEditingError('invalid-state', 'The source image filename is invalid.');
    }
    normalized.source.fileName = source.fileName;
  }
  for (const key of ['displayWidth', 'displayHeight'] as const) {
    if (source[key] !== undefined) {
      const dimension = boundedNumber(source[key], Number.MIN_VALUE, 100_000, `Source ${key}`, 'invalid-state');
      normalized.source[key] = dimension;
    }
  }
  if (source.wordPicture !== undefined) {
    if (!record(source.wordPicture)) throw new ImageEditingError('invalid-state', 'Preserved Word image geometry is invalid.');
    exactKeys(source.wordPicture, ['cx', 'cy', 'crop', 'floating'], 'invalid-state');
    if (record(source.wordPicture.crop)) exactKeys(source.wordPicture.crop, ['l', 't', 'r', 'b'], 'invalid-state');
    if (record(source.wordPicture.floating)) {
      exactKeys(source.wordPicture.floating, ['wrapText', 'distL', 'distR', 'distT', 'distB', 'horizontal', 'vertical'], 'invalid-state');
      for (const axis of ['horizontal', 'vertical'] as const) {
        const position = source.wordPicture.floating[axis];
        if (record(position)) exactKeys(position, ['relativeFrom', 'align', 'offset'], 'invalid-state');
      }
    }
    const wordPicture = normalizeWordPictureLayout(source.wordPicture);
    if (!wordPicture || wordPicture.originalRaster !== undefined) {
      throw new ImageEditingError('invalid-state', 'Preserved Word image geometry must not contain inline image data.');
    }
    normalized.source.wordPicture = wordPicture;
  }
  if (source.dataUrl !== undefined) normalized.source.dataUrl = authoringDataUrl(source.dataUrl, normalized.source.mediaType);
  if (value.vector !== undefined) {
    if (!record(value.vector) || value.vector.version !== 1 || typeof value.vector.svg !== 'string' ||
        value.vector.svg.length < 1 || value.vector.svg.length > 4 * 1024 * 1024) {
      throw new ImageEditingError('invalid-state', 'The editable vector document is invalid or too large.');
    }
    exactKeys(value.vector, ['version', 'svg'], 'invalid-state');
    normalized.vector = { version: 1, svg: value.vector.svg };
  }
  let page: VectorArtboard = normalized.source;
  if (value.version === 2 || (value.version === 3 && value.perspective !== undefined)) {
    if (vectorSource || !validCorners(value.perspective)) {
      throw new ImageEditingError('invalid-state', 'A rectified scan requires a raster and four clockwise corners.');
    }
    normalized.perspective = structuredClone(value.perspective);
    try { page = scanSurface(normalized.source, normalized.perspective); }
    catch { throw new ImageEditingError('invalid-state', 'Invalid scan dimensions.'); }
  }
  const surface = normalized.vector && inspectVector ? inspectVector(normalized.vector.svg, page) : page;
  const output = imageEditDimensions(surface.width, surface.height, normalized.recipe, { vector: vectorSource || normalized.vector !== undefined });
  if (output.width > IMAGE_EDIT_MAX_OUTPUT_EDGE || output.height > IMAGE_EDIT_MAX_OUTPUT_EDGE || output.width * output.height > IMAGE_EDIT_MAX_OUTPUT_PIXELS) {
    throw new ImageEditingError('invalid-state', 'The saved image editing recipe exceeds the supported output dimensions.');
  }
  return normalized;
}
