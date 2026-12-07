import { expect, test, type Locator, type Page } from '@playwright/test';
import { availableDirectWorkspaceRoutes, type DirectWorkspaceRoute } from '../src/workspace/unifiedMenu';
import { getWorkspaceMenuLabels } from '../src/i18n/workspaceMenuLabels';
import { legacyMenuCategories } from '../src/workspace/registry';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const editorRoutes = availableDirectWorkspaceRoutes({ role: 'general', hasUser: true, hasAssignment: false });
const groups = Object.groupBy(editorRoutes, route => legacyMenuCategories[route]);

async function openPublication(page: Page) {
  const selector = page.locator('.focus-workspace-switcher');
  await selector.getByRole('button', { name: /^Workspace:/ }).click();
  const option = selector.locator('[data-workspace-option="publication"]');
  await expect(option).not.toHaveAttribute('aria-disabled', 'true');
  await option.click();
  return page.locator('[data-unified-command-menu="true"]');
}

function panelControls(snapshot: string): string[] {
  // Compare accessible roles, names, order and enabled/selected state. A
  // timestamp or manuscript paragraph in the panel is not a command.
  return snapshot.split('\n').map(line => line.trim())
    .filter(line => /^- ['"]?(heading|button|checkbox|radio|combobox|textbox|searchbox|spinbutton|slider|switch|tab|link|option|menuitem)(?: |:|$)/.test(line));
}

async function readyControls(panel: Locator, route: DirectWorkspaceRoute) {
  await expect(panel).toBeVisible();
  if (route === 'modules') await expect(panel.getByRole('textbox', { name: 'LaTeX equation' })).toBeVisible();
  await expect.poll(async () => panelControls(await panel.ariaSnapshot()).length).toBeGreaterThan(0);
  return panelControls(await panel.ariaSnapshot());
}

async function closeDrawer(drawer: Locator) {
  const toggle = drawer.getByRole('button', { name: 'Manuscript menu', exact: true });
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await drawer.locator('[data-home-navigation]').click();
  await expect(drawer).toHaveCount(0);
}

for (const [category, routes] of Object.entries(groups)) {
  test('nested commands agree in both desktop entry routes for ' + category, async ({ page }) => {
    await installMockStudioApi(page);
    await page.route('**/api/v1/modules/policy?*', route => route.fulfill({ json: {
      workspaceId: 'default', revision: 1, enabledModuleIds: ['org.omi.mathematics'], activeModuleIds: ['org.omi.mathematics'],
    } }));
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { createNoteAnnotation } = await import('/src/model/notes.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, annotations: [createNoteAnnotation({
        id: 'command-note', anchorId: 'note-source', targetBlockId: state.manuscript.sections[0]!.blocks[0]!.id, body: 'Editorial note',
      })] });
    });
    const drawer = page.getByRole('dialog', { name: 'Manuscript menu', exact: true });
    const panel = drawer.locator('.studio-menu-content');
    for (const route of routes) {
      await test.step(route, async () => {
        await page.locator('.focus-primary-menu-button').click();
        const original = drawer.locator(`[data-workspace-legacy-route="${route}"] button`);
        await original.click();
        const actions = await readyControls(panel, route);
        await closeDrawer(drawer);
        const commands = await openPublication(page);
        const labels = getWorkspaceMenuLabels('en');
        const button = commands.getByRole('button', { name: labels.title + ': ' + labels.categories[legacyMenuCategories[route]], exact: true });
        await button.click();
        await commands.locator(`[data-workspace-command="route:${route}"]`).click();
        await readyControls(panel, route);
        await expect.poll(async () => panelControls(await panel.ariaSnapshot())).toEqual(actions);
        await closeDrawer(drawer);
      });
    }
  });
}

for (const workflowRole of ['general', 'prepress', 'publisher'] as const) {
  test('the complete desktop menu route set follows the ' + workflowRole + ' role', async ({ page }) => {
    await installMockStudioApi(page, { workflowRole });
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.locator('.focus-primary-menu-button').click();
    const drawer = page.getByRole('dialog', { name: 'Manuscript menu', exact: true });
    const legacy = await drawer.locator('[data-workspace-legacy-route]').evaluateAll(nodes =>
      nodes.filter(node => node.querySelector('button')).map(node => node.getAttribute('data-workspace-legacy-route')!));
    expect(legacy).toContain('publication-editor');
    await closeDrawer(drawer);
    const menu = await openPublication(page);
    const direct: string[] = [];
    for (const trigger of await menu.locator('.publication-command-category').all()) {
      await trigger.click();
      direct.push(...await menu.locator('[data-workspace-command^="route:"]').evaluateAll(nodes =>
        nodes.map(node => node.getAttribute('data-workspace-command')!.slice('route:'.length))));
    }
    // A user already in publication uses the mode selector to return.
    expect(direct.sort()).toEqual(legacy.filter(route => route !== 'publication-editor').sort());
    expect(new Set(direct).size).toBe(direct.length);
  });
}
