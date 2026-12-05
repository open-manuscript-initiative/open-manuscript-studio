import type { OmiManuscript } from '../types/omi';
import { getAppliedPublicationTemplate } from '../model/publicationTemplates';
import { frameStyle, getFrameLayout } from '../model/publicationFrames';
import { getPublicationMatter } from '../model/publicationMatter';
import { buildOmiContainer, type OmiContainerDiagnostic } from './omiContainer';
import { inspectOmiContainer, MAX_OMI_IMPORT_BYTES, type OmiContainerImportSummary } from './omiContainerImport';

export interface PublicationHandoff {
  blob: Blob;
  fileName: string;
  summary: OmiContainerImportSummary;
  warnings: OmiContainerDiagnostic[];
  fontFamilies: string[];
  manuscriptId: string;
  headRevisionId: string;
}

/** Declared style families, not a complete glyph/font dependency inventory. */
export function publicationHandoffFonts(manuscript: OmiManuscript): string[] {
  const fonts = new Set<string>();
  const add = (value: string | undefined) => { if (value?.trim()) fonts.add(value.trim()); };
  const style = getAppliedPublicationTemplate(manuscript)?.style;
  if (style) {
    add(style.fonts.body.family);
    add(style.fonts.note.family);
    for (const item of style.paragraphStyles.items) add(item.properties.fontFamily);
  }
  const layout = getFrameLayout(manuscript);
  if (layout) for (const frame of layout.frames) add(frameStyle(layout, frame).fontFamily);
  for (const page of getPublicationMatter(manuscript)?.pages ?? []) {
    add(page.appearance.fontFamily);
    for (const frame of page.frames ?? []) add(frame.style.fontFamily);
  }
  return [...fonts].sort((a, b) => a.localeCompare(b));
}

/** Build the existing OMI format and verify the actual emitted archive with
 * the normal importer. Never apply the import plan or mutate the source. */
export async function preparePublicationHandoff(manuscript: OmiManuscript): Promise<PublicationHandoff> {
  if (!getAppliedPublicationTemplate(manuscript)) throw new Error('Save the publication style before packaging.');
  const declaredBytes = (manuscript.assets ?? []).reduce((total, asset) => total + asset.size, 0);
  if (declaredBytes > MAX_OMI_IMPORT_BYTES) throw new Error('Declared asset size exceeds the current OMI import limit.');
  const result = await buildOmiContainer(manuscript);
  if (!result.validForExport) throw new Error(result.diagnostics.filter(item => item.severity === 'error').map(item => item.message).join('\n'));
  const verified = await inspectOmiContainer(result.bytes);
  if (!verified.validForImport || verified.manuscript?.id !== manuscript.id ||
      verified.manuscript?.headRevisionId !== manuscript.headRevisionId ||
      verified.summary.verifiedChecksums !== verified.summary.declaredChecksums) {
    throw new Error(verified.diagnostics.filter(item => item.severity === 'error').map(item => item.message).join('\n') || 'Package round-trip integrity verification failed.');
  }
  return {
    blob: result.blob, fileName: result.fileName, summary: verified.summary,
    warnings: [...result.diagnostics, ...verified.diagnostics].filter(item => item.severity === 'warning'),
    fontFamilies: publicationHandoffFonts(verified.manuscript),
    manuscriptId: manuscript.id, headRevisionId: manuscript.headRevisionId,
  };
}
