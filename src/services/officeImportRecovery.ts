import type { OmiManuscript } from '../types/omi';
import { digestBytes } from '../model/exchange';
import { isValidationReportCurrent, type ValidationReport } from '../model/validation';
import { assertValidationReport } from './validationReport';

/** Local IndexedDB recovery only, not a portable OMI package or a server transaction. */
export interface OfficeRecoverySession {
  version: 2;
  manuscript: OmiManuscript;
  selectedSectionId: string | null;
  desktopSession: { activeTabId: string; tabs: { id: string; manuscriptId: string; manuscript: OmiManuscript }[] } | null;
  savedAt: string;
  pendingInstallation?: OfficeInstallationMarker;
}

export interface OfficeInstallationMarker {
  version: 1;
  transactionId: string;
  sessionDigest: string;
  closedToken: string | null;
  markerDigest: string;
}

interface RecoveryPayload<T extends OfficeRecoverySession> {
  version: 1;
  id: string;
  createdAt: string;
  beforeDigest: string | null;
  sourceDigest: string;
  validationId: string;
  candidateDigest: string;
  nextSession: T;
}
export interface OfficeRecoveryRecord<T extends OfficeRecoverySession = OfficeRecoverySession> extends RecoveryPayload<T> {
  recordDigest: string;
}

const MAX_RECOVERY_BYTES = 256 * 1024 * 1024;
const isDigest = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
function digestJson(value: unknown): string {
  return digestSerialized(JSON.stringify(value));
}
function digestSerialized(serialized: string | undefined): string {
  if (!serialized || serialized.length > MAX_RECOVERY_BYTES) throw new Error('IMPORT_RECOVERY_RESOURCE_LIMIT');
  const bytes = new TextEncoder().encode(serialized);
  if (bytes.byteLength > MAX_RECOVERY_BYTES) throw new Error('IMPORT_RECOVERY_RESOURCE_LIMIT');
  return digestBytes(bytes);
}

/** Exact local serialization; a newer autosave, even with the same manuscript
 * ID, changes this comparison token. Absence is distinct from any snapshot. */
export function recoverySessionDigest(value: unknown): string | null {
  return value == null ? null : digestJson(value);
}

/** No second copy of the manuscript is stored. The marker is attached only
 * to the exact committed local snapshot, not to the portable manuscript. */
export function withoutOfficeInstallation(session: OfficeRecoverySession): OfficeRecoverySession {
  const clean = { ...session };
  delete clean.pendingInstallation;
  return clean;
}

function committedOfficeSession(record: OfficeRecoveryRecord, closedToken: string | null): OfficeRecoverySession {
  const session = withoutOfficeInstallation(record.nextSession);
  const payload = { version: 1 as const, transactionId: record.id,
    sessionDigest: digestJson(session), closedToken };
  return { ...session, pendingInstallation: { ...payload, markerDigest: digestJson(payload) } };
}

/** A matching earlier close token distinguishes a confirmed first-open import
 * from a later explicit close. Digests detect corruption, not hostile writers. */
export function canRestoreCommittedOfficeSession(value: unknown, closedToken: string | null): boolean {
  if (closedToken === null || !value || typeof value !== 'object') return false;
  try {
    const session = value as OfficeRecoverySession;
    const marker = session.pendingInstallation;
    if (session.version !== 2 || !marker || marker.version !== 1 || !marker.transactionId
      || marker.closedToken !== closedToken || !isDigest(marker.sessionDigest) || !isDigest(marker.markerDigest)) return false;
    const payload = { version: marker.version, transactionId: marker.transactionId,
      sessionDigest: marker.sessionDigest, closedToken: marker.closedToken };
    if (digestJson(payload) !== marker.markerDigest || digestJson(withoutOfficeInstallation(session)) !== marker.sessionDigest) return false;
    assertCandidateSession(session, digestJson(session.manuscript));
    return true;
  } catch { return false; }
}

function assertCandidateSession(session: OfficeRecoverySession, expected: string): void {
  if (session?.version !== 2 || !session.manuscript?.id || !Number.isFinite(Date.parse(session.savedAt))
    || digestJson(session.manuscript) !== expected) throw new Error('IMPORT_RECOVERY_CANDIDATE_INVALID');
  if (session.desktopSession !== null) {
    const { tabs, activeTabId } = session.desktopSession;
    if (!Array.isArray(tabs) || new Set(tabs.map(tab => tab.id)).size !== tabs.length
      || new Set(tabs.map(tab => tab.manuscriptId)).size !== tabs.length
      || tabs.some(tab => !tab.id || tab.manuscriptId !== tab.manuscript?.id)) {
      throw new Error('IMPORT_RECOVERY_CANDIDATE_INVALID');
    }
    const active = tabs.find(tab => tab.id === activeTabId);
    if (!active || active.manuscriptId !== session.manuscript.id || digestJson(active.manuscript) !== expected) {
      throw new Error('IMPORT_RECOVERY_CANDIDATE_INVALID');
    }
  }
}

/** Build only from actual local validated state, not an imported report.
 * No original Office file, credentials or separate source document is copied
 * into this journal. The candidate session itself contains private content. */
export function createOfficeRecoveryRecord<T extends OfficeRecoverySession>(
  beforeDigest: string | null,
  sourceDigest: string,
  validation: ValidationReport,
  nextSession: T,
): OfficeRecoveryRecord<T> {
  assertValidationReport(validation);
  if ((beforeDigest !== null && !isDigest(beforeDigest)) || !isDigest(sourceDigest)
    || validation.profile !== 'authoring' || validation.summary.outcome !== 'valid'
    || !validation.summary.complete || !isValidationReportCurrent(nextSession.manuscript, validation)) {
    throw new Error('IMPORT_RECOVERY_NOT_VALIDATED');
  }
  const candidateDigest = digestJson(nextSession.manuscript);
  assertCandidateSession(nextSession, candidateDigest);
  const payload: RecoveryPayload<T> = {
    version: 1, id: crypto.randomUUID(), createdAt: new Date().toISOString(),
    beforeDigest, sourceDigest, validationId: validation.id, candidateDigest,
    nextSession: structuredClone(nextSession),
  };
  return { ...payload, recordDigest: digestJson(payload) };
}

function checkedRecord(value: unknown): OfficeRecoveryRecord {
  if (!value || typeof value !== 'object') throw new Error('IMPORT_RECOVERY_INVALID');
  const record = value as OfficeRecoveryRecord;
  const { recordDigest, ...payload } = record;
  if (record.version !== 1 || typeof record.id !== 'string' || !record.id
    || typeof record.validationId !== 'string' || !record.validationId
    || !Number.isFinite(Date.parse(record.createdAt))
    || (record.beforeDigest !== null && !isDigest(record.beforeDigest))
    || !isDigest(record.sourceDigest) || !isDigest(record.candidateDigest)
    || !isDigest(recordDigest) || digestJson(payload) !== recordDigest) {
    throw new Error('IMPORT_RECOVERY_INVALID');
  }
  assertCandidateSession(record.nextSession, record.candidateDigest);
  return record;
}

/** Only a damaged, inspectable journal can be explicitly discarded. The
 * separate token preserves undefined versus absent/null and rejects exotic
 * structured-clone values instead of trusting their lossy JSON projection.
 * It is local comparison evidence, not proof of authenticity. */
export function corruptOfficeJournalDiscardDigest(journal: unknown): string | null {
  if (journal == null) return null;
  try { checkedRecord(journal); return null; }
  catch { /* Continue only for a journal that fails its own integrity check. */ }
  try {
    const serialized = JSON.stringify(journal, function (this: Record<string, unknown>, key: string, item: unknown) {
      const original = this[key];
      if (!Object.hasOwn(this, key)) throw new Error('IMPORT_RECOVERY_UNSUPPORTED_VALUE');
      if (original === undefined) return 'u:';
      if (typeof original === 'string') return 's:' + original;
      if (typeof original === 'number' && (!Number.isFinite(original) || Object.is(original, -0))) throw new Error('IMPORT_RECOVERY_UNSUPPORTED_VALUE');
      if (Array.isArray(original) && Object.keys(original).length !== original.length) throw new Error('IMPORT_RECOVERY_UNSUPPORTED_VALUE');
      if (typeof original === 'object' && original !== null
        && !Array.isArray(original) && Object.getPrototypeOf(original) !== Object.prototype) throw new Error('IMPORT_RECOVERY_UNSUPPORTED_VALUE');
      if (typeof original === 'bigint' || typeof original === 'symbol' || typeof original === 'function') throw new Error('IMPORT_RECOVERY_UNSUPPORTED_VALUE');
      return item;
    });
    return digestSerialized(serialized);
  } catch { return null; }
}

/** Optimistic generation for both shared IndexedDB keys. A runtime may advance
 * only from the generation it actually observed or wrote. */
export interface SessionStorageGeneration { sessionDigest: string | null; journalDigest: string | null }
export function sessionStorageGeneration(session: unknown, journal: unknown): SessionStorageGeneration {
  return { sessionDigest: recoverySessionDigest(session), journalDigest: recoverySessionDigest(journal) };
}
export function assertSessionStorageGeneration(session: unknown, journal: unknown, expected: SessionStorageGeneration): void {
  const actual = sessionStorageGeneration(session, journal);
  if (actual.sessionDigest !== expected.sessionDigest || actual.journalDigest !== expected.journalDigest) {
    throw new Error('SESSION_STORAGE_CONFLICT');
  }
}

export type OfficeRecoveryOperation =
  | { kind: 'save-session'; expected: SessionStorageGeneration; session: OfficeRecoverySession }
  | { kind: 'clear-session'; expected: SessionStorageGeneration }
  | { kind: 'discard-corrupt'; expected: SessionStorageGeneration; discardDigest: string }
  | { kind: 'baseline' }
  | { kind: 'inspect' }
  | { kind: 'prepare'; record: OfficeRecoveryRecord }
  | { kind: 'read-pending'; id: string; recordDigest: string }
  | { kind: 'commit'; id: string; recordDigest: string; closedToken?: string | null }
  | { kind: 'discard'; id: string; recordDigest: string }
  | { kind: 'rollback-commit'; expectedDigest: string; previousSession: OfficeRecoverySession | null }
  | { kind: 'restore-pending'; record: OfficeRecoveryRecord; previousSession: unknown; expectedDigest?: string };
export type OfficeRecoveryDecision =
  | { kind: 'save-session'; session: OfficeRecoverySession }
  | { kind: 'clear-session' }
  | { kind: 'discard-corrupt' }
  | { kind: 'baseline'; digest: string | null }
  | { kind: 'empty' }
  | { kind: 'pending'; id: string; recordDigest: string; stale: boolean }
  | { kind: 'prepare'; record: OfficeRecoveryRecord }
  | { kind: 'read-pending'; record: OfficeRecoveryRecord; previousSession: unknown }
  | { kind: 'restore-pending'; record: OfficeRecoveryRecord; previousSession: unknown }
  | { kind: 'commit'; session: OfficeRecoverySession }
  | { kind: 'discard' }
  | { kind: 'rollback-commit'; session: OfficeRecoverySession | null };

/** Compute the observed next generation before queuing any database write.
 * A digest/resource failure must abort the transaction, not occur after its
 * successful commit. Read decisions never adopt an unobserved generation. */
export function nextSessionStorageGeneration(prior: SessionStorageGeneration, decision: OfficeRecoveryDecision): SessionStorageGeneration {
  switch (decision.kind) {
    case 'save-session': return { ...prior, sessionDigest: recoverySessionDigest(decision.session) };
    case 'clear-session': return sessionStorageGeneration(null, null);
    case 'prepare': return { ...prior, journalDigest: recoverySessionDigest(decision.record) };
    case 'commit': return sessionStorageGeneration(decision.session, null);
    case 'discard':
    case 'discard-corrupt': return { ...prior, journalDigest: null };
    case 'restore-pending': return sessionStorageGeneration(decision.previousSession, decision.record);
    case 'rollback-commit': return sessionStorageGeneration(decision.session, null);
    default: return prior;
  }
}

/** Strict durability is requested where the WebView/browser supports it.
 * A legacy engine still uses its default IndexedDB durability semantics. */
export function requiresStrictSessionDurability(operation: OfficeRecoveryOperation): boolean {
  return operation.kind !== 'baseline' && operation.kind !== 'inspect' && operation.kind !== 'read-pending';
}

/** Pure decision for a single storage transaction. The caller must read both
 * keys and execute the returned writes in that same readwrite transaction.
 * Discard never restores an old snapshot over a newer autosave. */
export function decideOfficeRecovery(
  persistedSession: unknown, persistedJournal: unknown, operation: OfficeRecoveryOperation,
): OfficeRecoveryDecision {
  if (operation.kind === 'discard-corrupt') {
    assertSessionStorageGeneration(persistedSession, persistedJournal, operation.expected);
    if (!isDigest(operation.discardDigest) || corruptOfficeJournalDiscardDigest(persistedJournal) !== operation.discardDigest) {
      throw new Error('IMPORT_RECOVERY_CORRUPT_TOKEN_MISMATCH');
    }
    return { kind: 'discard-corrupt' };
  }
  if (operation.kind === 'save-session' || operation.kind === 'clear-session') {
    assertSessionStorageGeneration(persistedSession, persistedJournal, operation.expected);
    return operation.kind === 'save-session' ? { kind: 'save-session', session: operation.session } : { kind: 'clear-session' };
  }
  // Compensation is a local CAS, never unconditional restoration. A new
  // pending transaction or changed last-session blocks compensation.
  if (operation.kind === 'restore-pending') {
    const record = checkedRecord(operation.record);
    if (persistedJournal != null || recoverySessionDigest(persistedSession) !== (operation.expectedDigest ?? recoverySessionDigest(record.nextSession))
      || !persistedSession || recoverySessionDigest(withoutOfficeInstallation(persistedSession as OfficeRecoverySession)) !== recoverySessionDigest(record.nextSession)
      || recoverySessionDigest(operation.previousSession) !== record.beforeDigest) {
      throw new Error('IMPORT_RECOVERY_ROLLBACK_CONFLICT');
    }
    return { kind: 'restore-pending', record, previousSession: operation.previousSession };
  }
  if (operation.kind === 'rollback-commit') {
    if (persistedJournal != null || !isDigest(operation.expectedDigest)
      || recoverySessionDigest(persistedSession) !== operation.expectedDigest) {
      throw new Error('IMPORT_RECOVERY_ROLLBACK_CONFLICT');
    }
    return { kind: 'rollback-commit', session: operation.previousSession };
  }
  if (operation.kind === 'baseline') return { kind: 'baseline', digest: recoverySessionDigest(persistedSession) };
  if (operation.kind === 'prepare') {
    if (persistedJournal != null) throw new Error('IMPORT_RECOVERY_ALREADY_PENDING');
    const record = checkedRecord(operation.record);
    if (recoverySessionDigest(persistedSession) !== record.beforeDigest) throw new Error('IMPORT_RECOVERY_STALE');
    if ((persistedSession as { manuscript?: { id?: string } } | null | undefined)?.manuscript?.id === record.nextSession.manuscript.id) {
      throw new Error('IMPORT_RECOVERY_NEW_COPY_REQUIRED');
    }
    return { kind: 'prepare', record };
  }
  if (persistedJournal == null) {
    if (operation.kind === 'inspect') return { kind: 'empty' };
    throw new Error('IMPORT_RECOVERY_NOT_PENDING');
  }
  const record = checkedRecord(persistedJournal);
  if (operation.kind === 'inspect') {
    return { kind: 'pending', id: record.id, recordDigest: record.recordDigest,
      stale: recoverySessionDigest(persistedSession) !== record.beforeDigest };
  }
  if (operation.id !== record.id || operation.recordDigest !== record.recordDigest) {
    throw new Error('IMPORT_RECOVERY_TOKEN_MISMATCH');
  }
  if (operation.kind === 'discard') return { kind: 'discard' };
  if (recoverySessionDigest(persistedSession) !== record.beforeDigest) throw new Error('IMPORT_RECOVERY_STALE');
  if (operation.kind === 'read-pending') return { kind: 'read-pending', record, previousSession: persistedSession ?? null };
  return { kind: 'commit', session: operation.closedToken === undefined ? record.nextSession : committedOfficeSession(record, operation.closedToken) };
}
