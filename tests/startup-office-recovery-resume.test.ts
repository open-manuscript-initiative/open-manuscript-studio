import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { createOfficeRecoveryRecord, recoverySessionDigest, withoutOfficeInstallation, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { validateStudioManuscript } from '../src/services/manuscriptValidation.ts';
import { initializeLastSessionPersistence, resolveStartupOfficeRecovery, startupOfficeRecovery, clearLastSessionPersistence } from '../src/app/lastSessionPersistence.ts';
import { createStudioDocumentSessions } from '../src/app/documentSessions.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';

test('explicit startup recovery installs a revalidated new copy only after storage commit', async (t) => {
  const prior = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Prior work' });
  const candidate = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Recovered work' });
  const before: OfficeRecoverySession = { version: 2, manuscript: prior, selectedSectionId: prior.sections[0]?.id ?? null,
    desktopSession: null, savedAt: '2026-12-01T10:00:00.000Z' };
  const after: OfficeRecoverySession = { ...before, manuscript: candidate, selectedSectionId: candidate.sections[0]?.id ?? null };
  const record = createOfficeRecoveryRecord(recoverySessionDigest(before), 'sha256:' + 'a'.repeat(64), await validateStudioManuscript(candidate), after);
  const data = new Map<string, unknown>([['last-session', before], ['office-import-recovery-v1', record]]);
  let committed = false;
  const db = {
    transaction() {
      const writes: (() => void)[] = [];
      let aborted = false, journalDeleted = false, sessionWritten = false;
      const tx = {
        oncomplete: () => {}, onabort: () => {}, error: null,
        abort() { aborted = true; queueMicrotask(() => tx.onabort()); },
        objectStore: () => ({
          get(key: string) {
            const request = { result: structuredClone(data.get(key)), onsuccess: () => {} };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          put(value: unknown, key: string) {
            if (key === 'last-session') sessionWritten = true;
            const captured = structuredClone(value);
            writes.push(() => { data.set(key, captured); });
          },
          delete(key: string) {
            if (key === 'office-import-recovery-v1') journalDeleted = true;
            writes.push(() => { data.delete(key); });
          },
        }),
      };
      // IndexedDB completion follows the queued request callbacks and writes.
      setTimeout(() => {
        if (aborted) return;
        for (const write of writes) write();
        if (journalDeleted && sessionWritten) {
          assert.equal(useStudioStore.getState().manuscript.id, prior.id);
          committed = true;
        }
        tx.oncomplete();
      }, 0);
      return tx;
    },
  };
  const globals = {
    indexedDB: { open() { const request = { result: db, onsuccess: () => {} }; queueMicrotask(() => request.onsuccess()); return request; } },
    window: { localStorage: { getItem: () => null, removeItem: () => {} }, addEventListener: () => {} },
    document: { addEventListener: () => {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  await initializeLastSessionPersistence();
  const manager = createStudioDocumentSessions(null);
  const disconnect = manager.connect();
  try {
    assert.equal(useStudioStore.getState().manuscript.id, prior.id);
    const token = { id: record.id, recordDigest: record.recordDigest };
    await resolveStartupOfficeRecovery('resume', token, new AbortController().signal);
    assert.equal(committed, true);
    assert.deepEqual(useStudioStore.getState().manuscript, candidate);
    const saved = data.get('last-session') as OfficeRecoverySession;
    assert.deepEqual(withoutOfficeInstallation(saved), after);
    assert.equal(saved.pendingInstallation?.transactionId, record.id);
    assert.equal(data.has('office-import-recovery-v1'), false);
    assert.deepEqual(manager.getSnapshot().tabs.map(tab => tab.manuscriptId), [prior.id, candidate.id]);
    assert.deepEqual(startupOfficeRecovery.getSnapshot(), { status: 'empty' });
    await assert.rejects(resolveStartupOfficeRecovery('resume', token, new AbortController().signal), /IMPORT_RECOVERY_TOKEN_MISMATCH/);
  } finally { disconnect(); await clearLastSessionPersistence(); }
});
