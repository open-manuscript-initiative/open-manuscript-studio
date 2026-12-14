import type { OmpChapterTransferTarget } from '../model/ompChapterTransferTargets';
import { assertOmpPublicationTarget, assertOmpPublicationReceipt, type OmpPublicationIdentity } from '../model/ompPublicationTarget';
import type { PublicationArtifactRequest, PublicationArtifactTarget, PublicationArtifactReceipt, PublicationArtifactValidation, PreparedPublicationArtifact } from '../services/publicationArtifact';
import { verifyPublicationBuildArtifact } from '../services/publicationBuildManifest';
import { assertJatsImageTransfer } from '../../server/src/contracts/jatsImageTransfer';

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

type ProofFormat = 'pdf-print' | 'html' | 'jats';
type Preparation = { artifact: PreparedPublicationArtifact; prepare?: never; format?: never } |
  { artifact?: never; format: ProofFormat; prepare: (target: PublicationArtifactTarget) => Promise<PreparedPublicationArtifact> };

/** Validate exact staged bytes against a fresh native target. Preparation receives
 * that target so SVG negotiation cannot rely on stale or unscoped capabilities. */
export async function prepareOmpPublicationProof(input: {
  identity: OmpPublicationIdentity; manuscriptId: string; format: ProofFormat;
  prepare: (target: PublicationArtifactTarget) => Promise<PreparedPublicationArtifact>;
  chapter?: { target: OmpChapterTransferTarget; formatId: number };
  locale: string; genreId: number; assertCurrent: () => void;
  send: (request: PublicationArtifactRequest) => Promise<ChapterProofResponse>;
}) {
  const identity = structuredClone(input.identity), chapter = structuredClone(input.chapter);
  const { assertCurrent, send, locale, genreId, format } = input;
  if (!identity.installationId || ![identity.contextId, identity.submissionId, identity.publicationId, genreId]
    .every(value => Number.isSafeInteger(value) && value > 0) || !input.manuscriptId)
    throw new Error('An exact OMP publication identity and file component are required.');
  // A distinct immutable image set binds private images to exactly one proof,
  // including when another version reuses the same SVG digest.
  const imageSet = format === 'jats' ? Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('') : undefined;
  const binding = { manuscriptId: input.manuscriptId, submissionId: identity.submissionId, publicationId: identity.publicationId,
    expectedInstallationId: identity.installationId, expectedContextId: identity.contextId,
    ...(imageSet ? { jatsImageSet: imageSet } : {}),
    ...(chapter ? chapterProofBinding(chapter.target, chapter.formatId) : {}) };
  function checkIdentity(value: PublicationArtifactTarget | PublicationArtifactReceipt | PublicationArtifactValidation) {
    if (chapter) assertChapterProofIdentity(chapter.target, chapter.formatId, value);
    else if (value.chapterId !== undefined || value.sourceChapterId !== undefined || value.chapterPublicationFormatId !== undefined)
      throw new Error('OMP returned a different proof scope.');
  }
  function checkOptions(target: PublicationArtifactTarget, size = 0) {
    const cap = target.formats.find(f => f.id === format);
    const mediaType = format === 'jats' ? 'application/xml' : format === 'html' ? 'text/html' : 'application/pdf';
    if (!cap?.available || !Number.isSafeInteger(cap.maxBytes) || cap.maxBytes < 1 || size > cap.maxBytes ||
        cap.mediaType.split(';')[0]?.trim() !== mediaType ||
        !target.locales.includes(locale) || !target.genres.some(g => g.id === genreId)) throw new Error('OMP proof format or options unavailable.');
  }
  const inspect = async () => {
    assertCurrent();
    const result = await send({ ...binding, action: 'inspect' });
    assertCurrent();
    if (!result.target || result.receipt || result.validation) throw new Error('No native OMP proof inspection.');
    assertOmpPublicationTarget(identity, result.target);
    checkIdentity(result.target);
    checkOptions(result.target);
    if (result.target.jatsImages && result.target.jatsImages.imageSet !== imageSet)
      throw new Error('OMP did not bind the inspected JATS image set. Prepare the proof again.');
    return structuredClone(result.target);
  };
  const target = await inspect();
  const a = await input.prepare(structuredClone(target));
  assertCurrent();
  const bytes = new Uint8Array(a.bytes), build = structuredClone(a.build);
  if (!['pdf-print', 'html', 'jats'].includes(format) || a.format !== format || !bytes.length || bytes.length > 32 * 1024 * 1024 ||
      build.manuscript.id !== binding.manuscriptId ||
      a.mediaType.split(';')[0]?.trim() !== (format === 'jats' ? 'application/xml' : format === 'html' ? 'text/html' : 'application/pdf') ||
      build.output.format !== a.format || build.output.fileName !== a.fileName || build.output.mediaType !== a.mediaType ||
      !verifyPublicationBuildArtifact(build, bytes)) throw new Error('Invalid prepared OMP proof.');
  checkOptions(target, bytes.length);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  const artifact = { ...a, bytes, build, artifactBase64: btoa(binary),
    ...(a.jatsImages ? { jatsImages: structuredClone(a.jatsImages) } : {}) };
  const imageTemplate = target.jatsImages?.imageUrlTemplate;
  function checkImages(remote: PublicationArtifactTarget) {
    if (!artifact.jatsImages) return;
    if (format !== 'jats' || !artifact.jatsImages.length || typeof imageTemplate !== 'string' ||
        remote.jatsImages?.imageUrlTemplate !== imageTemplate) throw new Error('OMP JATS image destination changed. Prepare the proof again.');
    assertJatsImageTransfer(artifact.jatsImages.map(image => ({ mediaType: image.mediaType,
      byteLength: atob(image.contentBase64).length })), remote.jatsImages.imageTransfer);
  }
  checkImages(target);
  const expectedDigests = artifact.jatsImages?.map(image => image.sha256);
  function checkImagesReceipt(value: PublicationArtifactReceipt | PublicationArtifactValidation) {
    if (expectedDigests && (value.jatsImageSet !== imageSet || JSON.stringify(value.jatsImageDigests) !== JSON.stringify(expectedDigests)))
      throw new Error('OMP did not confirm the exact JATS images. Inspect before retrying.');
  }
  const request: Extract<PublicationArtifactRequest, { action: 'validate' }> = {
    ...binding, action: 'validate', expectedWorkflowToken: target.workflowToken!, locale, genreId,
    format: artifact.format, mediaType: artifact.mediaType, fileName: artifact.fileName, artifactBase64: artifact.artifactBase64, build,
    ...(artifact.jatsImages ? { jatsImages: artifact.jatsImages } : {}),
  };
  const response = await send(structuredClone(request));
  assertCurrent();
  const v = response.validation;
  if (!v || response.target || response.receipt || v.protocol !== 'omi-publication-artifact-validation/1' ||
      v.validated !== true || v.published !== false || v.installationId !== identity.installationId ||
      v.contextId !== identity.contextId || v.submissionId !== identity.submissionId || v.publicationId !== identity.publicationId ||
      v.workflowToken !== target.workflowToken || v.format !== artifact.format ||
      v.mediaType.split(';')[0]?.trim() !== artifact.mediaType.split(';')[0]?.trim() ||
      v.artifactFileName !== artifact.fileName || v.sha256 !== build.output.digest.value || v.buildId !== build.id)
    throw new Error('OMP proof validation did not match staged bytes.');
  checkIdentity(v);
  checkImagesReceipt(v);
  let attempted = false;
  return { artifact: { ...artifact, bytes: bytes.slice(), build: structuredClone(build),
      ...(artifact.jatsImages ? { jatsImages: structuredClone(artifact.jatsImages) } : {}) },
    async execute(confirmed: true) {
      if (confirmed !== true || attempted) throw new Error('Confirm a new OMP proof; no replay.');
      attempted = true;
      const fresh = await inspect();
      if (fresh.workflowToken !== target.workflowToken) throw new Error('OMP publication or native format changed.');
      checkOptions(fresh, bytes.length);
      checkImages(fresh);
      assertCurrent();
      const result = await send({ ...structuredClone(request), action: 'transfer', confirmed: true });
      if (!result.receipt || result.target || result.validation) throw new Error('Missing OMP proof receipt. Inspect OMP before retrying.');
      assertOmpPublicationReceipt(identity, artifact, result.receipt);
      checkIdentity(result.receipt);
      checkImagesReceipt(result.receipt);
      if (chapter && result.receipt.publicationFormatId !== chapter.formatId) throw new Error('Incorrect native format receipt.');
      return result.receipt;
    },
  };
}

/** Compatibility wrapper for existing staged PDF/HTML/JATS chapter proofs. */
export async function prepareOmpChapterProof(input: {
  chapter: OmpChapterTransferTarget; formatId: number; manuscriptId?: string;
  locale: string; genreId: number; assertCurrent: () => void;
  send: (request: PublicationArtifactRequest) => Promise<ChapterProofResponse>;
} & Preparation) {
  const artifact = input.artifact;
  return prepareOmpPublicationProof({ ...input, identity: input.chapter,
    chapter: { target: input.chapter, formatId: input.formatId },
    manuscriptId: artifact?.build.manuscript.id ?? input.manuscriptId ?? '',
    format: artifact ? artifact.format as ProofFormat : input.format,
    prepare: artifact ? async () => artifact : input.prepare,
  });
}
