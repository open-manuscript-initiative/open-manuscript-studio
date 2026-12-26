import type { OmiManuscriptState } from '../types/omi';
import { collectCrossReferenceAnchors, collectCrossReferenceTargets, formatCrossReferenceLabel } from './crossReferences';
import { walkManuscriptStructure } from './manuscriptTreeTraversal';

export function publicationReferenceInventory(manuscript: OmiManuscriptState, locale = manuscript.locale) {
  const targets = new Map(collectCrossReferenceTargets(manuscript).map(target => [target.id, target]));
  const anchors = new Map<string, ReturnType<typeof collectCrossReferenceAnchors>>();
  for (const anchor of collectCrossReferenceAnchors(manuscript.sections, manuscript.annotations)) {
    const list = anchors.get(anchor.crossReferenceId) ?? [];
    list.push(anchor);
    anchors.set(anchor.crossReferenceId, list);
  }
  const sources = new Map<string, { sectionId: string; label: string }>();
  for (const occurrence of walkManuscriptStructure(manuscript.sections)) {
    if (occurrence.kind === 'block') sources.set(occurrence.block.id, { sectionId: occurrence.section.id, label: occurrence.section.title || occurrence.section.id });
  }
  return (manuscript.crossReferences ?? []).map(reference => {
    const target = targets.get(reference.targetId);
    const occurrences = anchors.get(reference.id) ?? [];
    const exact = occurrences.filter(anchor => anchor.anchorId === reference.anchorId && anchor.sourceBlockId === reference.sourceBlockId);
    return {
      id: reference.id,
      targetId: reference.targetId,
      label: formatCrossReferenceLabel(reference, target, locale),
      target,
      sourceBlockId: reference.sourceBlockId,
      source: sources.get(reference.sourceBlockId),
      missingTarget: !target,
      anchorMismatch: exact.length !== 1 || occurrences.length !== 1,
      cachedWordField: !!reference.wordField,
    };
  });
}
