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
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  await dialog.locator('.cm-content').press('Control+a');
  await page.keyboard.insertText('console.log(42)');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  const insertOutput = dialog.getByRole('button', { name: 'Insert output', exact: true });
  await expect(insertOutput).toBeVisible();
  await page.evaluate(async () => {
    const path = '/src/editor/useFormattingEditor.ts';
    const { useFormattingStore } = await import(path);
    useFormattingStore.getState().target.editor.commands.insertContent('Concurrent edit');
  });
  await insertOutput.click();
  await expect(dialog.getByRole('alert')).toContainText('manuscript');
  await dialog.getByRole('button', { name: 'Insert into manuscript' }).click();
  await expect(dialog.locator('.cm-content')).toHaveText('console.log(42)');
  await expect(editor).toContainText('Concurrent edit');
  await expect(editor.locator('pre')).toHaveCount(0);
  page.once('dialog', message => message.accept());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('local execution supports five languages without submitting source or rendering output markup', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const button = dialog.getByRole('button', { name: 'Run locally' });
  const output = dialog.getByRole('region', { name: 'Local output' });
  await expect(button).toBeDisabled();
  const sent: string[] = [];
  const wasm: string[] = [];
  page.on('request', request => {
    if (request.url().includes('privateSnippet') || request.postData()?.includes('privateSnippet')) sent.push(request.url());
    if (new URL(request.url()).pathname.endsWith('.wasm')) wasm.push(request.url());
  });
  const samples = [
    ['js', 'console.log("<b>privateSnippet</b>", typeof fetch, typeof document, typeof postMessage)', '<b>privateSnippet</b> undefined undefined undefined'],
    ['ts', 'const privateSnippet: number = 6; console.log(privateSnippet * 7)', '42'],
    ['py', 'import statistics\nprint("privateSnippet", statistics.mean([40, 44]))', 'privateSnippet 42'],
    ['lua', 'print("privateSnippet", 21 * 2)', 'privateSnippet 42'],
    ['sql', 'CREATE TABLE privateSnippet(x); INSERT INTO privateSnippet VALUES (42); SELECT x FROM privateSnippet;', '42'],
  ];
  for (const [ext, code, result] of samples) {
    await dialog.locator('input[type=file]').setInputFiles({ name: 'sample.' + ext, mimeType: 'text/plain', buffer: Buffer.from(code) });
    await expect(button).toBeEnabled();
    await expect(output).toHaveCount(0);
    await button.click();
    await expect(output).toHaveAttribute('data-state', 'done', { timeout: 15000 });
    await expect(output.locator(ext === 'sql' ? 'table' : 'pre')).toContainText(result);
    await expect(output.locator('b')).toHaveCount(0);
    await expect(output.getByRole('button', { name: /Insert/ })).toHaveCount(0);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await button.click();
  await expect(output).toHaveAttribute('data-state', 'done');
  expect(sent).toEqual([]);
  expect(wasm.length).toBeGreaterThanOrEqual(4);
  expect(wasm.every(url => new URL(url).origin === new URL(page.url()).origin)).toBe(true);
});

test('manual stop, deadline, errors and rerun leave a manuscript unchanged', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Original');
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const output = dialog.getByRole('region', { name: 'Local output' });
  const button = dialog.getByRole('button', { name: 'Run locally' });
  const load = async (code: string) => {
    await dialog.locator('input[type=file]').setInputFiles({ name: 'sample.js', mimeType: 'text/plain', buffer: Buffer.from(code) });
    await expect(dialog.locator('.cm-content')).toHaveText(code);
  };
  await load('while (true) {}');
  await button.click();
  await expect(output).toHaveAttribute('data-state', 'running');
  await dialog.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(output).toHaveAttribute('data-state', 'stopped');
  await button.click();
  await expect(output).toHaveAttribute('data-state', 'running');
  await dialog.getByLabel('Language', { exact: true }).selectOption('python');
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  await expect(output).toHaveCount(0);
  await button.click();
  await expect(output).toHaveAttribute('data-state', 'timeout', { timeout: 10000 });
  await load('throw new Error("test error")');
  await button.click();
  await expect(output).toHaveAttribute('data-state', 'failed');
  await expect(output).toContainText('test error');
  await load('console.log(42)');
  await dialog.locator('.cm-content').press('Control+Enter');
  await expect(output).toHaveAttribute('data-state', 'done');
  await expect(output.locator('pre')).toHaveText('42');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(editor).toContainText('Original');
  await expect(editor.locator('pre')).toHaveCount(0);
});

test('a missing runtime leaves the source editable and does not fall back to a server', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  await dialog.getByLabel('Language', { exact: true }).selectOption('python');
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText('print("locally only")');
  const requests: string[] = [];
  await page.route('**/*', route => {
    const req = route.request();
    if (req.method() !== 'GET') requests.push(req.url());
    return route.abort();
  });
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.getByRole('region', { name: 'Local output' })).toHaveAttribute('data-state', 'unavailable');
  expect(requests).toEqual([]);
  await dialog.locator('.cm-content').press('Control+End');
  await page.keyboard.insertText(' # changed');
  await expect(dialog.locator('.cm-content')).toContainText('# changed');
  await expect(dialog.getByRole('region', { name: 'Local output' })).toHaveCount(0);
});

test('insert code and output as one undoable edit, or add only the result after existing code', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Original');
  await page.locator('.focus-insert-menu-trigger:visible').first().click();
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const script = 'console.log("<b>árvíz</b>\\n  42")';
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText(script);
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await result.getByRole('button', { name: 'Insert code and output' }).click();
  await expect(dialog).toHaveCount(0);
  const code = editor.locator('pre code.language-javascript');
  const output = editor.locator('pre code.language-output');
  await expect(code).toHaveText(script);
  await expect(output).toHaveCount(1);
  expect(await output.textContent()).toBe('<b>árvíz</b>\n  42\n');
  await expect(output.locator('b')).toHaveCount(0);
  await expect(editor).toContainText('Original');
  await editor.press('Control+z');
  await expect(editor.locator('pre')).toHaveCount(0);
  await expect(editor).toContainText('Original');
  await editor.press('Control+Shift+z');
  await expect(output).toHaveCount(1);

  const id = await code.locator('..').getAttribute('data-block-id');
  await code.dblclick();
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('javascript');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await result.getByRole('button', { name: 'Insert output', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(code).toHaveText(script);
  await expect(code.locator('..')).toHaveAttribute('data-block-id', id!);
  await expect(output).toHaveCount(2);
  await editor.press('Control+z');
  await expect(output).toHaveCount(1);
  await expect(code).toHaveText(script);
});

test('output-only insertion retains unsaved source and refuses stale runs or failed output', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const field = dialog.locator('.cm-content');
  const result = dialog.getByRole('region', { name: 'Local output' });
  const run = dialog.getByRole('button', { name: 'Run locally' });
  const insert = result.getByRole('button', { name: 'Insert output', exact: true });
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  await field.click();
  await page.keyboard.insertText('console.log(42); throw new Error("failed")');
  await run.click();
  await expect(result).toHaveAttribute('data-state', 'failed');
  await expect(insert).toHaveCount(0);
  await field.press('Control+a');
  await page.keyboard.insertText('console.log(42)');
  await run.click();
  await expect(insert).toBeVisible();
  await field.press('Control+End');
  await page.keyboard.insertText(';');
  await expect(insert).toHaveCount(0);
  await run.click();
  await expect(insert).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await insert.click();
  await expect(dialog).toContainText('Output inserted');
  await expect(field).toHaveText('console.log(42);');
  await expect(insert).toHaveCount(0);
  await expect(editor.locator('pre code.language-output')).toHaveText('42');
  await expect(editor.locator('pre')).toHaveCount(1);
  page.once('dialog', message => message.accept());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('SQLite rows can be previewed, inserted and edited as a native manuscript table', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Original');
  await page.locator('.focus-insert-menu-trigger:visible').first().click();
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const sql = "SELECT 'A, B' AS Name, 42 AS Total UNION ALL SELECT '<b>C</b>', 15;";
  await dialog.locator('input[type=file]').setInputFiles({ name: 'data.sql', mimeType: 'text/plain', buffer: Buffer.from(sql) });
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('sql');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(result.locator('th')).toHaveText(['Name', 'Total']);
  await expect(result.locator('td')).toHaveText(['A, B', '42', '<b>C</b>', '15']);
  await result.getByLabel('Output format').selectOption('chart');
  await expect(result.locator('svg[data-chart-type="bar"]')).toBeVisible();
  await result.getByLabel('Output format').selectOption('table');
  await result.getByRole('button', { name: 'Insert table', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const table = editor.locator('.omi-visual-block--table');
  await expect(table).toBeVisible();
  await expect(editor.locator('pre')).toHaveCount(0);
  await expect(editor).toContainText('Original');
  await expect(table.locator('td textarea').nth(2)).toHaveValue('<b>C</b>');
  const cell = table.locator('td textarea').nth(1);
  await expect(cell).toHaveValue('42');
  await cell.fill('57');
  await cell.blur();
  await expect(cell).toHaveValue('57');
});

test('native chart output and source insert together, undo together and retain editable data', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Results');
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const source = 'console.chart("line", [["Year","Count"],["1700",12],["1701",8]], "Records")';
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText(source);
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(result.locator('svg[data-chart-type="line"]')).toBeVisible();
  await result.getByLabel('Chart type').selectOption('area');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await result.getByRole('button', { name: 'Insert code and chart' }).click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  const chart = editor.locator('.omi-chart-block');
  await expect(editor.locator('pre code.language-javascript')).toHaveText(source);
  await expect(chart.locator('svg[data-chart-type="area"]')).toBeVisible();
  await editor.press('Control+z');
  await expect(chart).toHaveCount(0);
  await expect(editor.locator('pre')).toHaveCount(0);
  await editor.press('Control+Shift+z');
  await expect(chart.locator('h4')).toHaveText('Records');
  await chart.locator('.omi-chart-settings select').first().selectOption('bar');
  await expect(chart.locator('svg[data-chart-type="bar"]')).toBeVisible();
  await chart.locator('.omi-chart-source summary').click();
  const cell = chart.locator('textarea').nth(3);
  await expect(cell).toHaveValue('12');
  await cell.fill('88');
  await cell.blur();
  await expect(cell).toHaveValue('88');
});

test('Python chart helper allows type selection and insertion as an editable table instead', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const source = 'import omi\nomi.chart("pie", [["Name","Value"],["Éva",6],["Anna",4]], "Names")';
  await dialog.locator('input[type=file]').setInputFiles({ name: 'data.py', mimeType: 'text/plain', buffer: Buffer.from(source) });
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('python');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(result.locator('svg[data-chart-type="pie"]')).toBeVisible({ timeout: 15000 });
  await result.getByLabel('Chart type').selectOption('donut');
  await expect(result.locator('svg[data-chart-type="donut"]')).toBeVisible();
  await result.getByLabel('Output format').selectOption('text');
  await expect(result.locator('pre')).toContainText('Éva');
  await result.getByLabel('Output format').selectOption('table');
  await result.getByRole('button', { name: 'Insert code and table' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editor.locator('pre code.language-python')).toHaveText(source);
  await expect(editor.locator('.omi-visual-block--table td textarea').first()).toHaveValue('Éva');
});

test('rerun updates the chosen chart and code together while retaining chart settings and undo', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Results');
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const run = dialog.getByRole('button', { name: 'Run locally' });
  const source = 'console.chart("bar", [["Year","Count"],["1700",12]], "Letters")';
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText(source);
  await run.click();
  await result.getByRole('button', { name: 'Insert code and chart' }).click();
  const chart = editor.locator('.omi-chart-block');
  const code = editor.locator('pre code.language-javascript');
  await chart.locator('.omi-chart-settings select').first().selectOption('line');
  await chart.locator('.omi-chart-settings select').nth(1).selectOption('editorial');
  await code.dblclick();
  const changed = source.replace('12]', '54],["1701",9]').replace('Letters', 'Other');
  await dialog.locator('.cm-content').press('Control+a');
  await page.keyboard.insertText(changed);
  await run.click();
  const destination = result.getByLabel('Output destination');
  await expect(destination).toHaveValue('');
  await destination.selectOption({ index: 1 });
  await expect(result.locator('svg[data-chart-type="line"][data-chart-style="editorial"]')).toBeVisible();
  await expect(result).toContainText('2 × 2 → 3 × 2');
  await result.getByRole('button', { name: 'Update code and chart' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(chart).toHaveCount(1);
  await expect(code).toHaveText(changed);
  await expect(chart.locator('h4')).toHaveText('Letters');
  await expect(chart.locator('svg[data-chart-type="line"][data-chart-style="editorial"]')).toBeVisible();
  await chart.locator('.omi-chart-source summary').click();
  await expect(chart.locator('textarea').nth(3)).toHaveValue('54');
  await editor.press('Control+z');
  await expect(code).toHaveText(source);
  await expect(chart.locator('textarea').nth(3)).toHaveValue('12');
  await editor.press('Control+Shift+z');
  await expect(code).toHaveText(changed);
  await expect(chart.locator('textarea').nth(3)).toHaveValue('54');
});

test('rerun from an unsaved file updates a table repeatedly without inserting code or losing headers', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const run = dialog.getByRole('button', { name: 'Run locally' });
  await dialog.getByLabel('Language', { exact: true }).selectOption('sql');
  const field = dialog.locator('.cm-content');
  await field.click();
  await page.keyboard.insertText("SELECT 'A' AS Name, 1 AS Total");
  await run.click();
  await result.getByLabel('First row is a header').uncheck();
  await result.getByRole('button', { name: 'Insert table', exact: true }).click();
  await expect(dialog).toContainText('Output inserted');
  const table = editor.locator('.omi-visual-block--table');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const n of [22, 33]) {
    await field.press('Control+a');
    await page.keyboard.insertText("SELECT 'A' AS Name, " + n + " AS Total");
    await run.click();
    await result.getByLabel('Output destination').selectOption({ index: 1 });
    await expect(result.locator('th')).toHaveCount(0);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await result.getByRole('button', { name: 'Update table' }).click();
    await expect(dialog).toContainText('Data updated');
    await expect(table).toHaveCount(1);
    await expect(table.locator('td textarea').nth(3)).toHaveValue(String(n));
    await expect(editor.locator('pre')).toHaveCount(0);
  }
  page.once('dialog', message => message.accept());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('existing table retains manual formatting when a later file changes the data', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  async function loadAndRun(value: number) {
    await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
    await page.getByRole('menuitem', { name: 'Code editor' }).click();
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'counts.sql', mimeType: 'text/plain', buffer: Buffer.from("SELECT 'A' AS Name, " + value + " AS Total"),
    });
    await dialog.getByRole('button', { name: 'Run locally' }).click();
  }
  await editor.click();
  await page.keyboard.insertText('Original');
  await loadAndRun(11);
  await result.getByRole('button', { name: 'Insert table', exact: true }).click();
  const table = editor.locator('.omi-visual-block--table');
  await table.locator('.omi-table-font-size select').selectOption('0');
  await table.locator('.omi-table-caption input').fill('Edited caption');
  await editor.getByText('Original', { exact: true }).first().click();
  await loadAndRun(28);
  const destination = result.getByLabel('Output destination');
  await expect(destination.locator('option').last()).toContainText('Edited caption');
  await destination.selectOption({ index: 1 });
  await expect(result.getByRole('button', { name: 'Update code and table' })).toHaveCount(0);
  await result.getByRole('button', { name: 'Update table' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(table).toHaveCount(1);
  await expect(table.locator('td textarea').nth(1)).toHaveValue('28');
  await expect(table.locator('.omi-table-caption input')).toHaveValue('Edited caption');
  await expect(table.locator('.omi-table-font-size select')).toHaveValue('0');
  await expect(editor.locator('pre')).toHaveCount(0);
});
