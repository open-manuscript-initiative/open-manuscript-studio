import type { Editor } from '@tiptap/core';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

test('header history follows real transactions, read-only state and document ownership', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor').first();
  await expect(author).toBeVisible();
  await author.evaluate(element => element.setAttribute('data-history-owner', 'original'));
  const controls = page.locator('.focus-history-controls:visible');
  const undo = controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true });
  const redo = controls.getByRole('button', { name: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', exact: true });
  await expect(redo).toBeDisabled();
  // Initial schema normalization can already own an undo step. Exhaust the
  // actual stack instead of assuming a new document has no transactions.
  for (let steps = 0; steps < 10 && await undo.isEnabled(); steps++) await undo.click();
  await expect(undo).toBeDisabled();
  await author.fill('Header history edit');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(author).not.toContainText('Header history edit');
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(author).toContainText('Header history edit');
  await expect(author).toBeFocused();
  await expect(author).toHaveAttribute('data-history-owner', 'original');
  await author.evaluate(element => (element as HTMLElement & { editor: Editor }).editor.setEditable(false));
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await author.evaluate(element => (element as HTMLElement & { editor: Editor }).editor.setEditable(true));
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title: 'Second history owner' });
  });
  const second = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor:visible').first();
  await expect(second).not.toContainText('Header history edit');
  await expect(redo).toBeDisabled();
  await second.fill('Second document edit');
  await undo.click();
  await expect(second).not.toContainText('Second document edit');
  await page.getByRole('tab').first().click();
  await expect(page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor:visible').first()).toContainText('Header history edit');
});

for (const mode of ['integrated', 'standalone'] as const) {
  test(`${mode} DTP Edit menu changes only its active history and keeps canonical text`, async ({ page }) => {
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, documentStructure: createDocumentStructureProfile('volume'), title: 'History fixture', sections: [
        { id: 'history-section', title: '', blocks: [{ id: 'history-block', type: 'paragraph', content: 'Original paragraph' }] },
      ] });
    });
    const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor').first();
    await expect(author).toBeVisible();
    await author.evaluate(element => element.setAttribute('data-history-author', 'retained'));
    const switcher = page.locator('.focus-workspace-switcher');
    if (mode === 'integrated') {
      await switcher.getByRole('button', { name: /^Workspace:/ }).click();
      const option = switcher.locator('[data-workspace-option="publication"]');
      await expect(option).not.toHaveAttribute('aria-disabled', 'true');
      await option.click();
    } else {
      await page.locator('.focus-primary-menu-button').click();
      await page.getByRole('dialog', { name: 'Manuscript menu' }).getByRole('button', { name: 'Publication editor', exact: true }).click();
    }
    const canvas = page.locator('.publication-document-canvas');
    const editor = canvas.locator('.omi-continuous-tiptap-editor').first();
    const paragraph = editor.locator('> p[data-block-id="history-block"]');
    await expect(paragraph).toBeVisible();
    await editor.evaluate(element => element.setAttribute('data-history-dtp', 'retained'));
    const authorContent = () => author.evaluate(element => JSON.stringify((element as HTMLElement & { editor: Editor }).editor.getJSON()));
    const frozenAuthor = await authorContent();
    const menu = page.locator('.publication-command-menu');
    const edit = menu.getByRole('button', { name: mode === 'integrated' ? 'Workspace commands: Edit' : 'Publication commands: Edit', exact: true });
    await paragraph.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' EDITED');
    await expect(paragraph).toContainText('Original paragraph EDITED');
    await edit.click();
    const undo = menu.locator('[data-editor-history-command="undo"]');
    const redo = menu.locator('[data-editor-history-command="redo"]');
    await expect(undo).toBeEnabled();
    await expect(redo).toBeDisabled();
    await undo.click();
    await expect(paragraph).toHaveText('Original paragraph');
    await expect(editor).toBeFocused();
    await edit.click();
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(paragraph).toHaveText('Original paragraph EDITED');
    await expect(editor).toBeFocused();
    await expect(editor).toHaveAttribute('data-history-dtp', 'retained');
    expect(await authorContent()).toBe(frozenAuthor);
    await expect.poll(() => page.evaluate(async () => JSON.stringify((await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript.sections))).toContain('Original paragraph EDITED');
    if (mode === 'integrated') {
      await switcher.getByRole('button', { name: /^Workspace:/ }).click();
      await switcher.locator('[data-workspace-option="manuscript"]').click();
    } else {
      const drawer = page.getByRole('dialog', { name: 'Manuscript menu' });
      await drawer.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
      await drawer.locator('[data-home-navigation]').click();
    }
    await expect(canvas).toHaveCount(0);
    await expect(author).toBeVisible();
    await expect(author).toHaveAttribute('data-history-author', 'retained');
    await expect(author).toContainText('Original paragraph EDITED');
  });
}
