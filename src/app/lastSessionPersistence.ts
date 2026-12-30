import { workingSession, restoredWorkingSession, type DocumentWorkingSession } from '../services/documentSessionManager';
import { getDocumentClosedToken, markDocumentClosedState, setDocumentClosedKey } from './documentCloseState';
import { sessionStorageNames, type SessionOwner } from '../services/documentScope';
import { useStudioStore } from './useStudioStore';
import type { OmiManuscript } from '../types/omi';
import { decideOfficeRecovery, createOfficeRecoveryRecord, recoverySessionDigest, canRestoreCommittedOfficeSession, sessionStorageGeneration, nextSessionStorageGeneration, requiresStrictSessionDurability, type SessionStorageGeneration, type OfficeInstallationMarker, type OfficeRecoveryOperation, type OfficeRecoveryDecision } from '../services/officeImportRecovery';
import { createSessionStorageQueue, createCoalescedSessionSave } from '../services/sessionStorageQueue';
import { isValidationReportCurrent, type ValidationReport } from '../model/validation';
import type { OfficeImportWorkspace } from '../services/reviewedOfficeCommit';
import { createStartupOfficeRecoveryStatus, inspectStartupOfficeRecovery } from '../services/startupOfficeRecovery';
import { validateStudioManuscript } from '../services/manuscriptValidation';

// The standalone recovery harness supplies its own isolated storage. The
// application always binds an authenticated scope before mounting the editor.
let databaseName = 'omi-studio-session';
let epoch = 0;
export function documentSessionEpoch(): number { return epoch; }
let unsubscribe: (() => void) | undefined;
const DB_VERSION = 1;
const STORE_NAME = 'session';
const SESSION_KEY = 'last-session';
const OFFICE_RECOVERY_KEY = 'office-import-recovery-v1';
const SAVE_DELAY_MS = 250;

export interface PersistedDesktopTabSession extends Partial<Omit<DocumentWorkingSession, 'manuscript'>> {
  id: string;
  manuscriptId: string;
  title: string;
  manuscript: OmiManuscript;
}

export interface PersistedDesktopSession {
  tabs: PersistedDesktopTabSession[];
  activeTabId: string;
}

interface PersistedStudioSessionV1 {
  version: 1;
  manuscript: OmiManuscript;
  selectedSectionId: string | null;
  savedAt: string;
}

interface PersistedStudioSessionV2 {
  version: 2;
  manuscript: OmiManuscript;
  selectedSectionId: string | null;
  desktopSession: PersistedDesktopSession | null;
  savedAt: string;
  pendingInstallation?: OfficeInstallationMarker;
}

type PersistedStudioSession = PersistedStudioSessionV1 | PersistedStudioSessionV2;

const storageQueue = createSessionStorageQueue();
// Uninitialized test/host ports can create an empty store but cannot adopt a
// pre-existing snapshot. Bootstrap replaces this generation with its read.
let storageGeneration: SessionStorageGeneration | null = { sessionDigest: null, journalDigest: null };
let storageConflict = false;
const storageConflictListeners = new Set<() => void>();
export const sessionStorageConflict = {
  getSnapshot: () => storageConflict,
  subscribe(listener: () => void) {
    storageConflictListeners.add(listener);
    return () => { storageConflictListeners.delete(listener); };
  },
};
let storageSaveFailed = false;
const saveFailureListeners = new Set<() => void>();
export const sessionStorageSaveFailure = {
  getSnapshot: () => storageSaveFailed,
  subscribe(listener: () => void) {
    saveFailureListeners.add(listener);
    return () => { saveFailureListeners.delete(listener); };
  },
};
function setStorageSaveFailure(failed: boolean): void {
  if (storageSaveFailed === failed) return;
  storageSaveFailed = failed;
  for (const listener of saveFailureListeners) listener();
}
function reportStorageConflict(): void {
  if (storageConflict) return;
  storageConflict = true;
  for (const listener of storageConflictListeners) listener();
}
function requireWritableStorageGeneration(): SessionStorageGeneration {
  if (storageConflict) throw new Error('SESSION_STORAGE_CONFLICT');
  return requireStorageGeneration();
}
function requireStorageGeneration(): SessionStorageGeneration {
  if (!storageGeneration) throw new Error('SESSION_STORAGE_BASELINE_UNAVAILABLE');
  return storageGeneration;
}
let databasePromise: Promise<IDBDatabase> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
// A clean peer should not compete with another window for a final write.
let workspaceRevision = 0;
let savedRevision = 0;
let persistenceStarted = false;
let sessionClosed = false;
let logoutDecisionPending = false;
let restoredDesktopSession: PersistedDesktopSession | null = null;
let currentDesktopSession: PersistedDesktopSession | null = null;
export const startupOfficeRecovery = createStartupOfficeRecoveryStatus();
let startupRecoveryWorkspaceDigest: string | null = null;

export async function initializeLastSessionPersistence(owner?: SessionOwner): Promise<void> {
  if (persistenceStarted) return;
  const startingEpoch = epoch;
  if (owner) {
    const names = sessionStorageNames(owner);
    databaseName = names.database;
    setDocumentClosedKey(names.closed);
  }
  if (typeof indexedDB === 'undefined') { startupOfficeRecovery.set({ status: 'unavailable' }); return; }
  persistenceStarted = true;
  storageGeneration = null;
  const initialClosedToken = getDocumentClosedToken();
  sessionClosed = initialClosedToken !== null;

  const initialManuscript = useStudioStore.getState().manuscript;
  const startup = await readStartupSession().catch(() => null);
  if (startingEpoch !== epoch) return;
  storageGeneration = startup?.generation ?? null;
  const currentClosedToken = getDocumentClosedToken();
  const superseded = useStudioStore.getState().manuscript !== initialManuscript || currentClosedToken !== initialClosedToken;
  const recoverCommitted = !superseded && startup?.recovery.status === 'empty'
    && canRestoreCommittedOfficeSession(startup.session, currentClosedToken);
  if (recoverCommitted) sessionClosed = false;
  const restored = sessionClosed || superseded ? null : startup?.session;
  const recovery = startup ? startup.recovery : { status: 'unavailable' as const };
  // Bootstrap can mount the app before IndexedDB finishes. A newer import or
  // edit must take precedence over the persisted snapshot captured at startup.
  if (restored?.manuscript && !sessionClosed
    && useStudioStore.getState().manuscript === initialManuscript) {
    const desktopSession = restored.version === 2
      ? normalizeDesktopSession(restored.desktopSession)
      : null;

    restoredDesktopSession = desktopSession;
    currentDesktopSession = desktopSession;

    const activeDesktopManuscript = desktopSession
      ? desktopSession.tabs.find((tab) => tab.id === desktopSession.activeTabId)?.manuscript
      : undefined;
    const manuscript = activeDesktopManuscript ?? restored.manuscript;

    const store = useStudioStore.getState();
    const activeSession = desktopSession?.tabs.find(tab => tab.id === desktopSession.activeTabId);
    if (activeSession) store.resumeDocumentSession(restoredWorkingSession(manuscript, activeSession));
    else if (recoverCommitted) store.loadPreparedManuscript(manuscript);
    else store.loadManuscript(manuscript);

    if (
      restored.selectedSectionId &&
      manuscript.sections.some(
        (section) => section.id === restored.selectedSectionId,
      )
    ) {
      useStudioStore.getState().selectSection(restored.selectedSectionId);
    }
  }

  if (!useStudioStore.getState().hasOpenDocument) {
    sessionClosed = true;
  }

  // Do not turn a recoverable journal stale merely by re-saving an unchanged
  // restored workspace with a new savedAt. Actual workspace edits still save.
  if (recovery.status === 'pending' && !recovery.stale && !superseded && !(sessionClosed && startup?.session)) {
    try { startupRecoveryWorkspaceDigest = recoveryWorkspaceDigest(); }
    catch { startupRecoveryWorkspaceDigest = null; }
  }
  startupOfficeRecovery.set(recovery.status === 'pending' && (superseded || (sessionClosed && !!startup?.session))
    ? { ...recovery, stale: true } : recovery);

  unsubscribe = useStudioStore.subscribe((state, previousState) => {
    if (
      state.hasOpenDocument === previousState.hasOpenDocument &&
      state.manuscript === previousState.manuscript &&
      state.selectedSectionId === previousState.selectedSectionId &&
      state.pendingChangeSet === previousState.pendingChangeSet
    ) {
      return;
    }

    if (!state.hasOpenDocument) return;
    sessionClosed = false;

    if (currentDesktopSession) {
      currentDesktopSession = {
        ...currentDesktopSession,
        tabs: currentDesktopSession.tabs.map((tab) =>
          tab.id === currentDesktopSession?.activeTabId && tab.manuscriptId === state.manuscript.id
            ? {
                ...tab,
                manuscriptId: state.manuscript.id,
                title: state.manuscript.title?.trim() || 'Untitled manuscript',
                ...workingSession(state),
              }
            : tab,
        ),
      };
    }

    scheduleSave();
  });

  window.addEventListener('pagehide', saveCurrentSession);
  document.addEventListener('visibilitychange', onVisibilityChange);

  if (!sessionClosed) scheduleSave();
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') saveCurrentSession();
}

/**
 * Voluntary sign-out must still have an owner and an editor if this fails.
 * Wait behind in-flight writes, including the Office journal, and check the
 * revision again synchronously when the caller commits to leaving.
 */
export function flushWorkspaceForLogout(): Promise<() => void> {
  const started = epoch;
  logoutDecisionPending = true;
  return storageQueue.run(async () => {
    if (started !== epoch) throw new Error('DOCUMENT_ACCOUNT_CHANGED');
    const revision = workspaceRevision;
    const open = useStudioStore.getState().hasOpenDocument;
    if (open) {
      if (!persistenceStarted || sessionClosed || typeof indexedDB === 'undefined') throw new Error('SESSION_STORAGE_UNAVAILABLE');
      requireWritableStorageGeneration();
      if (revision !== savedRevision || storageSaveFailed) {
        // An unchanged pending Office recovery deliberately has no new
        // snapshot. Do not invalidate its journal just to sign out.
        await writeCurrentSessionDirect();
      }
    }
    return () => {
      if (started !== epoch || revision !== workspaceRevision || open !== useStudioStore.getState().hasOpenDocument
        || (open && (sessionClosed || storageConflict || storageSaveFailed))) {
        throw new Error('LOGOUT_WORKSPACE_CHANGED');
      }
    };
  });
}

// A queued debounce must not turn a failed write into a save behind the
// discard prompt. On cancellation, re-arm autosave for all outstanding work.
export function cancelWorkspaceLogout(): void {
  logoutDecisionPending = false;
  if (savedRevision !== workspaceRevision || storageSaveFailed) saveCurrentSession();
}

/** Invalidate pending startup reads and disconnect the old tab manager
 * synchronously. Finish its writes with its original database and generation
 * before another account can start. Leaving is not a deliberate file close. */
export function detachLastSessionPersistence(alreadySettled = false): Promise<void> {
  epoch++;
  logoutDecisionPending = false;
  unsubscribe?.();
  unsubscribe = undefined;
  window.removeEventListener('pagehide', saveCurrentSession);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
  const revision = workspaceRevision;
  const outgoing = !alreadySettled && !storageConflict && storageGeneration && revision !== savedRevision
    ? captureCurrentSession() : undefined;
  sessionClosed = true;
  restoredDesktopSession = null;
  currentDesktopSession = null;
  startupRecoveryWorkspaceDigest = null;
  return storageQueue.run(async () => {
    try {
      if (outgoing && revision !== savedRevision) await writeLastSession(outgoing);
    } catch {
      console.warn('Could not save the departing Studio workspace.');
    } finally {
      void databasePromise?.then(database => database.close(), () => {});
      databasePromise = null;
      persistenceStarted = false;
      workspaceRevision = 0;
      savedRevision = 0;
      storageGeneration = null;
      storageConflict = false;
      setStorageSaveFailure(false);
      startupOfficeRecovery.set({ status: 'checking' });
    }
  });
}

/** A startup projection comparison ignores timestamp and tab identifiers.
 * Manager connection may materialize the already-open single tab; this is not
 * a new document. Inactive documents and pending edits remain in the digest. */
function recoveryWorkspaceDigest(): string {
  const state = useStudioStore.getState();
  const inactive = currentDesktopSession?.tabs.filter(tab => tab.manuscriptId !== state.manuscript.id)
    .map(tab => workingSession(restoredWorkingSession(tab.manuscript, tab))) ?? [];
  return recoverySessionDigest({ open: state.hasOpenDocument, active: state.hasOpenDocument ? workingSession(state) : null, inactive })!;
}

export function getRestoredDesktopSession(): PersistedDesktopSession | null {
  return restoredDesktopSession
    ? structuredClone(restoredDesktopSession)
    : null;
}

export function updateDesktopSessionPersistence(
  session: PersistedDesktopSession | null,
): void {
  currentDesktopSession = normalizeDesktopSession(session);
  if (!sessionClosed) scheduleSave();
}

export async function clearLastSessionPersistence(): Promise<void> {
  sessionClosed = true;
  restoredDesktopSession = null;
  currentDesktopSession = null;

  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }

  if (typeof indexedDB === 'undefined') return;
  await storageQueue.run(async () => {
    await runTrackedRecoveryTransaction(await openDatabase(), { kind: 'clear-session', expected: requireWritableStorageGeneration() });
    startupRecoveryWorkspaceDigest = null;
    setStorageSaveFailure(false);
    startupOfficeRecovery.set({ status: 'empty' });
  });
}

export async function resumeLastSessionPersistence(): Promise<void> {
  sessionClosed = false;
  await writeCurrentSession();
}

/**
 * Before a destructive native working-file write, acknowledge the exact
 * current manuscript in the existing recovery store. No new retained copy,
 * destination path or storage schema. Do not silently consume an Office
 * recovery journal or bypass a conflicting storage generation.
 */
export function flushNativeSaveRecoveryCheckpoint(manuscript: OmiManuscript): Promise<void> {
  const assertCurrent = () => {
    const state = useStudioStore.getState();
    if (!persistenceStarted || sessionClosed || !state.hasOpenDocument
      || state.manuscript !== manuscript || getDocumentClosedToken() !== null
      || startupOfficeRecovery.getSnapshot().status !== 'empty') {
      throw new Error('NATIVE_SAVE_RECOVERY_UNAVAILABLE');
    }
    requireWritableStorageGeneration();
  };
  return storageQueue.run(async () => {
    assertCurrent();
    // The usual debounce may still be pending. This explicit flush is
    // serialized with autosave and uses the same generation CAS.
    const committed = await writeCurrentSessionDirect();
    if (!committed || committed.manuscript !== manuscript) {
      throw new Error('NATIVE_SAVE_RECOVERY_UNAVAILABLE');
    }
    assertCurrent();
  });
}

function normalizeDesktopSession(
  session: PersistedDesktopSession | null | undefined,
): PersistedDesktopSession | null {
  if (!session || session.tabs.length === 0) return null;

  const tabs = session.tabs.filter(
    (tab) => Boolean(tab?.id && tab?.manuscript?.id),
  );
  if (tabs.length === 0) return null;

  const activeTabId = tabs.some((tab) => tab.id === session.activeTabId)
    ? session.activeTabId
    : tabs[0]?.id;
  if (!activeTabId) return null;

  return {
    tabs,
    activeTabId,
  };
}

function scheduleSave(): void {
  if (sessionClosed || storageConflict) return;
  workspaceRevision++;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveCurrentSession();
  }, SAVE_DELAY_MS);
}

const backgroundSave = createCoalescedSessionSave(storageQueue, async () => {
  if (!sessionClosed && !storageConflict && !logoutDecisionPending) await writeCurrentSessionDirect();
}, error => { console.warn('Unable to persist the last Studio session.', error); });

function saveCurrentSession(): void {
  if (sessionClosed || storageConflict) return;
  backgroundSave.request();
}

function writeCurrentSession(): Promise<void> {
  return storageQueue.run(async () => { await writeCurrentSessionDirect(); });
}

function captureCurrentSession(): PersistedStudioSessionV2 | undefined {
  if (sessionClosed || typeof indexedDB === 'undefined') return;
  const state = useStudioStore.getState();
  if (!state.hasOpenDocument) return;
  const recovery = startupOfficeRecovery.getSnapshot();
  if (recovery.status === 'pending' && !recovery.stale && startupRecoveryWorkspaceDigest !== null) {
    try { if (recoveryWorkspaceDigest() === startupRecoveryWorkspaceDigest) return; }
    catch { /* Do not block a real autosave because comparison failed. */ }
  }
  return {
    version: 2,
    manuscript: state.manuscript,
    selectedSectionId: state.selectedSectionId,
    desktopSession: currentDesktopSession,
    savedAt: new Date().toISOString(),
  };
}

async function writeCurrentSessionDirect(): Promise<PersistedStudioSessionV2 | undefined> {
  const revision = workspaceRevision;
  const session = captureCurrentSession();
  if (!session) return;
  const recovery = startupOfficeRecovery.getSnapshot();
  try {
    await writeLastSession(session);
    savedRevision = revision;
    setStorageSaveFailure(false);
  } catch (error) {
    setStorageSaveFailure(true);
    throw error;
  }
  if (recovery.status === 'pending' && !recovery.stale) {
    startupRecoveryWorkspaceDigest = null;
    startupOfficeRecovery.set({ ...recovery, stale: true });
  }
  return session;
}

async function readStartupSession(): Promise<{ session: PersistedStudioSession | null; recovery: ReturnType<typeof inspectStartupOfficeRecovery>; generation: SessionStorageGeneration | null }> {
  const database = await openDatabase();

  return await new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(SESSION_KEY);
    const journal = store.get(OFFICE_RECOVERY_KEY);
    let remaining = 2;
    const finish = () => {
      remaining -= 1;
      if (remaining !== 0) return;
      const value = request.result as PersistedStudioSession | undefined;
      const recovery = inspectStartupOfficeRecovery(request.result, journal.result);
      let generation: SessionStorageGeneration | null = null;
      try { generation = sessionStorageGeneration(request.result, journal.result); }
      catch { /* Restore readable prior work; fail closed for storage writes. */ }
      resolve({ session: value?.version === 1 || value?.version === 2 ? value : null,
        recovery: !generation && recovery.status === 'corrupt' ? { status: 'corrupt' } : recovery,
        generation });
    };
    request.onsuccess = finish;
    journal.onsuccess = finish;
    request.onerror = () => reject(request.error);
    journal.onerror = () => reject(journal.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function writeLastSession(session: PersistedStudioSessionV2): Promise<void> {
  const database = await openDatabase();

  await runTrackedRecoveryTransaction(database, { kind: 'save-session', expected: requireWritableStorageGeneration(), session });
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const openedAt = epoch;
    const request = indexedDB.open(databaseName, DB_VERSION);

    const fail = (error: DOMException | null, fallback: string) => {
      if (epoch === openedAt) databasePromise = null;
      reject(error ?? new Error(fallback));
    };

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => fail(request.error, 'IndexedDB session database could not be opened.');
    request.onblocked = () => fail(null, 'IndexedDB session database open was blocked.');
  });

  return databasePromise;
}

/** Recovery journal and last-session share one IndexedDB object store. The
 * compare and the writes happen within the same transaction, not across
 * independent asynchronous requests. No UI/startup replay is enabled here. */
export async function runOfficeRecoveryTransaction(operation: OfficeRecoveryOperation): Promise<OfficeRecoveryDecision> {
  if (typeof indexedDB === 'undefined') throw new Error('IMPORT_RECOVERY_STORAGE_UNAVAILABLE');
  const captured = structuredClone(operation);
  return storageQueue.run(async () => runTrackedRecoveryTransaction(await openDatabase(), captured));
}

/** Remove only the observed damaged journal, never the prior session. */
export function discardCorruptStartupOfficeRecovery(discardDigest: string, signal: AbortSignal): Promise<void> {
  return storageQueue.run(async () => {
    const status = startupOfficeRecovery.getSnapshot();
    if (status.status !== 'corrupt' || status.discardDigest !== discardDigest) throw new Error('IMPORT_RECOVERY_CORRUPT_TOKEN_MISMATCH');
    const expected = requireWritableStorageGeneration();
    const guard = () => { if (signal.aborted) throw new Error('IMPORT_RECOVERY_CANCELLED'); };
    guard();
    const database = await openDatabase();
    await runTrackedRecoveryTransaction(database, { kind: 'discard-corrupt', expected, discardDigest }, guard);
    startupRecoveryWorkspaceDigest = null;
    startupOfficeRecovery.set({ status: 'empty' });
  });
}

/** Explicit startup recovery action. The status shown to the user is not
 * authorization: re-read the exact token and baseline and revalidate the
 * candidate before committing. Never replace newer in-memory work. */
export function resolveStartupOfficeRecovery(
  choice: 'resume' | 'discard',
  token: { id: string; recordDigest: string },
  signal: AbortSignal,
): Promise<void> {
  const captured = { ...token };
  return storageQueue.run(async () => {
    const status = startupOfficeRecovery.getSnapshot();
    if (status.status !== 'pending' || status.id !== captured.id || status.recordDigest !== captured.recordDigest) {
      throw new Error('IMPORT_RECOVERY_TOKEN_MISMATCH');
    }
    const database = await openDatabase();
    const run = (operation: OfficeRecoveryOperation, guard?: () => void) => runTrackedRecoveryTransaction(database, operation, guard);
    const assertNotCancelled = () => {
      if (signal.aborted) throw new Error('IMPORT_RECOVERY_CANCELLED');
    };
    const assertCurrent = () => {
      assertNotCancelled();
      if (status.stale || startupRecoveryWorkspaceDigest === null || recoveryWorkspaceDigest() !== startupRecoveryWorkspaceDigest) {
        throw new Error('IMPORT_RECOVERY_STALE');
      }
    };
    try {
      assertNotCancelled();
      if (choice === 'discard') {
        await run({ kind: 'discard', ...captured }, assertNotCancelled);
      } else {
        requireWritableStorageGeneration();
        assertCurrent();
        const pending = await run({ kind: 'read-pending', ...captured }, assertCurrent);
        if (pending.kind !== 'read-pending') throw new Error('IMPORT_RECOVERY_NO_DECISION');
        const candidate = pending.record.nextSession.manuscript;
        const validation = await validateStudioManuscript(candidate, {
          profile: 'authoring', yieldBetweenChecks: () => new Promise<void>(resolve => { setTimeout(resolve, 0); }),
        });
        if (validation.summary.outcome !== 'valid' || !validation.summary.complete || !isValidationReportCurrent(candidate, validation)) {
          throw new Error('IMPORT_RECOVERY_NOT_VALIDATED');
        }
        assertCurrent();
        const committed = await run({ kind: 'commit', ...captured, closedToken: getDocumentClosedToken() }, assertCurrent);
        if (committed.kind !== 'commit') throw new Error('IMPORT_RECOVERY_NO_DECISION');
        try { assertCurrent(); }
        catch (error) {
          // A change during IndexedDB completion may not replace the runtime
          // workspace. Restore the exact previous snapshot AND pending journal
          // only if another context has not changed either persisted key.
          try { await run({ kind: 'restore-pending', record: pending.record, previousSession: pending.previousSession, expectedDigest: requireStorageGeneration().sessionDigest! }); }
          catch { throw new Error('IMPORT_RECOVERY_OUTCOME_UNCERTAIN'); }
          throw error;
        }
        try { useStudioStore.getState().loadPreparedManuscript(structuredClone(committed.session.manuscript)); }
        catch { throw new Error('IMPORT_RECOVERY_INSTALL_UNCERTAIN'); }
      }
      startupRecoveryWorkspaceDigest = null;
      startupOfficeRecovery.set({ status: 'empty' });
    } catch (error) {
      // Refresh status after storage conflicts; a locally stale observation
      // must not be upgraded solely because another key still matches.
      const current = await readStartupSession().catch(() => null);
      const refreshed = current?.recovery ?? { status: 'unavailable' as const };
      let stale = true;
      try { stale = status.stale || startupRecoveryWorkspaceDigest === null || recoveryWorkspaceDigest() !== startupRecoveryWorkspaceDigest; }
      catch { /* Treat an uninspectable workspace as stale. */ }
      startupOfficeRecovery.set(refreshed.status === 'pending' && (stale || refreshed.id !== captured.id || refreshed.recordDigest !== captured.recordDigest)
        ? { ...refreshed, stale: true } : refreshed);
      throw error;
    }
  });
}

/** Construct a recovery snapshot without installing the candidate in the
 * editor. Preserve existing desktop tabs and pending outgoing edits. */
export function buildOfficeRecoverySession(
  current: DocumentWorkingSession & { hasOpenDocument: boolean },
  desktop: PersistedDesktopSession | null,
  candidate: OmiManuscript,
  newId: () => string = () => crypto.randomUUID(),
): PersistedStudioSessionV2 {
  if (candidate.id === current.manuscript.id || desktop?.tabs.some(tab => tab.manuscriptId === candidate.id)) {
    throw new Error('IMPORT_RECOVERY_NEW_COPY_REQUIRED');
  }
  const fresh = restoredWorkingSession(candidate);
  let nextDesktop: PersistedDesktopSession | null = null;
  if (desktop) {
    const tabs = desktop.tabs.map(tab => current.hasOpenDocument && tab.manuscriptId === current.manuscript.id
      ? { ...tab, ...workingSession(current), title: current.manuscript.title?.trim() || 'Untitled manuscript' } : tab);
    if (current.hasOpenDocument && !tabs.some(tab => tab.manuscriptId === current.manuscript.id)) {
      tabs.push({ ...workingSession(current), id: newId(), manuscriptId: current.manuscript.id, title: current.manuscript.title?.trim() || 'Untitled manuscript' });
    }
    const activeTabId = newId();
    tabs.push({ ...fresh, id: activeTabId, manuscriptId: candidate.id, title: candidate.title?.trim() || 'Untitled manuscript' });
    nextDesktop = { tabs, activeTabId };
  }
  return structuredClone({ version: 2, manuscript: candidate, selectedSectionId: fresh.selectedSectionId,
    desktopSession: nextDesktop, savedAt: new Date().toISOString() });
}

/** Application-side preparation port. Drain earlier autosaves, persist the
 * outgoing workspace, then prepare the recovery journal under the same local
 * queue. No candidate installation or automatic replay occurs here.
 * Other browser contexts are still guarded by the journal baseline CAS. */
export function prepareValidatedOfficeRecovery(
  expected: OfficeImportWorkspace,
  candidate: OmiManuscript,
  validation: ValidationReport,
  sourceDigest: string,
  signal: AbortSignal,
): Promise<{ id: string; recordDigest: string }> {
  const capturedCandidate = structuredClone(candidate);
  const capturedValidation = structuredClone(validation);
  return storageQueue.run(async () => {
    const prepared = await prepareOfficeRecoveryDirect(expected, capturedCandidate, capturedValidation, sourceDigest, signal);
    return prepared.token;
  });
}

async function prepareOfficeRecoveryDirect(
  expected: OfficeImportWorkspace,
  candidate: OmiManuscript,
  validation: ValidationReport,
  sourceDigest: string,
  signal: AbortSignal,
) {
  if (typeof indexedDB === 'undefined') throw new Error('IMPORT_RECOVERY_STORAGE_UNAVAILABLE');
  requireWritableStorageGeneration();
  const base = useStudioStore.getState();
  const desktop = currentDesktopSession;
  const assertCurrent = () => {
    if (signal.aborted) throw new Error('IMPORT_RECOVERY_CANCELLED');
    if (base.manuscript !== expected.manuscript || base.hasOpenDocument !== expected.hasOpenDocument
      || useStudioStore.getState() !== base || currentDesktopSession !== desktop) {
      throw new Error('IMPORT_WORKSPACE_CHANGED');
    }
  };
  assertCurrent();
  const database = await openDatabase();
  const run = (operation: OfficeRecoveryOperation, guard?: () => void) => runTrackedRecoveryTransaction(database, operation, guard);
  const existing = await run({ kind: 'inspect' });
  if (existing.kind !== 'empty') throw new Error('IMPORT_RECOVERY_ALREADY_PENDING');
  assertCurrent();
  const next = buildOfficeRecoverySession(base, desktop, candidate);
  const previous = base.hasOpenDocument ? await writeCurrentSessionDirect() : null;
  if (base.hasOpenDocument && !previous) throw new Error('IMPORT_RECOVERY_STORAGE_UNAVAILABLE');
  assertCurrent();
  // The preceding write acknowledged this exact generation. Prepare itself
  // checks it against IndexedDB inside the atomic transaction, so another
  // whole-snapshot read/hash here is redundant. A first-open must be empty.
  const beforeDigest = requireStorageGeneration().sessionDigest;
  if (!base.hasOpenDocument && beforeDigest !== null) throw new Error('IMPORT_RECOVERY_STALE');
  assertCurrent();
  const record = createOfficeRecoveryRecord(beforeDigest, sourceDigest, validation, next);
  const token = { id: record.id, recordDigest: record.recordDigest };
  await run({ kind: 'prepare', record }, assertCurrent);
  try { assertCurrent(); }
  catch (error) {
    await run({ kind: 'discard', ...token });
    throw error;
  }
  return { token, run, assertCurrent, previous: previous ?? null, next };
}

/** Keep prepare, commit, possible compensation and installation in one
 * runtime queue. A late cancellation or workspace change after the storage
 * commit can only restore the exact previous snapshot by CAS. This is not a
 * distributed transaction, nor a crash-proof rollback of an editor write. */
export function finalizeValidatedOfficeRecovery(
  expected: OfficeImportWorkspace,
  candidate: OmiManuscript,
  validation: ValidationReport,
  sourceDigest: string,
  signal: AbortSignal,
  install: (candidate: OmiManuscript) => void,
): Promise<{ transactionId: string }> {
  const capturedCandidate = structuredClone(candidate);
  const capturedValidation = structuredClone(validation);
  return storageQueue.run(async () => {
    const prepared = await prepareOfficeRecoveryDirect(expected, capturedCandidate, capturedValidation, sourceDigest, signal);
    const { token, run, assertCurrent, previous, next } = prepared;
    let committedDigest: string;
    try {
      assertCurrent();
      const committed = await run({ kind: 'commit', ...token, closedToken: getDocumentClosedToken() }, assertCurrent);
      if (committed.kind !== 'commit') throw new Error('IMPORT_RECOVERY_NO_DECISION');
      committedDigest = requireStorageGeneration().sessionDigest!;
    } catch (error) {
      // If the commit transaction aborted, its prepared record remains.
      // Do not touch another import or an already replaced session.
      try { await run({ kind: 'discard', ...token }); }
      catch { throw new Error('IMPORT_RECOVERY_OUTCOME_UNCERTAIN'); }
      throw error;
    }
    try { assertCurrent(); }
    catch (error) {
      try {
        await run({ kind: 'rollback-commit', expectedDigest: committedDigest, previousSession: previous });
      } catch { throw new Error('IMPORT_RECOVERY_OUTCOME_UNCERTAIN'); }
      throw error;
    }
    // No await between the last guard and installation. If a subscriber
    // throws after the store mutation, do not claim a rollback of the editor.
    try { install(structuredClone(next.manuscript)); }
    catch { throw new Error('IMPORT_RECOVERY_INSTALL_UNCERTAIN'); }
    return { transactionId: token.id };
  });
}

/** Advance the observed generation only after a successful transaction.
 * Reads and conflicts never silently acquire another context's generation. */
async function runTrackedRecoveryTransaction(database: IDBDatabase, operation: OfficeRecoveryOperation, guard?: () => void): Promise<OfficeRecoveryDecision> {
  const prior = requireStorageGeneration();
  // For ordinary autosave, precompute outside the database write lock.
  const nextSaveDigest = operation.kind === 'save-session' ? recoverySessionDigest(operation.session) : null;
  try {
    let next = prior;
    const decision = await executeOfficeRecoveryTransaction(database, operation, guard, value => {
      next = value.kind === 'save-session'
        ? { ...prior, sessionDigest: nextSaveDigest }
        : nextSessionStorageGeneration(prior, value);
    });
    storageGeneration = next;
    return decision;
  } catch (error) {
    if (error instanceof Error && (error.message === 'IMPORT_RECOVERY_CORRUPT_TOKEN_MISMATCH' || error.message === 'SESSION_STORAGE_CONFLICT' || error.message === 'IMPORT_RECOVERY_STALE' || error.message === 'IMPORT_RECOVERY_ROLLBACK_CONFLICT')) reportStorageConflict();
    throw error;
  }
}

/** Testable IndexedDB boundary; completion is reported only on transaction.oncomplete. */
export function executeOfficeRecoveryTransaction(database: IDBDatabase, operation: OfficeRecoveryOperation, guard?: () => void, beforeWrite?: (decision: OfficeRecoveryDecision) => void): Promise<OfficeRecoveryDecision> {
  const capturedOperation = structuredClone(operation);
  return new Promise<OfficeRecoveryDecision>((resolve, reject) => {
    const strict = requiresStrictSessionDurability(capturedOperation)
      && typeof IDBTransaction !== 'undefined' && 'durability' in IDBTransaction.prototype;
    const transaction = strict
      ? database.transaction(STORE_NAME, 'readwrite', { durability: 'strict' })
      : database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    let decision: OfficeRecoveryDecision | undefined;
    let failure: unknown;
    let remaining = 2;
    const session = store.get(SESSION_KEY);
    const journal = store.get(OFFICE_RECOVERY_KEY);
    const decide = () => {
      remaining -= 1;
      if (remaining !== 0) return;
      try {
        guard?.();
        decision = decideOfficeRecovery(session.result, journal.result, capturedOperation);
        beforeWrite?.(decision);
        if (decision.kind === 'save-session') store.put(decision.session, SESSION_KEY);
        else if (decision.kind === 'clear-session') {
          // Set the explicit close flag only after the two-key CAS succeeded.
          // If deletion fails, the flag still protects the intentionally closed
          // workspace, as before; no flag is written on an ownership conflict.
          markDocumentClosedState();
          store.delete(SESSION_KEY);
          store.delete(OFFICE_RECOVERY_KEY);
        }
        else if (decision.kind === 'prepare') store.put(decision.record, OFFICE_RECOVERY_KEY);
        else if (decision.kind === 'commit') {
          store.put(decision.session, SESSION_KEY);
          store.delete(OFFICE_RECOVERY_KEY);
        } else if (decision.kind === 'discard' || decision.kind === 'discard-corrupt') store.delete(OFFICE_RECOVERY_KEY);
        else if (decision.kind === 'restore-pending') {
          if (decision.previousSession != null) store.put(decision.previousSession, SESSION_KEY);
          else store.delete(SESSION_KEY);
          store.put(decision.record, OFFICE_RECOVERY_KEY);
        }
        else if (decision.kind === 'rollback-commit') {
          if (decision.session) store.put(decision.session, SESSION_KEY);
          else store.delete(SESSION_KEY);
        }
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    session.onsuccess = decide;
    journal.onsuccess = decide;
    transaction.oncomplete = () => {
      if (decision) resolve(decision);
      else reject(new Error('IMPORT_RECOVERY_NO_DECISION'));
    };
    transaction.onabort = () => reject(failure ?? transaction.error ?? new Error('IMPORT_RECOVERY_ABORTED'));
    // Request failures retain IndexedDB's default transaction-abort behavior.
  });
}
