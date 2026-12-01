import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { createOfficeRecoveryRecord, recoverySessionDigest, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { validateStudioManuscript } from '../src/services/manuscriptValidation.ts';
import { inspectStartupOfficeRecovery, createStartupOfficeRecoveryStatus } from '../src/services/startupOfficeRecovery.ts';
import { initializeLastSessionPersistence, resumeLastSessionPersistence, startupOfficeRecovery } from '../src/app/lastSessionPersistence.ts';
import { createStudioDocumentSessions } from '../src/app/documentSessions.ts';
import { useStudioStore } from '../src/app/useStudioStore.ts';

async function fixture() {
  const prior = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Prior work' });
  const candidate = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Interrupted import' });
  const before: OfficeRecoverySession = { version: 2, manuscript: prior, selectedSectionId: prior.sections[0]?.id ?? null,
    desktopSession: null, savedAt: '2026-12-01T10:00:00.000Z' };
  const after: OfficeRecoverySession = { ...before, manuscript: candidate, selectedSectionId: candidate.sections[0]?.id ?? null };
  const validation = await validateStudioManuscript(candidate);
  const sourceDigest = 'sha256:' + 'a'.repeat(64);
  const record = createOfficeRecoveryRecord(recoverySessionDigest(before), sourceDigest, validation, after);
  return { before, after, record, validation, sourceDigest };
}

test('startup recovery classifies current, stale, corrupt and first-open journals without revealing content', async () => {
  const { before, after, record, validation, sourceDigest } = await fixture();
  const expected = { status: 'pending', id: record.id, recordDigest: record.recordDigest, stale: false };
  assert.deepEqual(inspectStartupOfficeRecovery(before, undefined), { status: 'empty' });
  assert.deepEqual(inspectStartupOfficeRecovery(before, record), expected);
  assert.deepEqual(inspectStartupOfficeRecovery(after, record), { ...expected, stale: true });
  assert.deepEqual(inspectStartupOfficeRecovery(before, { ...record, recordDigest: 'sha256:' + '0'.repeat(64) }), { status: 'corrupt' });
  const first = createOfficeRecoveryRecord(null, sourceDigest, validation, after);
  assert.deepEqual(inspectStartupOfficeRecovery(undefined, first), { status: 'pending', id: first.id, recordDigest: first.recordDigest, stale: false });
  assert.ok(!JSON.stringify(expected).includes('Interrupted import'));
});

test('startup recovery status keeps a stable snapshot and notifies only actual changes', () => {
  const store = createStartupOfficeRecoveryStatus();
  let calls = 0;
  const unsubscribe = store.subscribe(() => { calls++; });
  const initial = store.getSnapshot();
  store.set({ status: 'checking' });
  assert.equal(store.getSnapshot(), initial);
  store.set({ status: 'corrupt' });
  assert.equal(calls, 1);
  unsubscribe();
  store.set({ status: 'empty' });
  assert.equal(calls, 1);
});

test('bootstrap keeps a pending recovery journal and unchanged prior session; edits take precedence', async (t) => {
  const { before, record } = await fixture();
  const data = new Map<string, unknown>([['last-session', before], ['office-import-recovery-v1', record]]);
  const reads: string[] = [];
  let writes = 0;
  const db = {
    transaction() {
      const tx = {
        oncomplete: () => {},
        objectStore: () => ({
          get(key: string) {
            reads.push(key);
            const request = { result: structuredClone(data.get(key)), onsuccess: () => {} };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          put(value: unknown, key: string) {
            writes++;
            data.set(key, structuredClone(value));
            queueMicrotask(() => tx.oncomplete());
          },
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
  assert.deepEqual(reads, ['last-session', 'office-import-recovery-v1']);
  assert.equal(useStudioStore.getState().manuscript.id, before.manuscript.id);
  assert.deepEqual(startupOfficeRecovery.getSnapshot(), { status: 'pending', id: record.id, recordDigest: record.recordDigest, stale: false });
  // Connecting the ordinary tab manager must not make the baseline stale.
  const manager = createStudioDocumentSessions(null);
  const disconnect = manager.connect();
  try {
    await resumeLastSessionPersistence();
    assert.equal(writes, 0);
    assert.deepEqual(data.get('last-session'), before);
    assert.deepEqual(data.get('office-import-recovery-v1'), record);
    useStudioStore.getState().setTitle('Newer work');
    await resumeLastSessionPersistence();
    assert.equal(writes, 1);
    assert.equal((data.get('last-session') as OfficeRecoverySession).manuscript.title, 'Newer work');
    assert.deepEqual(data.get('office-import-recovery-v1'), record);
    assert.deepEqual(startupOfficeRecovery.getSnapshot(), { status: 'pending', id: record.id, recordDigest: record.recordDigest, stale: true });
  } finally { disconnect(); }
});
