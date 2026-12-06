import { useStudioStore } from './useStudioStore';
import type { CollaborationAcceptanceContext, prepareCollaborationAcceptance } from '../editor/collaborationAcceptance';
import { getCurrentUser, useAuthStore } from '../store/authStore';

type Candidate = NonNullable<ReturnType<typeof prepareCollaborationAcceptance>>;
type SessionEvidence = Omit<CollaborationAcceptanceContext, 'manuscript' | 'pendingChangeSet'>;

/** Explicit canonical publication boundary. readSession must be supplied by
 * the verified active session owner, synchronously, not by UI form data.
 * No automatic acceptance, checkpoint, transport write or authority grant. */
export function publishConfirmedCollaborationAcceptance(candidate: Candidate,
  readSession: () => SessionEvidence | null, confirmed: boolean): boolean {
  if (!confirmed) return false;
  let accepted: ReturnType<Candidate['accept']> = null;
  let applied = false;
  useStudioStore.setState(state => {
    if (!state.hasOpenDocument || state.pendingChangeSet) return state;
    const session = readSession();
    if (!session || getCurrentUser(useAuthStore.getState())?.id !== session.accountId
      || useStudioStore.getState() !== state) return state;
    accepted = candidate.accept({ ...session, manuscript: state.manuscript,
      pendingChangeSet: state.pendingChangeSet }, true);
    if (!accepted) return state;
    applied = true;
    if (accepted === state.manuscript) return state;
    return {
      manuscript: accepted,
      pendingChangeSet: null,
      // Positional proofing selections are not safe after a remote edit.
      proofingSelection: null,
    };
  });
  const after = useStudioStore.getState();
  return applied && after.manuscript === accepted && after.pendingChangeSet === null;
}
