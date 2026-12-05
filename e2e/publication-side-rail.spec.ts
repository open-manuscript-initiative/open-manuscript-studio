import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('desktop publication controls stay on the left and settings dock on the right', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();

  const editor = menu.locator('.publication-style-editor');
  const workspace = editor.locator('.publication-style-editor-shell');
  const rail = editor.locator('.publication-style-ribbon');
  const canvas = editor.locator('.publication-document-canvas');
  const toolRail = rail.locator('.publication-style-ribbon-row');
  const dock = rail.locator('.publication-workspace-dock');
  const stylesButton = rail.locator('.publication-style-ribbon-menu-button').first();

  await expect(workspace).toHaveClass(/publication-style-editor-shell--with-ribbon/);
  await expect(rail).toHaveCSS('display', 'contents');
  await expect(toolRail).toBeVisible();
  await expect(dock).toBeHidden();
  await expect(canvas).toBeVisible();
  const collapsed = await toolRail.boundingBox();
  const canvasBefore = await canvas.boundingBox();
  expect(collapsed).not.toBeNull();
  expect(canvasBefore).not.toBeNull();
  expect(collapsed!.x + collapsed!.width).toBeLessThanOrEqual(canvasBefore!.x + 2);

  const textTools = rail.locator('[data-publication-tool-group="text"]');
  const textToggle = textTools.locator('.publication-tool-group-toggle');
  await expect(textToggle).toHaveAttribute('aria-expanded', 'true');
  await textToggle.focus();
  await textToggle.press('Space');
  await expect(textToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(stylesButton).toBeHidden();
  await expect(canvas).toBeVisible();
  await textToggle.press('Enter');
  await expect(stylesButton).toBeVisible();

  await stylesButton.click();
  await expect(stylesButton).toHaveAttribute('aria-expanded', 'true');
  // Collapsing the tool group does not destroy its active settings panel.
  await textToggle.click();
  await expect(rail.locator('#publication-style-ribbon-panel-styles')).toBeVisible();
  await textToggle.click();
  await expect(rail.locator('#publication-style-ribbon-panel-styles')).toBeVisible();
  const expanded = await dock.boundingBox();
  const canvasWithDock = await canvas.boundingBox();
  expect(expanded!.width).toBeGreaterThan(150);
  expect(canvasWithDock!.x + canvasWithDock!.width).toBeLessThanOrEqual(expanded!.x + 2);
  expect(Math.abs((await toolRail.boundingBox())!.width - collapsed!.width)).toBeLessThan(3);
  await expect(canvas).toBeVisible();

  await stylesButton.click();
  await expect(stylesButton).toHaveAttribute('aria-expanded', 'false');
  await expect(rail.locator('#publication-style-ribbon-panel-styles')).toHaveCount(0);
  await expect(dock).toBeHidden();
  const collapsedAgain = await toolRail.boundingBox();
  expect(Math.abs(collapsedAgain!.width - collapsed!.width)).toBeLessThan(3);

  // Only an explicit toggle or opening another rail item closes the side panel.
  const rulerButton = rail.getByRole('button', { name: 'Ruler', exact: true });
  await expect(rulerButton).toHaveAttribute('aria-pressed', 'true');
  await rulerButton.click();
  await expect(canvas.locator('.publication-section-ruler-shell')).toHaveCount(0);
  await rulerButton.click();
  await expect(canvas.locator('.publication-section-ruler-shell')).toBeVisible();

  const viewButton = rail.getByRole('button', { name: 'View', exact: true });
  await viewButton.click();
  const viewPanel = rail.locator('#publication-style-ribbon-panel-view');
  await viewPanel.getByRole('checkbox', { name: 'Baseline grid', exact: true }).check();
  await viewPanel.getByRole('checkbox', { name: 'Document grid', exact: true }).check();
  await viewPanel.getByRole('checkbox', { name: 'Vertical ruler', exact: true }).check();
  await expect(canvas.locator('.publication-document-grid-aid--baseline').first()).toBeVisible();
  await expect(canvas.locator('.publication-document-grid-aid--document').first()).toBeVisible();
  await expect(canvas.locator('.publication-document-vertical-ruler').first()).toBeVisible();
  await viewPanel.getByRole('spinbutton', { name: 'Document grid spacing (mm)' }).fill('10');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('omi:publication-view-options:v1') ?? '{}').documentGridMm)).toBe(10);
  await rulerButton.click();
  await expect(canvas.locator('.publication-document-vertical-ruler')).toHaveCount(0);
  await rulerButton.click();
  await expect(canvas.locator('.publication-document-vertical-ruler').first()).toBeVisible();
  await viewButton.click();
  await page.emulateMedia({ media: 'print' });
  await expect(canvas.locator('.publication-document-grid-aid--baseline').first()).toBeHidden();
  await expect(canvas.locator('.publication-document-vertical-ruler').first()).toBeHidden();
  await page.emulateMedia({ media: 'screen' });

  const thumbnailsButton = rail.getByRole('button', { name: 'Page thumbnails', exact: true });
  await thumbnailsButton.click();
  const thumbnailsPanel = rail.locator('#publication-style-ribbon-panel-thumbnails');
  await expect(thumbnailsPanel.locator('.publication-page-navigator')).toBeVisible();
  await canvas.locator('.publication-document-canvas-toolbar').click();
  await expect(thumbnailsButton).toHaveAttribute('aria-expanded', 'true');

  const separator = rail.getByRole('separator', { name: 'Sidebar width' });
  const oldWidth = (await dock.boundingBox())!.width;
  await separator.focus();
  await separator.press('ArrowLeft');
  expect((await dock.boundingBox())!.width).toBeGreaterThan(oldWidth + 20);
  await separator.press('ArrowRight');
  expect(Math.abs((await dock.boundingBox())!.width - oldWidth)).toBeLessThan(3);

  await stylesButton.click();
  await expect(thumbnailsPanel).toHaveCount(0);
  await expect(rail.locator('#publication-style-ribbon-panel-styles')).toBeVisible();
  await stylesButton.click();
  await expect(rail.locator('#publication-style-ribbon-panel-styles')).toHaveCount(0);

  await page.setViewportSize({ width: 900, height: 900 });
  await expect(rail).not.toHaveCSS('display', 'contents');
  await expect(canvas).toBeVisible();
});


test('publication resource dock lists and filters stored hyperlinks', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, sections: [{
      id: 'resource-section', title: 'Link trial', blocks: [{
        id: 'resource-block', type: 'paragraph',
        content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Example link', marks: [{ type: 'omiLink', attrs: { href: 'https://example.org/' } }] }] }] }),
      }],
    }] });
  });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Resources and links', exact: true }).click();
  const panel = menu.locator('.publication-resources-panel');
  await panel.getByRole('button', { name: 'Hyperlinks (1)', exact: true }).click();
  await expect(panel.getByText('https://example.org/', { exact: true })).toBeVisible();
  await panel.getByRole('searchbox', { name: 'Search' }).fill('absent');
  await expect(panel.getByText('https://example.org/', { exact: true })).toHaveCount(0);
  await panel.getByRole('searchbox', { name: 'Search' }).fill('example');
  await expect(panel.getByText('https://example.org/', { exact: true })).toBeVisible();
});


test('workspace presets and custom ordering update the live rail and dock', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const editor = menu.locator('.publication-style-editor');
  const rail = editor.locator('.publication-style-ribbon');
  const canvas = editor.locator('.publication-document-canvas');
  await canvas.evaluate(el => el.setAttribute('data-workspace-test', 'retained'));
  await rail.getByRole('button', { name: 'Workspace', exact: true }).click();
  const panel = editor.locator('.publication-workspace-settings');
  await panel.getByRole('combobox', { name: 'Preset', exact: true }).selectOption('press');
  await expect(rail.locator('[data-publication-tool-group]').first()).toHaveAttribute('data-publication-tool-group', 'delivery');
  await expect(rail.locator('[data-publication-tool-group="delivery"] .publication-tool-group-actions > button').first()).toHaveAttribute('aria-controls', 'publication-style-ribbon-panel-export');
  await panel.getByRole('combobox', { name: 'Panel position', exact: true }).selectOption('left');
  await expect(panel.getByRole('combobox', { name: 'Preset', exact: true })).toHaveValue('custom');
  const dock = editor.locator('.publication-workspace-dock');
  expect((await dock.boundingBox())!.x).toBeLessThan((await canvas.boundingBox())!.x);
  const oldWidth = (await dock.boundingBox())!.width;
  await rail.getByRole('separator', { name: 'Sidebar width' }).press('ArrowRight');
  expect((await dock.boundingBox())!.width).toBeGreaterThan(oldWidth);
  const groups = panel.locator('.publication-workspace-order').first();
  await groups.locator('[data-workspace-item="text"] button').first().click();
  await expect(rail.locator('[data-publication-tool-group]').nth(2)).toHaveAttribute('data-publication-tool-group', 'text');
  await groups.locator('[data-workspace-item="text"] .publication-workspace-grip').dragTo(groups.locator('[data-workspace-item="delivery"]'));
  await expect(rail.locator('[data-publication-tool-group]').first()).toHaveAttribute('data-publication-tool-group', 'text');
  await expect(canvas).toHaveAttribute('data-workspace-test', 'retained');
  await expect.poll(() => page.evaluate(async () => {
    const { publicationPreferenceStorage } = await import('/src/workspace/publicationPreferenceStorage.ts');
    const { getCurrentUser, useAuthStore } = await import('/src/store/authStore.ts');
    const user = getCurrentUser(useAuthStore.getState())!;
    return JSON.parse(publicationPreferenceStorage(user.id).getItem('omi.publication.arrangement.v1') ?? '{}').custom?.groupOrder?.[0];
  })).toBe('text');
  await panel.getByRole('combobox', { name: 'Preset', exact: true }).selectOption('layout');
  await expect(editor.locator('[data-workspace-dock-side]')).toHaveAttribute('data-workspace-dock-side', 'right');
  await panel.getByRole('combobox', { name: 'Preset', exact: true }).selectOption('custom');
  await expect(editor.locator('[data-workspace-dock-side]')).toHaveAttribute('data-workspace-dock-side', 'left');
  await panel.getByRole('button', { name: 'Reset workspace', exact: true }).click();
  await expect(panel.getByRole('combobox', { name: 'Preset', exact: true })).toHaveValue('layout');
});


test('publication menu and toolbar dispatch the same commands and retain context restrictions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const editor = menu.locator('.publication-style-editor');
  const nav = editor.getByRole('navigation', { name: 'Publication commands' });
  const rail = editor.locator('.publication-style-ribbon');
  const layout = nav.getByRole('button', { name: 'Publication commands: Layout', exact: true });
  await layout.click();
  await nav.locator('[data-publication-command="thumbnails"]').click();
  await expect(editor.locator('#publication-style-ribbon-panel-thumbnails')).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Page thumbnails', exact: true })).toHaveAttribute('aria-expanded', 'true');
  await rail.getByRole('button', { name: 'Page thumbnails', exact: true }).click();
  await expect(editor.locator('#publication-style-ribbon-panel-thumbnails')).toHaveCount(0);
  await layout.focus(); await layout.press('Enter');
  await expect(layout).toHaveAttribute('aria-expanded', 'true');
  await layout.press('Escape');
  await expect(layout).toHaveAttribute('aria-expanded', 'false');
  await expect(layout).toBeFocused();
  await editor.getByRole('button', { name: 'HTML5 visual editor', exact: true }).click();
  await layout.click();
  await expect(nav.locator('[data-publication-command="thumbnails"]')).toBeDisabled();
  await expect(nav.locator('[data-publication-command="pageStyles"]')).toBeDisabled();
  await layout.press('Escape');
  await page.setViewportSize({ width: 393, height: 851 });
  await expect(nav).toHaveCount(0);
});


test('workspace shortcuts are configurable, conflict checked and scoped to non-editing controls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const editor = menu.locator('.publication-style-editor');
  const rail = editor.locator('.publication-style-ribbon');
  const workspace = rail.getByRole('button', { name: 'Workspace', exact: true });
  await workspace.click();
  const settings = editor.locator('.publication-shortcut-settings');
  const binding = settings.locator('[data-shortcut-command="resources"]');
  await binding.selectOption('KeyP');
  await expect(settings.getByRole('alert')).toContainText('already assigned');
  await expect(binding).toHaveValue('');
  await binding.selectOption('KeyR');
  await expect(binding).toHaveValue('KeyR');
  await expect(settings.getByRole('alert')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('omi.publication.shortcuts.v1') ?? '{}').bindings?.resources)).toBe('KeyR');
  await binding.press('Control+Alt+Shift+r');
  await expect(settings).toBeVisible();
  await workspace.focus();
  await workspace.press('Control+Alt+Shift+r');
  await expect(editor.locator('.publication-resources-panel')).toBeVisible();
  await workspace.press('Control+Alt+Shift+r');
  await expect(editor.locator('.publication-resources-panel')).toHaveCount(0);
  const nav = editor.getByRole('navigation', { name: 'Publication commands' });
  const objects = nav.getByRole('button', { name: 'Publication commands: Objects', exact: true });
  await objects.click();
  await expect(nav.locator('[data-publication-command="resources"]')).toHaveAttribute('aria-keyshortcuts', 'Control+Alt+Shift+R');
  await objects.press('Escape');
  await workspace.click();
  await settings.getByRole('button', { name: 'Restore default shortcuts', exact: true }).click();
  await expect(binding).toHaveValue('');
  await expect(settings.locator('[data-shortcut-command="thumbnails"]')).toHaveValue('KeyP');
});


test('publication handoff prepares a verified snapshot before allowing download', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const editor = menu.locator('.publication-style-editor');
  await editor.locator('.publication-style-ribbon').getByRole('button', { name: 'Export style', exact: true }).click();
  const panel = editor.getByRole('region', { name: 'Verified OMI handoff' });
  const save = panel.getByRole('button', { name: 'Save reviewed OMI snapshot' });
  await expect(save).toHaveCount(0);
  await expect(panel).toContainText('revision history');
  const prepare = panel.getByRole('button', { name: 'Prepare and verify package' });
  // An untitled draft is intentionally not a valid canonical OMI package.
  await prepare.click();
  await expect(editor.locator('.publication-style-export-message')).toContainText('/title minLength');
  await expect(save).toHaveCount(0);
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Verified publication handoff fixture');
  });
  await prepare.click();
  await expect(panel.getByText('Archive round-trip checks passed', { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(save).toBeEnabled();
  const download = page.waitForEvent('download');
  await save.click();
  expect((await download).suggestedFilename()).toMatch(/\.omi$/i);
  await panel.getByRole('button', { name: 'Discard reviewed snapshot' }).click();
  await expect(save).toHaveCount(0);
});
