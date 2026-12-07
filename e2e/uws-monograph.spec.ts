import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

for (const chapters of [1, 3]) {
  test(chapters + '-chapter monograph retains every live owner and its edits across print and return', async ({ page }) => {
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async chapters => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, documentStructure: createDocumentStructureProfile('volume', 'monograph'),
        sections: Array.from({ length: chapters }, (_, i) => ({ id: 'chapter-' + i, title: 'Chapter ' + i,
          blocks: [{ id: 'body-' + i, type: 'paragraph', content: 'Chapter body ' + i }] })) });
    }, chapters);
    const editors = page.locator('.omi-continuous-tiptap-editor');
    await expect(editors).toHaveCount(chapters);
    for (let i = 0; i < chapters; i++) await editors.nth(i).evaluate((node, id) => { node.setAttribute('data-original-chapter', String(id)); }, i);
    const switcher = page.locator('.focus-workspace-switcher');
    await switcher.getByRole('button', { name: /^Workspace:/ }).click();
    const option = switcher.locator('[data-workspace-option="publication"]');
    await expect(option).not.toHaveAttribute('aria-disabled', 'true');
    await option.click();
    const canvas = page.locator('.publication-document-canvas');
    await expect(canvas.locator('[data-original-chapter]')).toHaveCount(chapters);
    await expect(editors).toHaveCount(chapters);
    const paragraph = page.locator('.omi-continuous-tiptap-editor [data-block-id="body-' + (chapters - 1) + '"]');
    await paragraph.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' in print');
    await switcher.getByRole('button', { name: /^Workspace:/ }).click();
    await switcher.locator('[data-workspace-option="manuscript"]').click();
    await expect(canvas).toHaveCount(0);
    await expect(page.locator('.omi-authoring-workspace [data-original-chapter]')).toHaveCount(chapters);
    await expect(paragraph).toHaveText('Chapter body ' + (chapters - 1) + ' in print');
    await paragraph.click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(paragraph).toHaveText('Chapter body ' + (chapters - 1));
  });
}
