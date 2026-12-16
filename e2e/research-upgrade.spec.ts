import { expect, test } from '@playwright/test';
import { researchUpgrade } from '../tests/research-upgrade.mjs';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('RC13 research projects and preferences reopen in Studio and survive a second launch', async ({ page }) => {
  await installMockStudioApi(page);
  const modules = ['org.omi.genealogy', 'org.omi.statistical-analysis'];
  await page.route('**/api/v1/modules/**', route => route.fulfill({ json: {
    workspaceId: 'default', revision: 1, enabledModuleIds: modules, activeModuleIds: modules,
  } }));
  await page.goto('/');
  await researchUpgrade(page, true);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  for (const secondLaunch of [false, true]) {
    if (secondLaunch) await page.reload();
    await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
    await page.locator('[data-modules-navigation="true"]').click();
    const tree = page.getByRole('region', { name: 'Family tree', exact: true });
    await expect(tree.locator('.genealogy-node')).toHaveCount(2);
    await expect(tree.locator('.genealogy-node').filter({ hasText: 'Írnok B' })).toHaveCount(1);
    await expect(page.locator('.discipline-workspace__grid input').first()).toHaveValue('Források száma');
    await researchUpgrade(page);
  }
});
