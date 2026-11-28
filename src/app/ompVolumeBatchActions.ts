import type { OmiManuscript } from '../types/omi';
import { ompVolumeMetadataTarget } from '../model/ompVolumeMetadataTarget';
import { assertOmpPublicationTarget, assertOmpPublicationReceipt } from '../model/ompPublicationTarget';
import type { PreparedPublicationArtifact, PublicationArtifactRequest, PublicationArtifactTarget, PublicationArtifactReceipt, PublicationArtifactValidation } from '../services/publicationArtifact';
import { verifyPublicationBuildArtifact } from '../services/publicationBuildManifest';

export type OmpBatchFormat = 'pdf-print' | 'pdf-interactive' | 'epub';
const media: Record<OmpBatchFormat, string> = { 'pdf-print': 'application/pdf', 'pdf-interactive': 'application/pdf', epub: 'application/epub+zip' };
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL = 96 * 1024 * 1024;
type Response = { target?: PublicationArtifactTarget; receipt?: PublicationArtifactReceipt; validation?: PublicationArtifactValidation };
type BatchFile = { format: OmpBatchFormat; fileName: string; byteLength: number; sha256: string };
export type OmpBatchResult = { receipts: PublicationArtifactReceipt[]; failed?: { file: BatchFile; outcome: 'not-sent' | 'unconfirmed'; message: string } };
export interface PreparedOmpBatch {
  readonly files: readonly Readonly<BatchFile>[];
  preview(format: OmpBatchFormat): { blob: Blob; fileName: string };
  execute(confirmed: true): Promise<OmpBatchResult>;
}

export async function prepareOmpVolumeBatch(input: {
  source: OmiManuscript; target: PublicationArtifactTarget; locale: string; genreId: number;
  formats: readonly OmpBatchFormat[]; assertCurrent: () => void;
  send: (request: PublicationArtifactRequest) => Promise<Response>;
  prepare: (format: OmpBatchFormat) => Promise<PreparedPublicationArtifact>;
}): Promise<PreparedOmpBatch> {
  const { source, assertCurrent, send, prepare } = input;
  const identity = ompVolumeMetadataTarget(source);
  if (!identity) throw new Error('Exact imported OMP volume identity is required.');
  const target = structuredClone(input.target), locale = input.locale, genreId = input.genreId;
  const selected = [...input.formats];
  assertOmpPublicationTarget(identity, target);
  if (!selected.length || new Set(selected).size !== selected.length ||
      selected.some(format => !Object.prototype.hasOwnProperty.call(media, format))) throw new Error('Select distinct volume outputs.');
  const binding = { manuscriptId: source.id, submissionId: identity.submissionId, publicationId: identity.publicationId,
    expectedInstallationId: identity.installationId, expectedContextId: identity.contextId };
  function checkOptions(remote: PublicationArtifactTarget, format: OmpBatchFormat, size = 0) {
    const cap = remote.formats.find(item => item.id === format);
    if (!remote.locales.includes(locale) || !Number.isSafeInteger(genreId) || genreId < 1 ||
        !remote.genres.some(item => item.id === genreId) || !cap?.available ||
        !Number.isSafeInteger(cap.maxBytes) || cap.maxBytes < 1 || size > Math.min(cap.maxBytes, MAX_BYTES) ||
        cap.mediaType.split(';')[0]?.trim() !== media[format]) throw new Error('OMP no longer accepts the selected output or options: ' + format);
  }
  async function inspect() {
    assertCurrent();
    const response = await send({ ...binding, action: 'inspect' });
    assertCurrent();
    if (!response.target || response.receipt || response.validation) throw new Error('Missing OMP inspection.');
    assertOmpPublicationTarget(identity!, response.target);
    if (response.target.workflowToken !== target.workflowToken) throw new Error('OMP publication changed. Inspect again.');
    return response.target;
  }
  const remote = await inspect();
  selected.forEach(format => checkOptions(remote, format));
  const staged: { file: BatchFile; artifact: PreparedPublicationArtifact; request: Extract<PublicationArtifactRequest, { action: 'validate' }> }[] = [];
  let total = 0;
  for (const format of selected) {
    assertCurrent();
    const artifact = await prepare(format);
    assertCurrent();
    const bytes = new Uint8Array(artifact.bytes);
    const build = structuredClone(artifact.build);
    checkOptions(remote, format, bytes.length);
    total += bytes.length;
    if (!bytes.length || total > MAX_TOTAL || artifact.format !== format ||
        artifact.mediaType.split(';')[0]?.trim() !== media[format] ||
        build.output.format !== format || build.output.fileName !== artifact.fileName ||
        build.output.mediaType !== artifact.mediaType || build.manuscript.id !== source.id ||
        build.manuscript.revisionId !== source.headRevisionId || !verifyPublicationBuildArtifact(build, bytes)) {
      throw new Error('Invalid volume artifact provenance or batch size.');
    }
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    const artifactBase64 = btoa(binary);
    const file = { format, fileName: artifact.fileName, byteLength: bytes.length, sha256: build.output.digest.value };
    staged.push({ file, artifact: { ...artifact, bytes, build, artifactBase64 }, request: {
      ...binding, action: 'validate', expectedWorkflowToken: target.workflowToken!, locale, genreId,
      format, mediaType: artifact.mediaType, fileName: artifact.fileName, artifactBase64, build,
    } });
  }
  // Every native byte validation, including EPUBCheck, completes before a single write.
  for (const { request, file } of staged) {
    assertCurrent();
    const result = await send(structuredClone(request));
    assertCurrent();
    const v = result.validation;
    if (!v || result.receipt || result.target || v.protocol !== 'omi-publication-artifact-validation/1' ||
        v.validated !== true || v.published !== false || v.installationId !== identity.installationId ||
        v.contextId !== identity.contextId || v.submissionId !== identity.submissionId || v.publicationId !== identity.publicationId ||
        v.workflowToken !== target.workflowToken || v.format !== file.format || v.artifactFileName !== file.fileName ||
        v.mediaType.split(';')[0]?.trim() !== media[file.format] || v.sha256 !== file.sha256 || v.buildId !== request.build.id)
      throw new Error('Native OMP proof validation did not match the staged output.');
  }
  let attempted = false;
  return { files: Object.freeze(staged.map(item => Object.freeze({ ...item.file }))),
    preview(format) {
      const item = staged.find(entry => entry.file.format === format);
      if (!item) throw new Error('No staged output for this format.');
      return { blob: new Blob([new Uint8Array(item.artifact.bytes)], { type: item.artifact.mediaType }), fileName: item.file.fileName };
    },
    async execute(confirmed) {
      if (confirmed !== true || attempted) throw new Error('Prepare and confirm a new batch; do not replay a previous attempt.');
      attempted = true;
      const fresh = await inspect();
      for (const item of staged) checkOptions(fresh, item.file.format, item.file.byteLength);
      const receipts: PublicationArtifactReceipt[] = [];
      for (const item of staged) {
        let sent = false;
        try {
          assertCurrent();
          sent = true;
          const result = await send({ ...structuredClone(item.request), action: 'transfer', confirmed: true });
          if (!result.receipt || result.target || result.validation) throw new Error('Missing native OMP transfer receipt.');
          assertOmpPublicationReceipt(identity, item.artifact, result.receipt);
          receipts.push(structuredClone(result.receipt));
        } catch (error) {
          return { receipts, failed: { file: { ...item.file }, outcome: sent ? 'unconfirmed' : 'not-sent',
            message: error instanceof Error ? error.message : String(error) } };
        }
      }
      return { receipts };
    },
  };
}
