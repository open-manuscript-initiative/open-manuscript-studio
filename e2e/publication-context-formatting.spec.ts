import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('publication context toolbar formats selected text and paragraphs without replacing the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, sections: [{
      id: 'format-study', title: 'Format trial', blocks: [{
        id: 'format-body', type: 'paragraph',
        content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Context toolbar trial' }] }] }),
      }],
    }] });
  });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const editor = menu.locator('.publication-style-editor');
  const canvas = editor.locator('.publication-document-canvas');
  const toolbar = editor.locator('.publication-context-formatting');
  await canvas.evaluate(element => element.setAttribute('data-format-canvas', 'retained'));
  const paragraph = canvas.locator('.omi-continuous-tiptap-editor p').filter({ hasText: 'Context toolbar trial' }).first();
  await paragraph.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect(toolbar.getByRole('button', { name: 'Character formatting', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await toolbar.getByRole('button', { name: 'Bold / strong', exact: true }).click();
  await expect(paragraph.locator('strong')).toHaveText('Context toolbar trial');
  await toolbar.getByRole('button', { name: 'Paragraph formatting', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Paragraph formatting', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await toolbar.getByRole('button', { name: 'Align center', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Align center', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas).toHaveAttribute('data-format-canvas', 'retained');
  await toolbar.getByRole('button', { name: 'Character formatting', exact: true }).click();
  await expect(toolbar.getByRole('button', { name: 'Bold / strong', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await paragraph.click();
  await page.keyboard.press('End');
  await toolbar.getByRole('button', { name: 'Special characters', exact: true }).click();
  const picker = toolbar.locator('.publication-special-characters');
  await picker.getByRole('button', { name: 'U+2014', exact: true }).click();
  await expect(paragraph).toHaveText('Context toolbar trial—');
  await picker.getByRole('textbox', { name: 'Unicode code point' }).fill('U+03A9');
  await picker.getByRole('button', { name: 'Insert character', exact: true }).click();
  await expect(paragraph).toHaveText('Context toolbar trial—Ω');
  await picker.getByRole('textbox', { name: 'Unicode code point' }).fill('D800');
  await picker.getByRole('button', { name: 'Insert character', exact: true }).click();
  await expect(picker.getByRole('alert')).toBeVisible();
  await expect(paragraph).toHaveText('Context toolbar trial—Ω');
  await page.setViewportSize({ width: 393, height: 851 });
  await expect(toolbar).toHaveCount(0);
  await expect(canvas).toBeVisible();
});
