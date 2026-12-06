import * as Y from 'yjs';

export const PUBLICATION_METADATA_SCHEMA = 'omi:collaborative-publication:1';
export const PUBLICATION_METADATA_ROOT = 'omi:publication-metadata:v1';
export const PUBLICATION_OVERLAY_ROOTS = Object.freeze({
  styles: 'omi:publication-style-properties:v1',
  tables: 'omi:publication-table-cells:v1',
  pages: 'omi:publication-page-properties:v1',
  frames: 'omi:publication-frame-properties:v1',
} as const);

export interface PublicationMetadataManifest {
  readonly schema: typeof PUBLICATION_METADATA_SCHEMA;
  readonly baselineRevisionId: string;
}

const metadataRoots = new Set<string>([PUBLICATION_METADATA_ROOT, ...Object.values(PUBLICATION_OVERLAY_ROOTS)]);
const validRevision = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 256 && value.trim().length > 0 && value === value.trim();

export type PublicationRootInspection =
  | { kind: 'legacy' }
  | { kind: 'publication'; manifest: PublicationMetadataManifest }
  | { kind: 'invalid' };

/** Read-only structural negotiation prototype. A valid manifest is not proof
 * of authorization, baseline equality or validity of overlay payloads. */
export function inspectPublicationRoots(document: Y.Doc, studyRoots: readonly string[]): PublicationRootInspection {
  const invalid = { kind: 'invalid' } as const;
  const expected = new Set(studyRoots);
  if (!expected.size || expected.size !== studyRoots.length
    || studyRoots.some(root => !root.trim() || metadataRoots.has(root))) return invalid;
  for (const root of expected) if (!document.share.has(root)) return invalid;
  for (const root of document.share.keys()) {
    if (!expected.has(root) && !metadataRoots.has(root)) return invalid;
  }
  if ([...document.share.keys()].every(root => expected.has(root))) return { kind: 'legacy' };
  if (!document.share.has(PUBLICATION_METADATA_ROOT)) return invalid;
  try {
    const manifest = document.getMap<unknown>(PUBLICATION_METADATA_ROOT);
    const schema = manifest.get('schema'), baselineRevisionId = manifest.get('baselineRevisionId');
    if (manifest.size !== 2 || schema !== PUBLICATION_METADATA_SCHEMA || !validRevision(baselineRevisionId)) return invalid;
    // Resolve received generic top-level types using their expected constructor.
    for (const root of expected) document.getXmlFragment(root);
    for (const root of Object.values(PUBLICATION_OVERLAY_ROOTS)) {
      if (document.share.has(root)) document.getMap(root);
    }
    return { kind: 'publication', manifest: { schema, baselineRevisionId } };
  } catch { return invalid; }
}

/** Explicit initialization on a detached, legacy document only. Caller must
 * own migration coordination. Never invoke on an active production session. */
export function initializePublicationMetadata(
  document: Y.Doc, studyRoots: readonly string[], baselineRevisionId: string,
): boolean {
  if (!validRevision(baselineRevisionId) || inspectPublicationRoots(document, studyRoots).kind !== 'legacy') return false;
  try {
    for (const root of studyRoots) document.getXmlFragment(root);
    document.transact(() => {
      const manifest = document.getMap<string>(PUBLICATION_METADATA_ROOT);
      manifest.set('schema', PUBLICATION_METADATA_SCHEMA);
      manifest.set('baselineRevisionId', baselineRevisionId);
    }, 'omi-publication-metadata-initialize');
    return true;
  } catch { return false; }
}
