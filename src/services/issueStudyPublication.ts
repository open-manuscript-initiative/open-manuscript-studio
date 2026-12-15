import type { OmiManuscript } from '../types/omi';
import { projectIssueStudyForExport, type IssueStudyExportOptions } from '../model/issueStudyExport';
import { preparePublicationArtifact, type PreparedPublicationArtifact } from './publicationArtifact';
import type { JatsImageTransferCapability } from '../../server/src/contracts/jatsImageTransfer';

export async function prepareIssueStudyPublication(
  issue: OmiManuscript, rootSectionId: string, formats: readonly ('html' | 'jats' | 'epub')[],
  options: IssueStudyExportOptions & { jatsImageUrlTemplate?: string; jatsImageTransfer?: JatsImageTransferCapability } = {},
): Promise<{ study: OmiManuscript; artifacts: PreparedPublicationArtifact[] }> {
  if (!formats.length || new Set(formats).size !== formats.length ||
      formats.some(format => format !== 'html' && format !== 'jats' && format !== 'epub')) throw new Error('Select distinct HTML, JATS or EPUB formats.');
  const study = projectIssueStudyForExport(issue, rootSectionId, options);
  const artifacts: PreparedPublicationArtifact[] = [];
  for (const format of formats) {
    artifacts.push(await preparePublicationArtifact(study, format, {
      assetOwnerId: issue.id, jatsImageUrlTemplate: options.jatsImageUrlTemplate, jatsImageTransfer: options.jatsImageTransfer,
    }));
  }
  return { study, artifacts };
}
