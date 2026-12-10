import type { OmiManuscript } from '../types/omi';
import { projectIssueStudyForExport, type IssueStudyExportOptions } from '../model/issueStudyExport';
import { preparePublicationArtifact, type PreparedPublicationArtifact } from './publicationArtifact';

export async function prepareIssueStudyPublication(
  issue: OmiManuscript, rootSectionId: string, formats: readonly ('html' | 'jats' | 'epub')[],
  options: IssueStudyExportOptions & { jatsImageUrlTemplate?: string } = {},
): Promise<{ study: OmiManuscript; artifacts: PreparedPublicationArtifact[] }> {
  if (!formats.length || new Set(formats).size !== formats.length ||
      formats.some(format => format !== 'html' && format !== 'jats' && format !== 'epub')) throw new Error('Select distinct HTML, JATS or EPUB formats.');
  const study = projectIssueStudyForExport(issue, rootSectionId, options);
  const artifacts: PreparedPublicationArtifact[] = [];
  for (const format of formats) {
    artifacts.push(await preparePublicationArtifact(study, format, { assetOwnerId: issue.id, jatsImageUrlTemplate: options.jatsImageUrlTemplate }));
  }
  return { study, artifacts };
}
