import type { OmiManuscriptState } from '../../types/omi';
import type { TexFinding } from '../../editor/latexPreflight';
import { ExportExchangeSession } from '../../services/exchangeSession';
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

export function publicationSnapshotGuard(manuscript: OmiManuscriptState) {
  const initial = owner;
  return () => {
    const state = useStudioStore.getState();
    return state.hasOpenDocument && state.manuscript.id === manuscript.id && initial === owner &&
      (!initial?.shared || !sharedRefreshPending(initial.shared)) &&
      (state.manuscript.sections === manuscript.sections || JSON.stringify(state.manuscript.sections) === JSON.stringify(manuscript.sections));
  };
}
let latexDialogOpen = false;
export async function showLatexFindings(findings: TexFinding[], locale: string) {
  if (latexDialogOpen) return false;
  latexDialogOpen = true;
  try {
    const { reviewLatexFindings } = await import('./latex/LatexPreflight');
    return await reviewLatexFindings(findings, locale);
  } finally { latexDialogOpen = false; }
}

let reviewing = false;
export async function beforePublication(locale: string, restartAfterUpdate = false, format?: string, deferLatex = false) {
  if (reviewing) return false;
  const { manuscript } = useStudioStore.getState();
  const initial = owner;
  const shared = initial?.shared;
  if (shared && sharedRefreshPending(shared)) {
    window.alert(publicationResultsCopy(locale).unconfirmed);
    return false;
  }
  const sameDocument = () => {
    const state = useStudioStore.getState();
    return state.hasOpenDocument && state.manuscript.id === manuscript.id && initial === owner;
  };
  // An autosave can replace the section array without changing the manuscript.
  const sameSections = () => {
    const { sections } = useStudioStore.getState().manuscript;
    return sections === manuscript.sections || JSON.stringify(sections) === JSON.stringify(manuscript.sections);
  };
  async function checkLatex(target: OmiManuscriptState): Promise<boolean> {
    if (deferLatex) return true;
    try {
      const result = await ExportExchangeSession.reviewPublicationLatex(target.sections, format,
        findings => showLatexFindings(findings, locale), publicationSnapshotGuard(target));
      return result.accepted;
    } catch {
      const { latexReviewCopy } = await import('../../i18n/latexReview');
      window.alert(latexReviewCopy(locale).unverified);
      return false;
    }
  }
  const results = checkResults(manuscript.sections, manuscript.documentStructure?.kind === 'project');
  if (!results.some(item => item.status !== 'current')) {
    reviewing = true;
    try { return await checkLatex(manuscript); }
    finally { reviewing = false; }
  }

  const watch = shared && watchSharedResults(shared);
  const valid = () => sameDocument() && (!watch || watch.current()) && sameSections();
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
    if (!await reviewPublicationResults({ locale, results, valid, editable, commit, shared: !!shared, restartAfterUpdate })) return false;
    if (!sameDocument() || (shared && sharedRefreshPending(shared))) return false;
    // The result review may have applied changes. Check LaTeX against the
    // resulting snapshot, not the snapshot before that reviewed acceptance.
    return await checkLatex(useStudioStore.getState().manuscript);
  } catch {
    window.alert(locale.startsWith('hu') ? 'Az eredmények ellenőrzése megszakadt.' :
      locale.startsWith('de') ? 'Ergebnisprüfung abgebrochen.' : 'The result check was interrupted.');
    return false;
  } finally { watch?.dispose(); reviewing = false; }
}
