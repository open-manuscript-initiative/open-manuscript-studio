import { DOMParser } from '@xmldom/xmldom';
import { walkManuscriptStructure } from '../model/manuscriptTreeTraversal';
import {
  assetPath,
  collectReferencedAssetIdsInSections,
  externalizeImageBlock,
  sha256Hex,
} from '../model/assets';
import {
  resolvePublicationProfile,
  type OmiPublicationProfile,
} from '../model/publicationProfile';
import type { OmiAsset } from '../types/assets';
import type { OmiManuscript } from '../types/omi';
import { getAssetPayload } from './assetRepository';
import {
  jatsFileName,
  renderJatsArticle,
  type JatsDiagnostic,
  type JatsExportResult,
} from './exportJats';
import { createStoreZip } from './simpleZip';
import { inspectSvgImage } from './svgImageEditing';

export interface JatsPackageExportResult {
  xml: string;
  render: JatsExportResult;
  blob: Blob;
  fileName: string;
  mediaType: 'application/xml' | 'application/zip';
  diagnostics: JatsDiagnostic[];
  validForExport: boolean;
}

/**
 * Creates a JATS XML-and-media ZIP. Inline image data URIs are externalized
 * into package assets without changing the manuscript working state.
 */
export async function buildJatsPackage(
  manuscript: OmiManuscript,
  profile: OmiPublicationProfile = resolvePublicationProfile(manuscript),
): Promise<JatsPackageExportResult> {
  const sections = structuredClone(manuscript.sections);
  const assets = [...(manuscript.assets ?? [])];
  const payloads = new Map<string, Uint8Array>();
  for (const item of walkManuscriptStructure(sections)) {
    if (item.kind !== 'block' || item.block.visual?.kind !== 'image') continue;
    const externalized = await externalizeImageBlock(item.block);
    if (!externalized) continue;
    item.block.visual = externalized.block.visual;
    assets.push(externalized.asset);
    payloads.set(externalized.asset.id, externalized.bytes);
  }

  const render = renderJatsArticle({ ...manuscript, sections, assets }, profile);
  const diagnostics = [...render.diagnostics];
  const assetIds = collectReferencedAssetIdsInSections(sections);
  const assetsById = new Map<string, OmiAsset>();
  for (const asset of assets) {
    if (!assetIds.has(asset.id)) continue;
    if (assetsById.has(asset.id)) {
      diagnostics.push({ code: 'jats-package-duplicate-asset', severity: 'error',
        message: `Multiple assets have the same JATS image ID: ${asset.id}.`, targetId: asset.id });
    }
    assetsById.set(asset.id, asset);
  }
  const entries = new Map<string, Uint8Array>();

  for (const assetId of assetIds) {
    const asset = assetsById.get(assetId);
    if (!asset) {
      diagnostics.push({
        code: 'jats-package-asset-metadata-missing',
        severity: 'error',
        message: `Referenced JATS image asset metadata is missing: ${assetId}.`,
        targetId: assetId,
      });
      continue;
    }

    const bytes = payloads.get(assetId)
      ?? await getAssetPayload(manuscript.id, assetId);
    if (!bytes?.length) {
      diagnostics.push({
        code: 'jats-package-asset-payload-missing',
        severity: 'error',
        message: `Referenced JATS image asset payload is unavailable: ${assetId}.`,
        targetId: assetId,
      });
      continue;
    }

    const digest = await sha256Hex(bytes);
    if (
      bytes.byteLength !== asset.size ||
      digest.toLowerCase() !== asset.checksum.value.toLowerCase()
    ) {
      diagnostics.push({
        code: 'jats-package-asset-integrity-mismatch',
        severity: 'error',
        message: `JATS image asset ${assetId} does not match its declared size or SHA-256 digest.`,
        targetId: assetId,
      });
      continue;
    }

    if (asset.mediaType === 'image/svg+xml') inspectSvgImage(bytes);
    const name = assetPath(asset);
    if (entries.has(name) || !/^media\/(?:images|assets|datasets)\/[^/\\?#%]+$/.test(name)) {
      diagnostics.push({ code: 'jats-package-invalid-path', severity: 'error',
        message: `Duplicate or invalid JATS media path: ${name}.`, targetId: assetId });
      continue;
    }
    entries.set(name, bytes);
  }

  // Check the actual output, including references that have no assetId.
  // Never return a partial archive or a downloadable XML fallback on failure.
  diagnostics.push(...checkMediaReferences(render.xml, entries));
  const xmlFileName = jatsFileName(manuscript);
  if (diagnostics.some(item => item.severity === 'error')) {
    return {
      xml: render.xml, render: { ...render, diagnostics, validForExport: false },
      blob: new Blob(), fileName: xmlFileName, mediaType: 'application/xml',
      diagnostics, validForExport: false,
    };
  }
  const packageEntries = entries.size > 0;
  const zipBytes = packageEntries
    ? createStoreZip([
        { name: xmlFileName, bytes: new TextEncoder().encode(render.xml) },
        ...Array.from(entries, ([name, bytes]) => ({ name, bytes })),
      ])
    : undefined;
  const artifact = zipBytes
    ? (() => {
        const zipBuffer = new ArrayBuffer(zipBytes.byteLength);
        new Uint8Array(zipBuffer).set(zipBytes);
        return new Blob([zipBuffer], { type: 'application/zip' });
      })()
    : new Blob([render.xml], { type: 'application/xml;charset=utf-8' });

  return {
    xml: render.xml,
    render,
    blob: artifact,
    fileName: packageEntries
      ? xmlFileName.replace(/\.jats\.xml$/i, '.jats.zip')
      : xmlFileName,
    mediaType: packageEntries ? 'application/zip' : 'application/xml',
    diagnostics,
    validForExport: true,
  };
}

function checkMediaReferences(xml: string, entries: ReadonlyMap<string, Uint8Array>): JatsDiagnostic[] {
  const diagnostics: JatsDiagnostic[] = [];
  const unused = new Set(entries.keys());
  try {
    const document = new DOMParser({ onError: () => { throw new Error('Invalid XML'); } })
      .parseFromString(xml, 'application/xml');
    for (const tag of ['graphic', 'inline-graphic', 'media', 'supplementary-material', 'inline-supplementary-material']) {
      for (const node of Array.from(document.getElementsByTagName(tag))) {
        const path = node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
        if (/^https?:\/\//i.test(path) || (tag === 'media' && /^data:/i.test(path))) continue;
        if (!entries.has(path)) {
          diagnostics.push({ code: 'jats-package-media-missing', severity: 'error',
            message: `JATS media reference has no verified file in the package: ${path.slice(0, 200) || '(empty)'}.` });
        }
        unused.delete(path);
      }
    }
  } catch {
    return [{ code: 'jats-package-invalid-xml', severity: 'error', message: 'Cannot verify media references in malformed JATS XML.' }];
  }
  for (const path of unused) {
    diagnostics.push({ code: 'jats-package-media-unused', severity: 'error',
      message: `JATS package contains an unreferenced media file: ${path}.` });
  }
  return diagnostics;
}
