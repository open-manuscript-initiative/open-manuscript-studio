import type { Editor } from '@tiptap/core';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

for (const mode of ['integrated', 'standalone'] as const) {
  test(`${mode} publication changes preserve earlier author undo and redo across repeated returns`, async ({ page }) => {
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, documentStructure: createDocumentStructureProfile('volume'), title: 'Deferred history fixture', sections: [
        { id: 'deferred-history-section', title: '', blocks: ['a', 'b', 'c'].map(id => ({ id, type: 'paragraph', content: `Paragraph ${id}` })) },
      ] });
    });
    const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor').first();
    await expect(author).toBeVisible();
    await author.evaluate(element => element.setAttribute('data-deferred-history-owner', 'retained'));
    expect(await author.evaluate(element => (element as HTMLElement & { editor: Editor }).editor.can().undo())).toBe(false);
    const middle = author.locator('> p[data-block-id="b"]');
    await middle.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' AUTHOR');
    await expect(middle).toHaveText('Paragraph b AUTHOR');
    const switcher = page.locator('.focus-workspace-switcher');
    const open = async () => {
      if (mode === 'integrated') {
        await switcher.getByRole('button', { name: /^Workspace:/ }).click();
        const option = switcher.locator('[data-workspace-option="publication"]');
        await expect(option).not.toHaveAttribute('aria-disabled', 'true');
        await option.click();
      } else {
        await page.locator('.focus-primary-menu-button').click();
        await page.getByRole('dialog', { name: 'Manuscript menu' }).getByRole('button', { name: 'Publication editor', exact: true }).click();
      }
      await expect(page.locator('.publication-document-canvas')).toBeVisible();
    };
    const close = async () => {
      if (mode === 'integrated') {
        await switcher.getByRole('button', { name: /^Workspace:/ }).click();
        await switcher.locator('[data-workspace-option="manuscript"]').click();
      } else {
        const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
        await menu.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
        await menu.locator('[data-home-navigation]').click();
      }
      await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
      await expect(author).toBeVisible();
      await expect(author).toHaveAttribute('data-deferred-history-owner', 'retained');
    };
    const canonical = () => page.evaluate(async () => JSON.stringify((await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript.sections));
    await open();
    for (const id of ['a', 'c']) {
      const target = page.locator(`.publication-document-canvas .omi-continuous-tiptap-editor > p[data-block-id="${id}"]`);
      await target.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' PRINT');
      await expect(target).toHaveText(`Paragraph ${id} PRINT`);
    }
    await close();
    await expect(middle).toHaveText('Paragraph b AUTHOR');
    await middle.click();
    const controls = page.locator('.focus-history-controls:visible');
    await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
    await expect(middle).toHaveText('Paragraph b');
    for (const id of ['a', 'c']) await expect(author.locator(`> p[data-block-id="${id}"]`)).toHaveText(`Paragraph ${id} PRINT`);
    await expect.poll(canonical).not.toContain('AUTHOR');
    // A view-only DTP round trip must not clear an existing redo branch.
    await open();
    await close();
    await middle.click();
    const redo = controls.getByRole('button', { name: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', exact: true });
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(middle).toHaveText('Paragraph b AUTHOR');
    for (const id of ['a', 'c']) await expect(author.locator(`> p[data-block-id="${id}"]`)).toHaveText(`Paragraph ${id} PRINT`);
    await expect.poll(canonical).toContain('AUTHOR');
    expect(await author.evaluate(element => (element as HTMLElement & { editor: Editor }).editor.isEditable)).toBe(true);
  });
}
