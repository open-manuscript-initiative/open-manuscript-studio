import { createBlankManuscript } from '../../src/document/createBlankManuscript';
import { executeOfficeRecoveryTransaction, initializeLastSessionPersistence, resolveStartupOfficeRecovery, startupOfficeRecovery, flushNativeSaveRecoveryCheckpoint } from '../../src/app/lastSessionPersistence';
import { createOfficeRecoveryRecord, recoverySessionDigest, sessionStorageGeneration } from '../../src/services/officeImportRecovery';
import { validateStudioManuscript } from '../../src/services/manuscriptValidation';
import { useStudioStore } from '../../src/app/useStudioStore';
import { markDocumentClosedState, getDocumentClosedToken } from '../../src/app/documentCloseState';

const status = document.getElementById('status')!;
const buttons = Array.from(document.querySelectorAll('button'));
const DB_NAME = 'omi-studio-session';
const PRIOR = 'Synthetic prior manuscript';
const CANDIDATE = 'Synthetic recovered manuscript';

function show(phase: string) {
  const recovery = startupOfficeRecovery.getSnapshot();
  const state = useStudioStore.getState();
  status.textContent = JSON.stringify({
    phase, recovery: recovery.status,
    stale: recovery.status === 'pending' ? recovery.stale : null,
    title: state.hasOpenDocument ? state.manuscript.title : null,
    manuscriptId: state.hasOpenDocument ? state.manuscript.id : null,
    closeTokenPresent: getDocumentClosedToken() !== null,
    durabilitySupported: typeof IDBTransaction !== 'undefined' && 'durability' in IDBTransaction.prototype,
  });
}
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('session'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function bind(id: string, operation: () => Promise<void>) {
  document.getElementById(id)!.addEventListener('click', () => {
    buttons.forEach(button => { button.disabled = true; });
    void operation().catch(error => {
      status.textContent = JSON.stringify({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
    });
  });
}
async function seed(commit: boolean) {
  // Start only from a new, empty test profile. No unconditional database reset.
  const db = await openDb();
  try {
    const inspection = await executeOfficeRecoveryTransaction(db, { kind: 'inspect' });
    const baseline = await executeOfficeRecoveryTransaction(db, { kind: 'baseline' });
    if (inspection.kind !== 'empty' || baseline.kind !== 'baseline' || baseline.digest !== null) throw new Error('Fixture requires an empty profile');
    const prior = createBlankManuscript({ kind: 'study', locale: 'en', title: PRIOR });
    const candidate = createBlankManuscript({ kind: 'study', locale: 'en', title: CANDIDATE });
    const snapshot = (manuscript: typeof prior) => ({
      version: 2 as const, manuscript, desktopSession: null,
      selectedSectionId: manuscript.sections[0]?.id ?? null, savedAt: new Date().toISOString(),
    });
    const before = commit ? null : snapshot(prior);
    if (before) await executeOfficeRecoveryTransaction(db, { kind: 'save-session', expected: sessionStorageGeneration(null, null), session: before });
    const validation = await validateStudioManuscript(candidate);
    const record = createOfficeRecoveryRecord(recoverySessionDigest(before), 'sha256:' + 'd'.repeat(64), validation, snapshot(candidate));
    await executeOfficeRecoveryTransaction(db, { kind: 'prepare', record });
    if (commit) {
      markDocumentClosedState();
      const closedToken = getDocumentClosedToken();
      if (!closedToken) throw new Error('Close token could not be persisted');
      await executeOfficeRecoveryTransaction(db, { kind: 'commit', id: record.id, recordDigest: record.recordDigest, closedToken });
    }
    // Acknowledge only after the real transaction's completion.
    status.textContent = JSON.stringify({ phase: commit ? 'committed' : 'prepared', priorId: prior.id, candidateId: candidate.id });
  } finally { db.close(); }
}

bind('prepare', () => seed(false));
bind('commit', () => seed(true));
bind('checkpoint', async () => {
  const state = useStudioStore.getState();
  if (state.hasOpenDocument || startupOfficeRecovery.getSnapshot().status !== 'empty') {
    throw new Error('Checkpoint fixture requires an empty workspace');
  }
  state.loadManuscript(createBlankManuscript({ kind: 'study', locale: 'en', title: PRIOR }));
  useStudioStore.getState().setTitle('Native save checkpoint sentinel');
  const current = useStudioStore.getState().manuscript;
  await flushNativeSaveRecoveryCheckpoint(current);
  // Acknowledge the real production checkpoint before any external write.
  // The driver kills the entire owned fixture process group here.
  show('checkpointed');
});
for (const choice of ['resume', 'discard'] as const) {
  bind(choice, async () => {
    const recovery = startupOfficeRecovery.getSnapshot();
    if (recovery.status !== 'pending') throw new Error('No pending journal');
    await resolveStartupOfficeRecovery(choice, recovery, new AbortController().signal);
    show(choice === 'resume' ? 'resumed' : 'discarded');
  });
}
async function bootstrap() {
  // A test-only bundle, with no production authentication or server requests.
  await initializeLastSessionPersistence();
  show('ready');
  const recovery = startupOfficeRecovery.getSnapshot();
  if (recovery.status === 'pending') {
    (document.getElementById('resume') as HTMLButtonElement).disabled = recovery.stale;
    (document.getElementById('discard') as HTMLButtonElement).disabled = false;
  } else if (recovery.status === 'empty' && !useStudioStore.getState().hasOpenDocument) {
    (document.getElementById('prepare') as HTMLButtonElement).disabled = false;
    (document.getElementById('commit') as HTMLButtonElement).disabled = false;
    (document.getElementById('checkpoint') as HTMLButtonElement).disabled = false;
  }
}
void bootstrap().catch(error => {
  status.textContent = JSON.stringify({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
});
