import type { Editor } from '@tiptap/core';
import { expect, test, type Locator } from '@playwright/test';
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
  await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
  await page.getByRole('button', { name: /^New OMI study/ }).click();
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

test('Android keeps the caret and undo history when notes and proofing switch between one and two panes', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 850 });
  await installMockAndroidRuntime(page);
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const notesButton = page.locator('.mobile-action-button:has(.mobile-notes-count)');
  await notesButton.click();
  const editor = page.locator('.omi-continuous-tiptap-editor[contenteditable=true]').first();
  await editor.fill('Chapter one');
  await editor.press('End');
  await editor.press('ArrowLeft');
  const caret = () => editor.evaluate(el => (el as HTMLElement & { editor: Editor }).editor.state.selection.from);
  const position = await caret();
  await editor.press('x');
  await expect(editor).toContainText('Chapter onxe');
  const notes = page.locator('#omi-current-study-notes');
  const manuscript = page.locator('.omi-manuscript-page');
  const besideManuscript = async (panel: Locator) => {
    const [pageBox, panelBox] = await Promise.all([manuscript.boundingBox(), panel.boundingBox()]);
    return !!pageBox && !!panelBox && pageBox.x + pageBox.width <= panelBox.x + 1;
  };
  for (const width of [673, 840, 1440]) {
    await page.setViewportSize({ width, height: 840 });
    await expect.poll(() => besideManuscript(notes)).toBe(true);
    expect(await caret()).toBe(position + 1);
  }
  await page.setViewportSize({ width: 430, height: 800 });
  await expect(notes).toHaveCSS('position', 'fixed');
  await expect(editor).toBeFocused();
  await editor.press('Control+z');
  await expect(editor).not.toContainText('Chapter onxe');
  await editor.press('Control+Shift+z');
  await expect(editor).toContainText('Chapter onxe');
  await notesButton.click();
  const proofing = page.locator('#omi-proofing-panel');
  await page.locator('.mobile-action-button[aria-controls="omi-proofing-panel"]').click();
  await page.setViewportSize({ width: 673, height: 840 });
  await expect(proofing).toHaveCSS('position', 'sticky');
  await expect.poll(() => besideManuscript(proofing)).toBe(true);
  await page.setViewportSize({ width: 430, height: 800 });
  await expect(proofing).toHaveCSS('position', 'fixed');
});

test('Android desktop retains an explicitly opened layout when folded and falls back to the reader on access changes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockAndroidRuntime(page);
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
    const { createImageBlock } = await import('/src/model/visualBlocks.ts');
    const store = useStudioStore.getState();
    const figure = document.createElement('canvas');
    const ctx = figure.getContext('2d')!;
    ctx.fillRect(10, 10, 160, 80);
    const sections = Array.from({ length: 5 }, (_, i) => ({
      id: 'study-' + i, title: 'Study ' + i,
      blocks: [...Array.from({ length: 60 }, (_, j) => ({ id: 'para-' + i + '-' + j, type: 'paragraph' as const,
        content: ('Scholarly paragraph ' + i + '.' + j + '. ').repeat(12) })),
        createImageBlock({ src: figure.toDataURL(), mediaType: 'image/png', alt: 'Illustration ' + i }, 'figure-' + i)],
    }));
    store.loadManuscript({ ...store.manuscript, title: 'Illustrated issue',
      documentStructure: createDocumentStructureProfile('volume', 'edited-volume'), sections });
  });
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button').click();
  await switcher.locator('[data-workspace-option="publication"]').click();
  const reader = page.locator('[data-publication-reader-workspace]');
  const edit = reader.getByRole('button', { name: 'Publication editor', exact: true });
  await expect(edit).toBeVisible();
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas).toHaveCount(0);
  await edit.focus();
  await edit.press('Enter');
  await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true', { timeout: 60_000 });
  await expect(page.locator('.publication-style-ribbon')).toBeVisible();
  const layout = page.locator('[data-integrated-publication-workspace]');
  await layout.evaluate(el => el.setAttribute('data-retained-layout', 'yes'));
  await page.setViewportSize({ width: 393, height: 850 });
  await expect(layout.locator('.publication-style-editor--preview')).toBeVisible();
  await expect(layout).toHaveAttribute('data-retained-layout', 'yes');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(layout.locator('.publication-style-ribbon')).toBeVisible();
  await expect(layout).toHaveAttribute('data-retained-layout', 'yes');
  await page.evaluate(async () => {
    const { registerCollaborativeAuthoring } = await import('/src/editor/publicationEditorActivity.ts');
    registerCollaborativeAuthoring();
  });
  await expect(edit).toHaveCount(0);
  await expect(reader).toBeVisible();
});
