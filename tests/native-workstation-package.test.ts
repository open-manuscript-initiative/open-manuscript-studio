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
} = await import('../src/services/nativeWorkstation.ts');

const installed = { initialized: true, currentSequence: 4, previousSequence: 3, highWater: 5 };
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
    ]);
  } finally { restore(); }
});
