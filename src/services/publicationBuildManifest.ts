import {
  getRevisionStateDigest,
  inspectRevisionStateIntegrity,
} from '../model/revisionIntegrity';
import {
  calculateManuscriptStateDigestValue,
  canonicalizeManuscriptState,
  createManuscriptStateDigest,
  isSupportedManuscriptStateDigestDeclaration,
  OMI_STATE_DIGEST_ALGORITHM,
  OMI_STATE_DIGEST_CANONICALIZATION,
  sha256HexSync,
} from '../model/stateDigest';
import { extractManuscriptState } from '../model/versioning';
import {
  OMI_PUBLICATION_BUILD_MODEL,
  OMI_PUBLICATION_BUILD_VERSION,
  OMI_PUBLICATION_PROFILE_DIGEST_CANONICALIZATION,
  type OmiPublicationBuild,
  type OmiPublicationBuildFormat,
} from '../model/publicationBuild';
import type { OmiPublicationProfile } from '../model/publicationProfile';
import type { OmiManuscript } from '../types/omi';
import { sha256Hex } from '../model/assets';

export interface PublicationBuildGeneratorInput {
  applicationVersion: string;
  applicationBuild?: string;
  applicationCommit?: string;
  renderer: string;
  rendererVersion: string;
}

export interface CreatePublicationBuildManifestInput {
  manuscript: OmiManuscript;
  profile: OmiPublicationProfile;
  artifact: string | Uint8Array;
  rendererInput?: {
    value: string | Uint8Array;
    mediaType: string;
  };
  output: {
    format: OmiPublicationBuildFormat;
    mediaType: string;
    fileName: string;
  };
  generator: PublicationBuildGeneratorInput;
  createdAt?: string;
}

/**
 * Creates immutable provenance for one exported artifact.
 *
 * A publication build is deliberately outside the manuscript semantic state:
 * exporting does not create scholarly content. The build points to a committed
 * revision, fingerprints the exact publication profile and output bytes, and
 * records the renderer that produced the artifact.
 *
 * The current working state must match the committed head revision. Callers
 * must checkpoint before creating a build manifest when there are unsaved
 * manuscript changes.
 */
export function createPublicationBuildManifest(
  input: CreatePublicationBuildManifestInput,
): OmiPublicationBuild {
  const metadata = prepareBuildMetadata(input);
  const artifactBytes = toBytes(input.artifact);
  const rendererBytes = input.rendererInput
    ? toBytes(input.rendererInput.value)
    : undefined;
  return assembleBuildManifest(
    metadata,
    fingerprint(artifactBytes.byteLength, sha256HexSync(artifactBytes)),
    rendererBytes
      ? fingerprint(rendererBytes.byteLength, sha256HexSync(rendererBytes))
      : undefined,
  );
}

/**
 * Creates the same provenance with native asynchronous SHA-256 for the committed
 * and working states, profile, artifact and renderer input. Canonicalization and
 * byte encoding remain synchronous, as does the small final identity hash.
 *
 * Metadata is captured before yielding. WebCrypto snapshots each BufferSource
 * synchronously when digest is called, so all calls start before the first
 * await and subsequent caller mutations cannot change the accepted inputs.
 * Native hashing cannot be cancelled; the optional guard rejects a stale result
 * after it settles, before callers may offer or write the artifact.
 */
export async function createPublicationBuildManifestAsync(
  input: CreatePublicationBuildManifestInput,
  assertCurrent?: () => void,
): Promise<OmiPublicationBuild> {
  assertCurrent?.();
  const head = requireCommittedHead(input.manuscript);
  const declared = getRevisionStateDigest(head);
  if (declared != null && !isSupportedManuscriptStateDigestDeclaration(head.snapshot.state, declared)) {
    throw new Error(`Publication build cannot use revision ${head.id}: state digest is unsupported.`);
  }
  const fields = captureBuildFields(input, head.id);
  const declaredStateDigest = declared != null ? {
    algorithm: declared.algorithm,
    value: declared.value,
    canonicalization: declared.canonicalization,
  } : undefined;
  // Capture every canonical source and scalar before submitting any job. Neither
  // hashing nor completion may reread caller-owned manuscript/profile objects.
  const committedBytes = digestBytes(canonicalizeManuscriptState(head.snapshot.state));
  const workingBytes = digestBytes(canonicalizeManuscriptState(extractManuscriptState(input.manuscript)));
  const profileBytes = digestBytes(canonicalJson(input.profile));
  const artifactBytes = digestBytes(input.artifact);
  const rendererBytes = input.rendererInput
    ? digestBytes(input.rendererInput.value)
    : undefined;
  const artifactByteLength = artifactBytes.byteLength;
  const rendererByteLength = rendererBytes?.byteLength;
  // A fixed set of at most five native jobs preserves raw-byte snapshot ownership
  // without another full JS artifact copy. Observe every rejection immediately.
  const [committedDigest, workingDigest, profileDigest, artifactDigest, rendererDigest] = await Promise.all([
    sha256Hex(committedBytes),
    sha256Hex(workingBytes),
    sha256Hex(profileBytes),
    sha256Hex(artifactBytes),
    rendererBytes ? sha256Hex(rendererBytes) : undefined,
  ]);
  assertCurrent?.();
  if (declaredStateDigest && committedDigest.toLowerCase() !== declaredStateDigest.value.toLowerCase()) {
    throw new Error(`Publication build cannot use revision ${fields.manuscript.revisionId}: state digest is mismatch.`);
  }
  const stateDigest = declaredStateDigest ?? {
    algorithm: OMI_STATE_DIGEST_ALGORITHM,
    value: committedDigest,
    canonicalization: OMI_STATE_DIGEST_CANONICALIZATION,
  };
  assertWorkingStateMatches(workingDigest, stateDigest.value);
  const metadata = attachBuildDigests(fields, stateDigest, profileDigest);
  return assembleBuildManifest(
    metadata,
    fingerprint(artifactByteLength, artifactDigest),
    rendererByteLength !== undefined && rendererDigest !== undefined
      ? fingerprint(rendererByteLength, rendererDigest)
      : undefined,
  );
}

interface BuildMetadata {
  manuscript: OmiPublicationBuild['manuscript'];
  profile: OmiPublicationBuild['profile'];
  generator: OmiPublicationBuild['generator'];
  output: Pick<OmiPublicationBuild['output'], 'format' | 'mediaType' | 'fileName'>;
  rendererInput?: Pick<NonNullable<OmiPublicationBuild['rendererInput']>, 'mediaType'>;
  createdAt?: string;
}

interface BuildFields extends Omit<BuildMetadata, 'manuscript' | 'profile'> {
  manuscript: Pick<BuildMetadata['manuscript'], 'id' | 'revisionId'>;
  profile: Pick<BuildMetadata['profile'], 'id' | 'version'>;
}

type ByteFingerprint = Pick<OmiPublicationBuild['output'], 'byteLength' | 'digest'>;

/** Resolve the declared head before either hashing path prepares its metadata. */
function requireCommittedHead(manuscript: OmiManuscript) {
  const head = manuscript.revisionHistory.revisions.find(
    (revision) => revision.id === manuscript.headRevisionId,
  );
  if (!head) {
    throw new Error(
      `Publication build requires committed head revision ${manuscript.headRevisionId}.`,
    );
  }
  return head;
}

function prepareBuildMetadata(input: CreatePublicationBuildManifestInput): BuildMetadata {
  const head = requireCommittedHead(input.manuscript);
  const integrity = inspectRevisionStateIntegrity(head);
  if (integrity.status === 'mismatch' || integrity.status === 'unsupported') {
    throw new Error(
      `Publication build cannot use revision ${head.id}: state digest is ${integrity.status}.`,
    );
  }

  const stateDigest =
    getRevisionStateDigest(head) ??
    createManuscriptStateDigest(head.snapshot.state, head.createdAt);
  const workingStateDigest = calculateManuscriptStateDigestValue(
    extractManuscriptState(input.manuscript),
  );
  assertWorkingStateMatches(workingStateDigest, stateDigest.value);
  const profileDigest = calculatePublicationProfileDigest(input.profile);
  return attachBuildDigests(captureBuildFields(input, head.id), stateDigest, profileDigest);
}

function assertWorkingStateMatches(actual: string, expected: string): void {
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(
      'Publication build requires a checkpoint: the working manuscript differs from the committed head revision.',
    );
  }
}

/** Retain only newly allocated metadata and primitive values across awaits. */
function captureBuildFields(input: CreatePublicationBuildManifestInput, revisionId: string): BuildFields {
  const generator = {
    application: 'open-manuscript-studio' as const,
    applicationVersion: requireValue(
      input.generator.applicationVersion,
      'applicationVersion',
    ),
    applicationBuild: optionalValue(input.generator.applicationBuild),
    applicationCommit: optionalValue(input.generator.applicationCommit),
    renderer: requireValue(input.generator.renderer, 'renderer'),
    rendererVersion: requireValue(
      input.generator.rendererVersion,
      'rendererVersion',
    ),
  };
  const output = {
    format: input.output.format,
    mediaType: requireValue(input.output.mediaType, 'mediaType'),
    fileName: requireValue(input.output.fileName, 'fileName'),
  };
  const rendererInput = input.rendererInput
    ? { mediaType: requireValue(input.rendererInput.mediaType, 'rendererInput.mediaType') }
    : undefined;
  const profile = {
    id: requireValue(input.profile.id, 'profile.id'),
    version: requireValue(input.profile.version, 'profile.version'),
  };
  const manuscript = {
    id: requireValue(input.manuscript.id, 'manuscript.id'),
    revisionId,
  };
  return { manuscript, profile, generator, output, rendererInput, createdAt: input.createdAt };
}

function attachBuildDigests(
  fields: BuildFields,
  stateDigest: OmiPublicationBuild['manuscript']['stateDigest'],
  profileDigest: string,
): BuildMetadata {
  return {
    ...fields,
    manuscript: { ...fields.manuscript, stateDigest: {
      algorithm: stateDigest.algorithm, value: stateDigest.value, canonicalization: stateDigest.canonicalization,
    } },
    profile: { ...fields.profile, digest: {
      algorithm: 'sha256', value: profileDigest, canonicalization: OMI_PUBLICATION_PROFILE_DIGEST_CANONICALIZATION,
    } },
  };
}

function assembleBuildManifest(
  metadata: BuildMetadata,
  artifact: ByteFingerprint,
  renderer: ByteFingerprint | undefined,
): OmiPublicationBuild {
  const { manuscript, profile, generator } = metadata;
  const output = { ...metadata.output, ...artifact };
  const rendererInput = metadata.rendererInput && renderer
    ? { ...metadata.rendererInput, ...renderer }
    : undefined;
  const identity = {
    model: OMI_PUBLICATION_BUILD_MODEL,
    version: OMI_PUBLICATION_BUILD_VERSION,
    manuscript,
    profile,
    output,
    ...(rendererInput ? { rendererInput } : {}),
    generator,
  };
  const identityDigest = sha256HexSync(
    new TextEncoder().encode(canonicalJson(identity)),
  );

  return {
    model: OMI_PUBLICATION_BUILD_MODEL,
    version: OMI_PUBLICATION_BUILD_VERSION,
    id: `urn:omi:publication-build:sha256:${identityDigest}`,
    createdAt: metadata.createdAt ?? new Date().toISOString(),
    manuscript,
    profile,
    output,
    ...(rendererInput ? { rendererInput } : {}),
    generator,
  };
}

function fingerprint(byteLength: number, value: string): ByteFingerprint {
  return {
    byteLength,
    digest: { algorithm: 'sha256', value },
  };
}

export function calculatePublicationProfileDigest(
  profile: OmiPublicationProfile,
): string {
  return sha256HexSync(
    new TextEncoder().encode(canonicalJson(profile)),
  );
}

export function verifyPublicationBuildArtifact(
  build: OmiPublicationBuild,
  artifact: string | Uint8Array,
): boolean {
  const bytes = toBytes(artifact);
  if (bytes.byteLength !== build.output.byteLength) return false;
  return (
    sha256HexSync(bytes).toLowerCase() ===
    build.output.digest.value.toLowerCase()
  );
}

export function serializePublicationBuildManifest(
  build: OmiPublicationBuild,
): string {
  return `${JSON.stringify(build, null, 2)}\n`;
}

export function publicationBuildManifestFileName(
  artifactFileName: string,
): string {
  return `${requireValue(artifactFileName, 'artifactFileName')}.omi-build.json`;
}

function toBytes(value: string | Uint8Array): Uint8Array {
  if (typeof value === 'string') {
    return new TextEncoder().encode(value);
  }
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy;
}

function digestBytes(value: string | Uint8Array): Uint8Array {
  // sha256Hex gives WebCrypto the exact view without another full JS copy.
  return typeof value === 'string' ? new TextEncoder().encode(value) : value;
}

function requireValue(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) {
    throw new Error(`Publication build ${field} must not be empty.`);
  }
  return normalized;
}

function optionalValue(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized || undefined;
}

function canonicalJson(value: unknown): string {
  if (value === null) return 'null';

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }

  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) {
        throw new Error('Publication build canonical JSON cannot contain non-finite numbers.');
      }
      return JSON.stringify(value);
    case 'object': {
      const record = value as Record<string, unknown>;
      const entries = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${canonicalJson(record[key])}`,
        );
      return `{${entries.join(',')}}`;
    }
    default:
      throw new Error(
        `Publication build canonical JSON cannot encode ${typeof value} values.`,
      );
  }
}
