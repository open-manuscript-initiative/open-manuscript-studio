import type { Editor } from '@tiptap/core';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { installMockAndroidRuntime } from './support/mockAndroidRuntime';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

for (const runtime of ['android', 'mobile-web', 'tablet-desktop-agent'] as const) {
  test(`${runtime} switches workspaces through one header and preserves authoring history`, async ({ page }) => {
    await page.setViewportSize({ width: runtime === 'tablet-desktop-agent' ? 1180 : 393, height: 900 });
    if (runtime === 'android') await installMockAndroidRuntime(page);
    else await page.addInitScript(tablet => {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => tablet
        ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Safari/605.1.15'
        : 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Mobile Safari/537.36' });
      Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, get: () => tablet ? 5 : 1 });
    }, runtime === 'tablet-desktop-agent');
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, title: 'Mobile workspace fixture',
        abstract: 'A reader and authoring lifecycle fixture.', keywords: ['fixture'] });
    });
    const editor = page.locator('.omi-continuous-tiptap-editor[contenteditable="true"]').first();
    await editor.fill('Retained text');
    await editor.press('End');
    await page.keyboard.type(' EDITED');
    await editor.evaluate(element => element.setAttribute('data-mobile-owner', 'retained'));
    const snapshot = () => page.evaluate(async () => JSON.stringify((await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript));
    // Settle the fixture's normal revision timer before measuring a view-only
    // switch. A manual checkpoint does not replace the live editor/history.
    await page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().checkpoint('manual'));
    const before = await snapshot();
    const switcher = page.locator('.focus-workspace-switcher');
    const trigger = switcher.getByRole('button', { name: /^Workspace:/ });
    const mainMenu = runtime === 'android' ? page.locator('.mobile-header > .mobile-icon-button') : page.locator('.focus-primary-menu-button');
    const row = (await mainMenu.boundingBox())!, button = (await trigger.boundingBox())!;
    expect(Math.abs(row.y + row.height / 2 - button.y - button.height / 2)).toBeLessThan(3);
    await trigger.click();
    await switcher.locator('[data-workspace-option="proofreading"]').click();
    await expect(page.locator('#omi-proofing-panel')).toBeVisible();
    await expect(editor).toHaveAttribute('data-mobile-owner', 'retained');
    await trigger.press('ArrowUp');
    await switcher.getByRole('menuitem', { name: 'Print preview' }).press('ArrowUp');
    const publication = switcher.locator('[data-workspace-option="publication"]');
    await expect(publication).toBeFocused();
    await expect(publication).not.toHaveAttribute('aria-disabled', 'true');
    await publication.press('Enter');
    const reader = page.locator('[data-publication-reader-workspace="true"]');
    await expect(reader).toBeVisible();
    await expect(page.locator('[data-mobile-owner="retained"]')).toBeHidden();
    expect(await page.locator('[data-mobile-owner="retained"]').evaluate(element => (element as HTMLElement & { editor: Editor }).editor.isEditable)).toBe(false);
    await expect(page.locator('.publication-document-canvas, .publication-style-ribbon, .publication-frame-inspector-panel, .publication-page-navigator')).toHaveCount(0);
    await expect(page.locator('#omi-proofing-panel')).toHaveCount(0);
    await expect(reader.getByText('Read-only publication preview. Edit layout on a desktop computer.', { exact: true })).toBeVisible();
    await expect(reader.locator('iframe')).toHaveAttribute('sandbox', '');
    await expect(reader.frameLocator('iframe').locator('body')).toContainText('Retained text EDITED');
    expect(await snapshot()).toBe(before);
    await page.setViewportSize({ width: 900, height: 500 });
    await expect(reader).toBeVisible();
    await trigger.click();
    await switcher.locator('[data-workspace-option="manuscript"]').click();
    await expect(reader).toHaveCount(0);
    await expect(editor).toBeVisible();
    await expect(editor).toHaveAttribute('data-mobile-owner', 'retained');
    await editor.click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(editor).not.toContainText('EDITED');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(editor).toContainText('Retained text EDITED');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('native reader closes on account, tab, role and menu changes without reopening an old preview', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 900 });
  await installMockAndroidRuntime(page);
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const switcher = page.locator('.focus-workspace-switcher');
  const trigger = switcher.getByRole('button', { name: /^Workspace:/ });
  const open = async () => { await trigger.click(); await switcher.locator('[data-workspace-option="publication"]').click(); };
  const reader = page.locator('[data-publication-reader-workspace="true"]');
  await open(); await expect(reader).toBeVisible();
  await page.locator('.mobile-header > .mobile-icon-button').click();
  await expect(reader).toHaveCount(0);
  await page.getByRole('dialog').locator('[data-home-navigation]').click();
  await expect(switcher).toHaveAttribute('data-workspace-switcher-mode', 'manuscript');
  await open(); await expect(reader).toBeVisible();
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title: 'Second document' });
  });
  await expect(reader).toHaveCount(0);
  await page.getByRole('tab').first().click();
  await expect(reader).toHaveCount(0);
  await open(); await expect(reader).toBeVisible();
  await page.evaluate(async () => {
    const { useAuthStore, getCurrentUser } = await import('/src/store/authStore.ts');
    const state = useAuthStore.getState(), user = getCurrentUser(state)!;
    useAuthStore.setState({ users: [{ ...user, id: 'reader-second-account' }],
      session: { ...state.session!, userId: 'reader-second-account' } });
  });
  await expect(reader).toHaveCount(0);
  await open(); await expect(reader).toBeVisible();
  await page.evaluate(async () => {
    const { useAuthStore, getCurrentUser } = await import('/src/store/authStore.ts');
    const user = getCurrentUser(useAuthStore.getState())!;
    useAuthStore.setState({ users: [{ ...user, preferences: { ...user.preferences, workflowRole: 'researcher' } }] });
  });
  await expect(reader).toHaveCount(0);
  await trigger.click();
  await expect(switcher.locator('[data-workspace-option="publication"]')).toHaveAttribute('aria-disabled', 'true');
});
