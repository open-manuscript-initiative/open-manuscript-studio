// OMI-SPEC-360 · Linked projects in the genealogy and relationship network views.
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

// The browser's origin-private file has a real, IndexedDB-cloneable handle.
// Only the picker is substituted. No provider account or personal file is used.
async function openTree(page: Page) {
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.locator('[data-modules-navigation="true"]').click();
  const tree = page.getByRole('region', { name: 'Family tree', exact: true });
  await expect(tree.getByText('Saved on this device', { exact: true })).toBeVisible();
  return tree;
}

async function changeFile(page: Page, label: string) {
  await page.evaluate(async name => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    const data = JSON.parse(await (await handle.getFile()).text());
    Object.assign(data.resources[0].inline.nodes[0], { label: name, birthPlace: 'Patak' });
    data.updatedAt = new Date().toISOString();
    const writer = await handle.createWritable();
    await writer.write(JSON.stringify(data));
    await writer.close();
  }, label);
}

async function readFile(page: Page) {
  return page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    const data = JSON.parse(await (await handle.getFile()).text());
    return data.resources[0].inline.nodes[0];
  });
}

test('graph review survives reload, rejects stale choices and synchronizes a single undoable merge', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await installMockStudioApi(page);
  await page.route('**/api/v1/modules/**', route => route.fulfill({
    json: { workspaceId: 'default', revision: 1,
      enabledModuleIds: ['org.omi.genealogy', 'org.omi.relationship-networks'],
      activeModuleIds: ['org.omi.genealogy', 'org.omi.relationship-networks'] },
  }));
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const tree = await openTree(page);
  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: async () =>
      (await navigator.storage.getDirectory()).getFileHandle('family.json', { create: true }) });
  });
  const button = (name: string) => tree.getByRole('button', { name, exact: true });
  const name = tree.getByLabel('Display name', { exact: true });
  await button('Add person').click();
  await name.fill('Anna');
  await button('Save').click();
  await button('Create project in cloud storage').click();
  await expect(tree.getByText(/Project file synchronized/)).toBeVisible();
  await name.fill('Anna Smith');
  await tree.getByLabel('Birth date', { exact: true }).fill('1650');
  await button('Save').click();
  await changeFile(page, 'Anna Schmidt');
  const review = tree.locator('.graph-review');
  await expect(review).toBeVisible();
  await page.reload();
  await openTree(page);
  await expect(review).toBeVisible();
  const apply = button('Apply and sync merge');
  await expect(apply).toBeDisabled();
  await expect(review.locator('.graph-review-values pre')).toHaveText(['Anna', 'Anna Smith', 'Anna Schmidt']);
  await expect(review.locator('.graph-review-changes')).toContainText('Patak');
  await expect(review.locator('.graph-review-changes')).toContainText('1650');
  await button('This device').click();
  await expect(apply).toBeEnabled();
  await button('Undo decision').click();
  await expect(apply).toBeDisabled();
  await button('Redo decision').click();
  await button('Reset decisions').click();
  await button('Undo decision').click();
  await expect(apply).toBeEnabled();
  await changeFile(page, 'Anna Schmitt');
  await apply.click();
  await expect(review).toContainText('Anna Schmitt');
  await expect(apply).toBeDisabled();
  expect((await readFile(page)).label).toBe('Anna Schmitt');
  await button('This device').click();
  const sibling = page.getByRole('region', { name: 'Relationship network', exact: true });
  const otherName = sibling.getByLabel('Display name', { exact: true });
  await otherName.fill('Unsaved in the other panel');
  await expect(apply).toBeDisabled();
  await otherName.fill('Anna Smith');
  await expect(apply).toBeEnabled();
  await name.fill('New local draft');
  await expect(apply).toBeDisabled();
  await button('Save').click();
  await expect(apply).toBeDisabled();
  await expect(review).toContainText('New local draft');
  await page.setViewportSize({ width: 390, height: 900 });
  await button('This device').click();
  expect(await review.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await apply.click();
  await expect(tree.getByText(/Project file synchronized/)).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(await readFile(page)).toMatchObject({ label: 'New local draft', birthDate: '1650', birthPlace: 'Patak' });
  await button('Undo last change').click();
  await expect(tree.getByLabel('Birth place', { exact: true })).toHaveValue('');
  await expect.poll(async () => (await readFile(page)).birthPlace).toBe('');
  // A legacy binding only holds a digest. A divergent file must never
  // become its own ancestor, even after a restart.
  await name.fill('Another local edit');
  await button('Save').click();
  await changeFile(page, 'Another cloud edit');
  await expect(review).toBeVisible();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('omi-research-project-sync', 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('targets', 'readwrite');
      const cursor = tx.objectStore('targets').openCursor();
      cursor.onsuccess = () => {
        const item = cursor.result;
        if (!item) return;
        const entry = item.value;
        delete entry.base;
        item.update(entry);
        item.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await openTree(page);
  await expect(tree.getByText(/No verified common base/)).toBeVisible();
  await expect(apply).toHaveCount(0);
  expect((await readFile(page)).label).toBe('Another cloud edit');
  expect(errors).toEqual([]);
});
