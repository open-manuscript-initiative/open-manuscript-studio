// OMI-SPEC-360 · Linked projects in the genealogy and relationship network views.
import { createHash } from 'node:crypto';
import { readFile as readDownload } from 'node:fs/promises';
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

async function startWorkspace(page: Page, reopen = false) {
  await installMockStudioApi(page, { authenticated: reopen });
  await page.route('**/api/v1/modules/**', route => route.fulfill({
    json: { workspaceId: 'default', revision: 1,
      enabledModuleIds: ['org.omi.genealogy', 'org.omi.relationship-networks'],
      activeModuleIds: ['org.omi.genealogy', 'org.omi.relationship-networks'] },
  }));
  if (reopen) {
    await page.goto('/');
    return;
  }
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
}

async function createLinkedFile(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await startWorkspace(page);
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
  return { tree, button, name, errors };
}

async function startComparison(page: Page) {
  const { tree, button, name, errors } = await createLinkedFile(page);
  await name.fill('Anna Smith');
  await tree.getByLabel('Birth date', { exact: true }).fill('1650');
  await button('Save').click();
  await changeFile(page, 'Anna Schmidt');
  const review = tree.locator('.graph-review');
  await expect(review).toBeVisible();
  return { tree, button, name, review, errors };
}

test('graph review survives reload, rejects stale choices and synchronizes a single undoable merge', async ({ page }) => {
  const { tree, button, name, review, errors } = await startComparison(page);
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
  // The checkpoint carries one decision and a redoable reset. It is not
  // a project upload and must not write through the linked file handle.
  const download = page.waitForEvent('download');
  await button('Save decisions').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('OMI-dontesek.json');
  const bytes = await readDownload(await file.path());
  expect(bytes.toString()).not.toMatch(/Anna|Patak|1650|family.json/);
  const load = (buffer: Buffer) => review.locator('.graph-checkpoint input').setInputFiles({
    name: 'decisions.json', mimeType: 'application/json', buffer,
  });
  await page.reload();
  await openTree(page);
  await expect(apply).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 900 });
  const chooser = page.waitForEvent('filechooser');
  await button('Load decisions').click();
  await (await chooser).setFiles({ name: 'decisions.json', mimeType: 'application/json', buffer: bytes });
  const summary = review.getByRole('dialog');
  await expect(summary).toContainText('Reviewed · 1 / 1');
  await expect(summary).toContainText('Redo decision · 1');
  expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await button('Compare decisions').click();
  await button('Select only unanswered').click();
  await expect(summary.getByRole('checkbox')).toBeChecked();
  expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await summary.getByRole('button', { name: 'Cancel' }).click();
  await expect(apply).toBeDisabled();
  // Choosing a different answer requires explicit, per-conflict selection.
  await button('Cloud version').click();
  const otherDownload = page.waitForEvent('download');
  await button('Save decisions').click();
  const other = await readDownload(await (await otherDownload).path());
  await button('Undo decision').click();
  const group = (...files: Buffer[]) => review.locator('.graph-checkpoint input[type=file]').setInputFiles(
    files.map(buffer => ({ name: 'same.json', mimeType: 'application/json', buffer })));
  await group(bytes, Buffer.from('{}'));
  await expect(review.getByRole('alert')).toBeVisible();
  await expect(button('Redo decision')).toBeEnabled();
  await group(bytes, other, other);
  await expect(summary).toContainText('Review individually · 1');
  await expect(button('Select unanimous answers')).toBeDisabled();
  await expect(button('Resume review')).toHaveCount(0);
  await expect(button('Take selected')).toBeDisabled();
  const first = summary.getByRole('button', { name: /From file 1 · This device · Anna Smith/ });
  await first.click();
  await summary.getByRole('button', { name: /From file 2, 3 · Cloud version/ }).click();
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  expect(await summary.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await summary.getByRole('button', { name: 'Cancel' }).click();
  await expect(button('Redo decision')).toBeEnabled();
  await group(bytes, bytes);
  await button('Select unanimous answers').click();
  await expect(summary).toContainText('Valid graph');
  await button('Take selected').click();
  await expect(button('✓ This device')).toBeVisible();
  await expect(button('Redo decision')).toBeDisabled();
  await button('Undo decision').click();
  await button('Cloud version').click();
  await load(bytes);
  await button('Compare decisions').click();
  await expect(summary.getByText(/Different · 1/)).toBeVisible();
  await expect(summary.getByText(/From file · This device · Anna Smith/)).toBeVisible();
  await expect(button('Select only unanswered')).toBeDisabled();
  await expect(button('Take selected')).toBeDisabled();
  await summary.getByRole('checkbox').check();
  await button('Take selected').click();
  await expect(button('✓ This device')).toBeVisible();
  await expect(button('Redo decision')).toBeDisabled();
  await button('Undo decision').click();
  await expect(button('✓ Cloud version')).toBeVisible();
  expect((await readFile(page)).label).toBe('Anna Schmidt');
  await page.setViewportSize({ width: 1440, height: 900 });
  await load(bytes);
  await button('Resume review').click();
  await expect(apply).toBeEnabled();
  expect((await readFile(page)).label).toBe('Anna Schmidt');
  await button('Redo decision').click();
  await expect(apply).toBeDisabled();
  await button('Undo decision').click();
  const broken = JSON.parse(bytes.toString());
  broken.actions[0][1] = 'remote';
  await load(Buffer.from(JSON.stringify(broken)));
  await expect(review.getByRole('alert')).toContainText('checksum');
  await expect(apply).toBeEnabled();
  // An unrelated revision may offer the same answer, but cannot apply it
  // automatically or grant another panel access to this panel's decisions.
  const refresh = async (confirm = true) => {
    page.once('dialog', dialog => confirm ? dialog.accept() : dialog.dismiss());
    await button('Refresh comparison').click();
  };
  await refresh();
  await expect(review).toContainText('The linked file is unchanged');
  await expect(apply).toBeEnabled();
  await changeFile(page, 'Anna Schmidt');
  await refresh(false);
  await expect(apply).toBeEnabled();
  await refresh();
  await expect(review).toContainText('Previous answers available · 1');
  await expect(apply).toBeDisabled();
  await load(bytes);
  await expect(review.getByRole('alert')).toContainText('different comparison');
  await button('Review previous answers').click();
  await expect(summary).toContainText('Previous answer · This device · Anna Smith');
  await expect(button('Take selected')).toBeDisabled();
  await button('Select only unanswered').click();
  await button('Take selected').click();
  await expect(apply).toBeEnabled();
  await button('Undo decision').click();
  await expect(apply).toBeDisabled();
  await button('Redo decision').click();
  await expect(apply).toBeEnabled();
  const freshDownload = page.waitForEvent('download');
  await button('Save decisions').click();
  const freshBytes = await readDownload(await (await freshDownload).path());
  expect(JSON.parse(freshBytes.toString()).reviewId).not.toEqual(JSON.parse(bytes.toString()).reviewId);
  expect((await readFile(page)).label).toBe('Anna Schmidt');
  // Restore in the second view and recheck the remote again on confirmation.
  const sibling = page.getByRole('region', { name: 'Relationship network', exact: true });
  const network = sibling.locator('.graph-review');
  await expect(network.getByRole('button', { name: 'Review previous answers' })).toHaveCount(0);
  await network.locator('.graph-checkpoint input').setInputFiles({
    name: 'decisions.json', mimeType: 'application/json', buffer: freshBytes,
  });
  await expect(network.getByRole('dialog')).toBeVisible();
  await network.getByRole('button', { name: 'Compare decisions' }).click();
  await network.getByRole('button', { name: 'Select only unanswered' }).click();
  await changeFile(page, 'Anna Schmitt');
  await network.getByRole('button', { name: 'Take selected' }).click();
  await expect(network.getByRole('alert')).toContainText('changed again');
  await expect(network.locator('.graph-review-apply')).toBeDisabled();
  await apply.click();
  await expect(review).toContainText('Anna Schmitt');
  await expect(review).toContainText('Previous answers available · 0');
  await expect(button('Review previous answers')).toHaveCount(0);
  await expect(apply).toBeDisabled();
  expect((await readFile(page)).label).toBe('Anna Schmitt');
  await load(bytes);
  await expect(review.getByRole('alert')).toContainText('different comparison');
  await button('This device').click();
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
  await verifyReceipt(page, tree);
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

test('recover earlier decisions after a restart without replacing current work or the linked file', async ({ page }) => {
  const { button, review, errors } = await startComparison(page);
  async function save(label: string) {
    const event = page.waitForEvent('download');
    await button(label).click();
    return readDownload(await (await event).path());
  }
  await button('This device').click();
  const left = await save('Save decisions');
  await button('Cloud version').click();
  const right = await save('Save decisions');
  await changeFile(page, 'Anna Schmidt');
  // Save the comparison's original copy even though storage has changed.
  page.once('dialog', dialog => dialog.accept());
  const copy = await save('Save remote copy');
  expect(JSON.parse(copy.toString()).resources[0].inline.nodes[0].label).toBe('Anna Schmidt');
  await page.reload();
  await openTree(page);
  await page.setViewportSize({ width: 390, height: 900 });
  const modal = review.getByRole('dialog');
  const apply = button('Apply and sync merge');
  await expect(button('Review previous answers')).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await button('Cloud version').click();
  await button('Undo decision').click();
  const file = (buffer: Buffer) => ({ name: 'same.json', mimeType: 'application/json', buffer });
  async function recover(...answers: Buffer[]) {
    await button('Recover earlier decisions').click();
    await modal.getByLabel(/Earlier cloud copy/).setInputFiles(file(copy));
    await modal.getByLabel(/Earlier decision files/).setInputFiles(answers.map(file));
    expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await button('Check files').click();
  }
  await recover(left, Buffer.from('{}'));
  await expect(review.getByRole('alert')).toBeVisible();
  await expect(button('Redo decision')).toBeEnabled();
  await recover(left, right);
  await expect(modal).toContainText('Previous answers available · 1');
  await expect(button('Select unanimous answers')).toBeDisabled();
  await expect(button('Resume review')).toHaveCount(0);
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await expect(button('Redo decision')).toBeEnabled();
  await recover(left);
  await expect(button('Take selected')).toBeDisabled();
  await button('Select only unanswered').click();
  await button('Take selected').click();
  await expect(button('✓ This device')).toBeVisible();
  await expect(button('Redo decision')).toBeDisabled();
  const saved = await save('Save decisions');
  expect(JSON.parse(saved.toString()).reviewId).not.toEqual(JSON.parse(left.toString()).reviewId);
  expect(saved.toString()).not.toMatch(/Anna|Patak|same.json/);
  await button('Undo decision').click();
  await expect(apply).toBeDisabled();
  await recover(left);
  await button('Select only unanswered').click();
  await changeFile(page, 'Anna Schmitt');
  await button('Take selected').click();
  await expect(review.getByRole('alert')).toContainText('changed again');
  await expect(button('Redo decision')).toBeEnabled();
  expect((await readFile(page)).label).toBe('Anna Schmitt');
  expect(errors).toEqual([]);
});

test('autosave survives abrupt close, isolates panels and verifies the linked copy again', async ({ page, context }) => {
  const first = await startComparison(page);
  await first.button('This device').click();
  await first.button('Reset decisions').click();
  await expect(first.review.locator('.graph-autosave')).toContainText('Decisions saved');
  // Record the first paint after undo, before a new transaction can finish.
  await first.review.evaluate(node => {
    const observer = new MutationObserver(() => {
      if (!node.querySelector('.graph-review-values button[aria-pressed=true]')) return;
      node.setAttribute('data-first-save-state', node.querySelector('.graph-autosave')?.textContent ?? '');
      observer.disconnect();
    });
    observer.observe(node, { subtree: true, childList: true, attributes: true });
  });
  await first.button('Undo decision').click();
  await expect(first.review).toHaveAttribute('data-first-save-state', /Saving decisions locally/);
  await expect(first.review.locator('.graph-autosave')).toContainText('Decisions saved');
  await page.close({ runBeforeUnload: false });

  const reopened = await context.newPage();
  await startWorkspace(reopened, true);
  const tree = await openTree(reopened);
  const review = tree.locator('.graph-review');
  const button = (name: string) => review.getByRole('button', { name, exact: true });
  const network = reopened.getByRole('region', { name: 'Relationship network', exact: true });
  await expect(network.locator('.graph-autosave')).toContainText('Decisions autosave');
  await expect(button('Apply and sync merge')).toBeDisabled();
  await button('Review autosave').click();
  const dialog = review.getByRole('dialog');
  await expect(dialog).toContainText('Reviewed · 1 / 1');
  await expect(dialog).toContainText('Redo decision · 1');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await button('Cloud version').click();
  await expect(review.locator('.graph-autosave')).toContainText('paused');
  await button('Review autosave').click();
  await button('Resume review').click();
  await expect(button('✓ This device')).toBeVisible();
  await button('Redo decision').click();
  await expect(button('Apply and sync merge')).toBeDisabled();
  await expect(review.locator('.graph-autosave')).toContainText('Decisions saved');
  expect((await readFile(reopened)).label).toBe('Anna Schmidt');
  await reopened.reload();
  await openTree(reopened);
  await button('Review autosave').click();
  await expect(dialog).toContainText('Reviewed · 0 / 1');
  await changeFile(reopened, 'Changed after preview');
  await button('Resume review').click();
  await expect(review.getByRole('alert')).toContainText('changed again');
  await expect(button('Undo decision')).toBeDisabled();
});

test('citation mode autosaves stay separate, deletion leaves current choices intact', async ({ page }) => {
  const { button, review } = await startComparison(page);
  const lines = review.getByRole('checkbox', { name: /each source line/ });
  await lines.check();
  await button('This device').click();
  await expect(review.locator('.graph-autosave')).toContainText('Decisions saved');
  await page.reload();
  await openTree(page);
  await expect(review.locator('.graph-autosave')).toContainText('other source line setting');
  await expect(button('Review autosave')).toHaveCount(0);
  await lines.check();
  await button('Review autosave').click();
  await button('Resume review').click();
  await expect(button('✓ This device')).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await button('Delete autosave').click();
  await expect(review.locator('.graph-autosave')).toContainText('Decisions autosave');
  await expect(button('Apply and sync merge')).toBeEnabled();
  await page.reload();
  await openTree(page);
  await lines.check();
  await expect(review.locator('.graph-autosave')).toContainText('Decisions autosave');
  await expect(button('Review autosave')).toHaveCount(0);
});

test('blocked decision database leaves manual files and history available', async ({ page }) => {
  await page.addInitScript(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      if (name === 'omi-graph-decision-autosaves') throw new DOMException('blocked', 'SecurityError');
      return open(name, version);
    };
  });
  const { button, review, errors } = await startComparison(page);
  await expect(review.locator('.graph-autosave')).toContainText('Local autosave unavailable');
  await button('This device').click();
  const download = page.waitForEvent('download');
  await button('Save decisions').click();
  expect((await download).suggestedFilename()).toBe('OMI-dontesek.json');
  await button('Undo decision').click();
  await expect(button('Redo decision')).toBeEnabled();
  expect(errors).toEqual([]);
});

async function verifyReceipt(page: Page, tree: ReturnType<Page['locator']>) {
  const details = tree.locator('.graph-receipt');
  await expect(details).toBeVisible();
  if (!await details.locator('code').isVisible()) await details.locator('summary').click();
  const bytes = Buffer.from(await page.evaluate(async () => {
    const file = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    return Array.from(new Uint8Array(await (await file.getFile()).arrayBuffer()));
  }));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  await expect(details.locator('code')).toHaveText(sha256);
  const event = page.waitForEvent('download');
  await details.getByRole('button', { name: 'Save write receipt' }).click();
  const file = await event;
  expect(file.suggestedFilename()).toBe('OMI-project-receipt.json');
  expect(JSON.parse((await readDownload(await file.path())).toString())).toEqual({
    profile: 'urn:omi:profile:linked-project-readback:0.1.0',
    placement: 'selected-file', sizeBytes: bytes.length, sha256,
  });
  return sha256;
}

test('write receipts track the linked bytes across reload and never certify read-only imports', async ({ page }) => {
  const { tree, button, name, errors } = await createLinkedFile(page);
  const original = await verifyReceipt(page, tree);
  await name.fill('Őrség — Árvíz');
  await button('Save').click();
  const next = await verifyReceipt(page, tree);
  expect(next).not.toEqual(original);
  await page.reload();
  await openTree(page);
  await page.setViewportSize({ width: 390, height: 900 });
  expect(await verifyReceipt(page, tree)).toEqual(next);
  const details = tree.locator('.graph-receipt');
  expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.evaluate(async () => {
    const file = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    const text = await (await file.getFile()).text();
    const writer = await file.createWritable();
    await writer.write(text.replace(/\n$/, ' '));
    await writer.close();
  });
  await expect(details).toHaveCount(0);
  await expect(tree.getByText(/Project file synchronized/)).toBeVisible();
  await page.reload();
  await openTree(page);
  await expect(tree.getByText(/Project file synchronized/)).toBeVisible();
  await expect(details).toHaveCount(0);
  await button('Disconnect cloud file').click();
  await page.evaluate(() => {
    Object.defineProperty(window, 'showOpenFilePicker', { value: async () =>
      [await (await navigator.storage.getDirectory()).getFileHandle('family.json')] });
  });
  await button('Connect existing cloud project').click();
  await expect(tree.getByText(/Project file synchronized/)).toBeVisible();
  await expect(details).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('ambiguous linked file stops automatic writes and can be disconnected without losing local edits', async ({ page }) => {
  const { tree, button, name } = await createLinkedFile(page);
  const external = await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    const text = await (await handle.getFile()).text();
    const ambiguous = '{"opaque":{"a":1,"a":2},' + text.slice(1);
    const writer = await handle.createWritable();
    await writer.write(ambiguous);
    await writer.close();
    return ambiguous;
  });
  await name.fill('Anna local edit');
  await button('Save').click();
  await expect(tree.getByText(/not a supported, unambiguous canonical OMI research project/)).toBeVisible();
  await expect(tree.locator('.graph-receipt')).toHaveCount(0);
  await expect(name).toHaveValue('Anna local edit');
  await button('Disconnect cloud file').click();
  await expect(tree.getByText('Saved on this device', { exact: true })).toBeVisible();
  await expect(button('Disconnect cloud file')).toHaveCount(0);
  await expect(name).toHaveValue('Anna local edit');
  expect(await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    return (await handle.getFile()).text();
  })).toEqual(external);
});

test('same JSON with a changed final byte after writing cannot advance the common base', async ({ page }) => {
  const { tree, button, name } = await createLinkedFile(page);
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      const writer = await open.apply(this, args);
      const write = writer.write.bind(writer);
      writer.write = data => write(typeof data === 'string' ? data.replace(/\n$/, ' ') : data);
      return writer;
    };
  });
  await name.fill('Anna Szabó');
  await button('Save').click();
  await expect(tree.getByText(/could not be verified byte for byte/)).toBeVisible();
  await expect(tree.locator('.graph-receipt')).toHaveCount(0);
  await expect(tree.getByText(/Project file synchronized/)).toHaveCount(0);
  await expect(name).toHaveValue('Anna Szabó');
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open('omi-research-project-sync');
      request.onsuccess = () => resolve(request.result);
    });
    const read = db.transaction('targets').objectStore('targets').getAll();
    return new Promise<string>(resolve => {
      read.onsuccess = () => { db.close(); resolve(read.result[0].base.resources[0].inline.nodes[0].label); };
    });
  });
  expect(stored).toBe('Anna');
});

test('reformatting the linked file during review blocks applying a stale merge', async ({ page }) => {
  const { tree, button, review } = await startComparison(page);
  await button('This device').click();
  const reformatted = await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    const text = (await (await handle.getFile()).text()) + '\n';
    const writer = await handle.createWritable();
    await writer.write(text);
    await writer.close();
    return text;
  });
  await button('Apply and sync merge').click();
  await expect(tree.getByText(/cloud project changed again/)).toBeVisible();
  await expect(review).toBeVisible();
  await expect(button('Apply and sync merge')).toBeDisabled();
  const actual = await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    return (await handle.getFile()).text();
  });
  expect(actual).toEqual(reformatted);
  await expect(tree.locator('.graph-receipt')).toHaveCount(0);
});

test('verify a prior receipt after restart, identify a backup and clear stale results without importing', async ({ page }) => {
  const { tree, button, name, errors } = await createLinkedFile(page);
  await tree.locator('.graph-receipt summary').click();
  const download = page.waitForEvent('download');
  await button('Save write receipt').click();
  const record = await readDownload(await (await download).path());
  const saved = Buffer.from(await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    return Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
  }));
  const file = (buffer: Buffer) => ({ name: 'copy.json', mimeType: 'application/json', buffer });
  await page.reload();
  await openTree(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(tree.getByText(/Project file synchronized/)).toBeVisible();
  const panel = tree.locator('.graph-receipt-check');
  const summary = panel.locator('summary');
  await summary.click();
  const receipt = panel.getByLabel('Write receipt (JSON)');
  const original = panel.getByLabel('Independent copy (optional)');
  const result = panel.getByRole('status');
  const verify = button('Check files');
  await expect(verify).toBeDisabled();
  await receipt.setInputFiles(file(record));
  await verify.click();
  await expect(result).toContainText('The project file matches the receipt.');
  await original.setInputFiles(file(saved));
  await expect(result).toBeEmpty();
  await verify.click();
  await expect(result).toContainText('Both files match');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await changeFile(page, 'Updated elsewhere');
  await expect(result).toBeEmpty({ timeout: 10000 });
  await verify.click();
  await expect(result).toContainText('Only the independent copy matches');
  const rescueButton = button('Download separate rescue copy');
  const rescueDownload = page.waitForEvent('download');
  await rescueButton.click();
  const rescued = await rescueDownload;
  expect(rescued.suggestedFilename()).toBe('OMI-project-rescue.json');
  expect(await readDownload(await rescued.path())).toEqual(saved);
  expect((await readFile(page)).label).toBe('Updated elsewhere');
  await expect(name).toHaveValue('Updated elsewhere');
  await expect(tree.locator('.graph-receipt')).toHaveCount(0);
  await original.setInputFiles(file(Buffer.from('{}')));
  await expect(rescueButton).toHaveCount(0);
  await verify.click();
  await expect(result).toContainText('Neither file matches');
  await expect(rescueButton).toHaveCount(0);
  const useLink = panel.getByRole('checkbox');
  await useLink.uncheck();
  await expect(result).toBeEmpty();
  await expect(verify).toBeDisabled();
  await panel.getByLabel('Project file', { exact: true }).setInputFiles(file(saved));
  await verify.click();
  await expect(result).toContainText('the independent copy differs');
  await useLink.check();
  await expect(result).toBeEmpty();
  await button('Disconnect cloud file').click();
  await expect(useLink).toHaveCount(0);
  await expect(verify).toBeDisabled();
  await receipt.setInputFiles(file(record));
  await summary.click();
  await expect(verify).toHaveCount(0);
  await summary.click();
  await expect(receipt).toHaveValue('');
  await expect(verify).toBeDisabled();
  await panel.getByLabel('Project file', { exact: true }).setInputFiles(file(saved));
  await receipt.setInputFiles(file(Buffer.from('{}')));
  await verify.click();
  await expect(result).toContainText('Invalid or unsupported');
  await receipt.setInputFiles(file(record));
  await verify.click();
  await expect(result).toContainText('The project file matches the receipt.');
  await expect(name).toHaveValue('Updated elsewhere');
  await expect(tree.locator('.graph-receipt')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('checking the linked bytes in conflict leaves uncommitted choices intact', async ({ page }) => {
  const { tree, review, button } = await startComparison(page);
  await button('This device').click();
  await tree.locator('.graph-receipt-check summary').click();
  const record = {
    profile: 'urn:omi:profile:linked-project-readback:0.1.0',
    placement: 'selected-file', sizeBytes: 1, sha256: '0'.repeat(64),
  };
  await tree.getByLabel('Write receipt (JSON)').setInputFiles({
    name: 'receipt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(record)),
  });
  await button('Check files').click();
  await expect(tree.getByText('The project file differs from the receipt.')).toBeVisible();
  await expect(review).toBeVisible();
  await expect(button('Undo decision')).toBeEnabled();
  await expect(button('Apply and sync merge')).toBeEnabled();
  expect((await readFile(page)).label).toBe('Anna Schmidt');
  // A prior, independently reviewed canonical copy can be downloaded without
  // applying the current merge decision or changing the selected working file.
  const backup = Buffer.from(await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('family.json');
    const data = JSON.parse(await (await handle.getFile()).text());
    data.resources[0].inline.nodes[0].label = 'Earlier backup';
    return JSON.stringify(data);
  }));
  const verified = { ...record, sizeBytes: backup.length, sha256: createHash('sha256').update(backup).digest('hex') };
  await tree.getByLabel('Write receipt (JSON)').setInputFiles({
    name: 'receipt.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(verified)),
  });
  await tree.getByLabel('Independent copy (optional)').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: backup,
  });
  await button('Check files').click();
  const download = page.waitForEvent('download');
  await button('Download separate rescue copy').click();
  expect(await readDownload(await (await download).path())).toEqual(backup);
  await expect(button('Undo decision')).toBeEnabled();
  await expect(button('Apply and sync merge')).toBeEnabled();
  expect((await readFile(page)).label).toBe('Anna Schmidt');
});
