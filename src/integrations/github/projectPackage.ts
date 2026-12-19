import { assertNoInvalidRevisionStateDigests } from '../../model/revisionIntegrity';
import { inspectMissingManuscriptAssets } from '../../services/assetRecovery';
import { buildOmiContainer } from '../../services/omiContainer';
import { inspectOmiContainer } from '../../services/omiContainerImport';
import type { OmiManuscript } from '../../types/omi';
import { batchLimit, GitHubError } from './client';

export async function inspectProject(bytes: Uint8Array, projectId?: string) {
  try {
    const plan = await inspectOmiContainer(bytes);
    if (!plan.validForImport || plan.manuscript?.documentStructure?.kind !== 'project' ||
      (projectId && plan.manuscript.id !== projectId)) throw new GitHubError('packageError');
    assertNoInvalidRevisionStateDigests(plan.manuscript);
  } catch { throw new GitHubError('packageError'); }
}

export async function packageProject(manuscript: OmiManuscript) {
  try {
    if ((await inspectMissingManuscriptAssets(manuscript)).length) throw new GitHubError('packageError');
    const result = await buildOmiContainer(manuscript);
    if (!result.validForExport) throw new GitHubError('packageError');
    if (result.bytes.length > batchLimit) throw new GitHubError('limit');
    await inspectProject(result.bytes, manuscript.id);
    return result.bytes;
  } catch (error) {
    throw error instanceof GitHubError ? error : new GitHubError('packageError');
  }
}
