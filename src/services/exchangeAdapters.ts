import { readOjsIssueOrigin } from '../model/ojsIssueOrigin';
import { OJS_ARTICLE_METADATA } from '../model/issueStudyCitationMetadata';
import type { OmiManuscript } from '../types/omi';
import type { DocxImportOptions } from './docxImportStrategy';
import { type DirectExportFormat, type OfficeImportFormat, resolveStudioExchangeAdapter } from '../model/exchangeAdapterRegistry';
import { prepareOfficeImport } from './exchangeSession';

export interface DirectExportArtifact {
  blob: Blob;
  fileName: string;
  warnings?: readonly string[];
}
type DirectBuilder = (manuscript: OmiManuscript) => Promise<DirectExportArtifact>;

// The executable inventory is closed and application-owned. Lazy imports
// avoid eagerly loading every renderer into an import-only/mobile path.
// Preserve original results (including loss observations) for the session.
const builders = {
  'omi-json': async manuscript => {
    const { serializeOmiJson, omiJsonFileName } = await import('./exportOmi');
    return { blob: new Blob([serializeOmiJson(manuscript)], { type: 'application/vnd.openmanuscript+json;charset=utf-8' }), fileName: omiJsonFileName(manuscript) };
  },
  docx: async manuscript => (await import('./exportDocx')).buildDocxExport(manuscript),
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
    return readOjsIssueOrigin(manuscript) || manuscript.extensions?.[OJS_ARTICLE_METADATA]
      ? renderer.buildEpubPublicationExport(manuscript) : renderer.buildEpubExport(manuscript);
  },
} satisfies Record<DirectExportFormat, DirectBuilder>;

export async function buildRegisteredExport(format: DirectExportFormat, manuscript: OmiManuscript): Promise<DirectExportArtifact> {
  const descriptor = resolveStudioExchangeAdapter('export', format);
  if (descriptor.invocation !== 'direct-export' || !Object.hasOwn(builders, format)) throw new Error('MAPPING_UNAVAILABLE');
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
