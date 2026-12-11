import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const calls: Array<{command: string; args: unknown}> = [];
let result: unknown = null;
mock.module('@tauri-apps/api/core', { namedExports: {
  invoke: async (command: string, args: unknown) => {
    calls.push({ command, args });
    return result;
  },
} });
const {
  inspectWorkstationPackageStore, initializeWorkstationPackageStore,
  installWorkstationPackage, installWorkstationArchive, rollbackWorkstationPackage,
  checkWorkstationCatalog, installOnlineWorkstationPackage, newWorkstationDownloadId,
  getWorkstationDownloadProgress, cancelWorkstationDownload, workstationStoreIssue,
  inspectNativeProcessResources, parseNativeProcessResources,
} = await import('../src/services/nativeWorkstation.ts');

const operationId = '1'.repeat(32);
const installed = { initialized: true, currentSequence: 4, previousSequence: 3, highWater: 5 };
const offer = { target: 'linux-x64', sourceSha: 'a'.repeat(40), moduleSha256: 'b'.repeat(64),
  releaseSequence: 6, manifestSha256: 'c'.repeat(64), archiveSha256: 'd'.repeat(64), bytes: 4096, expiresAt: 1796990400 };
function platform(ua: string, native: boolean) {
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const priorNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: native ? { __TAURI_INTERNALS__: {} } : {}, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true });
  return () => {
    if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (priorNavigator) Object.defineProperty(globalThis, 'navigator', priorNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  };
}

test('signed-store IPC is unavailable on web and mobile', async () => {
  calls.length = 0;
  for (const [ua, native] of [['Desktop browser', false], ['Android', true], ['iPhone', true]] as const) {
    const restore = platform(ua, native);
    try {
      await assert.rejects(inspectWorkstationPackageStore(), /unavailable/);
      await assert.rejects(initializeWorkstationPackageStore('hu'), /unavailable/);
      await assert.rejects(installWorkstationPackage(installed, 'hu'), /unavailable/);
      await assert.rejects(installWorkstationArchive(installed, 'hu'), /unavailable/);
      await assert.rejects(rollbackWorkstationPackage(installed, 'hu'), /unavailable/);
      await assert.rejects(checkWorkstationCatalog(installed), /unavailable/);
      await assert.rejects(installOnlineWorkstationPackage(installed, offer, 'hu', operationId), /unavailable/);
      await assert.rejects(getWorkstationDownloadProgress(operationId), /unavailable/);
      await assert.rejects(cancelWorkstationDownload(operationId), /unavailable/);
    } finally { restore(); }
  }
  assert.equal(calls.length, 0);
});

test('native management submits only fixed commands and confirmed sequence constraints', async () => {
  calls.length = 0;
  const restore = platform('Desktop Studio', true);
  try {
    result = installed;
    assert.deepEqual(await inspectWorkstationPackageStore(), installed);
    result = null;
    assert.equal(await initializeWorkstationPackageStore('hu'), null);
    assert.equal(await installWorkstationPackage(installed, 'hu'), null);
    assert.equal(await installWorkstationArchive(installed, 'hu'), null);
    assert.equal(await rollbackWorkstationPackage(installed, 'hu'), null);
    result = offer;
    assert.deepEqual(await checkWorkstationCatalog(installed), offer);
    result = null;
    assert.equal(await installOnlineWorkstationPackage(installed, offer, 'hu', operationId), null);
    assert.equal(await getWorkstationDownloadProgress(operationId), null);
    result = true;
    assert.equal(await cancelWorkstationDownload(operationId), true);
    await assert.rejects(cancelWorkstationDownload('not-id'), /identifier/);
    await assert.rejects(getWorkstationDownloadProgress('not-id'), /identifier/);
    await assert.rejects(installOnlineWorkstationPackage(installed, offer, 'hu', 'not-id'), /identifier/);
    assert.match(newWorkstationDownloadId(), /^[a-f0-9]{32}$/);
    await assert.rejects(installOnlineWorkstationPackage(installed, { ...offer, releaseSequence: 5 }, 'hu', operationId), /catalog/);
    await assert.rejects(installOnlineWorkstationPackage(installed, { ...offer, archiveSha256: 'bad' }, 'hu', operationId), /catalog/);
    await assert.rejects(installWorkstationPackage({ ...installed, initialized: false }, 'hu'), /Initialize/);
    await assert.rejects(installWorkstationArchive({ ...installed, initialized: false }, 'hu'), /Initialize/);
    await assert.rejects(rollbackWorkstationPackage({ ...installed, previousSequence: null }, 'hu'), /previous/);
    assert.deepEqual(calls, [
      { command: 'native_workstation_package_status', args: undefined },
      { command: 'initialize_native_workstation_store', args: { language: 'hu' } },
      { command: 'install_native_workstation_package', args: {
        expectedHighWater: 5, expectedCurrent: 4, language: 'hu',
      } },
      { command: 'install_native_workstation_archive', args: {
        expectedHighWater: 5, expectedCurrent: 4, language: 'hu',
      } },
      { command: 'rollback_native_workstation_package', args: {
        expectedCurrent: 4, expectedPrevious: 3, expectedHighWater: 5, language: 'hu',
      } },
      { command: 'check_native_workstation_catalog', args: { expectedHighWater: 5, expectedCurrent: 4 } },
      { command: 'install_native_workstation_online', args: {
        expectedHighWater: 5, expectedCurrent: 4, expectedSequence: 6, expectedArchiveSha256: offer.archiveSha256, language: 'hu', operationId,
      } },
      { command: 'native_workstation_download_progress', args: { operationId } },
      { command: 'cancel_native_workstation_download', args: { operationId } },
    ]);
  } finally { restore(); }
});


test('a verified absent store can install its first package without empty initialization', async () => {
  calls.length = 0;
  const restore = platform('Desktop Studio', true);
  try {
    const empty = { initialized: false, currentSequence: null, previousSequence: null, highWater: 0 };
    result = null;
    await installWorkstationPackage(empty, 'hu');
    await installWorkstationArchive(empty, 'hu');
    await checkWorkstationCatalog(empty);
    await installOnlineWorkstationPackage(empty, offer, 'hu', operationId);
    assert.deepEqual(calls, [
      { command: 'install_native_workstation_package', args: { expectedHighWater: 0, expectedCurrent: null, language: 'hu' } },
      { command: 'install_native_workstation_archive', args: { expectedHighWater: 0, expectedCurrent: null, language: 'hu' } },
      { command: 'check_native_workstation_catalog', args: { expectedHighWater: 0, expectedCurrent: null } },
      { command: 'install_native_workstation_online', args: {
        expectedHighWater: 0, expectedCurrent: null, expectedSequence: 6,
        expectedArchiveSha256: offer.archiveSha256, language: 'hu', operationId,
      } },
    ]);
  } finally { restore(); }
});


test('store diagnostic mapping exposes only fixed categories, never raw native errors', () => {
  assert.equal(workstationStoreIssue('WORKSTATION_STORE_LOCKED'), 'locked');
  assert.equal(workstationStoreIssue('WORKSTATION_STORE_PARENT_LOCKED'), 'parent-locked');
  assert.equal(workstationStoreIssue('WORKSTATION_STORE_INVALID'), 'invalid');
  assert.equal(workstationStoreIssue('WORKSTATION_STORE_INTEGRITY_FAILED'), 'integrity-failed');
  for (const error of [null, new Error('private path'), '/private/path', { code: 'WORKSTATION_STORE_LOCKED' }]) {
    assert.equal(workstationStoreIssue(error), 'invalid-or-locked');
  }
});


test('resource report parser keeps only fixed numeric measurements and validates profile consistency', async () => {
  const { parseWorkstationResources } = await import('../src/services/workstationCapabilities.ts');
  const snapshot = { protocol: 'omi-workstation-resources/1', profile: 'balanced', reserveMiB: 256,
    availableMiB: 1024, logicalParallelism: 4, nodeRssMiB: 150, busy: false,
    lastAttempt: { kind: 'document', elapsedMs: 2000, nodeCpuMs: 750, nodeRssMiB: 190 } };
  assert.deepEqual(parseWorkstationResources({ ...snapshot, privatePath: '/private/file',
    lastAttempt: { ...snapshot.lastAttempt, title: 'private' } }), snapshot);
  for (const bad of [{ reserveMiB: 128 }, { availableMiB: -1 }, { logicalParallelism: 0 },
    { nodeRssMiB: Infinity }, { busy: 'false' }, { profile: 'invalid' },
    { lastAttempt: { ...snapshot.lastAttempt, elapsedMs: -1 } },
    { lastAttempt: { ...snapshot.lastAttempt, kind: 'unknown' } }]) {
    assert.throws(() => parseWorkstationResources({ ...snapshot, ...bad }), /Invalid workstation/);
  }
  assert.equal(parseWorkstationResources({ ...snapshot, lastAttempt: null }).lastAttempt, null);
  const adaptive = { ...snapshot, cpuBusyPercent: 90, priority: 'lowered' };
  assert.deepEqual(parseWorkstationResources(adaptive), adaptive);
  for (const bad of [{ cpuBusyPercent: 49 }, { cpuBusyPercent: 101 }, { cpuBusyPercent: 90.5 },
    { priority: 'high' }, { priority: null }]) {
    assert.throws(() => parseWorkstationResources({ ...adaptive, ...bad }), /Invalid workstation scheduling/);
  }
});


test('native process resource IPC is desktop-only and accepts no process selector', async () => {
  calls.length = 0;
  for (const [ua, native] of [['Desktop browser', false], ['Android', true], ['iPhone', true]] as const) {
    const restore = platform(ua, native);
    try { await assert.rejects(inspectNativeProcessResources(), /unavailable/); }
    finally { restore(); }
  }
  assert.equal(calls.length, 0);
  const restore = platform('Desktop Studio', true);
  try {
    const report = { protocol: 'omi-workstation-process-resources/1', scope: 'unix-tree-snapshot',
      activeProcesses: 3, cpuMs: 1200, memoryMiB: 256 };
    result = { ...report, pid: 12345, path: '/private/path' };
    assert.deepEqual(await inspectNativeProcessResources(), report);
    result = null;
    assert.equal(await inspectNativeProcessResources(), null);
    assert.deepEqual(calls, [
      { command: 'native_workstation_process_resources', args: undefined },
      { command: 'native_workstation_process_resources', args: undefined },
    ]);
    assert.deepEqual(parseNativeProcessResources({ ...report, scope: 'windows-job-lifetime' }),
      { ...report, scope: 'windows-job-lifetime' });
    for (const bad of [{ scope: 'unknown' }, { activeProcesses: 0 }, { cpuMs: -1 },
      { memoryMiB: Infinity }, { memoryMiB: 1.5 }, { protocol: 'unknown' }]) {
      assert.throws(() => parseNativeProcessResources({ ...report, ...bad }), /Invalid native process/);
    }
  } finally { restore(); }
});
