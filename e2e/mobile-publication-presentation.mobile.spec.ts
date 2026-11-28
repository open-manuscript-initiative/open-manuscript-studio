import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('mobile publication uses an isolated reader without mounting the desktop editor', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript,
      title: 'Mobile presentation fixture', abstract: 'An overview of the fixture.',
      keywords: ['fixture'], sections: [{ id: 'mobile-body', title: 'Body', blocks: [
        { id: 'mobile-paragraph', type: 'paragraph', content: 'Read-only publication body.' },
      ] }] });
  });
  const snapshot = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  });
  const before = await snapshot();
  const desktopRequests: string[] = [];
  page.on('request', request => {
    if (/\/PublicationStyleEditor\.tsx(?:\?|$)/.test(request.url())) desktopRequests.push(request.url());
  });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const reader = menu.locator('.mobile-publication-presentation');
  await expect(reader).toBeVisible();
  await expect(reader.locator('iframe')).toHaveAttribute('sandbox', '');
  await expect(reader.frameLocator('iframe').getByText('Read-only publication body.', { exact: true })).toBeVisible();
  await expect(menu.locator('.publication-document-canvas, .publication-style-ribbon, .publication-frame-inspector-panel, .publication-matter-workspace, .publication-page-navigator')).toHaveCount(0);
  await expect(reader.locator('[contenteditable="true"], input, textarea, select')).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Refresh preview' })).toBeEnabled();
  await reader.getByRole('button', { name: 'Refresh preview' }).click();
  await expect(reader.frameLocator('iframe').getByText('Read-only publication body.', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 851, height: 393 });
  await expect(reader).toBeVisible();
  await expect(menu.locator('.publication-document-canvas, .publication-style-ribbon')).toHaveCount(0);
  expect(await snapshot()).toBe(before);
  expect(desktopRequests).toEqual([]);
});
