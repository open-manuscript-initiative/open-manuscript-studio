import type { PublicationArtifactTarget, PublicationArtifactReceipt, PreparedPublicationArtifact } from '../services/publicationArtifact';

export interface OmpPublicationIdentity {
  installationId: string;
  contextId: number;
  submissionId: number;
  publicationId: number;
}

export function assertOmpPublicationTarget(expected: OmpPublicationIdentity, actual: PublicationArtifactTarget): void {
  if (actual.protocol !== 'omi-publication-artifact/1' || actual.published !== false ||
      actual.installationId !== expected.installationId || actual.contextId !== expected.contextId ||
      actual.submissionId !== expected.submissionId || actual.publicationId !== expected.publicationId ||
      !/^[a-f0-9]{64}$/.test(actual.workflowToken ?? '') ||
      actual.provenance?.required !== true || actual.provenance.model !== 'omi-publication-build' ||
      actual.provenance.version !== '0.1.0' || actual.provenance.digest !== 'sha256' ||
      actual.authority?.representation !== 'publicationFormat' ||
      actual.authority.formatApprovedByDefault !== false || actual.authority.formatAvailableByDefault !== false ||
      actual.authority.proofViewableByDefault !== false) {
    throw new Error('OMP publication target does not match the imported volume. Update the OMP plugin and inspect again.');
  }
}

export function assertOmpPublicationReceipt(expected: OmpPublicationIdentity, artifact: PreparedPublicationArtifact, receipt: PublicationArtifactReceipt): void {
  if (receipt.protocol !== 'omi-publication-artifact/1' || receipt.installationId !== expected.installationId ||
      receipt.contextId !== expected.contextId || receipt.submissionId !== expected.submissionId ||
      receipt.publicationId !== expected.publicationId || receipt.published !== false ||
      receipt.format !== artifact.format || typeof receipt.mediaType !== 'string' ||
      receipt.mediaType.split(';')[0]?.trim().toLowerCase() !== artifact.mediaType.split(';')[0]?.trim().toLowerCase() ||
      receipt.artifactFileName !== artifact.fileName || receipt.buildId !== artifact.build.id ||
      receipt.sha256 !== artifact.build.output.digest.value || receipt.provenanceVerified !== true ||
      !Number.isSafeInteger(receipt.publicationFormatId) || Number(receipt.publicationFormatId) < 1 ||
      !Number.isSafeInteger(receipt.submissionFileId) || receipt.submissionFileId < 1 ||
      typeof receipt.unchanged !== 'boolean' ||
      (receipt.unchanged !== true && (receipt.formatApproved !== false || receipt.formatAvailable !== false || receipt.proofViewable !== false))) {
    throw new Error('OMP returned an incompatible proof receipt. Inspect the destination before retrying.');
  }
}
