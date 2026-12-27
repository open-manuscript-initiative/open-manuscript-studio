import { walkManuscriptStructure } from '../../model/manuscriptTreeTraversal';
import type { DataVisual } from '../../model/refreshVisualData';
import { useStudioStore } from '../../app/useStudioStore';
import { stageContinuousDocumentChange } from '../../app/continuousDocumentActions';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { approvedResults, checkResults, updatedSections, type Proposal } from './publicationResults';
import { publicationResultsCopy } from '../../i18n/publicationResults';
import { sharedRefreshPending, sharedWritable, watchSharedResults, type ApplyOutcome, type SharedResultsSession } from './sharedResults';

let owner: { id: string; shared?: SharedResultsSession } | undefined;
const listeners = new Set<() => void>();
export function subscribeResultsOwner(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function registerResultsOwner(id: string, shared?: SharedResultsSession) {
  const token = { id, shared };
  owner = token;
  listeners.forEach(listener => listener());
  return () => {
    if (owner !== token) return;
    owner = undefined;
    listeners.forEach(listener => listener());
  };
}

export function activeSharedResults(id: string) {
  return owner?.id === id ? owner.shared : undefined;
}

/** No owner is not evidence that a replica is local. */
export function hasLocalResultsOwner(id: string): boolean {
  return owner?.id === id && !owner.shared;
}

export async function restoreSharedResult(id: string, data: DataVisual, index: number,
  canEdit: () => boolean): Promise<ApplyOutcome> {
  const { manuscript } = useStudioStore.getState();
  const shared = activeSharedResults(manuscript.id);
  const editable = () => {
    const state = useStudioStore.getState();
    return state.hasOpenDocument && state.manuscript.id === manuscript.id &&
      activeSharedResults(manuscript.id) === shared && !isExplicitAcceptanceMutationBlocked(manuscript.id) && canEdit();
  };
  if (!shared || !editable() || !sharedWritable(shared)) return 'changed';
  const item = checkResults(manuscript.sections, manuscript.documentStructure?.kind === 'project').find(result => result.id === id);
  if (!item?.source || JSON.stringify(item.data) !== JSON.stringify(data)) return 'changed';
  const watch = watchSharedResults(shared);
  try {
    return await watch.restore(item, index, editable);
  } finally { watch.dispose(); }
}

let reviewing = false;
export async function beforePublication(locale: string, restartAfterUpdate = false, format?: string) {
  if (reviewing) return false;
  const { manuscript } = useStudioStore.getState();
  const initial = owner;
  const shared = initial?.shared;
  if (shared && sharedRefreshPending(shared)) {
    window.alert(publicationResultsCopy(locale).unconfirmed);
    return false;
  }
  // Keep the normal export path synchronous until a linked archive is found.
  if (!format || ['pdf', 'html', 'jats', 'docx'].includes(format)) {
    for (const entry of walkManuscriptStructure(manuscript.sections)) {
      if (entry.kind !== 'block' || !entry.block.content?.includes('omiLatexMap')) continue;
      reviewing = true;
      try {
        const { reviewLatexExport } = await import('./latex/LatexPreflight');
        if (!await reviewLatexExport(manuscript.sections, locale, format)) return false;
        const state = useStudioStore.getState();
        if (!state.hasOpenDocument || state.manuscript.id !== manuscript.id ||
            state.manuscript.sections !== manuscript.sections || initial !== owner ||
            (shared && sharedRefreshPending(shared))) return false;
      } catch {
        const { latexReviewCopy } = await import('../../i18n/latexReview');
        window.alert(latexReviewCopy(locale).unverified);
        return false;
      } finally { reviewing = false; }
      break;
    }
  }
  const results = checkResults(manuscript.sections, manuscript.documentStructure?.kind === 'project');
  if (!results.some(item => item.status !== 'current')) return true;

  const watch = shared && watchSharedResults(shared);
  const sameDocument = () => {
    const state = useStudioStore.getState();
    return state.hasOpenDocument && state.manuscript.id === manuscript.id && initial === owner;
  };
  const valid = () => {
    const { sections } = useStudioStore.getState().manuscript;
    return sameDocument() && (!watch || watch.current()) &&
      (sections === manuscript.sections || JSON.stringify(sections) === JSON.stringify(manuscript.sections));
  };
  const editable = () => sameDocument() && initial?.id === manuscript.id &&
    !isExplicitAcceptanceMutationBlocked(manuscript.id) && (!shared || sharedWritable(shared));

  async function commit(plans: Proposal[]): Promise<ApplyOutcome> {
    if (!valid() || !editable()) return 'changed';
    const proposals = approvedResults(plans, shared?.actor);
    const next = updatedSections(useStudioStore.getState().manuscript.sections, proposals);
    if (!next) return 'changed';
    if (!watch) return stageContinuousDocumentChange(next) ? 'applied' : 'changed';
    const outcome = await watch.apply(proposals, editable);
    if (outcome !== 'applied') return outcome;
    if (!editable() || !watch.current()) return 'unconfirmed';

    // Mounted Yjs bindings already project the transaction. Only mirror
    // confirmed values for deferred studies that still hold the old data.
    const { sections } = useStudioStore.getState().manuscript;
    const live = new Map(checkResults(sections, manuscript.documentStructure?.kind === 'project').map(item => [item.id, item]));
    const deferred: Proposal[] = [];
    for (const plan of proposals) {
      const current = live.get(plan.item.id);
      if (!current || !('next' in plan) || current.source?.digest !== plan.item.source?.digest) return 'unconfirmed';
      if (JSON.stringify(current.data) !== JSON.stringify(plan.next)) deferred.push(plan);
    }
    if (deferred.length) {
      const mirrored = updatedSections(sections, deferred);
      if (!mirrored || !stageContinuousDocumentChange(mirrored)) return 'unconfirmed';
    }
    return 'applied';
  }
  reviewing = true;
  try {
    const { reviewPublicationResults } = await import('./PublicationResultsDialog');
    if (!valid()) return false;
    return await reviewPublicationResults({ locale, results, valid, editable, commit, shared: !!shared, restartAfterUpdate });
  } catch {
    window.alert(locale.startsWith('hu') ? 'Az eredmények ellenőrzése megszakadt.' :
      locale.startsWith('de') ? 'Ergebnisprüfung abgebrochen.' : 'The result check was interrupted.');
    return false;
  } finally { watch?.dispose(); reviewing = false; }
}
