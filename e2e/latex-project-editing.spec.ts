import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';
import { createStoreZip, textZipEntry } from '../src/services/simpleZip';
import { OdtZip } from '../src/services/odtZip';

async function open(page: Page) {
  await installMockStudioApi(page, { workflowRole: 'researcher', authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const manuscript = page.locator('.omi-continuous-tiptap-editor').first();
  await manuscript.click();
  await page.keyboard.insertText('Original');
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  return { manuscript, dialog, button, input: dialog.locator('input[type=file]').first(),
    cm: dialog.locator('.tex-draft .cm-content'), preview: dialog.locator('aside'), apply: button('Apply to manuscript') };
}

test('LaTeX drafts reject stale or invalid previews and keep the last local edits until confirmed', async ({ page }) => {
  const { dialog, manuscript, button, input, cm, preview, apply } = await open(page);
  const original = '% 📝 preserved\r\n\\section{Result}\r\n\r\nBody text.\n';
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(preview.locator('h3')).toHaveText('Result');
  await button('Edit source').click();
  await cm.press('Control+Home');
  await page.keyboard.insertText('% OMI:1\n');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('alert')).toContainText('preview could not be updated');
  await expect(preview.locator('h3')).toHaveCount(0);
  await button('Undo file edit').click();
  await expect(preview.locator('h3')).toHaveText('Result');
  await cm.press('Control+End');
  await cm.press('ArrowUp');
  await cm.press('Home');
  await page.keyboard.insertText('New ');
  await expect(preview).toContainText('New Body text.');
  const download = page.waitForEvent('download');
  await button('Save .tex').click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe(original.replace('Body', 'New Body'));
  page.once('dialog', prompt => prompt.dismiss());
  await button('Cancel import').click();
  await expect(cm).toContainText('New Body');
  await expect(manuscript).not.toContainText('New Body');
  await apply.click();
  await expect(manuscript).toContainText('New Body text.');
  await manuscript.press('Control+z');
  await expect(manuscript).not.toContainText('New Body');
  await expect(manuscript).toContainText('Original');
});

test('LaTeX ZIP changes resolve across files, keep separate undo and preserve attachments', async ({ page }) => {
  const { dialog, button, input, cm, preview, apply, manuscript } = await open(page);
  const main = '\\documentclass{article}\r\n\\usepackage{authors}\r\n\\begin{document}\r\n\\input{parts/one}\r\n\\end{document}\r\n';
  const macros = '\\newcommand{\\authorname}[1]{\\textbf{#1}}';
  const chapter = '\\authorname{Anna}';
  const zip = createStoreZip([textZipEntry('main.tex', main), textZipEntry('authors.sty', macros),
    textZipEntry('parts/one.tex', chapter), textZipEntry('refs.bib', '@book{History,year={2025}}'),
    { name: 'assets/sample.dat', bytes: Uint8Array.of(0, 7, 255) }]);
  await input.setInputFiles({ name: 'source.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(preview).toContainText('Anna');
  await button('Edit source').click();
  const select = dialog.getByRole('combobox', { name: 'Source', exact: true });
  await select.selectOption('parts/one.tex');
  await cm.press('Control+a');
  await page.keyboard.insertText('\\authorname{Judit}');
  await expect(preview).toContainText('Judit');
  await select.selectOption('authors.sty');
  await cm.press('Control+a');
  const next = macros.replace('textbf', 'textit');
  await page.keyboard.insertText(next);
  await expect(preview.getByText('Judit', { exact: true })).toHaveCSS('font-style', 'italic');
  await select.selectOption('parts/one.tex');
  await button('Undo file edit').click();
  await expect(preview.getByText('Anna', { exact: true })).toHaveCSS('font-style', 'italic');
  await button('Redo file edit').click();
  await expect(preview).toContainText('Judit');
  await select.selectOption('refs.bib');
  await cm.press('Control+End');
  await page.keyboard.insertText('\n% reference note');
  await expect(dialog).toContainText('Edited files · 3');
  await button('Reset file').click();
  await expect(dialog).toContainText('Edited files · 2');
  const download = page.waitForEvent('download');
  await button('Save ZIP').click();
  const saved = new OdtZip(Uint8Array.from(await readFile(await (await download).path())).buffer);
  expect(await saved.text('main.tex')).toBe(main);
  expect(await saved.text('parts/one.tex')).toBe(chapter.replace('Anna', 'Judit'));
  expect(await saved.text('authors.sty')).toBe(next);
  expect(await saved.text('refs.bib')).toBe('@book{History,year={2025}}');
  expect([...await saved.data('assets/sample.dat')]).toEqual([0, 7, 255]);
  await apply.click();
  await expect(manuscript.locator('em')).toHaveText('Judit');
});

test('LaTeX completion uses the edited bibliography in another draft file', async ({ page }) => {
  const { button, input, dialog, cm } = await open(page);
  await input.setInputFiles([
    { name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from('See \\cite{New}') },
    { name: 'refs.bib', mimeType: 'text/plain', buffer: Buffer.from('@book{OldKey,title={Old}}') },
  ]);
  await button('Edit source').click();
  const files = dialog.getByRole('combobox', { name: 'Source', exact: true });
  await files.selectOption('refs.bib');
  await cm.press('Control+a');
  await page.keyboard.insertText('@book{NewHistory,title={History}}');
  await files.selectOption('main.tex');
  await cm.press('Control+End');
  await cm.press('ArrowLeft');
  await cm.press('Control+Space');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^NewHistory$/ }).click({ timeout: 15000 });
  await expect(cm).toHaveText('See \\cite{NewHistory}');
});

test('LaTeX footnotes survive undo, redo, rich editing and updated source download', async ({ page }) => {
  const { dialog, manuscript, button, input, preview, apply } = await open(page);
  const original = '% Original\r\nBody\\footnote{First \\textit{book}.} text.\r\n';
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(preview.locator('.tex-notes')).toContainText('First book.');
  await expect(manuscript.locator('[data-omi-note]')).toHaveCount(0);
  await apply.click();
  const anchor = manuscript.locator('[data-omi-note]');
  await expect(anchor).toHaveCount(1);
  const id = await anchor.getAttribute('data-note-id');
  await manuscript.press('Control+z');
  await expect(anchor).toHaveCount(0);
  await manuscript.press('Control+Shift+z');
  await expect(anchor).toHaveAttribute('data-note-id', id!);
  await anchor.click();
  const body = page.locator('.omi-note-rich-editor:visible').first();
  await expect(body).toHaveText('First book.');
  await expect(body.locator('em')).toHaveText('book');
  await body.press('Control+Home');
  await page.keyboard.insertText('New & ');
  await expect(body).toHaveText('New & First book.');
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await expect(dialog.locator('.tex-notes')).toContainText('New & First book.');
  for (const [command, expected] of [['Updated .tex', original.replace('First', 'New \\& First')], ['Stored .tex', original]] as const) {
    const download = page.waitForEvent('download');
    page.once('dialog', confirm => confirm.accept());
    await button(command).click();
    expect(await readFile(await (await download).path(), 'utf8')).toBe(expected);
  }
});
