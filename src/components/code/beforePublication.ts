import { useStudioStore } from '../../app/useStudioStore';
import { stageContinuousDocumentChange } from '../../app/continuousDocumentActions';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { checkResults, updatedSections, type Proposal } from './publicationResults';
import { publicationResultsCopy } from '../../i18n/publicationResults';
import { sharedRefreshPending, sharedWritable, watchSharedResults, type ApplyOutcome, type SharedResultsSession } from './sharedResults';

let owner: { id: string; shared?: SharedResultsSession } | undefined;
export function registerResultsOwner(id: string, shared?: SharedResultsSession) {
  const token = { id, shared };
  owner = token;
  return () => { if (owner === token) owner = undefined; };
}

let reviewing = false;
export async function beforePublication(locale: string, restartAfterUpdate = false) {
  if (reviewing) return false;
  const { manuscript } = useStudioStore.getState();
  const initial = owner;
  const shared = initial?.shared;
  if (shared && sharedRefreshPending(shared)) {
    window.alert(publicationResultsCopy(locale).unconfirmed);
    return false;
  }
  const results = checkResults(manuscript.sections);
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

  async function commit(proposals: Proposal[]): Promise<ApplyOutcome> {
    if (!valid() || !editable()) return 'changed';
    const next = updatedSections(useStudioStore.getState().manuscript.sections, proposals);
    if (!next) return 'changed';
    if (!watch) return stageContinuousDocumentChange(next) ? 'applied' : 'changed';
    const outcome = await watch.apply(proposals, editable);
    if (outcome !== 'applied') return outcome;
    if (!editable() || !watch.current()) return 'unconfirmed';

    // Mounted Yjs bindings already project the transaction. Only mirror
    // confirmed values for deferred studies that still hold the old data.
    const { sections } = useStudioStore.getState().manuscript;
    const live = new Map(checkResults(sections).map(item => [item.id, item]));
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
