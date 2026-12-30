import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { decideOfficeRecovery, sessionStorageGeneration, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { flushWorkspaceForLogout, cancelWorkspaceLogout, initializeLastSessionPersistence, resumeLastSessionPersistence, clearLastSessionPersistence, sessionStorageConflict, sessionStorageSaveFailure } from '../src/app/lastSessionPersistence.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';

function session(title: string): OfficeRecoverySession {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'hu', title });
  return { version: 2, manuscript, desktopSession: null, selectedSectionId: manuscript.sections[0]?.id ?? null,
    savedAt: '2026-12-01T10:00:00.000Z' };
}

test('ordinary autosave and close compare both observed keys without taking over foreign changes', () => {
  const prior = session('Prior'), a = session('Tab A'), b = session('Tab B');
  const expected = sessionStorageGeneration(prior, null);
  const save = { kind: 'save-session' as const, expected, session: a };
  const clear = { kind: 'clear-session' as const, expected };
  assert.deepEqual(decideOfficeRecovery(prior, undefined, save), { kind: 'save-session', session: a });
  assert.deepEqual(decideOfficeRecovery(prior, undefined, clear), { kind: 'clear-session' });
  assert.throws(() => decideOfficeRecovery(b, undefined, save), /SESSION_STORAGE_CONFLICT/);
  assert.throws(() => decideOfficeRecovery(b, undefined, clear), /SESSION_STORAGE_CONFLICT/);
  assert.throws(() => decideOfficeRecovery(prior, { pending: 'other tab' }, save), /SESSION_STORAGE_CONFLICT/);
  assert.throws(() => decideOfficeRecovery(prior, { pending: 'other tab' }, clear), /SESSION_STORAGE_CONFLICT/);
});

test('foreign durable changes block stale autosaves and close while leaving in-memory edits available', async t => {
  const prior = session('Shared baseline'), foreign = session('Newer foreign save');
  const data = new Map<string, unknown>([['last-session', prior]]);
  const storage = new Map<string, string>();
  let writes = 0;
  let failNextWrite = false;
  const db = {
    transaction() {
      const mutations: (() => void)[] = [];
      let aborted = false;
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
            if (failNextWrite) { failNextWrite = false; tx.abort(); return; }
            const copy = structuredClone(value);
            mutations.push(() => { writes++; data.set(key, copy); });
          },
          delete(key: string) { mutations.push(() => { writes++; data.delete(key); }); },
        }),
      };
      setTimeout(() => {
        if (aborted) return;
        for (const mutate of mutations) mutate();
        tx.oncomplete();
      }, 0);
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
  await initializeLastSessionPersistence();
  await resumeLastSessionPersistence();
  assert.equal(writes, 1);
  failNextWrite = true;
  useStudioStore.getState().setTitle('Local work after failed save');
  await assert.rejects(resumeLastSessionPersistence(), /IMPORT_RECOVERY_ABORTED/);
  assert.equal(sessionStorageSaveFailure.getSnapshot(), true);
  assert.equal(sessionStorageConflict.getSnapshot(), false);
  assert.equal(useStudioStore.getState().manuscript.title, 'Local work after failed save');
  assert.equal(writes, 1);
  await resumeLastSessionPersistence();
  assert.equal(sessionStorageSaveFailure.getSnapshot(), false);
  assert.equal(writes, 2);
  const readyToLeave = await flushWorkspaceForLogout();
  readyToLeave();
  assert.equal(writes, 2, 'a clean window must not compete for a new generation');
  useStudioStore.getState().setTitle('Changed before leaving');
  assert.throws(readyToLeave, /LOGOUT_WORKSPACE_CHANGED/);
  failNextWrite = true;
  await assert.rejects(flushWorkspaceForLogout(), /IMPORT_RECOVERY_ABORTED/);
  assert.equal(useStudioStore.getState().manuscript.title, 'Changed before leaving');
  cancelWorkspaceLogout();
  // A retried flush must wait for the resumed autosave and use its revision.
  (await flushWorkspaceForLogout())();
  assert.equal(writes, 3);
  assert.equal((data.get('last-session') as OfficeRecoverySession).manuscript.title, 'Changed before leaving');
  cancelWorkspaceLogout();
  data.set('last-session', foreign);
  data.set('office-import-recovery-v1', { pending: 'foreign transaction' });
  useStudioStore.getState().setTitle('Local unsaved work');
  await assert.rejects(resumeLastSessionPersistence(), /SESSION_STORAGE_CONFLICT/);
  assert.equal(sessionStorageConflict.getSnapshot(), true);
  assert.equal(useStudioStore.getState().manuscript.title, 'Local unsaved work');
  assert.equal(writes, 3);
  await assert.rejects(flushWorkspaceForLogout(), /SESSION_STORAGE_CONFLICT/);
  cancelWorkspaceLogout();
  await assert.rejects(clearLastSessionPersistence(), /SESSION_STORAGE_CONFLICT/);
  assert.deepEqual(data.get('last-session'), foreign);
  assert.deepEqual(data.get('office-import-recovery-v1'), { pending: 'foreign transaction' });
  assert.equal(storage.has('omi:document-closed'), false);
  assert.equal(writes, 3);
});
