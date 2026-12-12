import type { OmiPublicationBuildFormat } from '../model/publicationBuild';
import type { OmiPublicationProfile } from '../model/publicationProfile';
import type { OmiManuscript } from '../types/omi';
import { BUILD_INFO } from '../version';
import {
  createPublicationBuildManifestAsync,
  publicationBuildManifestFileName,
  serializePublicationBuildManifest,
} from './publicationBuildManifest';
import {
  saveExportBlobWithSidecar,
  type ExportWithSidecarDeliveryResult,
} from './exportFileDelivery';

export interface PublicationArtifactSidecarInput {
  manuscript: OmiManuscript;
  profile: OmiPublicationProfile;
  artifact: Blob;
  fileName: string;
  format: OmiPublicationBuildFormat;
  mediaType: string;
  renderer: string;
  rendererVersion: string;
  rendererInput?: {
    value: string | Uint8Array;
    mediaType: string;
  };
}

export interface PreparedPublicationArtifactSidecar {
  buildId: string;
  sidecarFileName: string;
  sidecarText: string;
}

export interface PublicationArtifactSidecarResult extends PreparedPublicationArtifactSidecar {
  delivery: ExportWithSidecarDeliveryResult;
}

/**
 * Prepare provenance from the exact artifact bytes without starting a download.
 * This lets web clients initiate each browser download from a separate click.
 */
export async function preparePublicationArtifactWithBuildSidecar(
  input: PublicationArtifactSidecarInput,
  assertCurrent?: () => void,
): Promise<PreparedPublicationArtifactSidecar> {
  assertCurrent?.();
  const bytes = new Uint8Array(await input.artifact.arrayBuffer());
  // Reading a large artifact yields to document/account/processor changes.
  // Reject obsolete work before hashing it or offering it for delivery.
  assertCurrent?.();
  const build = await createPublicationBuildManifestAsync({
    manuscript: input.manuscript,
    profile: input.profile,
    artifact: bytes,
    rendererInput: input.rendererInput,
    output: {
      format: input.format,
      mediaType: input.mediaType,
      fileName: input.fileName,
    },
    generator: {
      applicationVersion: BUILD_INFO.version,
      applicationBuild: optionalBuildValue(BUILD_INFO.build, '0'),
      applicationCommit: optionalBuildValue(BUILD_INFO.commit, '-'),
      renderer: input.renderer,
      rendererVersion: input.rendererVersion,
    },
  }, assertCurrent);
  assertCurrent?.();
  const sidecarText = serializePublicationBuildManifest(build);
  const sidecarFileName = publicationBuildManifestFileName(build.output.fileName);
  return {
    buildId: build.id,
    sidecarFileName,
    sidecarText,
  };
}

/**
 * Native exports still save through a platform dialog. Web callers should
 * prepare the artifact first and offer explicit download buttons, since
 * browsers may suppress multiple programmatic downloads after an async render.
 */
export async function savePublicationArtifactWithBuildSidecar(
  input: PublicationArtifactSidecarInput,
  assertCurrent?: () => void,
): Promise<PublicationArtifactSidecarResult> {
  // Keep the accepted Blob and filename paired with the manifest even if a
  // caller replaces properties on its input while native hashing is pending.
  const captured = { ...input };
  const prepared = await preparePublicationArtifactWithBuildSidecar(captured, assertCurrent);
  const delivery = await saveExportBlobWithSidecar(
    captured.artifact,
    captured.fileName,
    prepared.sidecarText,
    prepared.sidecarFileName,
    assertCurrent,
  );
  return { ...prepared, delivery };
}

function optionalBuildValue(
  value: string,
  placeholder: string,
): string | undefined {
  const normalized = value.trim();
  return normalized && normalized !== placeholder ? normalized : undefined;
}
