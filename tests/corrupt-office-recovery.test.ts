import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { initializeLastSessionPersistence, discardCorruptStartupOfficeRecovery, startupOfficeRecovery } from '../src/app/lastSessionPersistence.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';

test('confirmed damaged-journal removal deletes only the recovery key and preserves the restored document', async t => {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Prior work' });
  const session: OfficeRecoverySession = { version: 2, manuscript, desktopSession: null,
    selectedSectionId: manuscript.sections[0]?.id ?? null, savedAt: '2026-12-01T10:00:00.000Z' };
  const journal = { version: 1, recordDigest: 'damaged' };
  const data = new Map<string, unknown>([['last-session', session], ['office-import-recovery-v1', journal]]);
  const deleted: string[] = [];
  let written = 0;
  const db = {
    transaction() {
      const tx = {
        oncomplete: () => {}, onabort: () => {}, error: null,
        abort() { queueMicrotask(() => tx.onabort()); },
        objectStore: () => ({
          get(key: string) {
            const request = { result: structuredClone(data.get(key)), onsuccess: () => {} };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          put(value: unknown, key: string) {
            written++; data.set(key, structuredClone(value)); queueMicrotask(() => tx.oncomplete());
          },
          delete(key: string) { deleted.push(key); data.delete(key); queueMicrotask(() => tx.oncomplete()); },
        }),
      };
      return tx;
    },
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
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
  const status = startupOfficeRecovery.getSnapshot();
  assert.ok(status.status === 'corrupt' && status.discardDigest);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(discardCorruptStartupOfficeRecovery(status.discardDigest, controller.signal), /IMPORT_RECOVERY_CANCELLED/);
  assert.deepEqual(data.get('office-import-recovery-v1'), journal);
  await discardCorruptStartupOfficeRecovery(status.discardDigest, new AbortController().signal);
  assert.deepEqual(deleted, ['office-import-recovery-v1']);
  assert.equal(written, 0);
  assert.deepEqual(data.get('last-session'), session);
  assert.equal(useStudioStore.getState().manuscript.id, manuscript.id);
  assert.deepEqual(startupOfficeRecovery.getSnapshot(), { status: 'empty' });
  await assert.rejects(discardCorruptStartupOfficeRecovery(status.discardDigest, new AbortController().signal), /IMPORT_RECOVERY_CORRUPT_TOKEN_MISMATCH/);
});
