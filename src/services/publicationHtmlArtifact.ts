import {
  assetPath,
  sha256Hex,
} from '../model/assets';
import { getDocumentStructureProfile } from '../model/documentProfile';
import {
  resolvePublicationProfile,
  type OmiPublicationProfile,
} from '../model/publicationProfile';
import type { OmiManuscript } from '../types/omi';
import { utf8ByteLength } from './publicationProvenanceBudget';
import { getAssetPayload } from './assetRepository';
import { renderHtmlArticle } from './exportHtml';
import { inspectSvgImage } from './svgImageEditing';
import { readSvgImageDataUrl } from './svgImageExport';

export const OMI_HTML_PUBLICATION_RENDERER_VERSION = '0.1.0' as const;

export function publicationHtmlFileName(
  manuscript: Pick<OmiManuscript, 'title' | 'id'>,
): string {
  const stem = (manuscript.title.trim() || manuscript.id || 'manuscript')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'manuscript';
  return `${stem}.html`;
}

/**
 * Build a self-contained semantic HTML publication artifact.
 *
 * Article/study semantics are intentional. Whole-volume HTML needs its own
 * renderer and is therefore not synthesized through this code path.
 */
export async function buildPublicationHtmlArtifact(
  manuscript: OmiManuscript,
  profile: OmiPublicationProfile = resolvePublicationProfile(manuscript),
  assetOwnerId = manuscript.id,
): Promise<string> {
  if (getDocumentStructureProfile(manuscript).kind !== 'study') {
    throw new Error(
      'Self-contained HTML publication artifacts currently require a standalone study.',
    );
  }

  const result = renderHtmlArticle(manuscript, profile);
  if (!result.validForExport) {
    throw new Error(
      result.diagnostics
        .filter((diagnostic) => diagnostic.severity === 'error')
        .map((diagnostic) => diagnostic.message)
        .join('\n'),
    );
  }

  return inlinePublicationArtifactImages(result.html, manuscript, undefined, true, assetOwnerId);
}

/** Validate only referenced resources and inline exact registered bytes; never fetch remotely. */
export async function inlinePublicationArtifactImages(
  input: string,
  manuscript: OmiManuscript,
  maxBytes = 8 * 1024 * 1024,
  allowSvg = false,
  assetOwnerId = manuscript.id,
  readAsset: typeof getAssetPayload = getAssetPayload,
): Promise<string> {
  // Studio emits double-quoted image attributes. Annotated figures carry
  // their original background in SVG <image>, separate from their labels.
  // Limit substitutions to image elements so ordinary links stay unchanged.
  const images = /(<(?:img\b[^<>]*?\ssrc|image\b[^<>]*?\s(?:xlink:)?href)=")([^"]*)"/g;
  const occurrences = new Map<string, number>();
  for (const match of input.matchAll(images)) {
    const source = match[2]!;
    occurrences.set(source, (occurrences.get(source) ?? 0) + 1);
  }
  // Snapshot the same metadata for admission and verification across async reads.
  const assets = new Map<string, { id: string; mediaType: string; size: number; digest: string }>();
  for (const asset of manuscript.assets ?? []) {
    const source = assetPath(asset).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (!occurrences.has(source)) continue;
    if (asset.checksum?.algorithm !== 'sha256' || asset.checksum.scope !== 'raw-bytes' ||
        !Number.isSafeInteger(asset.size) || asset.size <= 0) throw new Error(`Image integrity check failed: ${asset.id}`);
    assets.set(source, { id: asset.id, size: asset.size, mediaType: asset.mediaType, digest: asset.checksum.value.toLowerCase() });
  }
  const embedded = new Map<string, string>();
  const allowed = allowSvg ? /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[a-zA-Z0-9+/=]+$/
    : /^data:image\/(png|jpeg|gif|webp);base64,[a-zA-Z0-9+/=]+$/;
  // Charge every copy before allocating base64 or expanding repeated images.
  let size = utf8ByteLength(input);
  for (const [source, count] of occurrences) {
    const asset = assets.get(source);
    if (!asset) {
      if (!allowed.test(source)) throw new Error(
        `HTML publication images must be embedded PNG, JPEG, GIF, WebP${allowSvg ? ' or safe SVG' : ''} files. Import remote images first.`,
      );
      continue;
    }
    if (!['image/png', 'image/jpeg', 'image/gif', 'image/webp', ...(allowSvg ? ['image/svg+xml'] : [])].includes(asset.mediaType)) {
      throw new Error(`Unsupported publication image: ${asset.id}`);
    }
    const urlLength = `data:${asset.mediaType};base64,`.length + 4 * Math.ceil(asset.size / 3);
    size += count * (urlLength - utf8ByteLength(source));
  }
  if (size > maxBytes) {
    throw new Error(`The publication input exceeds the ${Math.floor(maxBytes / 1024 / 1024)} MiB limit.`);
  }
  if (allowSvg) for (const source of occurrences.keys()) {
    if (!assets.has(source)) readSvgImageDataUrl(source);
  }
  for (const [source, asset] of assets) {
    const bytes = await readAsset(assetOwnerId, asset.id);
    if (!bytes || bytes.byteLength !== asset.size || (await sha256Hex(bytes)) !== asset.digest) {
      throw new Error(`Image integrity check failed: ${asset.id}`);
    }
    if (asset.mediaType === 'image/svg+xml') inspectSvgImage(bytes);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    embedded.set(source, `data:${asset.mediaType};base64,${btoa(binary)}`);
  }

  return input.replace(images, (match, prefix: string, source: string) =>
    embedded.has(source) ? `${prefix}${embedded.get(source)}"` : match);
}
