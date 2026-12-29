import { expect, test } from '@playwright/test';

import { mockSessionStorage, installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const RECOVERY_SENTINEL = 'Crash-recovery browser sentinel 1.0';

test('an unclosed edited manuscript is restored after a browser reload', async ({ page }) => {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();

  const editor = page.locator('.omi-tiptap-editor[contenteditable="true"]').first();
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type(RECOVERY_SENTINEL);
  await expect(editor).toContainText(RECOVERY_SENTINEL);

  // A debounced write can still be queued on a busy runner. Observe the
  // committed autosave without forcing a flush or relying on pagehide.
  await expect.poll(() => page.evaluate(async ({ sentinel, dbName }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open(dbName, 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction('session', 'readonly');
        const read = tx.objectStore('session').get('last-session');
        tx.oncomplete = () => resolve(JSON.stringify(read.result?.manuscript?.sections ?? []).includes(sentinel));
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }, { sentinel: RECOVERY_SENTINEL, dbName: mockSessionStorage(page).database })).toBe(true);
  await page.reload();

  const restoredEditor = page.locator('.omi-tiptap-editor[contenteditable="true"]').first();
  await expect(restoredEditor).toBeVisible();
  await expect(restoredEditor).toContainText(RECOVERY_SENTINEL);
  expect(api.unhandledRequests).toEqual([]);
});
