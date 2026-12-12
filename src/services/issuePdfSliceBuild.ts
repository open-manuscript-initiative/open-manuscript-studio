import type { OmiManuscript } from '../types/omi';
import type { OmiPublicationBuild } from '../model/publicationBuild';
import type { OmiPublicationProfile } from '../model/publicationProfile';
import { listOmpChapterTransferTargets, type OmpChapterTransferTarget } from '../model/ompChapterTransferTargets';
import {
  createPublicationBuildManifest,
  createPublicationBuildManifestAsync,
  type CreatePublicationBuildManifestInput,
} from './publicationBuildManifest';

export interface IssuePdfSliceDerivation {
  protocol: 'omi-issue-pdf-slice/1';
  ompChapter?: Omit<OmpChapterTransferTarget, 'title'>;
  parentBuildId: string;
  parentPdfSha256: string;
  rootSectionId: string;
  firstPhysicalPage: number;
  lastPhysicalPage: number;
  layoutKey: string;
}
export interface IssuePdfSliceBuildInput {
  source: OmiManuscript; profile: OmiPublicationProfile; parentBuild: OmiPublicationBuild;
  layoutKey: string; rootSectionId: string; firstPage: number; lastPage: number; pageCount: number;
  bytes: Uint8Array; fileName: string; applicationVersion: string;
  ompChapter?: OmpChapterTransferTarget;
}

export interface IssuePdfSliceBuildResult {
  build: OmiPublicationBuild;
  derivation: IssuePdfSliceDerivation;
  derivationText: string;
}

interface PreparedSlice {
  manifest: Omit<CreatePublicationBuildManifestInput, 'artifact'>;
  derivation: IssuePdfSliceDerivation;
  derivationText: string;
  parentProfileDigest: string;
  parentStateDigest: string;
}

export function buildIssuePdfSlice(input: IssuePdfSliceBuildInput): IssuePdfSliceBuildResult {
  const prepared = prepareSlice(input);
  validateSliceBytes(input.bytes);
  return assembleSlice(prepared, createPublicationBuildManifest({ ...prepared.manifest, artifact: input.bytes }));
}

/** Hash the exact extracted bytes and derivation with the same snapshot rules
 * as ordinary PDF exports. Parent expectations are captured before yielding,
 * and a caller guard can discard obsolete work after native hashing settles.
 */
export async function buildIssuePdfSliceAsync(
  input: Omit<IssuePdfSliceBuildInput, 'bytes'> & { bytes: Uint8Array | Blob },
  assertCurrent?: () => void,
): Promise<IssuePdfSliceBuildResult> {
  assertCurrent?.();
  const prepared = prepareSlice(input);
  const build = await createPublicationBuildManifestAsync(
    { ...prepared.manifest, artifact: input.bytes }, assertCurrent, validateSliceBytes,
  );
  assertCurrent?.();
  return assembleSlice(prepared, build);
}

function validateSliceBytes(bytes: Uint8Array) {
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-' ||
      !new TextDecoder().decode(bytes.subarray(-1024)).includes('%%EOF')) {
    throw new Error('Invalid study PDF derivation.');
  }
}

function prepareSlice(input: Omit<IssuePdfSliceBuildInput, 'bytes'>): PreparedSlice {
  const parent = input.parentBuild;
  if (parent.output.format !== 'pdf-print' || parent.manuscript.id !== input.source.id ||
      parent.manuscript.revisionId !== input.source.headRevisionId ||
      !input.rootSectionId || !input.source.sections.some(section => section.id === input.rootSectionId) ||
      !/^[a-f0-9]{64}$/.test(input.layoutKey) ||
      !Number.isSafeInteger(input.pageCount) || input.pageCount > 2000 ||
      !Number.isSafeInteger(input.firstPage) || !Number.isSafeInteger(input.lastPage) ||
      input.firstPage < 1 || input.lastPage < input.firstPage || input.lastPage > input.pageCount) {
    throw new Error('Invalid study PDF derivation.');
  }
  let chapterIdentity: Omit<OmpChapterTransferTarget, 'title'> | undefined;
  if (input.ompChapter) {
    const actual = listOmpChapterTransferTargets(input.source).find(chapter => chapter.rootSectionId === input.rootSectionId);
    const expected = input.ompChapter;
    if (!actual || actual.rootSectionId !== expected.rootSectionId ||
        actual.installationId !== expected.installationId || actual.contextId !== expected.contextId ||
        actual.submissionId !== expected.submissionId || actual.publicationId !== expected.publicationId ||
        actual.chapterId !== expected.chapterId || actual.sourceChapterId !== expected.sourceChapterId) {
      throw new Error('Invalid OMP chapter PDF derivation identity.');
    }
    chapterIdentity = { rootSectionId: actual.rootSectionId, installationId: actual.installationId,
      contextId: actual.contextId, submissionId: actual.submissionId, publicationId: actual.publicationId,
      chapterId: actual.chapterId, sourceChapterId: actual.sourceChapterId };
  }
  const derivation: IssuePdfSliceDerivation = {
    protocol: 'omi-issue-pdf-slice/1', parentBuildId: parent.id, parentPdfSha256: parent.output.digest.value,
    rootSectionId: input.rootSectionId, firstPhysicalPage: input.firstPage, lastPhysicalPage: input.lastPage,
    layoutKey: input.layoutKey,
    ...(chapterIdentity ? { ompChapter: chapterIdentity } : {}),
  };
  // The existing build format fingerprints the exact extraction instruction.
  // Keep that instruction separately available for audit; do not claim the
  // article was rendered independently or invent a qpdf executable version.
  const derivationText = JSON.stringify(derivation);
  const manifest: PreparedSlice['manifest'] = {
    manuscript: input.source, profile: input.profile,
    rendererInput: { value: derivationText, mediaType: 'application/json' },
    output: { format: 'pdf-print', mediaType: 'application/pdf', fileName: input.fileName },
    generator: { applicationVersion: input.applicationVersion, renderer: chapterIdentity ? 'open-manuscript-studio-omp-chapter-pdf-slice' : 'open-manuscript-studio-issue-pdf-slice', rendererVersion: '1' },
  };
  return {
    manifest, derivation, derivationText,
    parentProfileDigest: parent.profile.digest.value,
    parentStateDigest: parent.manuscript.stateDigest.value,
  };
}

function assembleSlice(prepared: PreparedSlice, build: OmiPublicationBuild): IssuePdfSliceBuildResult {
  if (build.profile.digest.value !== prepared.parentProfileDigest ||
      build.manuscript.stateDigest.value !== prepared.parentStateDigest) throw new Error('Issue build snapshot changed.');
  return { build, derivation: prepared.derivation, derivationText: prepared.derivationText };
}
