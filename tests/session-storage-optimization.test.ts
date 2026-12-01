import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { sha256HexSync } from '../src/model/stateDigest.ts';
import { createSessionStorageQueue, createCoalescedSessionSave } from '../src/services/sessionStorageQueue.ts';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { decideOfficeRecovery, nextSessionStorageGeneration, sessionStorageGeneration, requiresStrictSessionDurability, type OfficeRecoverySession } from '../src/services/officeImportRecovery.ts';
import { executeOfficeRecoveryTransaction } from '../src/app/lastSessionPersistence.ts';

test('SHA-256 matches Node crypto across padding boundaries and offset views, including a large payload', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 127, 128, 129, 1024, 1024 * 1024]) {
    const input = Uint8Array.from({ length: length + 11 }, (_, i) => (i * 37 + 19) & 255).subarray(7, 7 + length);
    const original = input.slice();
    assert.equal(sha256HexSync(input), createHash('sha256').update(input).digest('hex'), 'length ' + length);
    assert.deepEqual(input, original);
  }
  const multilingual = new TextEncoder().encode('árvíztűrő tükörfúrógép 日本語');
  assert.equal(sha256HexSync(multilingual), createHash('sha256').update(multilingual).digest('hex'));
});

test('background autosave coalesces queued requests, preserves a trailing update and recovers after failure', async () => {
  const queue = createSessionStorageQueue();
  const observations: number[] = [];
  const failures: string[] = [];
  let latest = 0;
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  let active!: () => void;
  const entered = new Promise<void>(resolve => { active = resolve; });
  const blocker = queue.run(() => barrier);
  let releaseSave!: () => void;
  const saveBarrier = new Promise<void>(resolve => { releaseSave = resolve; });
  const scheduler = createCoalescedSessionSave(queue, async () => {
    observations.push(latest);
    if (observations.length === 1) { active(); await saveBarrier; }
    if (observations.length === 2) throw new Error('quota');
  }, error => { failures.push(String(error)); });
  for (let i = 1; i <= 100; i++) { latest = i; scheduler.request(); }
  release();
  await blocker;
  await entered;
  assert.deepEqual(observations, [100]);
  for (let i = 101; i <= 200; i++) { latest = i; scheduler.request(); }
  releaseSave();
  await queue.run(() => undefined);
  assert.deepEqual(observations, [100, 200]);
  assert.deepEqual(failures, ['Error: quota']);
  latest = 201;
  scheduler.request();
  await queue.run(() => undefined);
  assert.deepEqual(observations, [100, 200, 201]);
});

function snapshot(): OfficeRecoverySession {
  const manuscript = createBlankManuscript({ kind: 'study', locale: 'hu', title: 'Recovery fixture' });
  return { version: 2, manuscript, desktopSession: null,
    selectedSectionId: manuscript.sections[0]?.id ?? null, savedAt: new Date().toISOString() };
}

test('storage generation changes only for the corresponding mutation; read operations retain the observation', () => {
  const prior = sessionStorageGeneration(null, null);
  const session = snapshot();
  const operation = { kind: 'save-session' as const, expected: prior, session };
  const decision = decideOfficeRecovery(null, null, operation);
  assert.deepEqual(nextSessionStorageGeneration(prior, decision), sessionStorageGeneration(session, null));
  assert.equal(nextSessionStorageGeneration(prior, { kind: 'empty' }), prior);
  assert.equal(nextSessionStorageGeneration(prior, { kind: 'baseline', digest: null }), prior);
  assert.equal(requiresStrictSessionDurability({ kind: 'inspect' }), false);
  assert.equal(requiresStrictSessionDurability({ kind: 'baseline' }), false);
  assert.equal(requiresStrictSessionDurability({ kind: 'read-pending', id: 'id', recordDigest: 'digest' }), false);
  assert.equal(requiresStrictSessionDurability(operation), true);
  assert.equal(requiresStrictSessionDurability({ kind: 'commit', id: 'id', recordDigest: 'digest' }), true);
});

test('pre-write digest failure aborts before any storage mutation; legacy transaction signature remains supported', async () => {
  const session = snapshot();
  const initial = sessionStorageGeneration(null, null);
  const requests: { result: unknown; onsuccess: () => void }[] = [];
  let writes = 0;
  let aborts = 0;
  const tx = {
    oncomplete: () => {}, onabort: () => {}, error: null,
    abort() { aborts++; this.onabort(); },
    objectStore: () => ({
      get() {
        const request = { result: undefined, onsuccess: () => {} };
        requests.push(request);
        return request;
      },
      put() { writes++; },
      delete() { writes++; },
    }),
  };
  const db = { transaction() { return tx; } } as unknown as IDBDatabase;
  const result = executeOfficeRecoveryTransaction(db, { kind: 'save-session', expected: initial, session }, undefined,
    () => { throw new Error('digest-resource-failure'); });
  const rejected = assert.rejects(result, /digest-resource-failure/);
  requests.forEach(request => request.onsuccess());
  await rejected;
  assert.equal(aborts, 1);
  assert.equal(writes, 0);
});

test('strict durability is requested on a capable engine and no third argument is sent to a legacy engine', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'IDBTransaction');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'IDBTransaction', descriptor);
    else Reflect.deleteProperty(globalThis, 'IDBTransaction');
  });
  const session = snapshot();
  const expected = sessionStorageGeneration(null, null);
  const argumentsSeen: unknown[][] = [];
  const db = {
    transaction(...args: unknown[]) {
      argumentsSeen.push(args);
      const tx = {
        oncomplete: () => {}, onabort: () => {}, error: null,
        objectStore: () => ({
          get() {
            const request = { result: undefined, onsuccess: () => {} };
            queueMicrotask(() => request.onsuccess());
            return request;
          },
          put() { queueMicrotask(() => tx.oncomplete()); },
        }),
      };
      return tx;
    },
  } as unknown as IDBDatabase;
  const operation = { kind: 'save-session' as const, expected, session };
  Object.defineProperty(globalThis, 'IDBTransaction', { configurable: true, value: function LegacyTransaction() {} });
  await executeOfficeRecoveryTransaction(db, operation);
  function ModernTransaction() {}
  Object.defineProperty(ModernTransaction.prototype, 'durability', { get: () => 'strict' });
  Object.defineProperty(globalThis, 'IDBTransaction', { configurable: true, value: ModernTransaction });
  await executeOfficeRecoveryTransaction(db, operation);
  assert.deepEqual(argumentsSeen, [
    ['session', 'readwrite'],
    ['session', 'readwrite', { durability: 'strict' }],
  ]);
});
