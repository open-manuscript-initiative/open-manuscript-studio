import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { expectBasicAccessibilityContract } from './support/accessibilityAssertions';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('a guest can read the sample and reach the normal registration and login forms', async ({ page }) => {
  const api = await installMockStudioApi(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Read a sample manuscript without signing up' }).click();
  await expect(page).toHaveURL(/\/sample\.html$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The Four Missing Fares');
  await expectBasicAccessibilityContract(page);
  await page.getByRole('link', { name: 'Create account' }).click();
  await expect(page.locator('#register-title')).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('#login-email')).toBeVisible();
  expect(api.loginRequests).toHaveLength(0);
});

test.describe('direct public reader', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 360, height: 740 } });

  test('works without JavaScript or the API, with working notes, references and all four downloads', async ({ page, baseURL }) => {
    const unexpected: string[] = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === new URL(baseURL!).origin && !url.pathname.startsWith('/api/')) return route.continue();
      unexpected.push(url.pathname);
      return route.abort();
    });
    await page.goto('/sample.html');
    await expect(page.locator('article')).toContainText('Mara Ellis');
    await expect(page.locator('script,form,input,[contenteditable]')).toHaveCount(0);
    await expect(page.locator('figure img')).toHaveJSProperty('complete', true);
    expect(await page.locator('figure img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.locator('#noteref-note-1').click();
    await expect(page.locator('#note-note-1 em')).toHaveText('MS-491');
    await expect(page).toHaveURL(/#note-note-1$/);
    await page.locator('#note-note-1 .note-backref').click();
    await expect(page).toHaveURL(/#noteref-note-1$/);
    await page.locator('.citation').first().click();
    await expect(page).toHaveURL(/#ref-record-Ward$/);
    await page.locator('.jump').click();
    await expect(page.locator('#downloads')).toBeInViewport();
    for (const suffix of ['omi', 'pdf', 'html', 'jats.zip']) {
      const filename = 'the-four-missing-fares.' + suffix;
      const download = page.waitForEvent('download');
      await page.locator(`[download][href$="/${filename}"]`).click();
      const file = await download;
      expect(file.suggestedFilename()).toBe(filename);
      expect(await readFile(await file.path())).toEqual(await readFile('public/sample/' + filename));
    }
    await page.getByRole('link', { name: 'View JATS XML' }).click();
    await expect(page).toHaveURL(/\.jats\.xml$/);
    expect(unexpected).toEqual([]);
  });
});

test('the public OMI file opens as an editable local copy after sign-in', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: 'Open or import a document', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  await menu.getByRole('button', { name: 'Document', exact: true }).click();
  await menu.locator('[data-document-lifecycle] input[type=file]').setInputFiles('public/sample/the-four-missing-fares.omi');
  await expect(page.getByRole('tab', { name: 'The Four Missing Fares', exact: true })).toBeVisible();
  const editor = page.locator('.omi-tiptap-editor[contenteditable="true"]').first();
  await expect(editor).toContainText('the ferryman tipped twenty pennies');
  await editor.click();
  await page.keyboard.type('Test edit');
  await expect(editor).toContainText('Test edit');
});
