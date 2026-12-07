import { canonicalRevisionJson, canonicalRevisionState } from './publicationRevisionDigest.js';
import { readPublicationRevisionSource } from './publicationRevisionSource.js';
import { inspectPublicationBaselineBytes } from './publicationBaselineBytes.js';

const schema = 'https://openmanuscript.org/schemas/omi-manuscript-0.3.schema.json';
const specifications = {
  'OMI-SPEC-100': '0.1.0', 'OMI-SPEC-120': '0.2.0',
  'OMI-SPEC-140': '0.1.0', 'OMI-SPEC-150': '0.1.0',
  'OMI-SPEC-160': '0.1.0', 'OMI-SPEC-210': '0.1.0',
  'OMI-SPEC-220': '0.1.0', 'OMI-SPEC-225': '0.1.0',
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
export class PublicationSourceConflict extends Error {}
const fail = (): never => { throw new Error('Publication baseline does not match the committed revision.'); };

/** Mirror the existing portable snapshot transformation. Do not silently
 * migrate schema generations or drop unknown scholarly state. */
function portableCommittedState(state: Record<string, unknown>): Record<string, unknown> {
  if (state.schema !== schema || !Array.isArray(state.sections)) return fail();
  const tombstones = state.tombstones ?? [];
  if (!Array.isArray(tombstones)) return fail();
  const result: Record<string, unknown> = {
    ...state,
    omi: { format: 'manuscript', version: '0.3.0', profiles: ['core-snapshot'], specifications },
    sourceAttributions: state.sourceAttributions ?? [],
    tombstones: tombstones.map(tombstone => {
      if (!record(tombstone)) return fail();
      const parts = [tombstone.objectId, tombstone.deletionRevisionId, tombstone.deletingChangeEventId];
      if (parts.some(part => typeof part !== 'string' || !part)) return fail();
      return { ...tombstone, id: ['tombstone', ...parts].join(':') };
    }),
  };
  delete result.authors;
  return result;
}

function studyRoots(state: Record<string, unknown>): string[] {
  if (!Array.isArray(state.sections)) return fail();
  const roots: string[] = [];
  const byId = new Map<string, string>();
  for (const section of state.sections) {
    if (!record(section) || typeof section.id !== 'string' || !section.id
      || section.id.length > 256 || section.id.trim() !== section.id
      || section.id.startsWith('omi:publication-') || byId.has(section.id)) return fail();
    const parent = section.parentSectionId;
    if (parent !== undefined && (typeof parent !== 'string' || parent.trim() !== parent || !byId.has(parent))) return fail();
    const root = typeof parent === 'string' ? byId.get(parent)! : section.id;
    byId.set(section.id, root);
    if (root === section.id) roots.push(root);
  }
  if (!roots.length) return fail();
  return roots;
}

/** Detached derivation only: a trusted, complete OMI semantic validator is
 * mandatory before returning bytes. This is not a provisioning endpoint. */
export function derivePublicationBaseline(
  source: ReturnType<typeof readPublicationRevisionSource>,
  validatePortableState: (state: unknown) => boolean,
) {
  const committed = portableCommittedState(source.committedState);
  const canonical = canonicalRevisionState(committed);
  // Compare the entire normalized portable document, including all extensions.
  if (canonical !== canonicalRevisionState(source.portableState)) {
    throw new PublicationSourceConflict('The shared package contains working changes. Save a manuscript version and retry.');
  }
  const state: unknown = JSON.parse(canonical);
  if (!record(state) || state.id !== source.documentId) return fail();
  const before = canonicalRevisionJson(state);
  if (!validatePortableState(state) || canonicalRevisionJson(state) !== before) return fail();
  const roots = studyRoots(state);
  const bytes = Buffer.from(JSON.stringify({
    format: 'omi:publication-baseline-bytes:1',
    manuscriptId: source.documentId,
    revisionId: source.revisionId,
    studyRoots: roots,
    state,
  }), 'utf8');
  const baseline = { documentId: source.documentId, revisionId: source.revisionId, studyRoots: roots, bytes };
  const baselineDigest = inspectPublicationBaselineBytes(baseline);
  if (!baselineDigest) return fail();
  return { ...baseline, baselineDigest, packageDigest: source.packageDigest };
}
