import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test.beforeEach(async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
});

test('standalone source file keeps UTF-8 BOM, indentation and line endings on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const buffer = Buffer.from('\uFEFFif True:\r\n    print("árvíz")\r\n');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'sample.py', mimeType: 'text/plain', buffer });
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('python');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Find and replace' }).click();
  await expect(dialog.locator('.cm-search')).toBeVisible();
  await dialog.locator('.cm-search input').first().press('Escape');
  await expect(dialog.locator('.cm-search')).toHaveCount(0);
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save file' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('sample.py');
  expect(await readFile(await file.path())).toEqual(buffer);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('manuscript code is literal, editable in place and undoable', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Original');
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  await dialog.getByLabel('Language', { exact: true }).selectOption('html');
  const source = '<script>example()</script>\n  <b>text</b>';
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText(source);
  await dialog.getByRole('button', { name: 'Insert into manuscript' }).click();
  await expect(dialog).toHaveCount(0);
  const block = editor.locator('pre code.language-html');
  await expect(block).toHaveText(source);
  expect(await block.textContent()).toBe(source);
  await expect(editor.locator('script')).toHaveCount(0);
  await expect(editor).toContainText('Original');
  await block.dblclick();
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('html');
  await dialog.locator('.cm-content').press('Control+End');
  await page.keyboard.insertText('!');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await expect(block).toHaveText(source + '!');
  await expect(editor.locator('pre')).toHaveCount(1);
  await editor.press('Control+z');
  await expect(block).toHaveText(source);
});

test('Insert menu keeps unsaved work on cancel and blocks stale manuscript changes', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.locator('.focus-insert-menu-trigger:visible').first().click();
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  await dialog.getByLabel('File name').fill('article.tei');
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('xml');
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText('<p>draft</p>');
  await dialog.getByRole('button', { name: 'Wrap lines' }).click();
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(dialog.locator('.cm-content')).toHaveText('');
  await dialog.getByRole('button', { name: 'Redo' }).click();
  page.once('dialog', message => message.dismiss());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog.locator('.cm-content')).toHaveText('<p>draft</p>');
  await page.evaluate(async () => {
    const path = '/src/editor/useFormattingEditor.ts';
    const { useFormattingStore } = await import(path);
    useFormattingStore.getState().target.editor.commands.insertContent('Concurrent edit');
  });
  await dialog.getByRole('button', { name: 'Insert into manuscript' }).click();
  await expect(dialog.getByRole('alert')).toContainText('manuscript');
  await expect(dialog.locator('.cm-content')).toHaveText('<p>draft</p>');
  await expect(editor).toContainText('Concurrent edit');
  await expect(editor.locator('pre')).toHaveCount(0);
  page.once('dialog', message => message.accept());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});
