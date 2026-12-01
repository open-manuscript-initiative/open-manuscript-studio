import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { canRestoreCommittedOfficeSession, createOfficeRecoveryRecord, decideOfficeRecovery, recoverySessionDigest, withoutOfficeInstallation, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { validateStudioManuscript } from '../src/services/manuscriptValidation.ts';
import { initializeLastSessionPersistence, clearLastSessionPersistence } from '../src/app/lastSessionPersistence.ts';
import { getDocumentClosedToken, markDocumentClosedState } from '../src/app/documentCloseState.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';

async function fixture(closedToken = '1:old-close') {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Committed import' });
  const session: OfficeRecoverySession = { version: 2, manuscript, selectedSectionId: manuscript.sections[0]?.id ?? null,
    desktopSession: null, savedAt: '2026-12-01T10:00:00.000Z' };
  const record = createOfficeRecoveryRecord(null, 'sha256:' + 'b'.repeat(64), await validateStudioManuscript(manuscript), session);
  const committed = decideOfficeRecovery(undefined, record, { kind: 'commit', id: record.id, recordDigest: record.recordDigest, closedToken });
  assert.equal(committed.kind, 'commit');
  return { session, record, committed: committed.session, closedToken };
}

test('committed first-open marker is bound to the exact snapshot and close generation', async () => {
  const { session, record, committed, closedToken } = await fixture();
  assert.deepEqual(withoutOfficeInstallation(committed), session);
  assert.equal(canRestoreCommittedOfficeSession(committed, closedToken), true);
  assert.equal(canRestoreCommittedOfficeSession(committed, '1:new-close'), false);
  assert.equal(canRestoreCommittedOfficeSession(committed, null), false);
  const changed = structuredClone(committed);
  changed.manuscript.title = 'Newer document';
  assert.equal(canRestoreCommittedOfficeSession(changed, closedToken), false);
  const tampered = structuredClone(committed);
  tampered.pendingInstallation!.closedToken = '1:new-close';
  assert.equal(canRestoreCommittedOfficeSession(tampered, '1:new-close'), false);
  const undo = { kind: 'restore-pending' as const, record, previousSession: null, expectedDigest: recoverySessionDigest(committed)! };
  assert.deepEqual(decideOfficeRecovery(committed, undefined, undo), { kind: 'restore-pending', record, previousSession: null });
  assert.throws(() => decideOfficeRecovery(changed, undefined, undo), /IMPORT_RECOVERY_ROLLBACK_CONFLICT/);
  const legacy = await fixture('1');
  assert.equal(canRestoreCommittedOfficeSession(legacy.committed, '1'), true);
});

test('startup restores a committed first-open import after an interrupted installation', async (t) => {
  const { committed, closedToken } = await fixture();
  const data = new Map<string, unknown>([['last-session', committed]]);
  const storage = new Map([['omi:document-closed', closedToken]]);
  const db = {
    transaction() {
      const tx = {
        oncomplete: () => {},
        objectStore: () => ({
          get(key: string) {
            const request = { result: structuredClone(data.get(key)), onsuccess: () => {} };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          delete(key: string) { data.delete(key); queueMicrotask(() => tx.oncomplete()); },
          put(value: unknown, key: string) { data.set(key, structuredClone(value)); queueMicrotask(() => tx.oncomplete()); },
        }),
      };
      return tx;
    },
  };
  const globals = {
    indexedDB: { open() { const request = { result: db, onsuccess: () => {} }; queueMicrotask(() => request.onsuccess()); return request; } },
    window: { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => { storage.delete(key); }, setItem: (key: string, value: string) => { storage.set(key, value); } },
      addEventListener: () => {} },
    document: { addEventListener: () => {} },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  try {
    await initializeLastSessionPersistence();
    assert.deepEqual(useStudioStore.getState().manuscript, committed.manuscript);
    assert.equal(useStudioStore.getState().hasOpenDocument, true);
    assert.equal(getDocumentClosedToken(), null);
    markDocumentClosedState();
    const nextClose = getDocumentClosedToken();
    assert.ok(nextClose);
    assert.notEqual(nextClose, closedToken);
    assert.equal(canRestoreCommittedOfficeSession(committed, nextClose), false);
  } finally { await clearLastSessionPersistence(); }
});
