import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('integrated volume publication returns to the suspended authoring editor with canonical changes', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
    const source = useStudioStore.getState().manuscript;
    useStudioStore.getState().loadManuscript({ ...source, documentStructure: createDocumentStructureProfile('volume'), title: 'UWS publication fixture', sections: [
      { id: 'uws-section', title: '', blocks: [{ id: 'uws-block', type: 'paragraph', content: 'Original paragraph' }] },
    ] });
  });
  const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor').first();
  await expect(author).toBeVisible();
  await author.evaluate(element => element.setAttribute('data-uws-publication-author', 'stable'));
  const switcher = page.locator('.focus-workspace-switcher');
  const trigger = switcher.getByRole('button', { name: /^Workspace:/ });
  await trigger.click();
  const publication = switcher.locator('[data-workspace-option="publication"]');
  await expect(publication).not.toHaveAttribute('aria-disabled', 'true');
  await publication.click();
  await expect(switcher).toHaveAttribute('data-workspace-switcher-mode', 'publication');
  const integrated = page.locator('[data-integrated-publication-workspace="true"]');
  await expect(integrated.locator('.publication-document-canvas')).toBeVisible();
  await expect(page.locator('.omi-authoring-workspace [data-authoring-suspended="true"]')).toHaveCount(1);
  await expect(author).toBeHidden();
  const target = integrated.locator('.omi-continuous-tiptap-editor > p[data-block-id="uws-block"]');
  await target.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' EDITED');
  await expect(target).toContainText('EDITED');
  await trigger.click();
  await switcher.locator('[data-workspace-option="manuscript"]').click();
  await expect(integrated).toHaveCount(0);
  await expect(author).toBeVisible();
  await expect(author).toHaveAttribute('data-uws-publication-author', 'stable');
  await expect(author).toContainText('EDITED');
  await expect(page.locator('.omi-authoring-workspace [data-authoring-suspended="false"]')).toHaveCount(1);
  await trigger.click();
  await publication.click();
  await expect(integrated).toBeVisible();
  await page.locator('.focus-primary-menu-button').click();
  await expect(integrated).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('unverified collaboration access cannot start an integrated publication editor', async ({ page }) => {
  await installMockStudioApi(page, { collaboration: { enabled: true } });
  await page.route('**/api/collaboration/documents/*/access', route => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } }));
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const publication = switcher.locator('[data-workspace-option="publication"]');
  await expect(publication).toHaveAttribute('aria-disabled', 'true');
  await publication.focus();
  await publication.press('Enter');
  await expect(page.locator('[data-integrated-publication-workspace="true"]')).toHaveCount(0);
  await publication.press('Escape');
  await page.locator('.focus-primary-menu-button').click();
  const drawer = page.getByRole('dialog', { name: 'Manuscript menu' });
  await drawer.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await expect(drawer.getByRole('status').filter({ hasText: 'Not available in this session' })).toBeVisible();
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
});


test('named publication layout restores toolbar visibility and geometry from the existing workspace menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const option = switcher.locator('[data-workspace-option="publication"]');
  await expect(option).not.toHaveAttribute('aria-disabled', 'true');
  await option.click();
  const integrated = page.locator('[data-integrated-publication-workspace="true"]');
  const canvas = integrated.locator('.publication-document-canvas');
  await expect(canvas).toBeVisible();
  await canvas.evaluate(element => element.setAttribute('data-uws-layout-canvas', 'stable'));
  const menu = integrated.locator('.publication-command-menu');
  await menu.getByRole('button', { name: /: Workspace$/ }).click();
  await menu.locator('[data-publication-command="workspace"]').click();
  const settings = integrated.locator('.publication-workspace-settings');
  await expect(settings).toBeVisible();
  const group = settings.locator('[data-workspace-item="text"]');
  await group.getByRole('checkbox').uncheck();
  await expect(integrated.locator('[data-publication-tool-group="text"]')).toHaveCount(0);
  await settings.getByRole('slider', { name: 'Dock width' }).fill('420');
  await settings.getByRole('textbox', { name: 'Layout name' }).fill('Press desk');
  await settings.getByRole('button', { name: 'Save current layout', exact: true }).click();
  await expect(settings.getByRole('combobox', { name: 'Saved layout' })).toHaveValue('Press desk');
  await settings.getByRole('button', { name: 'Reset workspace', exact: true }).click();
  await expect(integrated.locator('[data-publication-tool-group="text"]')).toBeVisible();
  await menu.getByRole('button', { name: /: Workspace$/ }).click();
  await menu.getByRole('button', { name: 'Apply layout: Press desk', exact: true }).click();
  await expect(integrated.locator('[data-publication-tool-group="text"]')).toHaveCount(0);
  await expect(settings.getByRole('slider', { name: 'Dock width' })).toHaveValue('420');
  await expect(canvas).toHaveAttribute('data-uws-layout-canvas', 'stable');
  await settings.getByRole('button', { name: 'Delete layout', exact: true }).click();
  await expect(settings.getByRole('combobox', { name: 'Saved layout' })).toHaveValue('');
});
