import { corruptOfficeJournalDiscardDigest, decideOfficeRecovery } from './officeImportRecovery';

export type StartupOfficeRecoveryState =
  | { status: 'checking' | 'empty' | 'unavailable' }
  | { status: 'corrupt'; discardDigest?: string }
  | { status: 'pending'; id: string; recordDigest: string; stale: boolean };

/** Classify the two values read in one IndexedDB transaction. A damaged
 * journal is retained for explicit handling, never silently replayed or erased. */
export function inspectStartupOfficeRecovery(session: unknown, journal: unknown): StartupOfficeRecoveryState {
  try {
    const decision = decideOfficeRecovery(session, journal, { kind: 'inspect' });
    if (decision.kind === 'empty') return { status: 'empty' };
    if (decision.kind === 'pending') return { status: 'pending', id: decision.id, recordDigest: decision.recordDigest, stale: decision.stale };
    return { status: 'corrupt' };
  } catch {
    const discardDigest = corruptOfficeJournalDiscardDigest(journal);
    return { status: 'corrupt', ...(discardDigest ? { discardDigest } : {}) };
  }
}

/** Runtime notification only. Never expose the manuscript or journal payload
 * through the status snapshot, and never treat cached status as authorization. */
export function createStartupOfficeRecoveryStatus() {
  let snapshot: StartupOfficeRecoveryState = { status: 'checking' };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(next: StartupOfficeRecoveryState) {
      if (JSON.stringify(snapshot) === JSON.stringify(next)) return;
      snapshot = Object.freeze({ ...next });
      for (const listener of listeners) listener();
    },
  };
}
