import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('a failed asset write never publishes new bytes or hides the previous commit', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  const results = await page.evaluate(async () => {
    const { putAssetPayload, getAssetPayload, hasAssetPayload, clearMemoryAssetCache } =
      await import('/src/services/assetRepository.ts');
    const original = IDBObjectStore.prototype.put;
    const id = 'asset-write-test';
    const attempts = [];
    for (const failure of ['quota', 'late-abort']) {
      for (const replace of [false, true]) {
        const key = failure + '-' + replace;
        if (replace) await putAssetPayload(id, key, new Uint8Array([1]));
        let requestSucceeded = false;
        IDBObjectStore.prototype.put = function (value, name) {
          if (this.name !== 'payloads') return original.call(this, value, name);
          if (failure === 'quota') throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
          const request = original.call(this, value, name);
          request.addEventListener('success', () => {
            requestSucceeded = true;
            this.transaction.abort();
          }, { once: true });
          return request;
        };
        let rejected = false;
        try {
          await putAssetPayload(id, key, new Uint8Array([2]));
        } catch { rejected = true; }
        finally { IDBObjectStore.prototype.put = original; }
        const read = async () => ({
          firstByte: (await getAssetPayload(id, key))?.[0] ?? null,
          stored: await hasAssetPayload(id, key),
        });
        const cached = await read();
        clearMemoryAssetCache();
        attempts.push({ failure, replace, rejected, requestSucceeded, cached, reloaded: await read() });
      }
    }
    return attempts;
  });
  for (const result of results) {
    const expected = { stored: result.replace, firstByte: result.replace ? 1 : null };
    expect.soft(result.requestSucceeded, result.failure).toBe(result.failure === 'late-abort');
    expect.soft(result.rejected, result.failure).toBe(true);
    expect.soft(result.cached, result.failure).toEqual(expected);
    expect.soft(result.reloaded, result.failure).toEqual(expected);
  }
});

test('the Document panel repairs a retained attachment and distinguishes memory-only data', async ({ page }) => {
  await installMockStudioApi(page);
  await page.route('**/api/cloud/connections', route => route.fulfill({ json: { connections: [] } }));
  await page.route('**/api/cloud/oauth/providers', route => route.fulfill({ json: { providers: [] } }));
  await page.route('**/api/manuscripts/*/backups', route => route.fulfill({ json: { backups: [] } }));
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const original = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { stageAssetAttachments } = await import('/src/app/assetActions.ts');
    const { createAssetMetadata } = await import('/src/model/assets.ts');
    const { putAssetPayload, deleteAssetPayload } = await import('/src/services/assetRepository.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const bytes = new TextEncoder().encode('Archived source data');
    const asset = await createAssetMetadata(bytes, {
      id: 'retained', mediaType: 'text/plain', role: 'source-data', fileName: 'archive.txt',
    });
    const storage = await putAssetPayload(useStudioStore.getState().manuscript.id, asset.id, bytes);
    useStudioStore.getState().setTitle('Preserved source data');
    stageAssetAttachments([asset]);
    useStudioStore.getState().checkpoint('manual');
    const manuscript = useStudioStore.getState().manuscript;
    const backup = await buildOmiContainer(manuscript);
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const inspected = await inspectOmiContainer(backup.bytes);
    if (!inspected.validForImport) throw new Error(JSON.stringify(inspected.diagnostics));
    await deleteAssetPayload(manuscript.id, asset.id);
    return { storage, backup: Array.from(backup.bytes), state: JSON.stringify(manuscript) };
  });
  expect(original.storage).toBe('stored');
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  await menu.getByRole('button', { name: 'Document', exact: true }).click();
  await menu.locator('[data-document-cloud-backup] button[aria-expanded="false"]').click();
  const panel = menu.locator('[data-manuscript-asset-recovery]');
  await panel.getByRole('button', { name: 'Inspect manuscript media' }).click();
  await expect(panel.getByRole('alert')).toContainText('archive.txt');
  await panel.locator('input[type="file"]').setInputFiles({
    name: 'backup.omi', mimeType: 'application/zip', buffer: Buffer.from(original.backup),
  });
  await expect(menu.locator('[data-document-cloud-backup] [role="status"]')).toContainText('Verified files restored: 1');
  await expect(panel.getByRole('alert')).toHaveCount(0);
  const reopened = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { clearMemoryAssetCache } = await import('/src/services/assetRepository.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    clearMemoryAssetCache();
    const manuscript = useStudioStore.getState().manuscript;
    const saved = await buildOmiContainer(manuscript);
    const verified = await inspectOmiContainer(saved.bytes);
    return { valid: saved.validForExport && verified.validForImport, state: JSON.stringify(manuscript) };
  });
  expect(reopened).toEqual({ valid: true, state: original.state });
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { putAssetPayload, deleteAssetPayload } = await import('/src/services/assetRepository.ts');
    const id = useStudioStore.getState().manuscript.id;
    await deleteAssetPayload(id, 'retained');
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
    await putAssetPayload(id, 'retained', new TextEncoder().encode('Archived source data'));
  });
  await panel.getByRole('button', { name: 'Inspect manuscript media' }).click();
  await expect(panel.getByRole('alert')).toContainText('only in memory');
  await expect(panel.getByRole('alert')).toContainText('archive.txt');
});

test('asset storage snapshots its input, keeps failed deletes and isolates late account writes', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  const result = await page.evaluate(async () => {
    const { putAssetPayload, getAssetPayload, deleteAssetPayload, setAssetDatabase, clearMemoryAssetCache } =
      await import('/src/services/assetRepository.ts');
    const original = IDBObjectStore.prototype.delete;
    const bytes = new Uint8Array([5, 6]);
    const pending = putAssetPayload('study', 'figure', bytes);
    bytes.fill(9);
    await pending;
    const cached = await getAssetPayload('study', 'figure');
    cached?.fill(8);
    clearMemoryAssetCache();
    const stored = await getAssetPayload('study', 'figure');
    IDBObjectStore.prototype.delete = function (key) {
      const request = original.call(this, key);
      if (this.name === 'payloads') request.addEventListener('success', () => this.transaction.abort());
      return request;
    };
    let failed = false;
    try { await deleteAssetPayload('study', 'figure'); }
    catch { failed = true; }
    finally { IDBObjectStore.prototype.delete = original; }
    const afterDelete = await getAssetPayload('study', 'figure');
    const late = putAssetPayload('study', 'figure', new Uint8Array([7]));
    setAssetDatabase('second-synthetic-account');
    const rejected = await late.then(() => false, () => true);
    const hidden = await getAssetPayload('study', 'figure') === undefined;
    return { stored: Array.from(stored ?? []), failed, afterDelete: Array.from(afterDelete ?? []), rejected, hidden };
  });
  expect(result).toEqual({ stored: [5, 6], failed: true, afterDelete: [5, 6], rejected: true, hidden: true });
});


test('verified recovery cannot overwrite newer committed IndexedDB bytes', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  const outcome = await page.evaluate(async () => {
    const { putAssetPayload, getAssetPayload, restoreAssetPayloadIfUnchanged, clearMemoryAssetCache } =
      await import('/src/services/assetRepository.ts');
    const id = 'restore-race-test', key = 'attachment';
    const old = Uint8Array.of(1), recovered = Uint8Array.of(2), newer = Uint8Array.of(3);
    await putAssetPayload(id, key, newer);
    const missing = await restoreAssetPayloadIfUnchanged(id, key, undefined, recovered);
    const changed = await restoreAssetPayloadIfUnchanged(id, key, old, recovered);
    clearMemoryAssetCache();
    const retained = (await getAssetPayload(id, key))?.[0];
    const replaced = await restoreAssetPayloadIfUnchanged(id, key, newer, recovered);
    clearMemoryAssetCache();
    return { missing, changed, retained, replaced, final: (await getAssetPayload(id, key))?.[0] };
  });
  expect(outcome).toEqual({ missing: false, changed: false, retained: 3, replaced: true, final: 2 });
});
