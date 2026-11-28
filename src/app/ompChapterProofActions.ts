import type { OmpChapterTransferTarget } from '../model/ompChapterTransferTargets';
import { assertOmpPublicationTarget, assertOmpPublicationReceipt } from '../model/ompPublicationTarget';
import type { PublicationArtifactRequest, PublicationArtifactTarget, PublicationArtifactReceipt, PublicationArtifactValidation, PreparedPublicationArtifact } from '../services/publicationArtifact';
import { verifyPublicationBuildArtifact } from '../services/publicationBuildManifest';

export type ChapterProofResponse = { target?: PublicationArtifactTarget; receipt?: PublicationArtifactReceipt; validation?: PublicationArtifactValidation };
export function chapterProofBinding(chapter: OmpChapterTransferTarget, formatId: number) {
  if (!Number.isSafeInteger(formatId) || formatId < 1) throw new Error('Select an existing native digital publication format.');
  return { submissionId: chapter.submissionId, publicationId: chapter.publicationId,
    expectedInstallationId: chapter.installationId, expectedContextId: chapter.contextId,
    chapterId: chapter.chapterId, expectedSourceChapterId: chapter.sourceChapterId, chapterPublicationFormatId: formatId };
}
export function assertChapterProofIdentity(chapter: OmpChapterTransferTarget, formatId: number,
  value: { chapterId?: number; sourceChapterId?: number | null; chapterPublicationFormatId?: number }) {
  if (value.chapterId !== chapter.chapterId || value.sourceChapterId !== chapter.sourceChapterId ||
      value.chapterPublicationFormatId !== formatId) throw new Error('OMP chapter proof identity mismatch.');
}

/** Validate exact staged bytes and confirm a fresh native chapter+format target.
 * No retries: an attempted transfer always requires a new explicit preparation. */
export async function prepareOmpChapterProof(input: {
  chapter: OmpChapterTransferTarget; formatId: number; artifact: PreparedPublicationArtifact;
  locale: string; genreId: number; assertCurrent: () => void;
  send: (request: PublicationArtifactRequest) => Promise<ChapterProofResponse>;
}) {
  const chapter = structuredClone(input.chapter), formatId = input.formatId;
  const { assertCurrent, send, locale, genreId } = input;
  const a = input.artifact, bytes = new Uint8Array(a.bytes), build = structuredClone(a.build);
  if (!['pdf-print', 'html', 'jats'].includes(a.format) || !bytes.length || bytes.length > 32 * 1024 * 1024 ||
      build.output.format !== a.format || build.output.fileName !== a.fileName || build.output.mediaType !== a.mediaType ||
      !verifyPublicationBuildArtifact(build, bytes)) throw new Error('Invalid prepared chapter proof.');
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  const artifact = { ...a, bytes, build, artifactBase64: btoa(binary) };
  const binding = { manuscriptId: build.manuscript.id, ...chapterProofBinding(chapter, formatId) };
  const inspect = async () => {
    assertCurrent();
    const result = await send({ ...binding, action: 'inspect' });
    assertCurrent();
    if (!result.target || result.receipt || result.validation) throw new Error('No native chapter proof inspection.');
    const target = result.target;
    assertOmpPublicationTarget(chapter, target);
    assertChapterProofIdentity(chapter, formatId, target);
    const cap = target.formats.find(f => f.id === artifact.format);
    if (!cap?.available || !Number.isSafeInteger(cap.maxBytes) || bytes.length > cap.maxBytes ||
        cap.mediaType.split(';')[0]?.trim() !== artifact.mediaType.split(';')[0]?.trim() ||
        !target.locales.includes(locale) || !target.genres.some(g => g.id === genreId)) throw new Error('Chapter proof format or options unavailable.');
    return target;
  };
  const target = await inspect();
  const request: Extract<PublicationArtifactRequest, { action: 'validate' }> = {
    ...binding, action: 'validate', expectedWorkflowToken: target.workflowToken!, locale, genreId,
    format: artifact.format, mediaType: artifact.mediaType, fileName: artifact.fileName, artifactBase64: artifact.artifactBase64, build,
  };
  const response = await send(structuredClone(request));
  assertCurrent();
  const v = response.validation;
  if (!v || response.target || response.receipt || v.protocol !== 'omi-publication-artifact-validation/1' ||
      v.validated !== true || v.published !== false || v.installationId !== chapter.installationId ||
      v.contextId !== chapter.contextId || v.submissionId !== chapter.submissionId || v.publicationId !== chapter.publicationId ||
      v.workflowToken !== target.workflowToken || v.format !== artifact.format ||
      v.mediaType.split(';')[0]?.trim() !== artifact.mediaType.split(';')[0]?.trim() ||
      v.artifactFileName !== artifact.fileName || v.sha256 !== build.output.digest.value || v.buildId !== build.id)
    throw new Error('OMP chapter proof validation did not match staged bytes.');
  assertChapterProofIdentity(chapter, formatId, v);
  let attempted = false;
  return { async execute(confirmed: true) {
    if (confirmed !== true || attempted) throw new Error('Confirm a new chapter proof; no replay.');
    attempted = true;
    const fresh = await inspect();
    if (fresh.workflowToken !== target.workflowToken) throw new Error('OMP chapter or publication format changed.');
    assertCurrent();
    const result = await send({ ...structuredClone(request), action: 'transfer', confirmed: true });
    if (!result.receipt || result.target || result.validation) throw new Error('Missing chapter proof receipt. Inspect OMP before retrying.');
    assertOmpPublicationReceipt(chapter, artifact, result.receipt);
    assertChapterProofIdentity(chapter, formatId, result.receipt);
    if (result.receipt.publicationFormatId !== formatId) throw new Error('Incorrect native format receipt.');
    return result.receipt;
  } };
}
