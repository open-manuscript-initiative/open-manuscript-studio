import type { WordCellOptions } from './wordCellExport';
import { readOjsIssueOrigin } from '../model/ojsIssueOrigin';
import { OJS_ARTICLE_METADATA } from '../model/issueStudyCitationMetadata';
import { mapManuscriptBlocks } from '../model/manuscriptTreeTraversal';
import type { OmiManuscript } from '../types/omi';
import type { DocxImportOptions } from './docxImportStrategy';
import { type DirectExportFormat, type OfficeImportFormat, resolveStudioExchangeAdapter } from '../model/exchangeAdapterRegistry';
import { prepareOfficeImport } from './exchangeSession';

export interface DirectExportArtifact {
  blob: Blob;
  fileName: string;
  warnings?: readonly string[];
}
type DirectBuilder = (manuscript: OmiManuscript, cells?: WordCellOptions) => Promise<DirectExportArtifact>;

// The executable inventory is closed and application-owned. Lazy imports
// avoid eagerly loading every renderer into an import-only/mobile path.
// Preserve original results (including loss observations) for the session.
const builders = {
  'omi-json': async manuscript => {
    const { serializeOmiJson, omiJsonFileName } = await import('./exportOmi');
    return { blob: new Blob([serializeOmiJson(manuscript)], { type: 'application/vnd.openmanuscript+json;charset=utf-8' }), fileName: omiJsonFileName(manuscript) };
  },
  docx: async (manuscript, cells?: WordCellOptions) => {
    const [{ buildDocxExport }, { prepareSvgImageFallbacks }] = await Promise.all([
      import('./exportDocx'), import('./svgImageExport'),
    ]);
    const result = buildDocxExport(manuscript, { ...cells, svgFallbacks: await prepareSvgImageFallbacks(manuscript) });
    return cells?.includeCellReview || cells?.includeCellObjects
      ? { ...result, fileName: result.fileName.replace(/\.docx$/i, '-editorial.docx') } : result;
  },
  odt: async manuscript => (await import('./exportOdt')).buildOdtExport(manuscript),
  idml: async manuscript => {
    const [{ buildIdmlExport }, { loadPublicationStyle }] = await Promise.all([
      import('./exportIdml'), import('./publicationStyleExport'),
    ]);
    return buildIdmlExport(manuscript, loadPublicationStyle(manuscript));
  },
  xtg: async manuscript => (await import('./exportXtg')).buildXtgExport(manuscript),
  mif: async manuscript => (await import('./exportMif')).buildMifExport(manuscript),
  sla: async manuscript => (await import('./exportSla')).buildSlaExport(manuscript),
  latex: async manuscript => (await import('./exportLatex')).buildLatexExport(manuscript),
  epub: async manuscript => {
    const renderer = await import('./exportEpub');
    if (readOjsIssueOrigin(manuscript) || manuscript.extensions?.[OJS_ARTICLE_METADATA]) {
      return renderer.buildEpubPublicationExport(manuscript);
    }
    // The synchronous EPUB packager accepts embedded images. Its shared HTML
    // renderer otherwise prefers asset paths even after hydration. Remove only
    // those locators in this verified, detached publication projection.
    const inline = { ...manuscript, sections: mapManuscriptBlocks(manuscript.sections, block => {
      if (block.visual?.kind !== 'image' || !block.visual.assetId) return block;
      const visual = { ...block.visual };
      delete visual.assetId;
      delete visual.imageEditing;
      return { ...block, visual };
    }) };
    return renderer.buildEpubExport(inline);
  },
} satisfies Record<DirectExportFormat, DirectBuilder>;

export async function buildRegisteredExport(format: DirectExportFormat, manuscript: OmiManuscript, cells?: WordCellOptions): Promise<DirectExportArtifact> {
  const descriptor = resolveStudioExchangeAdapter('export', format);
  if (descriptor.invocation !== 'direct-export' || !Object.hasOwn(builders, format)) throw new Error('MAPPING_UNAVAILABLE');
  // The synchronous Office/EPUB renderers consume inline images. An OMI
  // container deliberately stores those bytes separately from document.json.
  if (['omi-json', 'docx', 'odt', 'epub'].includes(format)) {
    const { hydrateImageAssets } = await import('./imageAssetPortability');
    manuscript = await hydrateImageAssets(manuscript, {
      preserveOriginal: format === 'omi-json',
      allowMissingUneditedAssets: format === 'omi-json',
    });
  }
  if (format === 'docx' && cells) return builders.docx(manuscript, cells);
  return builders[format](manuscript);
}

/** Fixed parser selection, followed by the same reviewed-copy lifecycle as before. */
export async function prepareRegisteredOfficeImport(file: File, format: OfficeImportFormat, options: DocxImportOptions = {}) {
  const descriptor = resolveStudioExchangeAdapter('import', format);
  if (descriptor.invocation !== 'office-import') throw new Error('MAPPING_UNAVAILABLE');
  if (format === 'docx') {
    const { parseDocxForStudio } = await import('./docxImportStrategy');
    return prepareOfficeImport(file, format, input => parseDocxForStudio(input, options));
  }
  const { parseOdtForStudio } = await import('./odtImport');
  return prepareOfficeImport(file, format, parseOdtForStudio);
}
