import type { OmiManuscript } from '../types/omi';
import type { OmiPublicationBuild } from '../model/publicationBuild';
import { prepareStyledIssueHtml, type PublicationLayoutContext } from '../services/styledPublicationArtifact';
import type { IssuePdfRequest, IssuePdfResponse } from '../../server/src/contracts/ojsIssuePdfContract';
import type { OjsIssueTransferTarget } from '../model/ojsIssueTransferTargets';
import type { IssuePdfRangePlan } from '../services/issuePdfRangePlanning';
import { sha256Hex } from '../model/assets';
import { publicationProvenanceBudget } from '../services/publicationProvenanceBudget';
import { encodeBytes } from './ojsIssueBatchActions';

const MAX_ISSUE_PDF_BYTES = 32 * 1024 * 1024;
const issueDestination = (source: OmiManuscript, target: OjsIssueTransferTarget, locale: string) => ({
  installationId: target.installationId, contextId: target.contextId, issueId: target.issueId,
  manuscriptId: source.id, locale,
});

export async function prepareFullIssuePdf(plan: IssuePdfRangePlan, target: OjsIssueTransferTarget, locale: string,
  send: (input: IssuePdfRequest) => Promise<IssuePdfResponse>) {
  const { pdf } = plan;
  const build = structuredClone(plan.parentBuild);
  const destination = issueDestination(plan.source, target, locale);
  if (pdf.size > MAX_ISSUE_PDF_BYTES || pdf.size !== build.output.byteLength || build.manuscript.id !== destination.manuscriptId ||
      build.manuscript.revisionId !== plan.source.headRevisionId || build.output.format !== 'pdf-print' ||
      build.output.digest.algorithm !== 'sha256') throw new Error('Invalid full issue PDF or build size.');
  const reservation = publicationProvenanceBudget.acquire();
  let artifactBase64: string;
  try {
    reservation.reserve(pdf.size);
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    if (bytes.byteLength !== build.output.byteLength || (await sha256Hex(bytes)) !== build.output.digest.value.toLowerCase()) {
      throw new Error('Invalid full issue PDF or build size.');
    }
    artifactBase64 = encodeBytes(bytes);
  } finally {
    reservation.release();
  }
  return prepareIssueGalley(destination, build, artifactBase64, send);
}

type IssueSender = (input: IssuePdfRequest) => Promise<IssuePdfResponse>;
export async function prepareFullIssueHtml(source: OmiManuscript, layout: PublicationLayoutContext,
  target: OjsIssueTransferTarget, locale: string, send: IssueSender) {
  const destination = issueDestination(source, target, locale);
  const html = await prepareStyledIssueHtml(source, layout);
  return prepareIssueGalley(destination, html.build, html.artifactBase64, send);
}

async function prepareIssueGalley(destination: ReturnType<typeof issueDestination>,
  build: OmiPublicationBuild, artifactBase64: string, send: IssueSender) {
  const inspected = await send({ ...destination, action: 'inspect' });
  if (!('state' in inspected)) throw new Error('Missing issue galley inspection.');
  const expectedState = inspected.state;
  let attempted = false;
  return {
    issueId: destination.issueId, fileName: build.output.fileName,
    async transfer() {
      if (attempted) throw new Error('Inspect and prepare the issue galley again; do not replay an attempted transfer.');
      attempted = true;
      const result = await send({ ...destination, action: 'transfer', expectedState,
        fileName: build.output.fileName, artifactBase64, confirmed: true,
        build: { ...build, output: { ...build.output, digest: { ...build.output.digest } } } });
      if (!('issueGalleyId' in result)) throw new Error('Missing issue galley receipt.');
      return result;
    },
  };
}
