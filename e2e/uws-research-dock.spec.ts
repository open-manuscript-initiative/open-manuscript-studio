import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('research dock mounts only selected server-enabled module and preserves the authoring canvas', async ({ page }) => {
  await installMockStudioApi(page);
  let requests = 0;
  let activeModuleIds = ['org.omi.mathematics', 'org.omi.religious-texts', 'org.omi.genealogy'];
  await page.route('**/api/v1/modules/policy?*', async route => {
    requests++;
    await route.fulfill({ json: { workspaceId: 'default', revision: 2,
      enabledModuleIds: ['org.omi.mathematics', 'org.omi.religious-texts'], activeModuleIds } });
  });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await expect(editor).toBeVisible();
  await editor.evaluate(element => element.setAttribute('data-uws-research-editor', 'stable'));
  expect(requests).toBe(0);
  await page.locator('.focus-research-button').click();
  const dock = page.locator('#omi-research-dock');
  const picker = dock.locator('.omi-research-dock-picker select');
  await expect(picker.locator('option')).toHaveCount(2);
  await expect(picker.locator('option[value="org.omi.genealogy"]')).toHaveCount(0);
  await picker.selectOption('org.omi.mathematics');
  await expect(dock.locator('[data-module-id="org.omi.mathematics"]')).toBeVisible();
  await expect(dock.locator('[data-module-id="org.omi.religious-texts"]')).toHaveCount(0);
  await picker.selectOption('org.omi.religious-texts');
  await expect(dock.locator('[data-module-id="org.omi.religious-texts"]')).toBeVisible();
  await expect(dock.locator('[data-module-id="org.omi.mathematics"]')).toHaveCount(0);
  await page.locator('.focus-proofing-button').click();
  await expect(dock).toHaveCount(0);
  await expect(editor).toHaveAttribute('data-uws-research-editor', 'stable');
  // Reopening must revalidate server policy, even if an old selection is cached.
  activeModuleIds = ['org.omi.mathematics'];
  await page.locator('.focus-proofing-button').click();
  await expect(picker.locator('option')).toHaveCount(1);
  await expect(picker).toHaveValue('org.omi.mathematics');
  expect(requests).toBeGreaterThanOrEqual(2);
  await page.locator('.focus-research-button').click();
  await expect(dock).toHaveCount(0);
  await expect(editor).toHaveAttribute('data-uws-research-editor', 'stable');
});
