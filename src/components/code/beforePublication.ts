import { useStudioStore } from '../../app/useStudioStore';
import { isExplicitAcceptanceMutationBlocked } from '../../editor/publicationEditorActivity';
import { checkResults } from './publicationResults';

// Only the local authoring owner may replace sections as one working change.
// Never write around a collaborative editor, review mode or a read-only session.
let owner: { id: string } | undefined;
export function registerLocalResultsOwner(id: string) {
  const token = { id };
  owner = token;
  return () => { if (owner === token) owner = undefined; };
}

let reviewing = false;
export async function beforePublication(locale: string, restartAfterUpdate = false) {
  if (reviewing) return false;
  const { manuscript } = useStudioStore.getState();
  const results = checkResults(manuscript.sections);
  if (!results.some(item => item.status !== 'current')) return true;

  const initial = owner;
  const valid = () => {
    const state = useStudioStore.getState();
    return state.hasOpenDocument && state.manuscript.id === manuscript.id && initial === owner &&
      (state.manuscript.sections === manuscript.sections ||
        JSON.stringify(state.manuscript.sections) === JSON.stringify(manuscript.sections));
  };
  const editable = () => initial?.id === manuscript.id && !isExplicitAcceptanceMutationBlocked(manuscript.id);
  reviewing = true;
  try {
    const { reviewPublicationResults } = await import('./PublicationResultsDialog');
    if (!valid()) return false;
    return await reviewPublicationResults({ locale, results, valid, editable, restartAfterUpdate });
  } catch {
    window.alert(locale.startsWith('hu') ? 'Az eredmények ellenőrzése megszakadt.' :
      locale.startsWith('de') ? 'Ergebnisprüfung abgebrochen.' : 'The result check was interrupted.');
    return false;
  } finally { reviewing = false; }
}
