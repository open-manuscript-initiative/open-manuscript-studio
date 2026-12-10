import type { IssuePdfRequest, IssuePdfResponse } from '../../server/src/contracts/ojsIssuePdfContract';
import type { OjsIssueTransferTarget } from '../model/ojsIssueTransferTargets';
import type { IssuePdfRangePlan } from '../services/issuePdfRangePlanning';
import { verifyPublicationBuildArtifact } from '../services/publicationBuildManifest';
import { encodeBytes } from './ojsIssueBatchActions';

export async function prepareFullIssuePdf(plan: IssuePdfRangePlan, target: OjsIssueTransferTarget, locale: string,
  send: (input: IssuePdfRequest) => Promise<IssuePdfResponse>) {
  const build = plan.parentBuild;
  const bytes = new Uint8Array(await plan.pdf.arrayBuffer());
  if (bytes.length > 32 * 1024 * 1024 || build.manuscript.id !== plan.source.id ||
      build.manuscript.revisionId !== plan.source.headRevisionId || build.output.format !== 'pdf-print' ||
      !verifyPublicationBuildArtifact(build, bytes)) throw new Error('Invalid full issue PDF or build size.');
  const destination = { installationId: target.installationId, contextId: target.contextId, issueId: target.issueId,
    manuscriptId: plan.source.id, locale };
  const inspected = await send({ ...destination, action: 'inspect' });
  if (!('state' in inspected)) throw new Error('Missing issue PDF inspection.');
  const artifactBase64 = encodeBytes(bytes);
  return {
    issueId: target.issueId, fileName: build.output.fileName,
    async transfer() {
      const result = await send({ ...destination, action: 'transfer', expectedState: inspected.state,
        fileName: build.output.fileName, artifactBase64, confirmed: true,
        build: { ...build, output: { ...build.output, digest: { ...build.output.digest } } } });
      if (!('issueGalleyId' in result)) throw new Error('Missing issue PDF receipt.');
      return result;
    },
  };
}
