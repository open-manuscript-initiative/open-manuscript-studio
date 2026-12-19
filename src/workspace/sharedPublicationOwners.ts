import type { OmiManuscriptState } from '../types/omi';
import { getDocumentStructureProfile } from '../model/documentProfile';
import { partitionManuscriptStudies } from '../model/sectionStructure';
import type { SharedStudyOwner } from './sharedStudySurface';

/** Fail closed to the existing whole-volume editor when any independently
 * scoped owner is absent. Never force progressive editors to mount for print. */
export function selectSharedPublicationOwners(manuscript: Pick<OmiManuscriptState, 'documentStructure' | 'sections'>,
  owners: ReadonlyMap<string, SharedStudyOwner>, options: { canonicalCoverage?: boolean } = {}): SharedStudyOwner[] | null {
  const profile = getDocumentStructureProfile(manuscript);
  const registered = [...owners.values()];
  if (profile.kind !== 'volume' || (registered.length === 1 && registered[0]?.scope?.kind === 'document')) {
    const owner = registered.find(owner => !owner.scope || owner.scope.kind === 'document');
    if (!owner || owner.editor.isDestroyed || !owner.host.isConnected) return null;
    if (profile.kind === 'volume' && options.canonicalCoverage !== false) {
      const sectionIds = new Set(manuscript.sections.map(section => section.id));
      const byBlock = new Map<string, string>();
      let valid = true;
      owner.editor.state.doc.forEach(node => {
        const { omiBlockId, omiSectionId } = node.attrs;
        if (!omiBlockId || byBlock.has(omiBlockId) || !sectionIds.has(omiSectionId)) valid = false;
        byBlock.set(omiBlockId, omiSectionId);
      });
      if (!valid || manuscript.sections.some(section => section.blocks.some(block => byBlock.get(block.id) !== section.id))) return null;
    }
    return [owner];
  }
  const studies = partitionManuscriptStudies(manuscript.sections);
  if (!studies.length || (profile.volumeKind !== 'monograph' && studies.length < 2)) return null;
  const byRoot = new Map<string, SharedStudyOwner>();
  for (const owner of registered) {
    if (owner.scope?.kind !== 'study' || byRoot.has(owner.scope.rootSectionId)) return null;
    byRoot.set(owner.scope.rootSectionId, owner);
  }
  const result: SharedStudyOwner[] = [];
  const blockIds = new Set<string>();
  for (const study of studies) {
    const owner = byRoot.get(study.rootSectionId);
    if (!owner || owner.editor.isDestroyed || !owner.host.isConnected) return null;
    let valid = true;
    const ownBlockIds = new Set<string>();
    const sectionIds = new Set(study.sections.map(section => section.id));
    owner.editor.state.doc.forEach(node => {
      const id: unknown = node.attrs.omiBlockId;
      if (typeof id !== 'string' || !id || blockIds.has(id)) valid = false;
      else { blockIds.add(id); ownBlockIds.add(id); }
      if (options.canonicalCoverage !== false && !sectionIds.has(node.attrs.omiSectionId)) valid = false;
    });
    if (options.canonicalCoverage !== false
      && study.sections.some(section => section.blocks.some(block => !ownBlockIds.has(block.id)))) valid = false;
    if (!valid) return null;
    result.push(owner);
  }
  return result;
}
