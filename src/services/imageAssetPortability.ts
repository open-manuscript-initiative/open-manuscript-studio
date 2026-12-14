import { decodeDataUrl, MAX_CONTAINER_ASSET_BYTES, sha256Hex } from '../model/assets';
import { ImageEditingError } from '../model/imageEditing';
import { mapManuscriptBlocks, walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import type { OmiAsset } from '../types/assets';
import type { OmiImageBlockData, OmiManuscript, OmiSection } from '../types/omi';
import { getAssetPayload } from './assetRepository';
import { inspectSvgImage } from './svgImageEditing';

const MAX_HYDRATED_IMAGE_BYTES = 100 * 1024 * 1024;

function normalizedImageType(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const type = value.trim().toLowerCase();
  return /^image\/[a-z0-9!#$&^_.+-]+$/.test(type) ? type : undefined;
}

/** Decode only a local, MIME-matching data URL with an allocation bound before
 * decoding. Integrity remains the caller's responsibility. */
function inlineBytes(value: unknown, asset: OmiAsset): Uint8Array | undefined {
  if (typeof value !== 'string' || !Number.isSafeInteger(asset.size) || asset.size < 1 ||
      asset.size > MAX_CONTAINER_ASSET_BYTES) return undefined;
  const expectedType = normalizedImageType(asset.mediaType);
  if (!expectedType || !/^data:/i.test(value)) return undefined;
  const comma = value.indexOf(',');
  if (comma < 5 || comma > 256) return undefined;
  const header = value.slice(0, comma);
  const base64 = /;base64$/i.test(header);
  const declaredType = normalizedImageType(header.slice(5, base64 ? -7 : undefined));
  if (declaredType !== expectedType) return undefined;
  // Percent encoding expands a byte at most threefold. Standard base64 uses
  // four characters per three bytes; neither form can hide an unbounded input.
  const limit = base64 ? Math.ceil(asset.size / 3) * 4 : asset.size * 3;
  if (value.length - comma - 1 > limit) return undefined;
  if (base64) {
    const encoded = value.slice(comma + 1);
    if (!encoded.length || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return undefined;
  }
  const decoded = decodeDataUrl(value);
  if (!decoded || decoded.mediaType !== expectedType || !decoded.bytes.length ||
      decoded.bytes.length > MAX_CONTAINER_ASSET_BYTES) return undefined;
  return decoded.bytes;
}

function inlineBytesInSections(sections: readonly OmiSection[], asset: OmiAsset): Uint8Array | undefined {
  for (const entry of walkManuscriptStructure(sections)) {
    if (entry.kind !== 'block' || entry.block.visual?.kind !== 'image') continue;
    const image = entry.block.visual;
    if (image.assetId === asset.id && normalizedImageType(image.mediaType) === normalizedImageType(asset.mediaType)) {
      const current = inlineBytes(image.src, asset);
      if (current) return current;
    }
    const source = image.imageEditing?.source;
    if (source?.assetId === asset.id && normalizedImageType(source.mediaType) === normalizedImageType(asset.mediaType)) {
      const original = inlineBytes(source.dataUrl, asset);
      if (original) return original;
    }
  }
  return undefined;
}

/** Recover authoring bytes for exactly this asset identity, never an unrelated
 * image or a URL fetch. Retained revisions can supply prior edited derivatives
 * after a portable JSON file is opened on another device. */
export function readInlineImageAsset(manuscript: OmiManuscript, asset: OmiAsset): Uint8Array | undefined {
  const current = inlineBytesInSections(manuscript.sections, asset);
  if (current) return current;
  const revisions = manuscript.revisionHistory?.revisions ?? [];
  for (let index = revisions.length - 1; index >= 0; index--) {
    const snapshot = revisions[index]?.snapshot;
    if (!snapshot || snapshot.manuscriptId !== manuscript.id || snapshot.state.id !== manuscript.id) continue;
    const historical = inlineBytesInSections(snapshot.state.sections, asset);
    if (historical) return historical;
  }
  return undefined;
}

/** Older JSON working files can legitimately contain only image references.
 * Preserve those references when saving work, but never treat malformed inline
 * bytes or an image-editing profile (including retained history) as absence. */
function canRetainMissingImageAsset(manuscript: OmiManuscript, assetId: string): boolean {
  const sections = [manuscript.sections];
  for (const revision of manuscript.revisionHistory?.revisions ?? []) {
    const snapshot = revision.snapshot;
    if (snapshot?.manuscriptId === manuscript.id && snapshot.state.id === manuscript.id) {
      sections.push(snapshot.state.sections);
    }
  }
  for (const stateSections of sections) {
    for (const entry of walkManuscriptStructure(stateSections)) {
      if (entry.kind !== 'block' || entry.block.visual?.kind !== 'image') continue;
      const image = entry.block.visual;
      if (image.imageEditing && (image.assetId === assetId || image.imageEditing.renderedAssetId === assetId ||
          image.imageEditing.source.assetId === assetId)) return false;
      if (image.assetId === assetId && /^\s*data:/i.test(image.src)) return false;
    }
  }
  return true;
}

interface AdmittedImageAsset {
  asset: OmiAsset;
  mediaType: string;
  digest: string;
}

function admitImageAsset(asset: OmiAsset): AdmittedImageAsset {
  const mediaType = normalizedImageType(asset.mediaType);
  if (!mediaType) throw new ImageEditingError('unsupported-format', `Asset ${asset.id} is not a supported image media type.`);
  if (!Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > MAX_CONTAINER_ASSET_BYTES) {
    throw new ImageEditingError('source-limit', `Image asset ${asset.id} is empty, invalid or exceeds 100 MiB.`);
  }
  if (asset.checksum?.algorithm !== 'sha256' || asset.checksum.scope !== 'raw-bytes' ||
      typeof asset.checksum.value !== 'string' || !/^[a-f0-9]{64}$/i.test(asset.checksum.value)) {
    throw new ImageEditingError('source-mismatch', `Image asset ${asset.id} does not have a valid raw-byte SHA-256 checksum.`);
  }
  return { asset: { ...asset, checksum: { ...asset.checksum } }, mediaType, digest: asset.checksum.value.toLowerCase() };
}

/** Sniff common raster types without decoding or flattening animation. Other
 * image formats retain their registered type and exact verified bytes. */
function hasExpectedRasterSignature(bytes: Uint8Array, mediaType: string): boolean {
  const ascii = (offset: number, value: string) => offset + value.length <= bytes.length &&
    [...value].every((letter, index) => bytes[offset + index] === letter.charCodeAt(0));
  switch (mediaType) {
    case 'image/png': return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
    case 'image/jpeg': return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case 'image/gif': return ascii(0, 'GIF87a') || ascii(0, 'GIF89a');
    case 'image/webp': return bytes.length >= 12 && ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'image/bmp': return ascii(0, 'BM');
    case 'image/tiff': return ascii(0, 'II*\0') || ascii(0, 'MM\0*');
    default: return true;
  }
}

function dataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return `data:${mediaType};base64,${btoa(binary)}`;
}

/** Produce a detached authoring/export projection with verified inline image
 * payloads. The repository takes precedence; corrupt repository bytes never
 * fall back to another copy. No history, asset metadata, or input block changes. */
export async function hydrateImageAssets(manuscript: OmiManuscript,
  options: {
    preserveOriginal?: boolean;
    /** Authoring saves only: retain unresolved ordinary image references. */
    allowMissingUneditedAssets?: boolean;
    readAsset?: typeof getAssetPayload;
  } = {}): Promise<OmiManuscript> {
  const readAsset = options.readAsset ?? getAssetPayload;
  const sections = manuscript.sections;
  const metadata = new Map<string, OmiAsset[]>();
  for (const asset of manuscript.assets ?? []) {
    const existing = metadata.get(asset.id) ?? [];
    existing.push(asset);
    metadata.set(asset.id, existing);
  }
  const requested = new Map<string, AdmittedImageAsset>();
  let totalBytes = 0;
  const request = (assetId: string, expectedType: string) => {
    const candidates = metadata.get(assetId);
    if (!candidates?.length) throw new ImageEditingError('source-unavailable', `Image metadata is missing for asset ${assetId}.`);
    if (candidates.length !== 1) throw new ImageEditingError('source-mismatch', `Image asset ${assetId} has ambiguous metadata.`);
    const admitted = requested.get(assetId) ?? admitImageAsset(candidates[0]!);
    if (normalizedImageType(expectedType) !== admitted.mediaType) {
      throw new ImageEditingError('source-mismatch', `The image media type does not match registered asset ${assetId}.`);
    }
    if (!requested.has(assetId)) {
      totalBytes += admitted.asset.size;
      if (totalBytes > MAX_HYDRATED_IMAGE_BYTES) {
        throw new ImageEditingError('source-limit', 'The document exceeds the 100 MiB limit for hydrated image bytes.');
      }
      requested.set(assetId, admitted);
    }
  };
  for (const entry of walkManuscriptStructure(sections)) {
    if (entry.kind !== 'block' || entry.block.visual?.kind !== 'image') continue;
    const visual = entry.block.visual;
    if (visual.assetId) request(visual.assetId, visual.mediaType);
    if (options.preserveOriginal && visual.imageEditing) {
      if (!visual.assetId || visual.imageEditing.renderedAssetId !== visual.assetId) {
        throw new ImageEditingError('source-mismatch', 'The edited image does not match its preserved original profile.');
      }
      request(visual.imageEditing.source.assetId, visual.imageEditing.source.mediaType);
    }
  }

  const sources = new Map<string, string>();
  const svgViewports = new Map<string, { width: number; height: number }>();
  for (const [assetId, { asset, mediaType, digest }] of requested) {
    const repositoryBytes = await readAsset(manuscript.id, assetId);
    const payload = repositoryBytes ?? readInlineImageAsset(manuscript, asset);
    if (!payload) {
      if (options.allowMissingUneditedAssets && canRetainMissingImageAsset(manuscript, assetId)) continue;
      throw new ImageEditingError('source-unavailable', `Image bytes are unavailable for asset ${assetId}.`);
    }
    if (payload.byteLength !== asset.size || payload.byteLength > MAX_CONTAINER_ASSET_BYTES) {
      throw new ImageEditingError('source-mismatch', `Image asset ${assetId} does not match its declared size.`);
    }
    // Keep the bytes hashed and encoded identical even when an injected reader
    // reuses or mutates its own Uint8Array while WebCrypto is pending.
    const bytes = Uint8Array.from(payload);
    if (!hasExpectedRasterSignature(bytes, mediaType) || await sha256Hex(bytes) !== digest) {
      throw new ImageEditingError('source-mismatch', `Image asset ${assetId} does not match its declared type, size or SHA-256 checksum.`);
    }
    if (mediaType === 'image/svg+xml') svgViewports.set(assetId, inspectSvgImage(bytes));
    sources.set(assetId, dataUrl(bytes, mediaType));
  }
  if (options.preserveOriginal) for (const entry of walkManuscriptStructure(sections)) {
    if (entry.kind !== 'block' || entry.block.visual?.kind !== 'image') continue;
    const source = entry.block.visual.imageEditing?.source;
    const viewport = source ? svgViewports.get(source.assetId) : undefined;
    if (source && viewport && (Math.abs(viewport.width - source.width) > Math.max(1, source.width) * 1e-9 ||
        Math.abs(viewport.height - source.height) > Math.max(1, source.height) * 1e-9)) {
      throw new ImageEditingError('source-mismatch', 'The original SVG viewport does not match its editing profile.');
    }
  }

  const hydrated = mapManuscriptBlocks(sections, block => {
    if (block.visual?.kind !== 'image') return block;
    const previous = block.visual;
    const src = previous.assetId ? sources.get(previous.assetId) : undefined;
    const original = options.preserveOriginal && previous.imageEditing
      ? sources.get(previous.imageEditing.source.assetId) : undefined;
    if ((src === undefined || src === previous.src) &&
        (original === undefined || original === previous.imageEditing?.source.dataUrl)) return block;
    const visual: OmiImageBlockData = { ...previous, ...(src !== undefined ? { src } : {}) };
    if (original !== undefined && previous.imageEditing) {
      visual.imageEditing = { ...previous.imageEditing, source: { ...previous.imageEditing.source, dataUrl: original } };
    }
    return { ...block, visual };
  });
  return { ...manuscript, sections: hydrated };
}
