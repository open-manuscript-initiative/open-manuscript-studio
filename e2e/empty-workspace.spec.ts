import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

for (const viewport of [{ width: 1440, height: 900 }, { width: 393, height: 851 }]) {
  test(`sign out directly from the empty workspace (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const api = await installMockStudioApi(page);
    await signInToStudio(page);
    await expect(page.locator('section.editor')).toHaveCount(0);
    const logoutRequest = page.waitForRequest((request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/auth/logout',
    );
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await logoutRequest;
    await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No document is open' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
    expect(api.unhandledRequests).toEqual([]);
  });

  test(`login without a document opens the empty workspace (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await installMockStudioApi(page);
    await signInToStudio(page);
    await expect(page.locator('section.editor')).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
    await expect(page.locator('section.editor')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => ({
      heightFits: document.documentElement.scrollHeight <= window.innerHeight,
      widthFits: document.documentElement.scrollWidth <= window.innerWidth,
    }))).toEqual({ heightFits: true, widthFits: true });

    const logoutButton = page.getByRole('button', { name: 'Sign out', exact: true });
    await expect.poll(() => logoutButton.evaluate((button) => (
      button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight
    ))).toBe(true);

    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await expect(page.locator('section.editor')).toBeVisible();
    // Explicit creation persists; even a deliberately blank document is open.
    await page.evaluate(async () => {
      const { resumeLastSessionPersistence } = await import('/src/app/lastSessionPersistence.ts');
      await resumeLastSessionPersistence();
    });
    await page.reload();
    await expect(page.locator('section.editor')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No document is open' })).toHaveCount(0);
    await page.evaluate(async () => {
      const { closeCurrentDocument } = await import('/src/app/documentLifecycle.ts');
      await closeCurrentDocument();
    });
    await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
  });
}

test('the empty workspace menu exposes only its own sign-out action', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: 'Open or import a document', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(1);
  await page.getByRole('navigation', { name: 'Menu', exact: true })
    .getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
});

test('an explicitly closed workspace still requires sign-in', async ({ page }) => {
  await installMockStudioApi(page);
  await page.addInitScript(() => localStorage.setItem('omi:document-closed', '1'));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No document is open' })).toHaveCount(0);
});

for (const width of [1440, 393]) {
  test(`the final document closes without a session recheck or logout (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await installMockStudioApi(page);
    await signInToStudio(page);
    let sessionRechecks = 0;
    let logoutRequests = 0;
    await page.route('**/api/auth/me', async (route) => {
      sessionRechecks++;
      await route.fulfill({ status: 401, json: { error: { code: 'SYNTHETIC_REAUTH_UNAVAILABLE' } } });
    });
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/auth/logout') logoutRequests++;
    });
    await page.evaluate(() => { (window as unknown as Record<string, unknown>).__closeDocumentSentinel = 'same-page'; });
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: /^New OMI study/ }).click();
      await expect(page.locator('section.editor')).toBeVisible();
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
      await menu.getByRole('button', { name: 'Document', exact: true }).click();
      await menu.locator('[data-document-close="true"]').click();
      const prompt = page.getByRole('dialog', { name: 'Save before closing?' });
      await expect(prompt.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
      await expect(prompt.getByRole('button', { name: 'Cancel' })).toBeVisible();
      await prompt.getByRole('button', { name: 'Close without saving' }).click();
      await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__closeDocumentSentinel)).toBe('same-page');
      expect(sessionRechecks).toBe(0);
      expect(logoutRequests).toBe(0);
    }
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
    expect(logoutRequests).toBe(1);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('tab close saves the requested manuscript and only closes the last tab after successful delivery', async ({ page }) => {
  test.setTimeout(120_000);
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    for (const title of ['First study', 'Second study']) createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title });
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
  });
  const tabs = page.locator('.desktop-document-tabs');
  const prompt = page.getByRole('dialog', { name: 'Save before closing?' });
  const first = tabs.getByRole('button', { name: 'Close: First study', exact: true });
  const second = tabs.getByRole('button', { name: 'Close: Second study', exact: true });
  await first.click();
  await expect(prompt).toContainText('First study');
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('Second study');
  await first.click();
  const download = page.waitForEvent('download');
  await prompt.getByRole('button', { name: 'Save', exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('first-study.omi');
  expect(await file.failure()).toBeNull();
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await page.locator('.document-close-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(tabs.getByRole('tab')).toHaveCount(1);

  await second.click();
  await expect(prompt).toContainText('Second study');
  await page.keyboard.press('Escape');
  await expect(prompt).toHaveCount(0);
  await second.click();
  await page.evaluate(() => {
    let tries = 0;
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => {
      if (++tries === 1) throw new DOMException('Picker cancelled', 'AbortError');
      return { createWritable: async () => ({
        write: async (blob: Blob) => {
          if (tries === 2) throw new Error('Simulated storage error');
          document.body.dataset.savedTab = (await blob.text()).includes('Second study') ? 'second' : 'wrong';
        },
        abort: async () => {},
        close: async () => { document.body.dataset.writeComplete = 'yes'; },
      }) };
    } });
  });
  const save = prompt.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(second).toBeVisible();
  await save.click();
  await expect(prompt.getByRole('alert')).toBeVisible();
  await expect(second).toBeVisible();
  await save.click();
  const empty = page.getByRole('heading', { name: 'No document is open' });
  await expect(empty).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-saved-tab', 'second');
  await expect(page.locator('body')).toHaveAttribute('data-write-complete', 'yes');
  await page.reload();
  await expect(empty).toBeVisible();
});

test('mobile last tab can be closed explicitly without saving', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.desktop-document-tab__close').click();
  const prompt = page.getByRole('dialog', { name: 'Save before closing?' });
  await expect(prompt.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  await prompt.getByRole('button', { name: 'Close without saving' }).click();
  await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
});

test('menu close keeps the active document on cancel and write failure and verifies download before closing', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    for (const title of ['First study', 'Second study']) createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title });
    let tries = 0;
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: async () => {
      if (++tries === 1) throw new DOMException('Picker cancelled', 'AbortError');
      return { createWritable: async () => ({
        write: async () => { throw new Error('Simulated storage error'); },
        abort: async () => {},
      }) };
    } });
  });
  const tabs = page.locator('.desktop-document-tabs');
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await menu.getByRole('button', { name: 'Document', exact: true }).click();
  const close = menu.locator('[data-document-close="true"]');
  await close.click();
  const prompt = page.getByRole('dialog', { name: 'Save before closing?' });
  await expect(prompt).toContainText('Second study');
  await prompt.getByRole('button', { name: 'Cancel' }).click();
  await close.click();
  const save = prompt.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(save).toBeEnabled();
  await expect(prompt.getByRole('alert')).toHaveCount(0);
  await save.click();
  await expect(prompt.getByRole('alert')).toBeVisible();
  await expect(tabs.locator('[role="tab"]')).toHaveCount(2);
  await expect(tabs.locator('[aria-selected="true"]')).toHaveText('Second study');
  await page.evaluate(() => { Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }); });
  const download = page.waitForEvent('download');
  await save.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('second-study.omi');
  expect(await file.failure()).toBeNull();
  await expect(tabs.locator('[role="tab"]')).toHaveCount(2);
  await page.locator('.document-close-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  await expect(tabs.getByRole('tab', { selected: true })).toHaveText('First study');
});
