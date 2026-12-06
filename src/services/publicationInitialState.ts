import * as Y from 'yjs';
import { verifyPublicationBaselineBytes } from '../workspace/collaborativePublicationBaselineBytes';
import { PUBLICATION_METADATA_SCHEMA, initializePublicationMetadata } from '../workspace/collaborativePublicationSchema';
import { createInitialCollaborationDocument, projectCollaborationStudy } from '../editor/collaborationDocument';
import { partitionManuscriptStudies } from '../model/sectionStructure';
import { sha256HexSync } from '../model/stateDigest';

export function buildPublicationInitialState(bytes: Uint8Array, documentId: string,
  revisionId: string, roots: readonly string[], expectedDigest: string): Uint8Array {
  const verified = verifyPublicationBaselineBytes(bytes, {
    manuscriptId: documentId, revisionId, schema: PUBLICATION_METADATA_SCHEMA,
    studyRoots: [...roots], baselineDigest: expectedDigest,
  });
  if (!verified || sha256HexSync(bytes) !== expectedDigest) throw new Error('Invalid publication baseline.');
  const studies = partitionManuscriptStudies(verified.readState().sections);
  // Section numbering is derived at rendering time; it is not editable text.
  const document = createInitialCollaborationDocument(studies, new Map());
  try {
    for (const study of studies) {
      if (!projectCollaborationStudy(document, study)) throw new Error('Invalid initial study projection.');
    }
    if (!initializePublicationMetadata(document, roots, revisionId)) throw new Error('Invalid publication manifest.');
    const state = Y.encodeStateAsUpdate(document);
    if (!state.length || state.length > 8 * 1024 * 1024) throw new Error('Initial publication state exceeds limits.');
    return state;
  } finally { document.destroy(); }
}
