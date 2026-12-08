import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('compact workspace selector changes proofing presentation without remounting the authoring editor', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await expect(editor).toBeVisible();
  await editor.evaluate(element => element.setAttribute('data-uws-editor-identity', 'same-editor'));
  const root = page.locator('.focus-workspace-switcher');
  const trigger = root.getByRole('button', { name: /^Workspace:/ });
  const primary = page.locator('.focus-primary-menu-button');
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'manuscript');
  const row = await primary.boundingBox();
  const box = await trigger.boundingBox();
  expect(row).not.toBeNull();
  expect(box).not.toBeNull();
  expect(Math.abs((row!.y + row!.height / 2) - (box!.y + box!.height / 2))).toBeLessThan(3);

  await trigger.focus();
  await trigger.press('Enter');
  const menu = root.getByRole('menu', { name: 'Workspace', exact: true });
  const manuscript = menu.getByRole('menuitemradio', { name: 'Manuscript editing', exact: true });
  const proofing = menu.getByRole('menuitemradio', { name: 'Proofreading', exact: true });
  const publication = menu.getByRole('menuitemradio', { name: 'Publication layout', exact: true });
  await expect(manuscript).toBeFocused();
  await expect(manuscript).toHaveAttribute('aria-checked', 'true');
  await manuscript.press('ArrowDown');
  await expect(proofing).toBeFocused();
  await proofing.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'proofreading');
  await expect(page.locator('#omi-proofing-panel')).toBeVisible();
  await expect(editor).toHaveAttribute('data-uws-editor-identity', 'same-editor');

  await trigger.press('ArrowUp');
  await root.getByRole('menuitem', { name: 'Print preview' }).press('ArrowUp');
  await expect(publication).toBeFocused();
  await expect(publication).toHaveAttribute('aria-disabled', 'true');
  await expect(publication).toHaveAccessibleDescription('Not available in this session');
  await publication.press('Enter');
  await expect(menu).toBeVisible();
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'proofreading');
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
  await publication.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Existing close and toggle routes stay synchronized with the selector.
  await page.locator('.focus-proofing-button').click();
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'manuscript');
  await expect(page.locator('#omi-proofing-panel')).toHaveCount(0);
  await expect(editor).toHaveAttribute('data-uws-editor-identity', 'same-editor');

  await page.setViewportSize({ width: 800, height: 900 });
  await trigger.click();
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(800);
  await editor.click();
  await expect(menu).toHaveCount(0);
});
