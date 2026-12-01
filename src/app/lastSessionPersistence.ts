import { workingSession, restoredWorkingSession, type DocumentWorkingSession } from '../services/documentSessionManager';
import { isDocumentClosedState } from './documentCloseState';
import { useStudioStore } from './useStudioStore';
import type { OmiManuscript } from '../types/omi';
import { decideOfficeRecovery, type OfficeRecoveryOperation, type OfficeRecoveryDecision } from '../services/officeImportRecovery';

const DB_NAME = 'omi-studio-session';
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
}

type PersistedStudioSession = PersistedStudioSessionV1 | PersistedStudioSessionV2;

let databasePromise: Promise<IDBDatabase> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let persistenceStarted = false;
let sessionClosed = false;
let restoredDesktopSession: PersistedDesktopSession | null = null;
let currentDesktopSession: PersistedDesktopSession | null = null;

export async function initializeLastSessionPersistence(): Promise<void> {
  if (persistenceStarted || typeof indexedDB === 'undefined') return;
  persistenceStarted = true;
  sessionClosed = isDocumentClosedState();

  const initialManuscript = useStudioStore.getState().manuscript;
  const restored = sessionClosed ? null : await readLastSession().catch(() => null);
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

  useStudioStore.subscribe((state, previousState) => {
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
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveCurrentSession();
  });

  if (!sessionClosed) scheduleSave();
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
  const database = await openDatabase();

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    store.delete(SESSION_KEY);
    store.delete(OFFICE_RECOVERY_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function resumeLastSessionPersistence(): Promise<void> {
  sessionClosed = false;
  await writeCurrentSession();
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
  if (sessionClosed) return;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveCurrentSession();
  }, SAVE_DELAY_MS);
}

function saveCurrentSession(): void {
  if (sessionClosed) return;

  void writeCurrentSession().catch((error) => {
    console.warn('Unable to persist the last Studio session.', error);
  });
}

async function writeCurrentSession(): Promise<void> {
  const state = useStudioStore.getState();
  if (!state.hasOpenDocument) return;
  const session: PersistedStudioSessionV2 = {
    version: 2,
    manuscript: state.manuscript,
    selectedSectionId: state.selectedSectionId,
    desktopSession: currentDesktopSession,
    savedAt: new Date().toISOString(),
  };

  await writeLastSession(session);
}

async function readLastSession(): Promise<PersistedStudioSession | null> {
  const database = await openDatabase();

  return await new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(SESSION_KEY);

    request.onsuccess = () => {
      const value = request.result as PersistedStudioSession | undefined;
      resolve(value?.version === 1 || value?.version === 2 ? value : null);
    };
    request.onerror = () => reject(request.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

async function writeLastSession(session: PersistedStudioSessionV2): Promise<void> {
  const database = await openDatabase();

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(session, SESSION_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    const fail = (error: DOMException | null, fallback: string) => {
      databasePromise = null;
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
  const database = await openDatabase();
  return executeOfficeRecoveryTransaction(database, operation);
}

/** Testable IndexedDB boundary; completion is reported only on transaction.oncomplete. */
export function executeOfficeRecoveryTransaction(database: IDBDatabase, operation: OfficeRecoveryOperation): Promise<OfficeRecoveryDecision> {
  const capturedOperation = structuredClone(operation);
  return new Promise<OfficeRecoveryDecision>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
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
        decision = decideOfficeRecovery(session.result, journal.result, capturedOperation);
        if (decision.kind === 'prepare') store.put(decision.record, OFFICE_RECOVERY_KEY);
        else if (decision.kind === 'commit') {
          store.put(decision.session, SESSION_KEY);
          store.delete(OFFICE_RECOVERY_KEY);
        } else if (decision.kind === 'discard') store.delete(OFFICE_RECOVERY_KEY);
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
