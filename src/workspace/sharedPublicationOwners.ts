import type { OmiManuscriptState } from '../types/omi';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { partitionManuscriptStudies } from '../model/sectionStructure';
import { shouldProgressivelyMountStudyEditors } from '../editor/progressiveStudyMounting';
import type { SharedStudyOwner } from './sharedStudySurface';

/** Fail closed to the existing whole-volume editor when any independently
 * scoped owner is absent. Never force progressive editors to mount for print. */
export function selectSharedPublicationOwners(manuscript: Pick<OmiManuscriptState, 'documentStructure' | 'sections'>,
  owners: ReadonlyMap<string, SharedStudyOwner>): SharedStudyOwner[] | null {
  const profile = getDocumentStructureProfile(manuscript);
  const registered = [...owners.values()];
  if (profile.kind === 'study') {
    const owner = registered.find(owner => !owner.scope || owner.scope.kind === 'document');
    return owner && !owner.editor.isDestroyed && owner.host.isConnected ? [owner] : null;
  }
  const studies = partitionManuscriptStudies(manuscript.sections);
  if (profile.volumeKind !== 'edited-volume' || studies.length < 2
    || shouldProgressivelyMountStudyEditors(studies)) return null;
  const result: SharedStudyOwner[] = [];
  const blockIds = new Set<string>();
  for (const study of studies) {
    const owner = registered.find(owner => owner.scope?.kind === 'study' && owner.scope.rootSectionId === study.rootSectionId);
    if (!owner || owner.editor.isDestroyed || !owner.host.isConnected) return null;
    let valid = true;
    owner.editor.state.doc.forEach(node => {
      const id: unknown = node.attrs.omiBlockId;
      if (typeof id !== 'string' || !id || blockIds.has(id)) valid = false;
      else blockIds.add(id);
    });
    if (!valid) return null;
    result.push(owner);
  }
  return result;
}
