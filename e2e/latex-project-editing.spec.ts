import { readFile } from 'node:fs/promises';
import type { Editor } from '@tiptap/core';
import { expect, test, type Locator, type Page } from '@playwright/test';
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

// Chromium can move the DOM caret before ProseMirror updates its selection.
// Both must reach the end before a keyboard or toolbar command uses it.
async function moveToNoteEnd(editor: Locator) {
  await editor.press('Control+End');
  await expect.poll(() => editor.evaluate(element => {
    const selection = document.getSelection();
    if (!selection?.anchorNode || !element.contains(selection.anchorNode)) return null;
    const tail = document.createRange();
    tail.selectNodeContents(element);
    tail.setStart(selection.anchorNode, selection.anchorOffset);
    const { doc, selection: caret } = (element as HTMLElement & { editor: Editor }).editor.state;
    return tail.toString() === '' && caret.empty && caret.from === doc.content.size - 1;
  })).toBe(true);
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

test('LaTeX project bibliography and native citation edits return to separate ZIP files after undo and redo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const { dialog, button, input, preview, apply, manuscript } = await open(page);
  const main = '\\begin{document}\nSee \\cite[42]{work}.\\footnote{Also \\cite{work}.}\n\\bibliography{refs}\n\\end{document}';
  const bib = '% Preserve\r\n@book{work, author={Kiss, Anna}, title={Old title}, year=2009}\r\n';
  const extra = '@book{work,title={Unrelated}}';
  const zip = createStoreZip([textZipEntry('main.tex', main), textZipEntry('refs.bib', bib), textZipEntry('other.bib', extra)]);
  await input.setInputFiles({ name: 'paper.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(preview.locator('.tex-bibliography summary')).toContainText('1 / 1');
  await preview.locator('.tex-bibliography summary').click();
  await expect(preview.locator('.tex-bibliography')).toContainText('Old title');
  await expect(preview).not.toContainText('Unrelated');
  await expect(preview.locator('.tex-notes')).toContainText('Kiss');
  await apply.click();
  const citation = manuscript.locator('[data-omi-citation]');
  await expect(citation).toContainText('Kiss');
  await manuscript.press('Control+z');
  await expect(citation).toHaveCount(0);
  await manuscript.press('Control+Shift+z');
  await expect(citation).toContainText('Kiss');
  await citation.click();
  const card = page.locator('.omi-citation-editor-card:visible').first();
  await expect(card).toContainText('Old title');
  await card.getByLabel('Locator', { exact: true }).fill('67');
  await expect(citation).toContainText('67');
  await card.getByRole('button', { name: 'Close citation editor' }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.getByRole('button', { name: 'References', exact: true }).click();
  await expect(page.locator('.omi-reference-item')).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit reference', exact: true }).click();
  const editor = page.locator('.omi-reference-editor');
  await editor.getByPlaceholder('Title of the cited work').fill('Revised title');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.omi-reference-item')).toContainText('Revised title');
  await page.locator('.studio-menu-navigation-toggle').click();
  await page.locator('[data-home-navigation]').click();
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await expect(dialog.locator('aside')).toContainText('67');
  for (const original of [false, true]) {
    const download = page.waitForEvent('download');
    page.once('dialog', confirm => confirm.accept());
    await button(original ? 'Stored .zip' : 'Updated .zip').click();
    const saved = new OdtZip(Uint8Array.from(await readFile(await (await download).path())).buffer);
    expect(await saved.text('main.tex')).toBe(original ? main : main.replace('42', '67'));
    expect(await saved.text('refs.bib')).toBe(original ? bib : bib.replace('Old title', 'Revised title'));
    expect(await saved.text('other.bib')).toBe(extra);
  }
  expect(errors).toEqual([]);
});

test('LaTeX cross-references can be retargeted in the manuscript after undo and redo', async ({ page }) => {
  const { button, input, preview, apply, manuscript } = await open(page);
  const original = '\\section{Origins}\\label{sec:one}\nSee \\ref{sec:two} and \\eqref{eq:sum}.\n' +
    '\\section{Findings}\n\\label{sec:two}\n\\begin{equation}\nx+y=3\\label{eq:sum}\n\\end{equation}\n';
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(preview.locator('.tex-cross-references summary')).toContainText('2 / 3');
  await apply.click();
  const links = manuscript.locator('[data-omi-cross-reference]');
  await expect(links).toHaveCount(2);
  await expect(links.last()).toHaveText('(1)');
  await manuscript.press('Control+z');
  await expect(links).toHaveCount(0);
  await manuscript.press('Control+Shift+z');
  await expect(links).toHaveCount(2);
  await expect(links.last()).toHaveText('(1)');
  await links.first().click();
  const card = page.locator('.omi-xref-editor-card:visible').first();
  const target = card.locator('select').first();
  await expect(target.locator('option:checked')).toContainText('Findings');
  const next = target.locator('option').filter({ hasText: 'Origins' }).first();
  await target.selectOption(await next.getAttribute('value') as string);
  await expect(target.locator('option:checked')).toContainText('Origins');
  await card.locator('select').last().selectOption('label-number');
  await expect(links.first()).toContainText('Section');
  await card.locator('header button').click();
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  for (const [command, expected] of [['Updated .tex', original.replace('\\ref{sec:two}', '\\autoref{sec:one}')], ['Stored .tex', original]] as const) {
    const download = page.waitForEvent('download');
    page.once('dialog', confirm => confirm.accept());
    await button(command).click();
    expect(await readFile(await (await download).path(), 'utf8')).toBe(expected);
  }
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

test('LaTeX split notes retain two paragraphs, editable citation keys and inserted math in the updated file', async ({ page }) => {
  const { dialog, manuscript, button, input, preview, apply } = await open(page);
  const original = 'Body\\footnotemark[15].\r\n\r\nOther text.\r\n\r\n\\footnotetext[15]{Intro \\(x^2\\).\r\n\r\nSee \\cite[42]{work_a}.}\r\n';
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(preview.locator('.tex-notes')).toContainText('See [work_a, 42].');
  await expect(preview.locator('.tex-notes math')).toHaveCount(1);
  await apply.click();
  const anchor = manuscript.locator('[data-omi-note]');
  await expect(anchor).toHaveCount(1);
  await anchor.click();
  const editor = page.locator('.omi-note-rich-editor:visible').first();
  await expect(editor.locator('p')).toHaveCount(2);
  const key = editor.locator('[data-omi-note-tex="omiLatexCitation"]');
  await expect(key).toHaveText('\\cite[42]{work_a}');
  // Mark boundaries can be extra left-arrow stops in Chromium. Select
  // the precise character as a user would with the mouse.
  await editor.focus();
  await key.evaluate(element => {
    const text = element.firstChild!;
    const start = text.textContent!.indexOf('work_a') + 'work_'.length;
    document.getSelection()!.setBaseAndExtent(text, start, text, start + 1);
  });
  // Chromium updates the DOM before ProseMirror receives selectionchange.
  // Wait for the editor selection as well before sending either keystroke.
  await expect.poll(() => editor.evaluate(element => {
    const { doc, selection } = (element as HTMLElement & { editor: Editor }).editor.state;
    return [document.getSelection()?.toString(), doc.textBetween(selection.from, selection.to)];
  })).toEqual(['a', 'a']);
  await page.keyboard.insertText('b');
  await expect(key).toHaveText('\\cite[42]{work_b}');
  // Check that Chromium has actually moved the caret out of the
  // citation before starting a new paragraph.
  await moveToNoteEnd(editor);
  await page.keyboard.press('Enter');
  await expect(editor.locator('p')).toHaveText(['Intro x^2.', 'See \\cite[42]{work_b}.', '']);
  await page.keyboard.insertText('Sum ');
  await expect(editor.locator('p').last()).toHaveText('Sum');
  const controls = page.locator('.omi-note-tex:visible').first();
  await controls.locator('summary').click();
  const insert = controls.getByRole('button', { name: 'Insert' });
  await controls.locator('input').fill('\\[\\input{file}\\]');
  await expect(insert).toBeDisabled();
  await controls.locator('input').fill('\\[a+b\\]');
  await insert.click();
  await expect(editor.locator('[data-omi-note-tex="omiNoteDisplayMath"]')).toHaveText('a+b');
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await expect(dialog.locator('.tex-notes math')).toHaveCount(2);
  await expect(dialog.locator('.tex-notes')).toContainText('See [work_b, 42].');
  const download = page.waitForEvent('download');
  page.once('dialog', confirm => confirm.accept());
  await button('Updated .tex').click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe(
    original.replace('work_a}.}', 'work_b}.\r\n\r\nSum \\[a+b\\]}'));
});

test('LaTeX fixed and nested footnotes can be renumbered and edited after undo and redo', async ({ page }) => {
  const { dialog, manuscript, button, input, preview, apply } = await open(page);
  const original = 'A\\footnote[42]{Outer\\footnote[7]{\\textit{Inner}} end} B\\footnote{Next}.\r\n';
  await input.setInputFiles({ name: 'notes.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(preview.locator('.tex-notes sup')).toHaveText(['42', '7', '1']);
  await apply.click();
  const anchors = manuscript.locator('[data-omi-note]');
  await expect(anchors).toHaveText(['42', '1']);
  await manuscript.press('Control+z');
  await expect(anchors).toHaveCount(0);
  await manuscript.press('Control+Shift+z');
  await expect(anchors).toHaveText(['42', '1']);
  await anchors.first().click();
  const body = page.locator('.omi-note-rich-editor:visible').first();
  const nested = body.locator('[data-omi-nested-footnote]');
  await expect(nested.locator('em')).toHaveText('Inner');
  const field = body.locator('xpath=ancestor::div[contains(@class,"omi-note-rich-body")]').getByRole('spinbutton');
  await expect(field).toHaveValue('42');
  await field.fill('12');
  await expect(anchors).toHaveText(['12', '1']);
  await nested.locator('em').click();
  await expect(field).toHaveValue('7');
  await field.fill('');
  await expect(anchors).toHaveText(['12', '2']);
  await nested.locator('em').dblclick();
  await expect.poll(() => body.evaluate(element => {
    const { doc, selection } = (element as HTMLElement & { editor: Editor }).editor.state;
    return [document.getSelection()?.toString(), doc.textBetween(selection.from, selection.to)];
  })).toEqual(['Inner', 'Inner']);
  await page.keyboard.insertText('New & revised');
  await expect(nested.locator('em')).toHaveText('New & revised');
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await expect(dialog.locator('.tex-notes sup')).toHaveText(['12', '1', '2']);
  const downloaded = page.waitForEvent('download');
  page.once('dialog', confirm => confirm.accept());
  await button('Updated .tex').click();
  expect(await readFile(await (await downloaded).path(), 'utf8')).toBe(
    original.replace('[42]', '[12]').replace('[7]', '').replace('Inner', 'New \\& revised'));
});

test('A manuscript note can gain a nested numbered footnote from the header', async ({ page }) => {
  const { dialog, manuscript, button, input, apply } = await open(page);
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from('A\\footnote{Outer}.') });
  await apply.click();
  await manuscript.locator('[data-omi-note]').click();
  const body = page.locator('.omi-note-rich-editor:visible').first();
  await body.getByText('Outer', { exact: true }).click();
  await moveToNoteEnd(body);
  await page.locator('.focus-insert-note-button:visible').first().click();
  await page.keyboard.insertText('New child');
  await expect(body.locator('[data-omi-nested-footnote]')).toHaveText('New child');
  await page.getByRole('spinbutton', { name: 'Nested footnote number' }).first().fill('37');
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await expect(dialog.locator('.tex-notes sup')).toHaveText(['1', '37']);
  const downloaded = page.waitForEvent('download');
  page.once('dialog', confirm => confirm.accept());
  await button('Updated .tex').click();
  expect(await readFile(await (await downloaded).path(), 'utf8')).toBe('A\\footnote{Outer\\footnote[37]{New child}}.');
});

test('Linked LaTeX keys update note and table targets and only the selected bibliography', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const { dialog, button, input, preview, apply, manuscript } = await open(page);
  const main = '\\section{Origins}\\label{one}\n\\Cref{one,two}.\\footnote{See \\nameref{two} and \\cite{used}.}\n' +
    '\\section{Findings}\\label{two}\n\\begin{table}\n\\begin{tabular}{lr}\nA & \\ref{two} \\\\\n\\end{tabular}\n' +
    '\\caption{From \\cref{one,two}}\\label{tab}\n\\end{table}\n\\bibliography{a,b}\n';
  const bib = '@book{used,title={Source}}\n@book{unused,title={Remove}}\n';
  const zip = createStoreZip([textZipEntry('main.tex', main), textZipEntry('a.bib', bib), textZipEntry('b.bib', '% More\n')]);
  await input.setInputFiles({ name: 'study.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await expect(preview.locator('.tex-cross-references summary')).toContainText('6 / 3');
  await apply.click();
  const group = manuscript.locator('[data-omi-cross-reference]');
  await expect(group).toHaveCount(1);
  await manuscript.press('Control+z');
  await expect(group).toHaveCount(0);
  await manuscript.press('Control+Shift+z');
  await expect(group).toHaveCount(1);
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await button('Links and bibliography').click();
  const panel = dialog.locator('.tex-link-tools');
  const label = panel.getByLabel('LaTeX label');
  await label.selectOption({ label: 'two' });
  await panel.getByLabel('New key').first().fill('sec:findings');
  await panel.getByRole('button', { name: 'Rename' }).first().click();
  await expect(label).toContainText('sec:findings');
  await panel.getByRole('combobox', { name: 'Reference', exact: true }).selectOption({ label: '3 · sec:findings' });
  await panel.getByLabel('Destination').selectOption({ label: 'one' });
  await button('Change destination').click();
  await expect(panel.getByRole('combobox', { name: 'Reference', exact: true })).toContainText('3 · one');
  const entries = panel.getByRole('combobox', { name: 'Record', exact: true });
  await entries.selectOption({ label: 'used · Source' });
  await expect(button('Delete record')).toBeDisabled();
  await panel.getByLabel('New key').last().fill('book:source');
  await panel.getByRole('button', { name: 'Rename' }).last().click();
  await expect(entries).toContainText('book:source');
  await entries.selectOption({ label: 'unused · Remove' });
  page.once('dialog', confirm => confirm.accept());
  await button('Delete record').click();
  await expect(entries).not.toContainText('unused');
  await panel.getByLabel('Bibliography file').selectOption({ label: 'b.bib' });
  await panel.getByLabel('New key').last().fill('created');
  await panel.getByLabel('Record title').fill('New & revised');
  await button('Create record').click();
  await expect(panel.getByLabel('Bibliography file')).toHaveValue(/.+/);
  await panel.getByLabel('Bibliography file').selectOption({ label: 'b.bib' });
  await expect(entries).toContainText('created');
  for (const original of [false, true]) {
    const download = page.waitForEvent('download');
    page.once('dialog', confirm => confirm.accept());
    await button(original ? 'Stored .zip' : 'Updated .zip').click();
    const saved = new OdtZip(Uint8Array.from(await readFile(await (await download).path())).buffer);
    expect(await saved.text('main.tex')).toBe(original ? main : main.replaceAll('two', 'sec:findings').replace('nameref{sec:findings}', 'nameref{one}').replace('{used}', '{book:source}'));
    expect(await saved.text('a.bib')).toBe(original ? bib : '@book{book:source,title={Source}}\n\n');
    expect(await saved.text('b.bib')).toBe(original ? '% More\n' : '% More\n@book{created,\n  title = {New \\& revised}\n}\n');
  }
  expect(errors).toEqual([]);
});

test('LaTeX code tools and manuscript share one editable document, history and preview', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const { dialog, button, preview, apply, manuscript } = await open(page);
  const source = dialog.locator('.cm-content');
  const first = await source.elementHandle();
  const original = await source.innerText();
  await button('Code editor').click();
  await expect(dialog.locator('.code-options')).toBeVisible();
  await button('Find and replace').click();
  await expect(dialog.locator('.cm-search')).toBeVisible();
  await dialog.locator('.cm-search input').first().press('Escape');
  await source.press('Control+a');
  await page.keyboard.insertText(original.replace('Original', 'Revised \\footnote{Shared note}'));
  await expect(preview).toContainText('Shared note');
  await button('Code editor').click();
  await expect(dialog.locator('.code-options')).toBeHidden();
  expect(await first!.evaluate(node => node.isConnected)).toBe(true);
  await source.press('Control+z');
  await expect(source).toContainText('Original');
  await button('Code editor').click();
  await source.press('Control+Shift+z');
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(manuscript).toContainText('Revised');
  expect(errors).toEqual([]);
});

test('A code editor draft and the LaTeX source round trip changes before explicit import', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const { button, manuscript } = await open(page);
  await button('Close').click();
  await manuscript.click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const code = page.getByRole('dialog', { name: 'Code editor' });
  await code.getByLabel('Language', { exact: true }).selectOption('latex');
  const buffer = code.locator('.cm-content');
  await buffer.click();
  await page.keyboard.insertText('\\section{Origins}\\label{one}\nText.\\footnote{See \\nameref{one}.}');
  await code.getByRole('button', { name: 'LaTeX source' }).click();
  const tex = page.getByRole('dialog', { name: 'LaTeX source' });
  const draft = tex.locator('.tex-draft .cm-content');
  await expect(tex.locator('aside h3')).toHaveText('Origins');
  await draft.press('Control+End');
  await page.keyboard.insertText(' More.');
  await button('Close').click();
  await expect(buffer).toContainText('More.');
  await expect(manuscript).not.toContainText('Origins');
  await buffer.press('Control+End');
  await page.keyboard.insertText(' Final.');
  await code.getByRole('button', { name: 'LaTeX source' }).click();
  await expect(draft).toContainText('More. Final.');
  await button('Apply to manuscript').click();
  await expect(manuscript).toContainText('Origins');
  await expect(manuscript).toContainText('More. Final.');
  await expect(code).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('LaTeX runtime preview keeps opaque regions in order and reopens the full source without duplicating the import', async ({ page }) => {
  const { dialog, button, input, cm, preview, apply, manuscript } = await open(page);
  const raw = '\\begin{vendor}[x]\r\n\\private{Unconverted}\r\n\\end{vendor}';
  const original = '\\newcounter{row}\r\n\\def\\nextrow{\\stepcounter{row}\\arabic{row}}\r\n' +
    '\\begin{document}\r\nRow \\nextrow.\r\n\r\n' + raw + '\r\n\r\nRow \\nextrow.\r\n\\end{document}\r\n';
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(preview).toContainText('Row 2.');
  await expect(preview).toContainText(/Row 1\.[\s\S]*Retained LaTeX[\s\S]*Row 2\./);
  await preview.locator('.tex-retained summary').click();
  await button('Edit in source').click();
  await expect(cm).toBeVisible();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('\\begin{vendor}[x]');
  await apply.click();
  await expect(manuscript).toContainText('Row 2.');
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await expect(dialog.locator('aside')).not.toContainText('Unconverted');
  page.once('dialog', confirm => confirm.accept());
  await button('Edit full source copy').click();
  await expect(cm).toContainText('Unconverted');
  await expect(apply).toHaveCount(0);
  const download = page.waitForEvent('download');
  await button('Save .tex').click();
  expect(await readFile(await (await download).path(), 'utf8')).toBe(original);
  await button('Back to manuscript').click();
  await expect(apply).toBeVisible();
});

test('LaTeX sync reviews omitted regions at publication and edits the existing manuscript once', async ({ page }) => {
  test.setTimeout(90000);
  const { dialog, button, input, cm, apply, manuscript } = await open(page);
  const original = '\\section{Details}\n\nFirst.\n\n\\vendor{private}\n\nSecond.';
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(dialog.locator('aside')).toContainText('Second.');
  await apply.click();
  await expect(manuscript).toContainText('Second.');
  const check = () => page.evaluate(async () => {
    const { beforePublication } = await import('/src/components/code/beforePublication.ts');
    return beforePublication('en', false, 'html');
  });
  const denied = check();
  const gate = page.getByRole('dialog', { name: 'LaTeX conversion check' });
  await expect(gate).toContainText('Only in the private source');
  await expect(gate).not.toContainText('vendor');
  await gate.getByRole('button', { name: 'Cancel' }).click();
  expect(await denied).toBe(false);
  const accepted = check();
  await expect(gate).toBeVisible();
  // An autosave may refresh the array without changing any section.
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { manuscript } = useStudioStore.getState();
    useStudioStore.setState({ manuscript: { ...manuscript, sections: structuredClone(manuscript.sections) } });
  });
  await gate.getByRole('button', { name: 'Continue export' }).click();
  expect(await accepted).toBe(true);
  await manuscript.getByText('First.', { exact: true }).click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await dialog.getByText('LaTeX conversion check', { exact: true }).click();
  await expect(dialog.locator('aside')).toContainText('DOCX · 1');
  page.once('dialog', d => d.accept());
  await button('Edit full source copy').click();
  await expect(cm).toContainText('Second.');
  await cm.press('Control+End');
  await page.keyboard.insertText(' Revised.');
  const sync = button('Sync to manuscript');
  await expect(sync).toBeEnabled();
  page.once('dialog', d => d.dismiss());
  await sync.click();
  await expect(manuscript).not.toContainText('Revised.');
  page.once('dialog', d => d.accept());
  await sync.click();
  await expect(dialog).toHaveCount(0);
  await expect(manuscript.getByText('Second. Revised.', { exact: true })).toHaveCount(1);
  await expect(manuscript.getByText('Details', { exact: true })).toHaveCount(1);
  await expect(manuscript.getByText('First.', { exact: true })).toHaveCount(1);
  await manuscript.getByText('First.', { exact: true }).click();
  await page.keyboard.press('Control+z');
  await expect(manuscript).not.toContainText('Revised.');

  const stale = check();
  await expect(gate).toBeVisible();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { manuscript } = useStudioStore.getState();
    const sections = structuredClone(manuscript.sections);
    sections[0].title = 'Changed during review';
    useStudioStore.setState({ manuscript: { ...manuscript, sections } });
  });
  await gate.getByRole('button', { name: 'Continue export' }).click();
  expect(await stale).toBe(false);
});

test('LaTeX PDF comparison checks actual text, changed pixels, missing pages and discards obsolete results', async ({ page }) => {
  test.setTimeout(90000);
  const { latexPdf } = await import('../tests/fixtures/latexPdf');
  const { dialog, button, input, apply, manuscript } = await open(page);
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from('Hello.') });
  await expect(dialog.locator('aside')).toContainText('Hello.');
  await apply.click();
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await button('Compare PDFs').click();
  const panel = dialog.getByRole('region', { name: 'PDF comparison' });
  const doc = (...lines: string[]) => ({ name: 'report.pdf', mimeType: 'application/pdf', buffer: Buffer.from(
    latexPdf(...lines.map(text => 'BT /F1 10 Tf 10 50 Td (' + text + ') Tj ET\n0 0 0 rg 10 10 ' + text.length + ' 8 re f'))) });
  await panel.getByLabel('Original LaTeX PDF').setInputFiles(doc('Old', 'Next', 'Final'));
  const other = panel.getByLabel('Studio PDF');
  await other.setInputFiles(doc('Changed', 'Second'));
  const report = panel.getByRole('region', { name: 'Page differences' });
  await expect(report).toContainText('Missing words · 3');
  await expect(report.locator('ins')).toContainText('Changed Second');
  await expect(report).toContainText('Missing page');
  await expect(report.locator('canvas')).toHaveAttribute('aria-label', 'Page differences 1');
  await report.getByRole('button', { name: /^2 · Changed pixels/ }).click();
  await expect(report.locator('canvas')).toHaveAttribute('aria-label', 'Page differences 2');
  await other.setInputFiles(doc('Old', 'Next', 'Final'));
  await expect(report).toContainText('No difference detected');
  await expect(report.locator('canvas')).toHaveCount(0);
  await other.setInputFiles({ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('Not a PDF') });
  await expect(panel.getByRole('alert')).toContainText('Comparison unavailable');
  await expect(report).toHaveCount(0);
});

test('LaTeX PDF comparison requests the original and the public print rendition separately with consent', async ({ page }) => {
  test.setTimeout(90000);
  const { latexPdf } = await import('../tests/fixtures/latexPdf');
  const { dialog, button, input, apply, manuscript } = await open(page);
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('Print comparison');
  });
  const original = '% PRIVATE-COMMENT\nPrinted.';
  const requests: string[] = [];
  const pdf = latexPdf('BT /F1 10 Tf 10 50 Td (Printed) Tj ET');
  await page.route('http://127.0.0.1:39761/v1', route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const data = route.request().postDataJSON();
    const imageId = 'sha256:' + 'b'.repeat(64);
    requests.push(data.action);
    if (data.action === 'probe') return route.fulfill({ headers, json: { version: 1, imageId, servers: [], compilers: [],
      latex: ['pdflatex'], latexMeasurements: true } });
    expect(data.files.map((file: {source: string}) => file.source)).toEqual([original]);
    return route.fulfill({ headers, json: { imageId, status: 'done', output: '', pdf: btoa(pdf), locations: [] } });
  });
  await page.route('**/api/publication/render/pdf', route => {
    const data = route.request().postDataJSON();
    requests.push('render');
    expect(data.html).toContain('Printed.');
    expect(data.html).not.toContain('PRIVATE-COMMENT');
    expect(data.html).not.toContain('omiLatexMap');
    return route.fulfill({ contentType: 'application/pdf', body: pdf });
  });
  await input.setInputFiles({ name: 'paper.tex', mimeType: 'text/plain', buffer: Buffer.from(original) });
  await expect(dialog.locator('aside')).toContainText('Printed.');
  await apply.click();
  await manuscript.getByText('Original', { exact: true }).first().click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  await button('Compare PDFs').click();
  const panel = dialog.getByRole('region', { name: 'PDF comparison' });
  await panel.getByText('Compile stored original', { exact: true }).click();
  await panel.getByLabel('Pairing key').fill('b'.repeat(64));
  await button('Connect').click();
  await expect(button('Compile PDF')).toBeEnabled();
  page.once('dialog', d => d.dismiss());
  await button('Compile PDF').click();
  expect(requests).toEqual(['probe']);
  page.once('dialog', d => d.accept());
  await button('Compile PDF').click();
  await expect(panel.getByRole('button', { name: 'Save PDF', exact: true })).toBeVisible();
  await page.evaluate(async () => (await import('/src/services/publicationProcessor.ts')).selectServerProcessor());
  page.once('dialog', d => d.dismiss());
  await button('Render current manuscript').click();
  expect(requests).toEqual(['probe', 'latex']);
  page.once('dialog', d => d.accept());
  await button('Render current manuscript').click();
  await expect(panel).toContainText('No difference detected');
  expect(requests).toEqual(['probe', 'latex', 'render']);
});
