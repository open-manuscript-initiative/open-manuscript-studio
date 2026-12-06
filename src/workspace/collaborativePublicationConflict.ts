import * as Y from 'yjs';
import type { CollaborativePublicationBinding } from './collaborativePublicationContract';
import type { createCollaborativePageOverlay } from './collaborativePublicationPages';

type Pages = ReturnType<typeof createCollaborativePageOverlay>;
export interface PageGeometryConflict {
  readonly masterId: string;
  readonly masterName: string;
  readonly availableWidth: number;
  readonly availableHeight: number;
  readonly minimum: 10;
}
const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/** Read-only review of the exact shared state. Confirmation is single-use,
 * bound to the reviewed update (including deletions) and current authority. */
export function createPublicationConflictReview(
  binding: CollaborativePublicationBinding,
  isCurrent: (binding: CollaborativePublicationBinding) => boolean,
  pages: Pages,
) {
  return {
    prepare() {
      if (!isCurrent(binding)) return null;
      const snapshot = Y.encodeStateAsUpdate(binding.document);
      const candidate = pages.readConflict();
      if (!candidate) return null;
      const conflicts: PageGeometryConflict[] = candidate.styles.flatMap(master => {
        const p = master.page;
        const availableWidth = p.width - p.margins.inner - p.margins.outer - p.gutter;
        const availableHeight = p.height - p.margins.top - p.margins.bottom;
        return availableWidth < 10 || availableHeight < 10
          ? [{ masterId: master.id, masterName: master.name, availableWidth, availableHeight, minimum: 10 as const }] : [];
      });
      if (!conflicts.length) return null;
      let consumed = false;
      const current = () => !consumed && isCurrent(binding)
        && equal(snapshot, Y.encodeStateAsUpdate(binding.document));
      if (!current()) return null;
      return {
        readConflicts: (): PageGeometryConflict[] | null => current() ? structuredClone(conflicts) : null,
        isCurrent: current,
        confirm(...args: Parameters<Pages['repair']>): 'repaired' | 'stale' | 'invalid-repair' {
          if (!current()) return 'stale';
          consumed = true;
          if (!conflicts.some(conflict => conflict.masterId === args[0])) return 'invalid-repair';
          return pages.repair(...args) ? 'repaired' : 'invalid-repair';
        },
        cancel(): void { consumed = true; },
      };
    },
  };
}
