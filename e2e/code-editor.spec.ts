import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test.beforeEach(async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
});

test('standalone source file keeps UTF-8 BOM, indentation and line endings on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const launch = page.getByRole('button', { name: 'Code editor', exact: true });
  expect(await launch.evaluate(el => el.scrollWidth <= el.clientWidth && el.clientWidth > 80)).toBe(true);
  await launch.click();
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
  // Exercise the mounted editor in both the Vite dev server and the built app.
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('Concurrent edit');
  });
  await expect(editor).toContainText('Concurrent edit');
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
    if (ext === 'ts') {
      await expect(output.getByRole('button', { name: 'Publish and verify' })).toHaveCount(0);
      const downloaded = page.waitForEvent('download');
      await output.getByRole('button', { name: 'Save full output (.txt)', exact: true }).click();
      expect((await readFile((await (await downloaded).path())!, 'utf8')).trim()).toBe('42');
    }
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
  await result.getByRole('button', { name: 'Publish and verify' }).click();
  const panel = result.locator('.research-publication');
  await panel.getByRole('button', { name: 'Prepare public export', exact: true }).click();
  await panel.getByRole('checkbox', { name: 'Total', exact: true }).check();
  await panel.getByRole('checkbox', { name: /1 · A, B · 42/ }).check();
  const prepare = panel.getByRole('button', { name: 'Preview exact output' });
  await expect(prepare).toBeDisabled();
  await panel.getByRole('checkbox', { name: 'Name', exact: true }).check();
  await prepare.click();
  await expect(panel.locator('svg[data-chart-type="bar"]')).toBeVisible();
  const save = panel.getByRole('button', { name: 'Save approved public JSON' });
  await expect(save).toBeDisabled();
  await panel.getByRole('checkbox', { name: /I reviewed this/ }).check();
  const download = page.waitForEvent('download');
  await save.click();
  const bytes = await readFile((await (await download).path())!, 'utf8');
  expect(JSON.parse(bytes).projection).toEqual({ kind: 'result-chart', chartType: 'bar',
    columns: [{ label: 'Name', unit: '' }, { label: 'Total', unit: '' }], rows: [['A, B', '42']] });
  expect(bytes).not.toContain('SELECT');
  expect(bytes).not.toContain('<b>C</b>');
  await result.getByLabel('Output format').selectOption('table');
  await expect(save).toHaveCount(0);
  await panel.getByRole('button', { name: 'Prepare public export', exact: true }).click();
  await expect(panel.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await result.getByRole('button', { name: 'Publish and verify' }).click();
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
  await expect(destination.locator('option:checked')).toContainText('Letters');
  await expect(result).toContainText('Linked result selected');
  await expect(code).toHaveText(source);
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

test('linking and unlinking an existing table works without running or changing its data', async ({ page }) => {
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
  const link = result.getByRole('checkbox', { name: 'Link when inserting code and result together' });
  await expect(link).toBeChecked();
  await link.uncheck();
  await result.getByRole('button', { name: 'Insert code and table' }).click();
  const code = editor.locator('pre code.language-sql');
  const table = editor.locator('.omi-visual-block--table');
  const value = table.locator('td textarea').nth(1);
  await value.fill('72');
  await value.blur();
  await code.dblclick();
  await dialog.getByText('Linked results (0)').click();
  await dialog.getByRole('button', { name: 'Link to this code block' }).click();
  await expect(dialog).toContainText('Linked results (1)');
  await expect(result).toHaveCount(0);
  await expect(value).toHaveValue('72');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await code.dblclick();
  await expect(dialog).toContainText('Linked results (1)');
  await field.press('Control+a');
  await page.keyboard.insertText("SELECT 'A' AS Name, 33 AS Total");
  await run.click();
  const select = result.getByLabel('Output destination');
  await expect(select.locator('option:checked')).toContainText('Linked');
  await expect(result.locator('td').nth(1)).toHaveText('33');
  await expect(value).toHaveValue('72');
  await select.selectOption('');
  await expect(result.getByRole('button', { name: 'Insert table', exact: true })).toBeVisible();
  await run.click();
  await expect(result).toContainText('Linked result selected');
  await result.getByRole('button', { name: 'Update code and table' }).click();
  await expect(value).toHaveValue('33');
  await expect(table).toHaveCount(1);
  await code.dblclick();
  await dialog.getByText('Linked results (1)').click();
  await dialog.getByRole('button', { name: 'Unlink result' }).click();
  await expect(dialog).toContainText('Linked results (0)');
  await run.click();
  await expect(select).toHaveValue('');
  await expect(value).toHaveValue('33');
  await expect(table).toHaveCount(1);
});

test('hidden source remains editable and linked while exported HTML contains only the updated table', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('textbox', { name: 'Document title', exact: true }).fill('Results paper');
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Published results');
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const run = dialog.getByRole('button', { name: 'Run locally' });
  const hidden = dialog.getByRole('checkbox', { name: 'Hide source in publication' });
  await expect(hidden).not.toBeChecked();
  await hidden.check();
  await dialog.getByLabel('Language', { exact: true }).selectOption('sql');
  const field = dialog.locator('.cm-content');
  await field.click();
  const source = "SELECT 'Letters' AS Category, 12 AS Total /* OmitSourceMarker */";
  await page.keyboard.insertText(source);
  await run.click();
  await result.getByRole('button', { name: 'Insert code and table' }).click();
  const block = editor.locator('pre[data-omi-hidden-code]');
  await expect(block).toHaveText(source);
  await block.locator('code').dblclick();
  await expect(hidden).toBeChecked();
  await hidden.uncheck();
  await expect(block).toHaveCount(0);
  await expect(editor.locator('pre')).toHaveText(source);
  await field.press('Control+a');
  const changed = source.replace('12', '597');
  await page.keyboard.insertText(changed);
  await hidden.check();
  await expect(block).toHaveText(source);
  await expect(field).toHaveText(changed);
  await run.click();
  await expect(result).toContainText('Linked result selected');
  await result.getByRole('button', { name: 'Update code and table' }).click();
  await expect(block).toHaveText(changed);
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('597');
  const menu = page.getByRole('dialog').filter({ has: page.getByRole('navigation', { name: 'Manuscript menu' }) });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await menu.getByRole('checkbox', { name: 'Show all tools' }).check();
  await menu.getByRole('button', { name: 'Publication', exact: true }).click();
  await page.getByRole('navigation', { name: 'Publication tasks' }).getByRole('button', { name: 'Files and export', exact: true }).click();
  const panel = page.locator('.html-export-panel');
  await panel.getByRole('button', { name: /^Export HTML/ }).click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  const pending = page.waitForEvent('download');
  await panel.getByRole('button', { name: /^Download document/ }).click();
  const html = await readFile(await (await pending).path(), 'utf8');
  expect(html).toContain('Letters');
  expect(html).toContain('597');
  expect(html).not.toMatch(/OmitSourceMarker|<pre\b|sourceCodeBlockId|sourceCodeDigest/);
});

test('stale result opens its source and offers a local rerun without changing the table until confirmed', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.insertText('Results');
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const language = dialog.getByLabel('Language', { exact: true });
  await language.selectOption('sql');
  await dialog.locator('.cm-content').click();
  await page.keyboard.insertText("SELECT 'A' AS Name, 1 AS Total");
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await result.getByRole('button', { name: 'Insert code and table' }).click();
  const marker = editor.locator('.omi-linked-status');
  const code = editor.locator('pre code');
  const cells = editor.locator('.omi-visual-block--table td textarea');
  await expect(cells).toHaveCount(2);
  await expect(marker).toHaveCount(0);
  await code.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(" UNION ALL SELECT 'B', 2");
  await expect(marker).toContainText('Out of date');
  await marker.getByRole('button', { name: 'Open source to rerun' }).click();
  await expect(dialog.locator('.code-outdated')).toContainText('(1)');
  await expect(result).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Rerun locally' }).click();
  await expect(result.getByLabel('Output destination').locator('option:checked')).toContainText('Out of date');
  await expect(cells).toHaveCount(2);
  await expect(marker).toHaveCount(1);
  await result.getByRole('button', { name: 'Update table', exact: true }).click();
  await expect(cells).toHaveCount(4);
  await expect(marker).toHaveCount(0);
  await code.dblclick();
  await language.selectOption('python');
  await expect(dialog.locator('.code-outdated')).toBeVisible();
  await language.selectOption('sql');
  await expect(dialog.locator('.code-outdated')).toHaveCount(0);
});

async function stalePair(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const result = dialog.getByRole('region', { name: 'Local output' });
  const field = dialog.locator('.cm-content');
  const code = editor.locator('pre[data-omi-hidden-code] code');
  const marker = editor.locator('.omi-linked-status');
  const destination = result.getByLabel('Output destination');
  const run = dialog.getByRole('button', { name: 'Run locally' });
  await dialog.getByLabel('Language', { exact: true }).selectOption('sql');
  await dialog.getByRole('checkbox', { name: 'Hide source in publication' }).check();
  await field.click();
  await page.keyboard.insertText("SELECT 'A' AS Name, 1 AS Total");
  await run.click();
  await result.getByRole('button', { name: 'Insert code and table' }).click();
  await code.dblclick();
  await run.click();
  await destination.selectOption('');
  await result.getByLabel('Output format').selectOption('chart');
  await result.getByRole('button', { name: 'Insert chart', exact: true }).click();
  await expect(editor.locator('.omi-chart-block')).toBeVisible();
  await expect(marker).toHaveCount(0);
  await code.dblclick();
  await field.press('Control+a');
  await page.keyboard.insertText("SELECT 'A' AS Name, 3 AS Total");
  await expect(dialog.locator('.code-outdated')).toContainText('(2)');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await expect(marker).toHaveCount(2);
  return { editor, marker, dialog, result, destination, code };
}

test('stale result review targets the clicked chart or table even with two links to hidden code', async ({ page }) => {
  const { editor, marker, dialog, result, destination, code } = await stalePair(page);
  await marker.last().getByRole('button').click();
  await dialog.getByRole('button', { name: 'Rerun locally' }).click();
  await expect(destination.locator('option:checked')).toContainText('2.');
  await result.getByRole('button', { name: 'Update table', exact: true }).click();
  await expect(marker).toHaveCount(1);
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('3');
  await marker.getByRole('button').click();
  await dialog.getByRole('button', { name: 'Rerun locally' }).click();
  await result.getByRole('button', { name: 'Update chart', exact: true }).click();
  await expect(marker).toHaveCount(0);
  await expect(code).toBeVisible();
});

test('publication checks linked results, runs a shared source once and exports only confirmed updates', async ({ page }) => {
  const { editor, marker } = await stalePair(page);
  await page.getByRole('textbox', { name: 'Document title', exact: true }).fill('Results paper');
  const menu = page.getByRole('dialog').filter({ has: page.getByRole('navigation', { name: 'Manuscript menu' }) });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await menu.getByRole('checkbox', { name: 'Show all tools' }).check();
  await menu.getByRole('button', { name: 'Publication', exact: true }).click();
  await page.getByRole('navigation', { name: 'Publication tasks' }).getByRole('button', { name: 'Files and export', exact: true }).click();
  const panel = page.locator('.html-export-panel');
  const review = page.getByRole('dialog', { name: 'Check linked results' });
  const start = panel.getByRole('button', { name: /^Export HTML/ });
  const download = panel.getByRole('button', { name: /^Download document/ });
  let workers = 0;
  page.on('worker', worker => { if (worker.url().includes('source.worker')) workers++; });
  await start.click();
  await expect(review).toContainText('Out of date (2)');
  await expect(review.getByRole('checkbox', { checked: true })).toHaveCount(2);
  expect(workers).toBe(0);
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(download).toHaveCount(0);
  await expect(marker).toHaveCount(2);
  await start.click();
  await review.getByRole('button', { name: 'Rerun selected sources (1)' }).click();
  await expect(review.locator('.omi-result-preview')).toHaveCount(2);
  expect(workers).toBe(1);
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('1');
  await expect(review.locator('td[data-changed=true]')).toHaveText(['3', '3']);
  await review.getByRole('button', { name: 'Apply updates (2)' }).click();
  await expect(review).toHaveCount(0);
  await expect(download).toBeVisible();
  await expect(marker).toHaveCount(0);
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('3');
  const pending = page.waitForEvent('download');
  await download.click();
  const html = await readFile(await (await pending).path(), 'utf8');
  expect(html).toMatch(/>3<\//);
  expect(html).not.toMatch(/SELECT 'A'|sourceCodeDigest|sourceCodeBlockId/);
  await start.click();
  await expect(download).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(workers).toBe(1);
});

test('new project keeps named sources, notes and linked output together', async ({ page }) => {
  await page.getByRole('button', { name: /^New project/ }).click();
  const form = page.locator('.omi-project-form');
  const create = form.getByRole('button', { name: 'Create', exact: true });
  await form.getByLabel('Project name').fill('   ');
  await expect(create).toBeDisabled();
  await form.getByLabel('Project name').fill('Census');
  await form.getByLabel('Initial notes').fill('Parish records\nYear 1720');
  await form.getByLabel('First code block').selectOption('sql');
  await create.click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await expect(editor).toContainText('Parish records');
  await expect(editor).toContainText('Year 1720');
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  const modal = page.getByRole('dialog', { name: 'Code editor' });
  await expect(modal.getByLabel('File name')).toHaveValue('main.sql');
  await modal.getByLabel('File name').fill('parishes.sql');
  await modal.locator('.cm-content').click();
  await page.keyboard.insertText("SELECT 'A' AS Parish, 12 AS Total");
  await modal.getByRole('button', { name: 'Run locally' }).click();
  await modal.getByRole('button', { name: 'Insert code and table' }).click();
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  await expect(modal).toContainText('Linked results (1)');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await toolbar.getByRole('button', { name: 'Add source' }).click();
  await modal.getByLabel('File name').fill('report.py');
  await modal.locator('.cm-content').click();
  await page.keyboard.insertText('print(42)');
  await modal.getByRole('button', { name: 'Insert into manuscript' }).click();
  await expect(editor.locator('pre code')).toHaveCount(2);
  await expect(toolbar.locator('option')).toHaveText(['1 · parishes.sql', '2 · report.py']);
  await toolbar.getByRole('combobox').selectOption({ index: 1 });
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  await expect(modal.getByLabel('File name')).toHaveValue('report.py');
  await expect(modal.locator('.cm-content')).toHaveText('print(42)');
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(editor.locator('pre code.language-sql')).toContainText('Parish');
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('12');
});

test('new project without a starter can be cancelled or created on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const button = page.getByRole('button', { name: /^New project/ });
  await button.click();
  const form = page.locator('.omi-project-form');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);
  await button.click();
  await form.getByLabel('Project name').fill('Archive');
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('.omi-continuous-tiptap-editor pre')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add source' }).click();
  const modal = page.getByRole('dialog', { name: 'Code editor' });
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('.omi-continuous-tiptap-editor pre')).toHaveCount(0);
});

test('local formatting supports typed scripts and markup, respects undo and leaves invalid input unchanged', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const code = dialog.locator('.cm-content');
  const incoming: string[] = [];
  page.on('request', request => {
    if (request.url().includes('privateFormatProbe') || request.postData()?.includes('privateFormatProbe')) incoming.push(request.url());
  });
  const replace = async (value: string) => {
    await code.press('Control+a');
    await page.keyboard.insertText(value);
  };
  for (const [language, raw, part] of [
    ['typescript', 'const privateFormatProbe:number=42', 'privateFormatProbe: number = 42;'],
    ['javascript', 'const n=4+3', 'n = 4 + 3;'],
    ['jsx', 'const a=<p>ok</p>', 'a = <p>ok</p>;'],
    ['tsx', 'const a:JSX.Element=<p>ok</p>', 'a: JSX.Element = <p>ok</p>;'],
    ['json', '{"n":42}', '"n": 42'],
    ['css', 'p{color:red}', 'color: red;'],
    ['html', '<div><p>ok</p></div>', '<p>ok</p>'],
    ['markdown', '#    Title', '# Title'],
    ['yaml', 'key:    value', 'key: value'],
  ] as const) {
    await dialog.getByLabel('Language', { exact: true }).selectOption(language);
    await replace(raw);
    await code.press('Alt+Shift+f');
    await expect(dialog.locator('.code-inserted')).toHaveText('Code formatted.', { timeout: 16000 });
    await expect(code).toContainText(part);
    await code.press('Control+z');
    await expect(code).toHaveText(raw);
  }
  expect(incoming).toEqual([]);
  await dialog.getByLabel('Language', { exact: true }).selectOption('json');
  await replace('{"x": }');
  await dialog.getByRole('button', { name: 'Format code' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Formatting failed');
  await expect(code).toHaveText('{"x": }');
});

test('opt-in Python formatting on save preserves BOM and CRLF and can be undone', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const buffer = Buffer.from('\uFEFFdef f(x,y):\r\n return x+y\r\n');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'example.py', mimeType: 'text/plain', buffer });
  await expect(dialog.getByLabel('Format on save')).not.toBeChecked();
  await dialog.getByLabel('Format on save').check();
  const download = page.waitForEvent('download', { timeout: 18000 });
  await dialog.getByRole('button', { name: 'Save file' }).click();
  expect(await readFile(await (await download).path())).toEqual(Buffer.from('\uFEFFdef f(x, y):\r\n  return x + y\r\n'));
  await dialog.locator('.cm-content').press('Control+z');
  await expect(dialog.locator('.cm-content')).toContainText('return x+y');
});

test('workspace controls keep the code visible beside tools and restore keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  await dialog.getByLabel('Language', { exact: true }).selectOption('python');
  const code = dialog.locator('.cm-content');
  await code.press('Control+a');
  await page.keyboard.insertText('print(42)');
  const tools = dialog.getByRole('group', { name: 'Editor tools' });
  const plot = tools.getByRole('button', { name: 'Function plot' });
  await plot.click();
  const dock = dialog.locator('.code-dock');
  await expect(dock).toBeVisible();
  const pane = await dialog.locator('.code-pane').boundingBox();
  expect((await dock.boundingBox())!.x).toBeGreaterThanOrEqual(pane!.x + pane!.width);
  await dock.getByRole('button', { name: 'Close tool panel' }).press('Escape');
  await expect(plot).toBeFocused();
  await expect(dock).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Hide editing tools' }).click();
  await expect(tools).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Run locally' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Code checks/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Show editing tools' }).click();
  await expect(plot).toBeVisible();
  await expect(code).toHaveText('print(42)');
});

test('workspace controls fit one file row and stack tools above the code at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  await dialog.getByLabel('Language', { exact: true }).selectOption('javascript');
  const name = await dialog.getByLabel('File name').boundingBox();
  const save = await dialog.getByRole('button', { name: 'Save file' }).boundingBox();
  expect(Math.abs(name!.y - save!.y)).toBeLessThan(4);
  const options = dialog.getByRole('button', { name: 'Editing options' });
  await options.click();
  for (const label of ['Format on save', 'Automatic suggestions', 'Local autosave']) {
    await expect(dialog.getByLabel(label)).toBeVisible();
  }
  await options.click();
  await dialog.getByRole('button', { name: 'Function plot', exact: true }).click();
  const dock = dialog.locator('.code-dock');
  await expect(dock).toBeInViewport();
  const panel = await dock.boundingBox();
  expect((await dialog.locator('.code-pane').boundingBox())!.y).toBeGreaterThanOrEqual(panel!.y + panel!.height);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole('button', { name: 'Close tool panel' }).click();
  await expect(dialog.locator('.cm-content')).toBeInViewport();
});
