import assert from 'node:assert/strict';
import test from 'node:test';
import { assertOmpPublicationTarget, assertOmpPublicationReceipt } from '../src/model/ompPublicationTarget.ts';
import type { PublicationArtifactTarget, PublicationArtifactReceipt, PreparedPublicationArtifact } from '../src/services/publicationArtifact.ts';

const identity = { installationId: 'press-a', contextId: 1, submissionId: 2, publicationId: 3 };
const target: PublicationArtifactTarget = {
  ...identity, protocol: 'omi-publication-artifact/1', title: 'Book', published: false,
  locales: ['hu'], genres: [{ id: 1, label: 'Book' }], formats: [], workflowToken: 'a'.repeat(64),
  provenance: { required: true, model: 'omi-publication-build', version: '0.1.0', digest: 'sha256' },
  authority: { representation: 'publicationFormat', formatApprovedByDefault: false, formatAvailableByDefault: false, proofViewableByDefault: false },
};
const artifact = { format: 'pdf-print', mediaType: 'application/pdf', fileName: 'book.pdf',
  build: { id: 'build', output: { digest: { value: 'b'.repeat(64) } } } } as unknown as PreparedPublicationArtifact;
const receipt: PublicationArtifactReceipt = { ...identity, protocol: 'omi-publication-artifact/1',
  format: 'pdf-print', mediaType: 'application/pdf', artifactFileName: 'book.pdf',
  publicationFormatId: 5, submissionFileId: 6, sha256: 'b'.repeat(64), buildId: 'build',
  provenanceVerified: true, unchanged: false, formatApproved: false, formatAvailable: false, proofViewable: false, published: false };
test('OMP volume inspection rejects same numeric IDs on another installation or press and legacy plugin responses', () => {
  assert.doesNotThrow(() => assertOmpPublicationTarget(identity, target));
  for (const change of [{ installationId: 'press-b' }, { contextId: 4 }, { submissionId: 4 }, { publicationId: 4 },
    { workflowToken: undefined }, { authority: undefined }]) {
    assert.throws(() => assertOmpPublicationTarget(identity, { ...target, ...change }));
  }
});
test('OMP proof receipt must preserve exact identity, bytes and native approval authority', () => {
  assert.doesNotThrow(() => assertOmpPublicationReceipt(identity, artifact, receipt));
  for (const change of [{ installationId: 'press-b' }, { contextId: 4 }, { publicationId: 4 }, { sha256: 'c'.repeat(64) },
    { buildId: 'wrong' }, { artifactFileName: 'wrong.pdf' }, { publicationFormatId: 0 }, { formatApproved: true },
    { proofViewable: true }, { unchanged: undefined }, { mediaType: undefined }]) {
    assert.throws(() => assertOmpPublicationReceipt(identity, artifact, { ...receipt, ...change } as PublicationArtifactReceipt));
  }
  assert.doesNotThrow(() => assertOmpPublicationReceipt(identity, artifact, {
    ...receipt, unchanged: true, formatApproved: true, formatAvailable: true, proofViewable: true,
  }));
});
