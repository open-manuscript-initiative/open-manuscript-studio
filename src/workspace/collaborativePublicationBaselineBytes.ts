import { canonicalizeManuscriptState, sha256HexSync } from '../model/stateDigest';
import { partitionManuscriptStudies, validateSectionHierarchy } from '../model/sectionStructure';
import { PUBLICATION_METADATA_SCHEMA } from './collaborativePublicationSchema';
import type { PublicationLoadedBaseline } from './collaborativePublicationRevision';
import { createOmiFileFormatEnvelope, parsePortableOmiState } from '../services/omiPortableFormat';
import type { OmiManuscriptState } from '../types/omi';

const maxBytes = 8 * 1024 * 1024;
const format = 'omi:publication-baseline-bytes:1';

function validId(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= limit && value.trim() === value;
}

/** The state is the committed portable snapshot, not an independently supplied
 * layout. This is a new envelope; existing revision digests remain unchanged. */
export function encodePublicationBaseline(state: OmiManuscriptState, revisionId: string): Uint8Array {
  if (!validId(state.id, 128) || !validId(revisionId, 256)
    || new Set(state.sections.map(section => section.id)).size !== state.sections.length
    || validateSectionHierarchy(state.sections).length) throw new Error('Invalid baseline identity or hierarchy.');
  const roots = partitionManuscriptStudies(state.sections).map(study => study.rootSectionId);
  if (!roots.length || new Set(roots).size !== roots.length
    || roots.some(root => !validId(root, 256) || root.startsWith('omi:publication-'))) throw new Error('Invalid baseline roots.');
  const bytes = new TextEncoder().encode(JSON.stringify({
    format, manuscriptId: state.id, revisionId, studyRoots: roots,
    state: JSON.parse(canonicalizeManuscriptState(state)),
  }));
  if (bytes.length > maxBytes) throw new Error('Publication baseline too large.');
  return bytes;
}

/** Validation uses the existing portable document boundary. Never authorize a session from this checksum alone. */
export function verifyPublicationBaselineBytes(
  input: Uint8Array,
  expected: PublicationLoadedBaseline,
): { readState: () => OmiManuscriptState } | null {
  try {
    if (!input.length || input.length > maxBytes || expected.schema !== PUBLICATION_METADATA_SCHEMA
      || !/^[0-9a-f]{64}$/.test(expected.baselineDigest)) return null;
    const bytes = new Uint8Array(input);
    if (sha256HexSync(bytes) !== expected.baselineDigest) return null;
    const envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (envelope.format !== format || envelope.manuscriptId !== expected.manuscriptId
      || envelope.revisionId !== expected.revisionId) return null;
    const state = parsePortableOmiState({ ...envelope.state, omi: createOmiFileFormatEnvelope(false) });
    if (state.id !== expected.manuscriptId) return null;
    const canonical = encodePublicationBaseline(state, expected.revisionId);
    if (canonical.length !== bytes.length || !canonical.every((byte, i) => byte === bytes[i])) return null;
    const roots = partitionManuscriptStudies(state.sections).map(study => study.rootSectionId);
    if (roots.length !== expected.studyRoots.length || roots.some((root, i) => root !== expected.studyRoots[i])) return null;
    const fixed = structuredClone(state);
    return { readState: () => structuredClone(fixed) };
  } catch { return null; }
}
