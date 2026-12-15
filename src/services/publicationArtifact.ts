import { getAssetPayload } from './assetRepository';
import { readSvgImageDataUrl, svgImagePngFallback } from './svgImageExport';
import { inspectSvgImage } from './svgImageEditing';
import {
  assertJatsImageTransfer, inspectJatsSvg, isJatsSvgTransferSupported, JatsSvgProfileError,
  JATS_RASTER_MEDIA_TYPES, type JatsImageTransferCapability,
} from '../../server/src/contracts/jatsImageTransfer';
import { decodeDataUrl, sha256Hex } from '../model/assets';
import { walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import { buildEpubPublicationExport, OMI_EPUB_PUBLICATION_RENDERER_VERSION } from './exportEpub';
import type { OmiPublicationBuild } from '../model/publicationBuild';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { resolvePublicationProfile } from '../model/publicationProfile';
import type { OmiManuscript } from '../types/omi';
import { BUILD_INFO } from '../version';
import {
  buildPdfArtifactDocument,
  pdfFileName,
  type PdfExportMode,
} from './exportPdf';
import {
  jatsFileName,
  OMI_JATS_RENDERER_VERSION,
  renderJatsArticle,
} from './exportJats';
import {
  buildPublicationHtmlArtifact,
  publicationHtmlFileName,
  OMI_HTML_PUBLICATION_RENDERER_VERSION,
} from './publicationHtmlArtifact';
import { validateJats4rProfile } from './jats4rProfileValidator';
import {
  evaluateJatsPublicationRelease,
  jatsPublicationReleaseFailureMessage,
} from './jatsReleaseGate';
import { validateJatsSchema } from './jatsValidationApi';
import { createPublicationBuildManifest } from './publicationBuildManifest';
import { renderPdfArtifact } from './vivliostylePdfApi';

export interface JatsImagePayload {
  sha256: string;
  fileName: string;
  mediaType: string;
  contentBase64: string;
}
export type PublicationArtifactProvider = 'ojs' | 'omp';

export type PublicationArtifactFormat =
  | 'html'
  | 'jats'
  | 'pdf-print'
  | 'pdf-interactive'
  | 'epub';

export interface PublicationArtifactFormatCapability {
  id: PublicationArtifactFormat;
  label: string;
  mediaType: string;
  extension: string;
  maxBytes: number;
  available: boolean;
  requires: string | null;
}

export interface PublicationArtifactAuthority {
  representation?: 'galley' | 'publicationFormat';
  formatApprovedByDefault?: boolean;
  formatAvailableByDefault?: boolean;
  proofViewableByDefault?: boolean;
}

export interface OmpChapterProofIdentity {
  chapterId?: number;
  sourceChapterId?: number | null;
  chapterPublicationFormatId?: number;
}
export interface PublicationArtifactTarget extends OmpChapterProofIdentity {
  chapterProofFormats?: { id: number; label: string }[];
  protocol: 'omi-publication-artifact/1';
  submissionId: number;
  publicationId: number;
  title: string;
  issueId?: number | null;
  installationId?: string;
  contextId?: number;
  locales: string[];
  genres: { id: number; label: string }[];
  nativeJats?: { locale: string; genreIds: number[]; imageUrlTemplate?: string; imageTransfer?: JatsImageTransferCapability };
  /** OMP proof-image transport; separate from OJS native article-source storage. */
  jatsImages?: { imageSet: string; imageUrlTemplate: string; imageTransfer?: JatsImageTransferCapability };
  formats: PublicationArtifactFormatCapability[];
  provenance: {
    required: true;
    model: 'omi-publication-build';
    version: '0.1.0';
    digest: 'sha256';
  };
  authority?: PublicationArtifactAuthority;
  published: false;
  workflowToken?: string;
}

export interface PublicationArtifactReceipt extends OmpChapterProofIdentity {
  installationId?: string;
  contextId?: number;
  protocol: 'omi-publication-artifact/1';
  submissionId: number;
  publicationId: number;
  issueId?: number | null;
  format: PublicationArtifactFormat;
  mediaType: string;
  artifactFileName: string;
  galleyId?: number;
  publicationFormatId?: number;
  submissionFileId: number;
  nativeJatsFileId?: number;
  jatsImageDigests?: string[];
  jatsImageSet?: string;
  sha256: string;
  buildId: string;
  provenanceVerified: true;
  unchanged: boolean;
  formatApproved?: boolean;
  formatAvailable?: boolean;
  proofViewable?: boolean;
  published: false;
}

export interface PublicationArtifactValidation extends OmpChapterProofIdentity {
  protocol: 'omi-publication-artifact-validation/1';
  installationId: string;
  contextId: number;
  submissionId: number;
  publicationId: number;
  workflowToken: string;
  format: PublicationArtifactFormat;
  mediaType: string;
  artifactFileName: string;
  sha256: string;
  buildId: string;
  validated: true;
  published: false;
  jatsImageDigests?: string[];
  jatsImageSet?: string;
}

export type PublicationArtifactRequest = {
  manuscriptId: string;
  jatsImageSet?: string;
  submissionId: number;
  expectedIssueId?: number;
  expectedJournalId?: number;
  expectedInstallationId?: string;
  expectedContextId?: number;
  chapterId?: number;
  expectedSourceChapterId?: number | null;
  chapterPublicationFormatId?: number;
} & (
  | {
      action: 'inspect';
      publicationId?: number;
    }
  | {
      action: 'transfer';
      nativeJats?: true;
      jatsImages?: JatsImagePayload[];
      publicationId: number;
      locale: string;
      genreId: number;
      format: PublicationArtifactFormat;
      mediaType: string;
      fileName: string;
      artifactBase64: string;
      build: OmiPublicationBuild;
      confirmed: true;
      expectedWorkflowToken?: string;
    }
  | {
      action: 'validate';
      jatsImages?: JatsImagePayload[];
      publicationId: number;
      locale: string;
      genreId: number;
      format: PublicationArtifactFormat;
      mediaType: string;
      fileName: string;
      artifactBase64: string;
      build: OmiPublicationBuild;
      expectedWorkflowToken: string;
    }
);

export interface PreparedPublicationArtifact {
  format: PublicationArtifactFormat;
  mediaType: string;
  fileName: string;
  bytes: Uint8Array;
  artifactBase64: string;
  build: OmiPublicationBuild;
  previewText?: string;
  warnings?: string[];
  jatsImages?: JatsImagePayload[];
}

export function publicationArtifactFormatAvailableForDocument(
  manuscript: OmiManuscript,
  format: PublicationArtifactFormat,
): boolean {
  if (getDocumentStructureProfile(manuscript).kind === 'study') return true;
  return format === 'pdf-print' || format === 'pdf-interactive' || format === 'epub';
}

export async function preparePublicationArtifact(
  manuscript: OmiManuscript,
  format: PublicationArtifactFormat,
  options: { assetOwnerId?: string; jatsImageUrlTemplate?: string; jatsImageTransfer?: JatsImageTransferCapability } = {},
): Promise<PreparedPublicationArtifact> {
  if (!publicationArtifactFormatAvailableForDocument(manuscript, format)) {
    throw new Error(
      'HTML and JATS publication-artifact transfer currently require a standalone study. Use PDF or EPUB for an OMI volume.',
    );
  }

  const profile = resolvePublicationProfile(manuscript);

  if (format === 'epub') {
    const result = await buildEpubPublicationExport(manuscript, options.assetOwnerId);
    const mediaType = 'application/epub+zip';
    return { format, mediaType, fileName: result.fileName, bytes: result.bytes,
      artifactBase64: bytesToBase64(result.bytes), warnings: result.warnings,
      build: createBuild({ manuscript, profile, bytes: result.bytes, format, mediaType,
        fileName: result.fileName, renderer: 'open-manuscript-studio-epub',
        rendererVersion: OMI_EPUB_PUBLICATION_RENDERER_VERSION }) };
  }

  if (format === 'html') {
    const html = await buildPublicationHtmlArtifact(manuscript, profile, options.assetOwnerId);
    const bytes = new TextEncoder().encode(html);
    const fileName = publicationHtmlFileName(manuscript);
    const mediaType = 'text/html;charset=utf-8';
    return {
      format,
      mediaType,
      fileName,
      bytes,
      artifactBase64: bytesToBase64(bytes),
      build: createBuild({
        manuscript,
        profile,
        bytes,
        format,
        mediaType,
        fileName,
        renderer: 'open-manuscript-studio-html-publication',
        rendererVersion: OMI_HTML_PUBLICATION_RENDERER_VERSION,
      }),
      previewText: html,
    };
  }

  if (format === 'jats') {
    const illustrated = options.jatsImageUrlTemplate
      ? await prepareJatsImages(manuscript, options.assetOwnerId ?? manuscript.id, options.jatsImageUrlTemplate, options.jatsImageTransfer)
      : undefined;
    const rendered = renderJatsArticle(illustrated?.study ?? manuscript, profile);
    const validation = await validateJatsSchema(rendered.xml);
    const jats4r = validateJats4rProfile(rendered.xml);
    const release = evaluateJatsPublicationRelease(
      rendered,
      validation,
      jats4r,
    );
    if (!release.releasable) {
      throw new Error(jatsPublicationReleaseFailureMessage(release));
    }
    assertJatsDirectTransferHasNoPackageLocalAssets(rendered.xml);

    const bytes = new TextEncoder().encode(rendered.xml);
    const fileName = jatsFileName(manuscript);
    const mediaType = 'application/xml';
    return {
      format,
      mediaType,
      fileName,
      bytes,
      artifactBase64: bytesToBase64(bytes),
      build: createBuild({
        manuscript,
        profile,
        bytes,
        format,
        mediaType,
        fileName,
        renderer: 'open-manuscript-studio-jats',
        rendererVersion: OMI_JATS_RENDERER_VERSION,
      }),
      previewText: rendered.xml,
      ...(illustrated?.warnings.length ? { warnings: illustrated.warnings } : {}),
      ...(illustrated?.images.length ? { jatsImages: illustrated.images } : {}),
    };
  }

  const pdfMode: PdfExportMode =
    format === 'pdf-interactive' ? 'interactive' : 'print';
  const rendererInput = await buildPdfArtifactDocument(
    manuscript,
    profile,
    pdfMode,
    'publication',
  );
  const fileName = pdfFileName(manuscript, pdfMode);
  const rendered = await renderPdfArtifact(rendererInput, fileName);
  const bytes = new Uint8Array(await rendered.blob.arrayBuffer());
  const mediaType = 'application/pdf';

  return {
    format,
    mediaType,
    fileName,
    bytes,
    artifactBase64: bytesToBase64(bytes),
    build: createBuild({
      manuscript,
      profile,
      bytes,
      format,
      mediaType,
      fileName,
      renderer: rendered.renderer,
      rendererVersion: rendered.rendererVersion,
      rendererInput: {
        value: rendererInput,
        mediaType: 'text/html;charset=utf-8',
      },
    }),
  };
}

/** Render destination-bound references on a copy; issue imports store image bytes under the parent manuscript. */
export async function prepareJatsImages(
  manuscript: OmiManuscript, ownerId: string, template: string, capability?: JatsImageTransferCapability,
) {
  const url = new URL(template);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || /[\s\\#]/.test(template) ||
      Array.from(template).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
      template.split('OMI_IMAGE_SHA256').length !== 2) {
    throw new Error('Invalid JATS image URL from inspection.');
  }
  const study = { ...manuscript, sections: structuredClone(manuscript.sections) };
  const assets = new Map(manuscript.assets?.map(asset => [asset.id, asset]));
  const images = new Map<string, JatsImagePayload>();
  const warnings: string[] = [];
  const imageSizes: { mediaType: string; byteLength: number }[] = [];
  for (const item of walkManuscriptStructure(study.sections)) {
    if (item.kind !== 'block' || item.block.visual?.kind !== 'image') continue;
    const image = item.block.visual;
    if (!image.assetId && /^https?:\/\//i.test(image.src)) continue;
    const asset = image.assetId ? assets.get(image.assetId) : undefined;
    const inlineSvg = image.assetId ? undefined : readSvgImageDataUrl(image.src);
    const inline = image.assetId ? null : inlineSvg ? { bytes: inlineSvg.bytes, mediaType: 'image/svg+xml' } : decodeDataUrl(image.src);
    let bytes = asset ? await getAssetPayload(ownerId, asset.id) : inline?.bytes;
    let fileName = (asset?.fileName || image.fileName || 'figure').split(/[\\/]/).pop() || 'figure';
    let mediaType = asset?.mediaType ?? inline?.mediaType;
    if (!bytes?.length || !mediaType) throw new Error('Missing JATS image: ' + fileName);
    bytes = Uint8Array.from(bytes);
    let digest = await sha256Hex(bytes);
    if (asset && (asset.size !== bytes.length || asset.checksum.value !== digest)) throw new Error('JATS image integrity mismatch: ' + fileName);
    if (mediaType === 'image/svg+xml') {
      // Always admit the original with the full editing safety boundary before
      // choosing a route. Unsafe SVG must never enter a browser rasterizer.
      inspectSvgImage(bytes);
      let native = isJatsSvgTransferSupported(capability, bytes.byteLength);
      if (native) {
        try { inspectJatsSvg(bytes); } catch (error) {
          if (!(error instanceof JatsSvgProfileError) || error.reason !== 'unsupported') throw error;
          native = false;
        }
      }
      if (!native) {
        bytes = await svgImagePngFallback(bytes);
        mediaType = 'image/png';
        fileName = fileName.replace(/\.svg$/i, '') + '.png';
        digest = await sha256Hex(bytes);
        if (!warnings.length) warnings.push('SVG figures outside this destination’s supported native SVG profile are transferred as PNG compatibility images. The manuscript retains its editable SVG figures.');
      } else {
        fileName = /\.svg$/i.test(fileName) ? fileName : fileName + '.svg';
      }
    }
    if (mediaType !== 'image/svg+xml' && !(JATS_RASTER_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
      throw new Error('Unsupported JATS image format: ' + mediaType + ' (' + fileName + ')');
    }
    if (new TextEncoder().encode(fileName).byteLength > 180 ||
        Array.from(fileName).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      throw new Error('JATS image filename exceeds the safe transfer limit.');
    }
    if (!images.has(digest)) {
      imageSizes.push({ mediaType, byteLength: bytes.byteLength });
      assertJatsImageTransfer(imageSizes, capability);
      images.set(digest, { sha256: digest, fileName, mediaType, contentBase64: bytesToBase64(bytes) });
    }
    delete image.assetId;
    image.src = template.replace('OMI_IMAGE_SHA256', digest);
    image.mediaType = mediaType;
  }
  return { study, images: [...images.values()], warnings };
}

/** Compatibility alias for existing OJS callers. Both providers use the same admission policy. */
export const prepareOjsJatsImages = prepareJatsImages;

export function assertJatsDirectTransferHasNoPackageLocalAssets(xml: string): void {
  for (const match of xml.matchAll(
    /<(?:graphic|media)\b[^>]*\bxlink:href="([^"]+)"/gi,
  )) {
    const href = (match[1] ?? '').trim();
    if (href && !/^(?:https?:|mailto:|#)/i.test(href)) {
      throw new Error(
        'JATS direct transfer cannot yet carry package-local binary assets. Export a self-contained HTML/PDF artifact or remove the local JATS media dependency.',
      );
    }
  }
}

function createBuild(input: {
  manuscript: OmiManuscript;
  profile: ReturnType<typeof resolvePublicationProfile>;
  bytes: Uint8Array;
  format: PublicationArtifactFormat;
  mediaType: string;
  fileName: string;
  renderer: string;
  rendererVersion: string;
  rendererInput?: {
    value: string | Uint8Array;
    mediaType: string;
  };
}): OmiPublicationBuild {
  return createPublicationBuildManifest({
    manuscript: input.manuscript,
    profile: input.profile,
    artifact: input.bytes,
    rendererInput: input.rendererInput,
    output: {
      format: input.format,
      mediaType: input.mediaType,
      fileName: input.fileName,
    },
    generator: {
      applicationVersion: BUILD_INFO.version,
      applicationBuild: optionalBuildValue(BUILD_INFO.build, '0'),
      applicationCommit: optionalBuildValue(BUILD_INFO.commit, '-'),
      renderer: input.renderer,
      rendererVersion: input.rendererVersion,
    },
  });
}

function optionalBuildValue(
  value: string,
  placeholder: string,
): string | undefined {
  const normalized = value.trim();
  return normalized && normalized !== placeholder ? normalized : undefined;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(binary);
}
