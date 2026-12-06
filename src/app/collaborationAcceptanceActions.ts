import { getCollaborationAccess } from '../services/collaborationApi';
import { useStudioStore } from './useStudioStore';
import { prepareCollaborationAcceptance, type CollaborationAcceptanceContext } from '../editor/collaborationAcceptance';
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

/** User-confirmed command, not a workflow approval or remote package write.
 * Fetch fresh membership after preparing the candidate; recheck the same
 * live session and exact document state after the asynchronous boundary. */
export async function acceptCurrentCollaborationContent(
  readSession: () => SessionEvidence | null,
  confirmed: boolean,
  documentWide = false,
  readAccess = getCollaborationAccess,
): Promise<boolean> {
  if (!confirmed) return false;
  const state = useStudioStore.getState();
  const session = readSession();
  if (!state.hasOpenDocument || !session || getCurrentUser(useAuthStore.getState())?.id !== session.accountId) return false;
  const candidate = prepareCollaborationAcceptance({ ...session, manuscript: state.manuscript,
    pendingChangeSet: state.pendingChangeSet }, documentWide);
  if (!candidate) return false;
  try {
    const access = await readAccess(state.manuscript.id);
    const role = access.members.find(member => member.userId === session.accountId)?.role;
    if (role !== 'OWNER' && role !== 'EDITOR') return false;
    return publishConfirmedCollaborationAcceptance(candidate, readSession, true);
  } catch { return false; }
}
