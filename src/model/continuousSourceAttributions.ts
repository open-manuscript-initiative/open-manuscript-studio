import { findManuscriptBlock, walkManuscriptStructure } from './manuscriptTreeTraversal';
import type { OmiManuscript, OmiSection, OmiSourceAttribution } from '../types/omi';
import type { OmiPendingChangeSet } from './workingState';

function blockIds(sections: readonly OmiSection[]): Set<string> {
  const ids = new Set<string>();
  for (const item of walkManuscriptStructure(sections)) {
    if (item.kind === 'block') ids.add(item.block.id);
  }
  return ids;
}

/** Keep block relationships valid at the same canonical boundary as text edits.
 * Undo may reintroduce a stable block ID. Recover its latest retained source
 * relationship only if its bibliographic target still exists and the ID has
 * not been reserved by explicit deletion history. */
export function reconcileContinuousSourceAttributions(
  manuscript: OmiManuscript,
  nextSections: readonly OmiSection[],
  pending: OmiPendingChangeSet | null,
): OmiSourceAttribution[] | undefined {
  const current = manuscript.sourceAttributions;
  const hasHistoricalSources = manuscript.revisionHistory.revisions.some(revision =>
    revision.snapshot.state.sourceAttributions?.length);
  const sourceEvent = pending?.events.find(event =>
    event.operation === 'manuscript.structure.set' && event.path === '/sourceAttributions');
  const inserted = pending?.events.find(event =>
    event.operation === 'manuscript.structure.set' && event.path === '/bibliography-and-source-attributions');
  if (!current?.length && !hasHistoricalSources && !sourceEvent && !inserted) return current;

  const before = blockIds(manuscript.sections);
  const after = blockIds(nextSections);
  const next = (current ?? []).filter(relation =>
    !before.has(relation.sourceObjectId) || after.has(relation.sourceObjectId));
  const reserved = new Set((manuscript.tombstones ?? []).map(item => item.objectId));
  for (const event of pending?.events ?? []) {
    if (event.operation === 'block.remove') reserved.add(event.targetId);
  }
  const returning = new Set([...after].filter(id => !before.has(id) && !reserved.has(id)));
  if (returning.size) {
    const bibliography = new Set((manuscript.bibliographicRecords ?? []).map(record => record.id));
    const relationIds = new Set(next.map(relation => relation.id));
    const restore = (id: string, relations: readonly OmiSourceAttribution[]) => {
      for (const relation of relations) {
        if (relation.sourceObjectId !== id || !bibliography.has(relation.targetBibliographicRecordId)
          || relationIds.has(relation.id)) continue;
        next.push(relation);
        relationIds.add(relation.id);
      }
    };
    // These are current working-state events, not untrusted imported historical
    // change payloads. Insertion and deletion can happen before the first checkpoint.
    const removed = Array.isArray(sourceEvent?.previousValue)
      ? sourceEvent.previousValue as OmiSourceAttribution[] : [];
    const insertedValue = inserted?.nextValue as { sourceAttributions?: OmiSourceAttribution[] } | undefined;
    const pendingSources = [...removed, ...(insertedValue?.sourceAttributions ?? [])];
    for (const id of returning) {
      if (!pendingSources.some(relation => relation.sourceObjectId === id)) continue;
      restore(id, pendingSources);
      returning.delete(id);
    }

    // Read validated revision snapshots rather than interpreting historical
    // event payloads. Check the last snapshot containing the restored ID so
    // an older, deliberately removed relationship is not resurrected.
    const revisions = manuscript.revisionHistory.revisions;
    for (let index = revisions.length - 1; index >= 0 && returning.size; index--) {
      const snapshot = revisions[index]!.snapshot.state;
      const candidates = new Set((snapshot.sourceAttributions ?? [])
        .map(relation => relation.sourceObjectId).filter(id => returning.has(id)));
      for (const id of candidates) {
        const newer = revisions.slice(index + 1).reverse().find(revision =>
          findManuscriptBlock(revision.snapshot.state.sections, id));
        restore(id, newer ? (newer.snapshot.state.sourceAttributions ?? []) : (snapshot.sourceAttributions ?? []));
        returning.delete(id);
      }
    }
  }
  return next.length === (current?.length ?? 0)
    && next.every((relation, index) => relation === current?.[index]) ? current : next;
}
