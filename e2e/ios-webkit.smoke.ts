import { expect, test } from '@playwright/test';
import { expectBasicAccessibilityContract } from './support/accessibilityAssertions';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('WebKit touch profile can sign in and edit a study without horizontal page overflow', async ({ page, browserName }, testInfo) => {
  expect(browserName).toBe('webkit');
  const api = await installMockStudioApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
  // Linux WebKit can report zero hardware touch points despite accepting
  // Playwright's emulated touchscreen input. Check the real configured profile,
  // user agent and viewport instead of inventing physical device hardware.
  expect(testInfo.project.use.hasTouch).toBe(true);
  expect(testInfo.project.use.isMobile).toBe(true);
  expect(page.viewportSize()).toEqual(testInfo.project.use.viewport);
  expect(await page.evaluate(() => navigator.userAgent)).toMatch(/iPhone|iPad/);
  testInfo.annotations.push({
    type: 'browser-emulation',
    description: 'Reported hardware touch points: ' + await page.evaluate(() => navigator.maxTouchPoints),
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await expectBasicAccessibilityContract(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).tap();

  const editor = page.locator('.omi-continuous-tiptap-editor[contenteditable="true"]').first();
  await expect(editor).toBeVisible();
  await editor.tap();
  await page.keyboard.insertText('OMI – WebKit synthetic manuscript');
  await expect(editor).toContainText('OMI – WebKit synthetic manuscript');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).tap();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(-1);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport!.width + 1);
  await expectBasicAccessibilityContract(page);
  await menu.getByRole('button', { name: 'Home', exact: true }).tap();
  await expect(menu).toBeHidden();
  await expect(editor).toContainText('OMI – WebKit synthetic manuscript');
  expect(api.unhandledRequests).toEqual([]);
});
