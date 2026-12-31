import { createStoreZip, textZipEntry } from '../src/services/simpleZip';
import { test, expect, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test.beforeEach(async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
});

function controls(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Code editor' });
  const button = dialog.getByRole('button', { name: /^Code checks/ });
  const panel = dialog.getByRole('region', { name: 'Code checks' });
  const code = dialog.locator('.cm-content');
  const language = dialog.getByLabel('Language', { exact: true });
  const replace = async (value: string) => {
    await code.press('Control+a');
    await page.keyboard.insertText(value);
  };
  return { dialog, button, panel, code, language, replace };
}

test('automatic checks stay local, navigate to the syntax error and clear after correction', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, button, panel, code, language, replace } = controls(page);
  await expect(dialog).toBeVisible();
  const sent: string[] = [];
  page.on('request', request => {
    if (request.url().includes('privateSnippet') || request.postData()?.includes('privateSnippet') ||
      new URL(request.url()).pathname.endsWith('.wasm')) sent.push(request.url());
  });
  await expect(button).toHaveCount(0);
  await language.selectOption('javascript');
  await replace('const privateSnippet = 1;\nconst x = ;');
  await expect(button).toHaveAccessibleName(/Errors 1 Warnings 0/);
  await expect(dialog.locator('.cm-lintRange-error')).toHaveCount(1);
  await button.click();
  const row = panel.getByRole('listitem').first();
  await expect(row).toContainText('2:11');
  await row.getByRole('button').click();
  await expect(code).toBeFocused();
  await expect(dialog.locator('.code-status')).toContainText('Line 2 · Column 12');
  await page.keyboard.insertText('42;');
  await expect(dialog.locator('.cm-lintRange-error')).toHaveCount(0);
  await expect(panel).toContainText('No issues found');
  await replace('globalThis.privateSnippet = true;\nthrow Error("never execute");');
  await expect(button).toHaveAccessibleName(/No issues found/);
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  expect(await page.evaluate(() => 'privateSnippet' in globalThis)).toBe(false);
  expect(sent).toEqual([]);
});

test('manual checks, language changes and file replacement never retain an old report', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, button, panel, code, language, replace } = controls(page);
  const load = (name: string, value: string) => dialog.locator('input[type=file]').setInputFiles({
    name, mimeType: 'text/plain', buffer: Buffer.from(value),
  });
  await load('input.json', '{"a":1,"a":2}');
  await button.click();
  await expect(panel).toContainText('Duplicate JSON key');
  await expect(dialog.locator('.cm-lintRange-warning')).toHaveCount(1);
  await code.press('Control+Home');
  await code.press('F8');
  await expect(dialog.locator('.code-status')).toContainText('Column 11');
  await panel.getByLabel('Check automatically').uncheck();
  await expect(panel).toContainText('Checks off');
  await expect(dialog.locator('.cm-lintRange-warning')).toHaveCount(0);
  await load('query.sql', 'SELECT FROM census');
  await panel.getByRole('button', { name: 'Check now' }).click();
  await expect(panel).toContainText('between SELECT and FROM');
  await replace('SELECT 1');
  await expect(panel).toContainText('Checks off');
  await panel.getByLabel('Check automatically').check();
  await expect(panel).toContainText('No issues found');
  await replace('SELECT FROM test');
  await language.selectOption('text');
  await expect(dialog.locator('.cm-lintRange-error')).toHaveCount(0);
  await expect(button).toHaveCount(0);
  await language.selectOption('sql');
  await expect(panel).toContainText('between SELECT and FROM');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('manuscript snippets can be inserted unfinished and checked again without changing the manuscript', async ({ page }) => {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.locator('.focus-workspace-switcher-trigger:visible').first().click();
  await page.getByRole('menuitem', { name: 'Code editor' }).click();
  const { dialog, button, panel, language, replace } = controls(page);
  await language.selectOption('python');
  await replace('if True:\nprint("hello")');
  await expect(button).toHaveAccessibleName(/Errors 1/);
  await dialog.getByRole('button', { name: 'Insert into manuscript' }).click();
  const block = editor.locator('pre code.language-python');
  await block.dblclick();
  await button.click();
  await expect(panel).toContainText('Indent the body');
  await replace('if True:\n    print("hello")');
  await expect(panel).toContainText('No issues found');
  expect(await block.textContent()).toBe('if True:\nprint("hello")');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  expect(await block.textContent()).toBe('if True:\n    print("hello")');
});

test('project reports only the latest source after rapid edits and never starts a run', async ({ page }) => {
  await page.getByRole('button', { name: /^New project/ }).click();
  const form = page.locator('.omi-project-form');
  await form.getByLabel('Project name').fill('Queries');
  await form.getByLabel('First code block').selectOption('sql');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'Edit source' }).click();
  const { dialog, button, panel, replace } = controls(page);
  await button.click();
  await replace('SELECT FROM');
  await replace('SELECT 123 AS value');
  await expect(panel).toContainText('No issues found');
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  await replace('SELECT FROM');
  await expect(panel).toContainText('between SELECT and FROM');
  await expect(dialog.getByRole('button', { name: 'Run locally' })).toBeEnabled();
});

test('a failed parser cannot report a clean result and can be retried locally', async ({ page }) => {
  await page.evaluate(() => {
    const NativeWorker = globalThis.Worker;
    globalThis.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name === 'omi-code-check') {
          globalThis.Worker = NativeWorker;
          throw new Error('test worker unavailable');
        }
        super(url, options);
      }
    };
  });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { button, panel, language, replace } = controls(page);
  await language.selectOption('lua');
  await replace('if true then print(1)');
  await button.click();
  await expect(panel).toContainText('Check unavailable');
  await panel.getByRole('button', { name: 'Check now' }).click();
  await expect(panel).toContainText('Close the Lua block');
});

test('TypeScript checks types locally, updates diagnostics and isolates external modules', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { button, panel, language, replace, dialog } = controls(page);
  await expect(dialog).toBeVisible();
  const sent: string[] = [];
  page.on('request', req => {
    if (req.url().includes('privateSnippet') || req.postData()?.includes('privateSnippet') ||
      req.url().includes('example.invalid') || new URL(req.url()).pathname.endsWith('.wasm')) sent.push(req.url());
  });
  await language.selectOption('typescript');
  await replace('const privateSnippet: number = "42";');
  await button.click();
  await expect(panel.getByLabel('Check types')).toBeChecked();
  await expect(panel).toContainText('TS2322', { timeout: 12000 });
  await expect(panel).toContainText("Type 'string' is not assignable to type 'number'");
  await panel.getByRole('listitem').first().getByRole('button').click();
  await expect(dialog.locator('.code-status')).toContainText('Line 1 · Column 21');
  await replace('const privateSnippet: number = 42;\nconsole.log(privateSnippet.toFixed(2));');
  await expect(panel).toContainText('No issues found');
  await replace('import { data } from "https://example.invalid/table";\nconsole.log(data)');
  await expect(panel).toContainText('TS2307');
  await expect(panel).toContainText('Errors 0 · Warnings 1');
  await replace('const x: number = ;');
  await expect(panel).toContainText('Correct the syntax');
  await expect(panel).not.toContainText('TS2307');
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('JavaScript logic warnings are independent of opt-in JSDoc type checking', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { button, panel, language, replace } = controls(page);
  await language.selectOption('javascript');
  await replace('/** @type {number} */\nlet x = "no";\nif (x = 0) console.log(1 / 0);');
  await button.click();
  const types = panel.getByLabel('Check types');
  await expect(types).not.toBeChecked();
  await expect(panel).toContainText('Errors 0 · Warnings 2');
  await expect(panel).toContainText('assigns a value');
  await expect(panel).toContainText('divisor is zero');
  await types.check();
  await expect(panel).toContainText('TS2322', { timeout: 12000 });
  await expect(panel).toContainText('Errors 1 · Warnings 2');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await types.uncheck();
  await expect(panel).toContainText('Errors 0 · Warnings 2');
  await expect(panel).not.toContainText('TS2322');
  await language.selectOption('python');
  await replace('def result():\n    return 12\n    print(1)');
  await expect(panel.getByLabel('Check types', { exact: true })).toHaveCount(0);
  await expect(panel.getByLabel('Check types · Python')).toBeChecked();
  await expect(panel).toContainText('cannot run');
});

test('an unavailable type worker keeps logic warnings and the retry checks only the latest source', async ({ page }) => {
  await page.evaluate(() => {
    const NativeWorker = globalThis.Worker;
    globalThis.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (options?.name === 'omi-type-check') {
          globalThis.Worker = NativeWorker;
          throw new Error('test type worker unavailable');
        }
        super(url, options);
      }
    };
  });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { button, panel, language, replace } = controls(page);
  await language.selectOption('typescript');
  await replace('const n: string = 42 / 0;');
  await button.click();
  await expect(panel).toContainText('Type checking unavailable');
  await expect(panel).toContainText('divisor is zero');
  await panel.getByRole('button', { name: 'Check now' }).click();
  await expect(panel).toContainText('TS2322', { timeout: 12000 });
  await replace('const n = 1;');
  await expect(panel).toContainText('No issues found');
});

async function createProject(page: Page, entries: [string, string][]) {
  await page.getByRole('button', { name: /^New project/ }).click();
  const form = page.locator('.omi-project-form');
  await form.getByLabel('Project name').fill('Review');
  await form.getByLabel('First code block').selectOption('sql');
  await form.getByRole('button', { name: 'Create', exact: true }).click();
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  const { dialog, replace } = controls(page);
  for (const [i, [name, text]] of entries.entries()) {
    await toolbar.getByRole('button', { name: i ? 'Add source' : 'Edit source' }).click();
    await dialog.getByLabel('File name').fill(name);
    await replace(text);
    await dialog.getByRole('button', { name: i ? 'Insert into manuscript' : 'Update code block' }).click();
    await expect(dialog).toHaveCount(0);
  }
  await toolbar.getByRole('button', { name: 'Check project' }).click();
}

test('project checks imported types and unrelated files, navigates to a finding and rechecks the draft', async ({ page }) => {
  await createProject(page, [
    ['sum.ts', 'export function sum(x: number) { return x; }'],
    ['use.ts', 'import {sum} from "./sum";\nsum("two");'],
    ['other.sql', 'SELECT FROM census'],
  ]);
  const { dialog, panel, replace } = controls(page);
  await expect(panel).toContainText('Project files (3)');
  await expect(panel).toContainText('TS2345', { timeout: 12000 });
  await expect(panel).toContainText('Errors 2 · Warnings 0');
  await expect(panel).toContainText('Used by');
  await expect(panel).toContainText('between SELECT and FROM');
  await expect(dialog.locator('.cm-lintRange-error')).toHaveCount(0);
  await panel.getByRole('button', { name: /TS2345/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('use.ts');
  await expect(dialog.locator('.code-status')).toContainText('Line 2 · Column 10');
  await expect(dialog.locator('.cm-lintRange-error')).toHaveCount(1, { timeout: 12000 });
  await replace('import {sum} from "./sum";\nsum(2);');
  await expect(panel).toContainText('Errors 1 · Warnings 0');
  await expect(panel).not.toContainText('TS2345');
  await expect(panel.getByRole('button', { name: /between SELECT and FROM/ })).toBeDisabled();
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await page.getByRole('button', { name: 'Check project' }).click();
  await panel.getByRole('button', { name: /between SELECT and FROM/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('other.sql');
  await replace('SELECT 1');
  await expect(panel).toContainText('No issues found', { timeout: 12000 });
});

test('project follows unsaved renames, flags cycles and never fetches package or remote imports', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sent: string[] = [];
  page.on('request', request => {
    if (request.url().includes('example.invalid') || request.postData()?.includes('projectSecretProbe')) sent.push(request.url());
  });
  await createProject(page, [
    ['one.js', 'import "./two"; import "https://example.invalid/projectSecretProbe";'],
    ['two.js', 'import "./one";'],
  ]);
  const { dialog, panel, replace } = controls(page);
  await expect(panel).toContainText('Circular dependency');
  await expect(panel).toContainText('Module outside the project');
  await dialog.getByLabel('File name').fill('new.js');
  await expect(panel).toContainText('Local dependency not found');
  await expect(panel).not.toContainText('Circular dependency');
  await panel.getByLabel('Check automatically').uncheck();
  await dialog.getByLabel('File name').fill('one.js');
  await replace('export const total = 2;');
  await expect(panel).toContainText('Checks off');
  await panel.getByRole('button', { name: 'Check now' }).click();
  await expect(panel).toContainText('No issues found', { timeout: 12000 });
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(sent).toEqual([]);
});

test('project runs the open draft with transitive TS and JSON imports and isolates failed modules', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', request => {
    if (request.url().includes('example.invalid') || request.postData()?.includes('projectRunProbe')) sent.push(request.url());
  });
  await createProject(page, [
    ['main.ts', 'import {sum} from "./math.js"; console.log(sum(1))'],
    ['math.ts', 'import cfg from "./data.json"; export function sum(x:number) { return cfg.start + x; }'],
    ['data.json', '{"start":40}'],
    ['unrelated.ts', 'throw Error("unrelated")'],
  ]);
  const { dialog, replace, code } = controls(page);
  const output = dialog.getByRole('region', { name: 'Local output' });
  await expect(output).toHaveCount(0);
  await replace('import {sum} from "./math.js"; console.log("projectRunProbe", sum(2));');
  await code.press('Control+Enter');
  await expect(output).toHaveAttribute('data-state', 'done', { timeout: 15000 });
  await expect(output.locator('pre')).toHaveText('projectRunProbe 42');
  await expect(output).toContainText('./data.json');
  await expect(output).toContainText('./math.js');
  const run = dialog.getByRole('button', { name: 'Run locally' });
  await replace('import "https://example.invalid/module.js"; console.log("skipped");');
  await expect(output).toHaveCount(0);
  await run.click();
  await expect(output).toHaveAttribute('data-state', 'failed');
  await expect(output).toContainText('main.ts:1');
  await expect(output.getByRole('button', { name: /Insert/ })).toHaveCount(0);
  await replace('import {sum} from "./math"; console.log(sum(7));');
  await run.click();
  await expect(output.locator('pre')).toHaveText('47');
  expect(sent).toEqual([]);
});

test('project result tracks a Python helper and only refreshes the table after confirmation', async ({ page }) => {
  await createProject(page, [
    ['main.py', 'from calc import count\nimport omi\nomi.table([["Name", "Total"], ["A", count]])'],
    ['calc.py', 'count = 41'],
  ]);
  const { dialog, replace } = controls(page);
  const output = dialog.getByRole('region', { name: 'Local output' });
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(output).toHaveAttribute('data-state', 'done', { timeout: 15000 });
  await output.getByRole('button', { name: 'Insert code and table' }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const cell = editor.locator('.omi-visual-block--table td textarea').nth(1);
  const marker = editor.locator('.omi-linked-status');
  await expect(cell).toHaveValue('41');
  await expect(marker).toHaveCount(0);
  await editor.locator('pre code').filter({ hasText: 'count = 41' }).dblclick();
  await replace('count = 42');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.py' });
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  await expect(output).toContainText('The current file is a dependency');
  await expect(output.locator('.code-output-actions, .code-destination')).toHaveCount(0);
  await expect(output.getByRole('button', { name: 'Save full output (.txt)', exact: true })).toBeVisible();
  await expect(output.getByRole('button', { name: 'Publish and verify', exact: true })).toHaveCount(0);
  await expect(cell).toHaveValue('41');
  await expect(marker).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await expect(marker).toContainText('Out of date');
  await marker.getByRole('button', { name: 'Open source to rerun' }).click();
  await dialog.getByRole('button', { name: 'Rerun locally' }).click();
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  await expect(cell).toHaveValue('41');
  await output.getByRole('button', { name: 'Update table', exact: true }).click();
  await expect(cell).toHaveValue('42');
  await expect(marker).toHaveCount(0);
});

test('run a chosen entry against an unsaved transitive JSON dependency without redirecting edits', async ({ page }) => {
  await createProject(page, [
    ['data.json', '{"x":40}'],
    ['helper.ts', 'import data from "./data.json"; export const x = data.x;'],
    ['main.ts', 'import {x} from "./helper"; console.log(x+1)'],
    ['other.sql', 'SELECT 99 AS n;'],
  ]);
  const { dialog, code, replace } = controls(page);
  const entry = dialog.getByLabel('Entry file', { exact: true });
  const output = dialog.locator('.code-output');
  const run = dialog.getByRole('button', { name: 'Run locally' });
  await expect(run).toBeDisabled();
  await replace('{"x":41}');
  await entry.selectOption({ label: 'main.ts' });
  await expect(output).toHaveCount(0);
  await code.press('Control+Enter');
  await expect(output.locator('pre')).toHaveText('42', { timeout: 15000 });
  await expect(output).toContainText('main.ts');
  await expect(output).toContainText('The current file is a dependency');
  await expect(output.getByRole('button', { name: /Insert|Update/ })).toHaveCount(0);
  await dialog.getByLabel('File name').fill('renamed.json');
  await expect(output).toHaveCount(0);
  await run.click();
  await expect(output).toHaveAttribute('data-state', 'failed');
  await expect(output).toContainText('data.json');
  await dialog.getByLabel('File name').fill('data.json');
  await entry.selectOption({ label: 'other.sql' });
  await run.click();
  await expect(output.locator('table')).toContainText('99', { timeout: 15000 });
  await expect(output).toContainText('outside the dependency chain');
  await expect(output.locator('.code-run-preview button')).toHaveCount(0);
  await expect(output.locator('.code-output-actions')).toHaveCount(0);
  await expect(output.getByRole('button', { name: 'Save full output (.txt)', exact: true })).toBeVisible();
  await expect(output.getByRole('button', { name: 'Publish and verify', exact: true })).toHaveCount(0);
  await entry.selectOption('');
  await expect(output).toHaveCount(0);
  await expect(run).toBeDisabled();
  await expect(code).toHaveText('{"x":41}');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  const sources = page.locator('.omi-continuous-tiptap-editor pre code');
  await expect(sources.first()).toHaveText('{"x":41}');
  await expect(sources.nth(2)).toContainText('console.log(x+1)');
});

test('changing the entry cancels a running program and restores normal draft actions', async ({ page }) => {
  await createProject(page, [
    ['helper.js', 'console.log("ready")'],
    ['long.js', 'while (true) {}'],
  ]);
  const { dialog, code } = controls(page);
  const entry = dialog.getByLabel('Entry file', { exact: true });
  const output = dialog.locator('.code-output');
  await entry.selectOption({ label: 'long.js' });
  await code.press('Control+Enter');
  await expect(output).toHaveAttribute('data-state', 'running', { timeout: 15000 });
  await entry.selectOption('');
  await expect(output).toHaveCount(0);
  await code.press('Control+Enter');
  await expect(output.locator('pre')).toHaveText('ready');
  await expect(output.locator('.code-output-actions')).toBeVisible();
  await expect(output.getByRole('button', { name: 'Save full output (.txt)', exact: true })).toBeVisible();
  await expect(output.getByRole('button', { name: 'Insert output', exact: true })).toBeVisible();
});

test('apply a dependency and review its existing result in the entry file without running twice', async ({ page }) => {
  await createProject(page, [
    ['main.py', 'import calc, omi\nomi.table([["N", "Count"], ["X", calc.count]])'],
    ['calc.py', 'count = 41'],
  ]);
  const { dialog, replace, code } = controls(page);
  const output = dialog.locator('.code-output');
  const run = dialog.getByRole('button', { name: 'Run locally' });
  await run.click();
  await output.getByRole('button', { name: 'Insert code and table' }).click({ timeout: 15000 });
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const cell = editor.locator('.omi-visual-block--table td textarea').nth(1);
  const helper = editor.locator('pre code').filter({ hasText: 'count = ' });
  await helper.dblclick();
  await replace('count = 42');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.py' });
  // A second execution would require another worker, even with cached WASM.
  const executions: string[] = [];
  page.on('worker', worker => {
    if (worker.url().includes('source.worker')) executions.push(worker.url());
  });
  await run.click();
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  await expect(helper).toHaveText('count = 41');
  await expect(cell).toHaveValue('41');
  await output.getByRole('button', { name: 'Apply changes and open entry file' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.py');
  await expect(code).toContainText('import calc, omi');
  await expect(helper).toHaveText('count = 42');
  await expect(cell).toHaveValue('41');
  await expect(editor.locator('.omi-linked-status')).toContainText('Out of date');
  await expect(output.locator('table')).toContainText('42');
  await expect(output).toContainText('calc.py');
  await output.getByRole('button', { name: 'Update table', exact: true }).click();
  await expect(cell).toHaveValue('42');
  await expect(editor.locator('.omi-linked-status')).toHaveCount(0);
  expect(executions).toHaveLength(1);
  await helper.dblclick();
  await replace('count = 43');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await expect(editor.locator('.omi-linked-status')).toContainText('Out of date');
  await editor.getByRole('button', { name: 'Open source to rerun' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.py');
  await expect(output).toHaveCount(0);
});

test('review unchanged sources, invalidate carried output on edits and reject concurrent changes', async ({ page }) => {
  await createProject(page, [
    ['data.json', '{"x":42}'],
    ['main.ts', 'import data from "./data.json"; console.log(data.x)'],
  ]);
  const { dialog, replace, code, panel } = controls(page);
  await panel.getByLabel('Check automatically').uncheck();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const output = dialog.locator('.code-output');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.ts' });
  await code.press('Control+Enter');
  await expect(output.locator('pre')).toHaveText('42', { timeout: 15000 });
  await output.getByRole('button', { name: 'Open entry file with result' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.ts');
  await expect(panel.getByLabel('Check automatically')).not.toBeChecked();
  await expect(output.locator('pre')).toHaveText('42');
  await replace('console.log(43)');
  await expect(output).toHaveCount(0);
  await code.press('Control+z');
  await expect(code).toContainText('import data');
  await expect(output).toHaveCount(0);
  await replace('console.log(43)');
  page.once('dialog', message => message.accept());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await editor.locator('pre code').first().dblclick();
  await replace('{"x":44}');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.ts' });
  await code.press('Control+Enter');
  await expect(output.locator('pre')).toHaveText('44', { timeout: 15000 });
  await expect(output.getByRole('button', { name: 'Apply changes and open entry file' })).toBeVisible();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(editor).toContainText('concurrent');
  await expect(output).toHaveCount(0);
  await expect(code).toHaveText('{"x":44}');
  await expect(editor).not.toContainText('{"x":44}');
});

test('narrow screen can carry a transitive JSON edit to the program and insert a linked chart', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['data.json', '{"x":41}'],
    ['calc.ts', 'import data from "./data.json"; export const total = data.x;'],
    ['main.ts', 'import {total} from "./calc"; console.chart("bar", [["Year","N"],["1700", total]], "Letters")'],
  ]);
  const { dialog, button, replace, code } = controls(page);
  await button.click();
  await replace('{"x":42}');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.ts' });
  await code.press('Control+Enter');
  const output = dialog.locator('.code-output');
  await expect(output.locator('svg[data-chart-type="bar"]')).toBeVisible({ timeout: 15000 });
  expect(await output.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await output.getByRole('button', { name: 'Apply changes and open entry file' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.ts');
  await expect(output.locator('svg[data-chart-type="bar"]')).toBeVisible();
  await output.getByRole('button', { name: 'Insert chart', exact: true }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const chart = editor.locator('.omi-chart-block');
  await expect(chart.locator('svg[data-chart-type="bar"]')).toBeVisible();
  await expect(editor.locator('.omi-linked-status')).toHaveCount(0);
  await editor.locator('pre code').first().dblclick();
  await button.click();
  const impact = dialog.locator('.code-impact');
  await impact.locator('summary').click();
  await impact.getByRole('combobox').selectOption({ label: 'main.ts' });
  await expect(impact).toContainText('Linked tables (0)');
  await expect(impact).toContainText('Linked charts (1)');
  await button.click();
  await replace('{"x":43}');
  await button.click();
  const results = dialog.getByRole('region', { name: 'Linked result preview' });
  await results.getByRole('button', { name: /Linked result preview/ }).click();
  await expect(results.locator('li')).toContainText('Letters');
  await expect(results).toContainText('Would become out of date (1)');
  await results.getByRole('button', { name: 'Set as entry file · main.ts' }).click();
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  await button.click();
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await editor.getByRole('button', { name: 'Open source to rerun' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.ts');
});

test('create a missing helper from checks, run the draft once and link the table to the importer', async ({ page }) => {
  await createProject(page, [
    ['main.ts', 'import {n} from "./calc"; console.table([["N","Count"],["X",n]])'],
  ]);
  const { dialog, replace, panel, code } = controls(page);
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const sources = editor.locator('pre code');
  const output = dialog.locator('.code-output');
  const create = panel.getByRole('button', { name: 'Create file · calc.ts' });
  await expect(create).toBeEnabled({ timeout: 15000 });
  await create.click();
  await expect(dialog.getByLabel('File name')).toHaveValue('calc.ts');
  await expect(dialog.getByLabel('Language', { exact: true })).toHaveValue('typescript');
  await expect(dialog.getByLabel('Entry file', { exact: true }).locator('option:checked')).toHaveText('main.ts');
  await expect(sources).toHaveCount(1);
  await expect(output).toHaveCount(0);
  await replace('export const n: number = 42;');
  await dialog.getByLabel('Hide source in publication').check();
  await expect(panel).not.toContainText('Local dependency not found');
  const executions: string[] = [];
  page.on('worker', worker => {
    if (worker.url().includes('source.worker')) executions.push(worker.url());
  });
  await code.press('Control+Enter');
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  await expect(sources).toHaveCount(1);
  await output.getByRole('button', { name: 'Add source and open entry file' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.ts');
  await expect(sources).toHaveCount(2);
  await expect(sources.nth(1)).toHaveText('export const n: number = 42;');
  await expect(editor.locator('.omi-visual-block--table')).toHaveCount(0);
  await output.getByRole('button', { name: 'Insert table', exact: true }).click();
  expect(executions).toHaveLength(1);
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('42');
  await expect(editor.locator('.omi-linked-status')).toHaveCount(0);
  await sources.nth(1).dblclick();
  await expect(dialog.getByLabel('Hide source in publication')).toBeChecked();
  await replace('export const n = 43;');
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await editor.getByRole('button', { name: 'Open source to rerun' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.ts');
});

test('missing file actions protect unapplied drafts and cancelling never adds a source', async ({ page }) => {
  await createProject(page, [
    ['main.js', 'import "./data.json"; import "../secret"; import "external";'],
  ]);
  const { dialog, panel, replace } = controls(page);
  const create = panel.getByRole('button', { name: /Create file/ });
  await expect(create).toHaveCount(1);
  await expect(create).toContainText('data.json');
  await replace('import "./other.json";');
  await expect(create).toContainText('other.json');
  await expect(create).toBeDisabled();
  await replace('import "./data.json"; import "../secret"; import "external";');
  await expect(create).toBeEnabled();
  await create.click();
  await expect(dialog.getByLabel('File name')).toHaveValue('data.json');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.omi-continuous-tiptap-editor pre code')).toHaveCount(1);
});

test('a manually added SQL dependency cannot be saved from an invalidated preview', async ({ page }) => {
  await createProject(page, [['main.sql', '-- omi:include data.sql\nSELECT * FROM data;']]);
  const { dialog, code, replace } = controls(page);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Add source', exact: true }).click();
  await dialog.getByLabel('File name').fill('data.sql');
  await replace('CREATE TABLE data(n); INSERT INTO data VALUES(42);');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.sql' });
  await code.press('Control+Enter');
  const output = dialog.locator('.code-output');
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  await expect(output.getByRole('button', { name: 'Add source and open entry file' })).toBeVisible();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(editor).toContainText('concurrent');
  await expect(output).toHaveCount(0);
  await expect(editor.locator('pre code')).toHaveCount(1);
  await expect(code).toContainText('CREATE TABLE');
});

test('a finding in another file selects the Python importer and preserves the original selection content', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['other.js', 'throw Error("unrelated")'],
    ['main.py', 'from .calc import value\nprint(value)'],
  ]);
  const { dialog, panel, replace, code } = controls(page);
  await expect(dialog.getByLabel('File name')).toHaveValue('other.js');
  const create = panel.getByRole('button', { name: 'Create file · calc.py' });
  await expect(create).toBeEnabled();
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await create.click();
  await expect(dialog.getByLabel('File name')).toHaveValue('calc.py');
  await expect(dialog.getByLabel('Entry file', { exact: true }).locator('option:checked')).toHaveText('main.py');
  await replace('value = 42');
  await code.press('Control+Enter');
  const output = dialog.locator('.code-output');
  await expect(output.locator('pre')).toHaveText('42', { timeout: 15000 });
  await output.getByRole('button', { name: 'Add source and open entry file' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.py');
  await expect(output.locator('pre')).toHaveText('42');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const sources = page.locator('.omi-continuous-tiptap-editor pre code');
  await expect(sources).toHaveCount(3);
  await expect(sources.first()).toHaveText('throw Error("unrelated")');
  await expect(sources.last()).toHaveText('value = 42');
});

test('review rename updates imports and the active draft together, preserves examples and supports undo', async ({ page }) => {
  await createProject(page, [
    ['calc.ts', 'export const x = 40;'],
    ['main.ts', 'import {x} from "./calc"; console.log(x + 1); // "./calc"'],
    ['api.ts', "export {x} from './calc.js'"],
  ]);
  const { dialog, replace } = controls(page);
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const sources = editor.locator('pre code');
  await replace('export const x = 41;');
  await dialog.getByLabel('File name').fill('total.ts');
  const review = dialog.locator('.code-rename');
  await review.getByRole('button', { name: 'Review rename' }).click();
  await expect(review.locator('li')).toHaveCount(2);
  await expect(review).toContainText('main.ts');
  await expect(review).toContainText('./total.js');
  await expect(sources.first()).toHaveText('export const x = 40;');
  await expect(sources.nth(1)).not.toContainText('total');
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  await review.getByRole('button', { name: 'Rename and update references' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(sources.first()).toHaveText('export const x = 41;');
  await expect(sources.nth(1)).toHaveText('import {x} from "./total"; console.log(x + 1); // "./calc"');
  await expect(sources.nth(2)).toHaveText("export {x} from './total.js'");
  await sources.nth(1).dblclick();
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await editor.press('Control+z');
  await expect(sources.first()).toHaveText('export const x = 40;');
  await expect(sources.nth(1)).toContainText('from "./calc"');
  await expect(sources.nth(2)).toContainText("'./calc.js'");
  await sources.first().dblclick();
  await expect(dialog.getByLabel('File name')).toHaveValue('calc.ts');
});

test('rename rejects shadowing and stale changes and discards an abandoned preview', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['calc.py', 'x = 42'],
    ['main.py', 'import calc\nimport statistics\nprint(calc.x)'],
  ]);
  const { dialog } = controls(page);
  const review = dialog.locator('.code-rename');
  const input = dialog.getByLabel('File name');
  await input.fill('statistics.py');
  await review.getByRole('button', { name: 'Review rename' }).click();
  await expect(review).toContainText('different dependency');
  const apply = review.getByRole('button', { name: 'Rename and update references' });
  await expect(apply).toHaveCount(0);
  await input.fill('totals.py');
  await expect(review).toContainText('totals as calc');
  await expect(apply).toBeEnabled();
  expect(await review.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await review.getByRole('button', { name: 'Close preview' }).click();
  await expect(apply).toHaveCount(0);
  await input.fill('stats.py');
  await review.getByRole('button', { name: 'Review rename' }).click();
  await expect(review).toContainText('stats as calc');
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(review).toContainText('project changed');
  await expect(apply).toHaveCount(0);
  await expect(editor.locator('pre code').nth(1)).toContainText('import calc');
});

test('renaming a Python dependency keeps its binding and linked table until a confirmed rerun', async ({ page }) => {
  await createProject(page, [
    ['main.py', 'import calc, omi\nomi.table([["N", "Count"], ["X", calc.count]])'],
    ['calc.py', 'count = 41'],
  ]);
  const { dialog, replace } = controls(page);
  const output = dialog.locator('.code-output');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await output.getByRole('button', { name: 'Insert code and table' }).click({ timeout: 15000 });
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const cell = editor.locator('.omi-visual-block--table td textarea').nth(1);
  const marker = editor.locator('.omi-linked-status');
  await expect(cell).toHaveValue('41');
  await editor.locator('pre code').filter({ hasText: 'count = 41' }).dblclick();
  await replace('count = 42');
  await dialog.getByLabel('File name').fill('totals.py');
  await dialog.getByRole('button', { name: 'Review rename' }).click();
  await dialog.getByRole('button', { name: 'Rename and update references' }).click();
  await expect(editor.locator('pre code').first()).toContainText('import totals as calc, omi');
  await expect(marker).toContainText('Out of date');
  await marker.getByRole('button', { name: 'Open source to rerun' }).click();
  await dialog.getByRole('button', { name: 'Rerun locally' }).click();
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  await expect(cell).toHaveValue('41');
  await output.getByRole('button', { name: 'Update table', exact: true }).click();
  await expect(cell).toHaveValue('42');
  await expect(marker).toHaveCount(0);
});

test('repair an ambiguous import in the draft, undo separately and run the chosen file locally', async ({ page }) => {
  await createProject(page, [
    ['main.ts', 'import {n} from "./calc"; console.log(n); // "./calc"'],
    ['calc.ts', 'export const n = 41;'],
    ['calc.js', 'export const n = 0;'],
    ['other.ts', 'export const n = 99;'],
  ]);
  const { panel, dialog, code, replace } = controls(page);
  const original = page.locator('.omi-continuous-tiptap-editor pre code').first();
  const picker = panel.getByRole('combobox', { name: /Use existing file/ });
  await replace('import {n} from "./calc"; console.log(n + 1); // "./calc"');
  await expect(picker.locator('option')).toHaveText(['Use existing file', 'calc.ts', 'calc.js']);
  await picker.selectOption('calc.ts');
  await expect(panel.locator('.code-repair span')).toHaveText('"./calc" → "./calc.ts"');
  await expect(code).not.toContainText('./calc.ts');
  const apply = panel.getByRole('button', { name: 'Apply to draft' });
  await apply.click();
  await expect(code).toContainText('from "./calc.ts"; console.log(n + 1); // "./calc"');
  await expect(picker).toHaveCount(0);
  await expect(original).toHaveText('import {n} from "./calc"; console.log(n); // "./calc"');
  await code.press('Control+z');
  await expect(code).toContainText('from "./calc"; console.log(n + 1)');
  await picker.selectOption('calc.ts');
  await apply.click();
  await expect(panel).toContainText('Dependencies');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await expect(original).toContainText('from "./calc.ts"; console.log(n + 1)');
});

test('missing Python import offers existing modules on mobile and rejects stale previews', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['main.py', 'from . import clac\nprint(clac.count)'],
    ['calc.py', 'count = 42'],
    ['other.js', 'export const count = 0;'],
  ]);
  const { panel, code, replace } = controls(page);
  const picker = panel.getByRole('combobox', { name: /Use existing file/ });
  await expect(panel.getByRole('button', { name: 'Create file · clac.py' })).toBeVisible();
  await expect(picker.locator('option')).toHaveText(['Use existing file', 'calc.py']);
  await picker.selectOption('calc.py');
  await expect(panel.locator('.code-repair span')).toHaveText('clac → calc as clac');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await replace('from . import missing\nprint(missing.count)');
  await expect(picker).toHaveValue('');
  await picker.selectOption('calc.py');
  const apply = panel.getByRole('button', { name: 'Apply to draft' });
  await expect(apply).toBeEnabled();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(panel).toContainText('project changed');
  await expect(apply).toHaveCount(0);
  await expect(code).toContainText('from . import missing');
});

test('navigate to a broken SQL include and preview the repaired draft without changing stored sources', async ({ page }) => {
  await createProject(page, [
    ['data.sql', 'CREATE TABLE data(n); INSERT INTO data VALUES(42);'],
    ['main.sql', '-- omi:include typo.sql\nSELECT * FROM data;'],
  ]);
  const { dialog, panel, code } = controls(page);
  await panel.getByRole('button', { name: /Local dependency not found/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.sql');
  await panel.getByRole('combobox', { name: /Use existing file/ }).selectOption('data.sql');
  await panel.getByRole('button', { name: 'Apply to draft' }).click();
  await expect(code).toContainText('-- omi:include data.sql');
  await expect(panel).toContainText('Dependencies');
  await code.press('Control+Enter');
  await expect(dialog.locator('.code-output table')).toContainText('42', { timeout: 15000 });
  const sources = page.locator('.omi-continuous-tiptap-editor pre code');
  await expect(sources).toHaveCount(2);
  await expect(sources.last()).toContainText('typo.sql');
});

test('follow the precise cycle through three files and run a repair without saving it', async ({ page }) => {
  await createProject(page, [
    ['first.js', 'import "./second"; console.log(42);'],
    ['second.js', '// helper\nimport "./third";'],
    ['third.js', '// closing edge\n\nimport "./first";'],
    ['leaf.js', 'export const x = 1;'],
  ]);
  const { dialog, panel, code } = controls(page);
  const first = panel.locator('.code-file-report').first();
  await first.getByRole('button', { name: 'Show cycle' }).click();
  const steps = panel.getByRole('list', { name: 'Show cycle' }).getByRole('button');
  await expect(steps).toHaveCount(3);
  await expect(steps.nth(0)).toContainText('first.js:1:8');
  await expect(steps.nth(1)).toContainText('second.js:2:8');
  await expect(steps.nth(2)).toContainText('third.js:3:8');
  await expect(steps.nth(2)).toContainText('→ first.js');
  await steps.nth(2).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('third.js');
  await expect(dialog.locator('.code-status')).toContainText('Line 3 · Column 17');
  const picker = first.getByRole('combobox', { name: /Use existing file/ });
  await expect(picker.locator('option')).toHaveText(['Use existing file', 'leaf.js']);
  await picker.selectOption('leaf.js');
  await first.getByRole('button', { name: 'Apply to draft' }).click();
  await expect(code).toContainText('import "./leaf"');
  await expect(panel).toContainText('No issues found', { timeout: 12000 });
  await expect(panel.locator('.code-cycle')).toHaveCount(0);
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'first.js' });
  await code.press('Control+Enter');
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
  await expect(page.locator('.omi-continuous-tiptap-editor pre code').nth(2)).toContainText('import "./first"');
});

test('cycle trace on mobile respects unsaved edits and Used by selects the first import', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['a.py', 'import b'],
    ['b.py', '# source\nimport a\nimport a as again'],
  ]);
  const { dialog, panel, code, replace } = controls(page);
  const active = panel.locator('.code-file-report').first();
  await active.getByRole('button', { name: 'Show cycle' }).click();
  const steps = panel.getByRole('list', { name: 'Show cycle' }).getByRole('button');
  await expect(steps).toHaveCount(2);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await active.getByRole('button', { name: 'Hide cycle' }).click();
  await expect(steps).toHaveCount(0);
  await replace('# draft\nimport b');
  await active.getByRole('button', { name: 'Show cycle' }).click();
  await expect(steps.first()).toBeEnabled();
  await expect(steps.last()).toBeDisabled();
  await steps.first().click();
  await expect(dialog.locator('.code-status')).toContainText('Line 2 · Column 9');
  await code.press('Control+z');
  await expect(code).not.toContainText('# draft');
  await active.locator('div').filter({ hasText: /^Used by/ }).getByRole('button', { name: 'b.py' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('b.py');
  await expect(dialog.locator('.code-status')).toContainText('Line 2 · Column 9');
});

test('impact separates direct and indirect users and navigates to the precise import on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['data.json', '{"x":42}'],
    ['helper.ts', 'import data from "./data.json"; export const x = data.x;'],
    ['main.ts', '// entry\nimport {x} from "./helper"; console.log(x);'],
    ['other.sql', 'SELECT 1;'],
  ]);
  const { dialog, panel } = controls(page);
  const impact = panel.locator('.code-impact');
  await expect(impact.locator('summary')).toContainText('Affected files (2) · data.json');
  await impact.locator('summary').click();
  await expect(impact.locator('optgroup[label="Direct"] option')).toHaveText(['helper.ts']);
  await expect(impact.locator('optgroup[label="Indirect"] option')).toHaveText(['main.ts']);
  await impact.getByRole('combobox').selectOption({ label: 'main.ts' });
  const steps = impact.getByRole('list', { name: 'Dependency path' }).getByRole('button');
  await expect(steps).toHaveCount(2);
  await expect(steps.first()).toContainText('main.ts:2:17');
  await expect(steps.last()).toContainText('→ data.json');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await steps.first().click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.ts');
  await expect(dialog.locator('.code-status')).toContainText('Line 2 · Column 27');
  await expect(impact.locator('summary')).toContainText('Affected files (0) · main.ts');
});

test('impact selects a transitive entry without running, saving the draft or refreshing its linked table', async ({ page }) => {
  await createProject(page, [
    ['main.py', 'import helper, omi\nomi.table([["N", "Count"], ["X", helper.count]])'],
    ['helper.py', 'from calc import count'],
    ['calc.py', 'count = 41'],
  ]);
  const { dialog, panel, replace, button, code } = controls(page);
  const output = dialog.locator('.code-output');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await output.getByRole('button', { name: 'Insert code and table' }).click({ timeout: 15000 });
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const cell = editor.locator('.omi-visual-block--table td textarea').nth(1);
  const saved = editor.locator('pre code').filter({ hasText: 'count = 41' });
  await saved.dblclick();
  await replace('count = 42');
  await button.click();
  const impact = panel.locator('.code-impact');
  await impact.locator('summary').click();
  const picker = impact.getByRole('combobox');
  await picker.selectOption({ label: 'helper.py' });
  await expect(impact).toContainText('Linked tables (0)');
  await picker.selectOption({ label: 'main.py' });
  await expect(impact).toContainText('Linked tables (1)');
  await expect(impact).toContainText('Linked charts (0)');
  await expect(impact.getByRole('list').getByRole('button').first()).toBeDisabled();
  const executions: string[] = [];
  page.on('worker', worker => {
    if (worker.url().includes('source.worker')) executions.push(worker.url());
  });
  await impact.getByRole('button', { name: 'Set as entry file · main.py' }).click();
  await expect(dialog.getByLabel('Entry file', { exact: true }).locator('option:checked')).toHaveText('main.py');
  await expect(dialog.getByLabel('File name')).toHaveValue('calc.py');
  await expect(output).toHaveCount(0);
  expect(executions).toHaveLength(0);
  await code.press('Control+Enter');
  await expect(output.locator('table')).toContainText('42', { timeout: 15000 });
  expect(executions).toHaveLength(1);
  await expect(cell).toHaveValue('41');
  await expect(saved).toHaveCount(1);
  await dialog.getByLabel('File name').fill('renamed.py');
  await expect(impact.locator('summary')).toContainText('Affected files (0) · renamed.py');
  await expect(output).toHaveCount(0);
  await expect(picker).toHaveCount(0);
});

test('impact warns about partial checks and drops a path after another author changes the document', async ({ page }) => {
  await createProject(page, [
    ['helper.js', 'export const n = 1;'],
    ['main.js', 'import "./helper"; import "./missing";'],
  ]);
  const { panel, dialog } = controls(page);
  const impact = panel.locator('.code-impact');
  await impact.locator('summary').click();
  await expect(impact).toContainText('This list may be incomplete');
  await impact.getByRole('combobox').selectOption({ label: 'main.js' });
  await expect(impact.getByRole('button', { name: /Set as entry file/ })).toBeEnabled();
  await page.locator('.omi-continuous-tiptap-editor').first().evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(panel).toContainText('project changed');
  await expect(impact).toHaveCount(0);
  await expect(dialog.getByLabel('Entry file', { exact: true })).toBeDisabled();
});

test('impact distinguishes duplicate importers without proposing an ambiguous entry file', async ({ page }) => {
  await createProject(page, [
    ['shared.js', 'export const x = 1;'],
    ['same.js', 'import "./shared";'],
    ['same.js', '// second\nimport "./shared";'],
  ]);
  const { panel } = controls(page);
  const impact = panel.locator('.code-impact');
  await impact.locator('summary').click();
  const picker = impact.getByRole('combobox');
  await expect(picker.locator('option')).toHaveText(['Choose a file', 'same.js (#2)', 'same.js (#3)']);
  await picker.selectOption({ label: 'same.js (#3)' });
  await expect(impact).toContainText('Duplicate project file name');
  await expect(impact.getByRole('list')).toContainText('same.js:2:8');
  await expect(impact.getByRole('button', { name: /Set as entry file/ })).toHaveCount(0);
});

test('draft result preview follows a renamed input after the static link is lost and stays read-only', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['main.py', 'import helper, omi\nomi.table([["N", "Count"], ["X", helper.count]])'],
    ['helper.py', 'from calc import count'],
    ['calc.py', 'count = 41'],
  ]);
  const { dialog, button, panel, replace } = controls(page);
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await dialog.getByRole('button', { name: 'Insert code and table' }).click({ timeout: 15000 });
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const helper = editor.locator('pre code').filter({ hasText: 'count = 41' });
  await helper.dblclick();
  const executions: string[] = [];
  page.on('worker', worker => {
    if (worker.url().includes('source.worker')) executions.push(worker.url());
  });
  await button.click();
  const preview = panel.getByRole('region', { name: 'Linked result preview' });
  await preview.getByRole('button', { name: /Linked result preview/ }).click();
  await expect(preview).toContainText('Would become out of date (0)');
  await preview.getByRole('checkbox', { name: /Only status changes/ }).check();
  await expect(preview).toContainText('No result status would change');
  await dialog.getByLabel('File name').fill('other.py');
  await expect(panel.locator('.code-impact summary')).toContainText('Affected files (0)');
  await expect(preview).toContainText('Would become out of date (1)');
  await expect(preview.locator('li')).toContainText('Manuscript · Up to date → With draft · Out of date');
  await dialog.getByLabel('File name').fill('calc.py');
  await expect(preview).toContainText('No result status would change');
  await replace('count = 42');
  await expect(preview.locator('li')).toContainText('Count');
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await preview.getByRole('button', { name: 'Set as entry file · main.py' }).click();
  await expect(dialog.getByLabel('Entry file', { exact: true }).locator('option:checked')).toHaveText('main.py');
  await expect(dialog.getByLabel('File name')).toHaveValue('calc.py');
  await expect(helper).toHaveText('count = 41');
  await expect(editor.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('41');
  await expect(editor.locator('.omi-linked-status')).toHaveCount(0);
  expect(executions).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Update code block' }).click();
  await editor.locator('pre code').filter({ hasText: 'count = 42' }).dblclick();
  await button.click();
  await preview.getByRole('button', { name: /Linked result preview/ }).click();
  await expect(preview).toContainText('Already out of date (1)');
  await replace('count = 41');
  await expect(preview.locator('li')).toContainText('Manuscript · Out of date → With draft · Up to date');
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(panel).toContainText('project changed');
  await expect(preview).toHaveCount(0);
});

test('trial run executes affected entries once each and drops previews on edit', async ({ page }) => {
  await createProject(page, [
    ['shared.js', 'export const n = 1'],
    ['a.js', 'import {n} from "./shared"; console.log(n + 1)'],
    ['b.js', 'import {n} from "./shared"; console.log(n + 2)'],
    ['other.js', 'throw Error("unrelated")'],
  ]);
  const { panel, replace } = controls(page);
  await replace('export const n = 40');
  const trial = panel.locator('.code-trial').filter({ hasText: 'Trial run' });
  await trial.locator('summary').first().click();
  await trial.getByRole('button', { name: 'Run selected programs (2)' }).click();
  await expect(trial.locator('article pre')).toHaveText(['41', '42'], { timeout: 15000 });
  await replace('export const n = 42');
  await expect(panel.locator('.code-trial article')).toHaveCount(0);
  await expect(page.locator('.omi-continuous-tiptap-editor pre code').first()).toContainText('n = 1');
});

test('project tests isolate JSON fixtures and report the mismatching output', async ({ page }) => {
  await createProject(page, [
    ['main.js', 'import data from "./data.json"; console.log(data.n)'],
    ['data.json', '{"n":1}'],
    ['checks.test.json', JSON.stringify([
      { name: 'fixture', entry: 'main.js', fixtures: { 'data.json': '{"n":42}' }, expected: '42' },
      { name: 'original', entry: 'main.js', expected: '2' },
    ])],
  ]);
  const suite = controls(page).panel.locator('.code-tests');
  await suite.locator('summary').click();
  await suite.getByRole('button', { name: 'Run tests' }).click();
  await expect(suite.locator('article')).toHaveCount(2, { timeout: 15000 });
  await expect(suite.locator('article').first()).toContainText('fixture · Passed');
  await expect(suite.locator('article').last()).toContainText('Completed · 1');
});

test('nested TypeScript sources share the same paths in checks and local execution', async ({ page }) => {
  await createProject(page, [
    ['app/start.ts', 'import {n} from "../lib/value"; console.log(n + 2)'],
    ['lib/value.ts', 'export const n: number = 40'],
  ]);
  const { dialog, panel } = controls(page);
  await expect(panel).toContainText('lib/value.ts');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output')).toContainText('42', { timeout: 15000 });
  await dialog.getByLabel('File name').fill('../start.ts');
  await expect(dialog.getByRole('button', { name: 'Update code block' })).toBeDisabled();
});

test('debug replay stops on a selected line and steps both ways without applying code', async ({ page }) => {
  await createProject(page, [['main.js', 'let x = 1;\nx += 1;\nconsole.log(x);']]);
  const trace = controls(page).panel.locator('.code-trace');
  await trace.locator('summary').click();
  await trace.getByLabel('Breakpoints').fill('2,3');
  await trace.getByRole('button', { name: 'Record execution' }).click();
  await expect(trace).toContainText('x = 1', { timeout: 15000 });
  await trace.getByRole('button', { name: 'Next breakpoint' }).click();
  await expect(trace).toContainText('x = 2');
  await trace.getByRole('button', { name: 'Step back' }).click();
  await expect(trace).toContainText('x = 1');
});

test('trial comparison shows the draft delta and preserves the saved cells', async ({ page }) => {
  await createProject(page, [['main.js', 'console.table([["N"],[41]])']]);
  const { dialog, replace, panel, button } = controls(page);
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await dialog.getByRole('button', { name: 'Insert code and table' }).click({ timeout: 15000 });
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.locator('pre code').first().dblclick();
  await replace('console.table([["N"],[42]])');
  await button.click();
  await panel.getByText('Trial run', { exact: true }).click();
  await panel.getByRole('button', { name: 'Run selected programs (1)' }).click();
  await panel.getByRole('button', { name: 'Compare with manuscript' }).click({ timeout: 15000 });
  const comparison = page.getByRole('dialog', { name: 'Compare results' });
  await expect(comparison.locator('del')).toContainText('41');
  await expect(comparison.locator('ins')).toContainText('42');
  await comparison.getByRole('button', { name: 'Close comparison' }).click();
  await expect(editor.locator('.omi-visual-block--table td textarea').first()).toHaveValue('41');
});

test('live debugging preserves the stack, pauses the deadline and cancels on draft changes', async ({ page }) => {
  await createProject(page, [['main.ts', 'import {n} from "./data";\nlet x: number = await Promise.resolve(n);\nx++;\nx += 2;\nconsole.log(x)'],
    ['data.ts', 'export const n = 39']]);
  const { panel, replace } = controls(page);
  const trace = panel.locator('.code-trace');
  await trace.locator('summary').click();
  await trace.getByLabel('Breakpoints').fill('3');
  await trace.getByText('Start live debugging').click();
  await expect(trace).toContainText('Paused at line · 3', { timeout: 15000 });
  await expect(trace).toContainText('x = 39');
  await page.waitForTimeout(5100); // exceeds the active execution budget
  await trace.getByText('Execute next step').click();
  await expect(trace).toContainText('x = 40');
  await trace.getByLabel('Breakpoints').fill('5');
  await trace.getByText('Continue execution').click();
  await expect(trace).toContainText('Paused at line · 5');
  await trace.getByText('Continue execution').click();
  await expect(trace.getByRole('status')).toContainText('Completed 42');
  await trace.getByText('Start live debugging').click();
  await expect(trace).toContainText('Paused at line · 5');
  await replace('console.log(55)');
  await expect(trace.getByText('Continue execution')).toHaveCount(0);
});

for (const [file, body] of [['app.py', 'x = 42\nprint(x)'], ['app.lua', 'local x = 42\nprint(x)']] as const) {
  test('live debugging can be stopped before output in ' + file, async ({ page }) => {
    await createProject(page, [[file, body]]);
    const trace = controls(page).panel.locator('.code-trace');
    await trace.locator('summary').click();
    if (!(await page.evaluate(() => 'Suspending' in WebAssembly))) {
      await expect(trace).toContainText('JSPI');
      return;
    }
    await trace.getByLabel('Breakpoints').fill('2');
    await trace.getByText('Start live debugging').click();
    await expect(trace).toContainText('x = 42', { timeout: 15000 });
    await trace.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(trace.getByRole('status')).toHaveText('Stopped');
  });
}

test('project search previews literal replacements, accepts individual hits and undoes both files together', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [['lib/a.py', 'név = 1\nprint(név)'], ['b.py', 'Név = 2\nnév2 = 3']]);
  const { dialog, code } = controls(page);
  await code.press('Control+Shift+f');
  const search = dialog.getByRole('region', { name: 'Search project' });
  await search.getByLabel('Find text').fill('név');
  await expect(search.locator('li')).toHaveCount(4);
  await search.getByLabel('Whole word').check();
  await expect(search.locator('li')).toHaveCount(3);
  await search.getByLabel('Match case').check();
  await expect(search.locator('li')).toHaveCount(2);
  await search.getByLabel('Match case').uncheck();
  await search.getByRole('button', { name: 'Preview replacement' }).click();
  await search.getByLabel('Replace with').fill('adat');
  await search.getByLabel('lib/a.py · 2:7').uncheck();
  await expect(search).toContainText('Files to change · 2');
  expect(await search.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const sources = editor.locator('pre code');
  await expect(sources.first()).toContainText('név = 1');
  await search.getByRole('button', { name: 'Apply selected replacements' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(sources.first()).toHaveText('adat = 1\nprint(név)');
  await expect(sources.nth(1)).toHaveText('adat = 2\nnév2 = 3');
  await editor.press('Control+z');
  await expect(sources.first()).toContainText('név = 1');
  await expect(sources.nth(1)).toContainText('Név = 2');
});

test('project search keeps file filters across jumps and applies only selected file groups', async ({ page }) => {
  await createProject(page, [
    ['other/main.py', 'old = 0'], ['src/main.py', 'old = 1\nprint(old)'], ['src/lib/main.py', 'old = 2'],
  ]);
  const { dialog, code } = controls(page);
  await code.press('Control+Shift+f');
  const search = dialog.getByRole('region', { name: 'Search project' });
  await search.getByLabel('Find text').fill('old');
  await search.getByRole('button', { name: 'File filters' }).click();
  await search.getByLabel('Include').fill('src/**/*.py');
  await search.getByLabel('Exclude').fill('src/lib/');
  await expect(search.locator('li')).toHaveCount(2);
  await search.getByLabel('Exclude').clear();
  await search.getByRole('button', { name: /src\/lib\/main\.py/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('src/lib/main.py');
  await expect(search.getByLabel('Include')).toHaveValue('src/**/*.py');
  await expect(search.locator('li')).toHaveCount(3);
  await search.getByRole('button', { name: 'Preview replacement' }).click();
  await search.getByLabel('Replace with').fill('edited');
  const group = search.getByRole('checkbox', { name: /^src\/main\.py · \d\/2$/ });
  await search.getByLabel('src/main.py · 2:7').uncheck();
  await expect(group).toHaveJSProperty('indeterminate', true);
  await group.check();
  await group.uncheck();
  await expect(search).toContainText('Files to change · 1');
  await search.getByRole('button', { name: 'Apply selected replacements' }).click();
  const sources = page.locator('.omi-continuous-tiptap-editor').first().locator('pre code');
  await expect(sources).toHaveText(['old = 0', 'old = 1\nprint(old)', 'edited = 2']);
});

test('project hit shortcuts wrap in document order and preserve the reviewed subset across files', async ({ page }) => {
  await createProject(page, [['a.py', 'old = 1'], ['b.py', 'old = 2'], ['c.py', 'old = 3']]);
  const { dialog, code } = controls(page);
  await code.press('Control+Shift+f');
  const search = dialog.getByRole('region', { name: 'Search project' });
  const query = search.getByLabel('Find text');
  const active = search.locator('[aria-current="location"]');
  await query.fill('old');
  await query.press('Enter');
  await expect(active).toContainText('a.py');
  await search.getByRole('button', { name: 'Preview replacement' }).click();
  await search.getByLabel('Replace with').fill('new');
  await search.getByLabel('b.py · 1:1').uncheck();
  await code.press('F4');
  await expect(active).toContainText('b.py');
  await expect(search.getByLabel('b.py · 1:1')).not.toBeChecked();
  await code.press('F4');
  await expect(active).toContainText('c.py');
  await expect(search.getByRole('status')).toContainText('3/3');
  await search.getByRole('button', { name: 'Next project match' }).click();
  await expect(active).toContainText('a.py');
  await code.press('Shift+F4');
  await expect(active).toContainText('c.py');
  await expect(search.getByLabel('Replace with')).toHaveValue('new');
  await expect(search).toContainText('Files to change · 2');
  await search.getByRole('button', { name: 'Apply selected replacements' }).click();
  const sources = page.locator('.omi-continuous-tiptap-editor').first().locator('pre code');
  await expect(sources).toHaveText(['new = 1', 'old = 2', 'new = 3']);
});

test('saved project searches reuse file filters without carrying replacements or saving private queries', async ({ page }) => {
  await createProject(page, [['main.py', 'old = 1'], ['lib/a.py', 'old = 2']]);
  const { dialog, code } = controls(page);
  await code.press('Control+Shift+f');
  const search = dialog.getByRole('region', { name: 'Search project' });
  const button = (name: string) => search.getByRole('button', { name, exact: true });
  const query = search.getByLabel('Find text');
  await button('File filters').click();
  await search.getByLabel('Include').fill('lib/');
  await query.fill('private-query');
  await button('Saved searches').click();
  await search.getByLabel('Search name').fill('Library');
  await search.getByLabel('File filters only').check();
  await button('Save search').click();
  await expect(search).toContainText('Search saved.');
  await button('Close results').click();
  await code.press('Control+Shift+f');
  await query.fill('old');
  await expect(search.locator('li')).toHaveCount(2);
  await button('Preview replacement').click();
  await search.getByLabel('Replace with').fill('private-replacement');
  await button('Saved searches').click();
  await search.getByLabel('Choose saved search').selectOption('Library');
  await button('Load search').click();
  await expect(query).toHaveValue('old');
  await expect(search.locator('li')).toHaveCount(1);
  await expect(search.getByLabel('Include')).toHaveValue('lib/');
  await expect(button('Apply selected replacements')).toHaveCount(0);
  await button('Preview replacement').click();
  await expect(search.getByLabel('Replace with')).toHaveValue('');
  const stored = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('omi.code.searches.v1.')));
  expect(await stored()).toHaveLength(1);
  expect(JSON.stringify(await stored())).not.toContain('private-');
  await button('Saved searches').click();
  await search.getByLabel('Choose saved search').selectOption('Library');
  await button('Delete search').click();
  await button('Confirm deletion').click();
  await expect(search).toContainText('Search deleted.');
  expect(await stored()).toHaveLength(0);
});

test('project search preserves queries, protects drafts and blocks stale replacement previews', async ({ page }) => {
  await createProject(page, [['one.js', 'let x = 1'], ['two.js', 'let x = 2']]);
  const { dialog, replace } = controls(page);
  await dialog.getByRole('button', { name: 'Search project' }).click();
  const search = dialog.locator('.code-search');
  await search.getByLabel('Find text').fill('let');
  await search.getByRole('button', { name: /two.js/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('two.js');
  await expect(search.getByLabel('Find text')).toHaveValue('let');
  await replace('let y = 3');
  await expect(search).toContainText('Apply the drafts');
  await search.getByRole('button', { name: /one.js/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('one.js');
  await expect(search.getByRole('button', { name: 'Preview replacement' })).toHaveCount(0);
  await search.getByRole('button', { name: /two.js/ }).click();
  await expect(dialog.locator('.cm-content')).toContainText('let y = 3');
  await replace('let x = 2');
  await search.getByRole('button', { name: 'Preview replacement' }).click();
  await search.getByLabel('Replace with').fill('const');
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('concurrent');
  });
  await expect(search).toContainText('project changed');
  await expect(search.getByRole('button', { name: 'Apply selected replacements' })).toHaveCount(0);
  await expect(editor.locator('pre code').first()).toHaveText('let x = 1');
});

test('symbol lookup distinguishes local bindings and offers typed members from the imported function', async ({ page }) => {
  const source = 'import {sum} from "./math";\n// sum\nsum(2).toF';
  await createProject(page, [['main.ts', source], ['math.ts', 'export function sum(n: number) { return n + 1 }']]);
  const { code, dialog } = controls(page);
  await code.press('Control+End');
  await code.press('Control+Space');
  const item = dialog.locator('.cm-completionLabel').filter({ hasText: /^toFixed$/ });
  await expect(item.first()).toBeVisible({ timeout: 15000 });
  await code.press('Escape');
  await code.press('Home');
  await code.press('ArrowRight');
  await code.press('Shift+F12');
  const refs = dialog.getByRole('region', { name: 'Find references' });
  await expect(refs).toContainText('math.ts', { timeout: 15000 });
  await expect(refs).not.toContainText('main.ts · 2:');
  await code.press('F12');
  const defs = dialog.getByRole('region', { name: 'Go to definition' });
  await defs.getByRole('button', { name: /math.ts/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('math.ts');
  await expect(dialog.locator('.code-status')).toContainText('Column 20');
});

test('file tabs keep separate undo histories, execute both drafts and commit together', async ({ page }) => {
  await createProject(page, [['lib/n.ts', 'export const n = 1;'], ['main.ts', 'import {n} from "./lib/n"; console.log(n);']]);
  const { dialog, replace, code } = controls(page);
  const tabs = dialog.getByRole('group', { name: 'Open files' });
  await replace('export const n = 40;');
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  const tree = dialog.getByRole('navigation', { name: 'Project files' });
  await expect(tree.locator('summary')).toHaveText('lib');
  await tree.getByRole('button', { name: 'main.ts' }).click();
  await replace('import {n} from "./lib/n"; console.log(n + 2);');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
  await tabs.getByRole('button', { name: 'lib/n.ts', exact: true }).click();
  await expect(code).toContainText('export const n = 40;');
  await code.press('Control+z');
  await expect(code).toContainText('export const n = 1;');
  await code.press('Control+Shift+z');
  await expect(code).toContainText('export const n = 40;');
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const blocks = editor.locator('pre code');
  await expect(blocks.first()).toHaveText('export const n = 1;');
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  await expect(blocks.first()).toHaveText('export const n = 40;');
  await expect(blocks.nth(1)).toContainText('n + 2');
  await editor.press('Control+z');
  await expect(blocks.first()).toHaveText('export const n = 1;');
  await expect(blocks.nth(1)).toContainText('console.log(n);');
});

test('file tabs protect a parked draft when closing on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [['a.py', 'n = 1'], ['b.py', 'print(2)']]);
  const { dialog, replace, code } = controls(page);
  await replace('n = 42');
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  await dialog.getByRole('navigation').getByRole('button', { name: 'b.py' }).click();
  page.once('dialog', message => message.dismiss());
  await dialog.getByRole('button', { name: 'Close tab · a.py' }).click();
  await dialog.getByRole('button', { name: 'Close tab · b.py' }).click();
  await expect(code).toContainText('n = 42');
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('F2 previews semantic edits, refuses a name collision and preserves aliases in one undoable change', async ({ page }) => {
  await createProject(page, [['lib.ts', 'export const count = 42; const used = 3;'],
    ['entry.ts', 'import {count as size} from "./lib"; print(size); // count']]);
  const { dialog, code } = controls(page);
  await code.press('Home');
  for (let i = 0; i < 14; i++) await code.press('ArrowRight');
  await code.press('F2');
  const panel = dialog.getByRole('region', { name: 'Rename symbol' });
  await panel.getByLabel('New identifier').fill('used');
  await panel.getByRole('button', { name: 'Preview rename' }).click();
  await expect(panel).toContainText('Cannot verify', { timeout: 15000 });
  await panel.getByLabel('New identifier').fill('total');
  await panel.getByRole('button', { name: 'Preview rename' }).click();
  await expect(panel).toContainText('Files to change · 2', { timeout: 15000 });
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const sources = editor.locator('pre code');
  await expect(sources.first()).toContainText('count = 42');
  await panel.getByRole('button', { name: 'Apply symbol rename' }).click();
  await expect(sources.first()).toContainText('total = 42');
  await expect(sources.nth(1)).toHaveText('import {total as size} from "./lib"; print(size); // count');
  await editor.press('Control+z');
  await expect(sources.nth(1)).toContainText('count as size');
  await expect(sources.first()).toContainText('count = 42');
});

test('format-on-save respects each tab and a malformed draft prevents the entire batch', async ({ page }) => {
  await createProject(page, [['a.ts', 'let n = 1;'], ['b.json', '{}']]);
  const { dialog, replace } = controls(page);
  await replace('let n:number=5');
  await dialog.getByLabel('Format on save').check();
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  await dialog.getByRole('navigation').getByRole('button', { name: 'b.json' }).click();
  await expect(dialog.getByLabel('Format on save')).not.toBeChecked();
  await replace('{"a":}');
  await dialog.getByLabel('Format on save').check();
  const sources = page.locator('.omi-continuous-tiptap-editor').first().locator('pre code');
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  await expect(dialog.locator('.code-error')).toContainText('Formatting failed');
  await expect(sources.first()).toHaveText('let n = 1;');
  await replace('{"a":5}');
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  await expect(sources.first()).toContainText('let n: number = 5;');
  await expect(sources.nth(1)).toContainText('"a": 5');
});

test('file tabs allow recovery of a parked draft after a concurrent edit and refuse stale writes', async ({ page }) => {
  await createProject(page, [['a.py', 'x = 0'], ['b.py', 'y = 0']]);
  const { dialog, replace, code } = controls(page);
  await replace('x = 12');
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  await dialog.getByRole('navigation').getByRole('button', { name: 'b.py' }).click();
  await replace('y = 13');
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('remote');
  });
  const tabs = dialog.getByRole('group', { name: 'Open files' });
  await tabs.getByRole('button', { name: 'a.py', exact: true }).click();
  await expect(code).toContainText('x = 12');
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  await expect(dialog.locator('.code-error')).toBeVisible();
  await expect(editor.locator('pre code').first()).toHaveText('x = 0');
  await expect(editor.locator('pre code').nth(1)).toContainText('remote');
  await tabs.getByRole('button', { name: 'b.py', exact: true }).click();
  await expect(code).toContainText('y = 13');
});

test('python semantic suggestions and navigation follow a project alias and keep the draft', async ({ page }) => {
  await createProject(page, [['main.py', 'from lib import Report as R\nr = R()\nr.am'],
    ['lib.py', 'class Report:\n    def amount(self):\n        return 42']]);
  const { code, dialog } = controls(page);
  await code.press('Control+End');
  await code.press('Control+Space');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^amount$/ }).first().click({ timeout: 15000 });
  await expect(code).toContainText('r.amount');
  await code.press('ArrowLeft');
  await code.press('Shift+F12');
  const refs = dialog.getByRole('region', { name: 'Find references' });
  await expect(refs.locator('li')).toHaveCount(2);
  await code.press('F12');
  await dialog.getByRole('region', { name: 'Go to definition' }).getByRole('button', { name: /lib.py/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('lib.py');
  await dialog.getByRole('button', { name: 'Navigate back' }).click();
  await expect(code).toContainText('r.amount');
  await dialog.getByRole('button', { name: 'Navigate forward' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('lib.py');
  await dialog.getByRole('group', { name: 'Open files' }).getByRole('button', { name: /^main.py/ }).click();
  await expect(code).toContainText('r.amount');
});

for (const [main, entry, file, body] of [
  ['main.py', 'from calc import inc\nfor i in range(3):\n    print(inc(i))', 'calc.py', 'def inc(x):\n    n = x + 1\n    return n'],
  ['main.ts', 'import {inc} from "./calc";\nfor(let i=0;i<3;i++){\n console.log(inc(i));\n}', 'calc.ts',
    'export function inc(x: number){\n const n = x + 1;\n return n;\n}'],
  ['main.lua', 'local inc=require("calc")\nfor i=0,2 do\n print(inc(i))\nend', 'calc.lua',
    'local function inc(x)\n local n=x+1\n return n\nend\nreturn inc'],
] as const) {
  test('cross-file live conditions, stack and watches in ' + main, async ({ page }) => {
    await createProject(page, [[main, entry], [file, body]]);
    const trace = controls(page).panel.locator('.code-trace');
    await trace.locator('summary').click();
    if (!main.endsWith('.ts') && !await page.evaluate(() => 'Suspending' in WebAssembly)) {
      await expect(trace).toContainText('JSPI');
      return;
    }
    await trace.getByText('Add breakpoint').click();
    await trace.getByLabel('Source file').selectOption(file);
    await trace.getByLabel('Line number', { exact: true }).fill('3');
    await trace.getByLabel('Watch variables').fill('n, missing');
    const condition = trace.getByLabel('Condition (optional)');
    await condition.fill('run()');
    const run = trace.getByText('Start live debugging');
    await expect(run).toBeDisabled();
    await condition.fill('n == 2');
    await run.click();
    const stack = trace.getByRole('list', { name: 'Call stack' });
    await expect(stack).toContainText(file + ':3', { timeout: 15000 });
    await expect(trace.getByRole('region', { name: 'Watch variables' })).toContainText('n = 2');
    await expect(trace).toContainText('missing = Unavailable');
    await stack.getByText(main + ':3', { exact: false }).click();
    await expect(trace.locator('mark')).toContainText('inc(i)');
    await condition.fill('n > 2');
    await trace.getByText('Continue execution').click();
    await expect(trace.getByRole('region', { name: 'Watch variables' })).toContainText('n = 3');
    await trace.getByText('Continue execution').click();
    await expect(trace.getByRole('status')).toContainText('Completed 1 2 3');
  });
}

test('live hit intervals count repeated visits separately for breakpoints and logpoints', async ({ page }) => {
  await createProject(page, [['main.ts', 'let x=40;\nwhile(x<44){\n  console.log(x);\n  x++;\n}']]);
  const trace = controls(page).panel.locator('.code-trace');
  await trace.locator('summary').click();
  await trace.getByText('Add breakpoint').click();
  await trace.getByLabel('Line number', { exact: true }).fill('3');
  await trace.getByLabel('Every Nth hit').fill('3');
  await trace.getByLabel('Watch variables').fill('x');
  await trace.getByText('Add breakpoint').click();
  await trace.getByLabel('Line number', { exact: true }).last().fill('3');
  await trace.getByLabel('Every Nth hit').last().fill('2');
  await trace.getByLabel('Log message').last().fill('x={x}');
  await trace.getByText('Start live debugging').click();
  await expect(trace.getByRole('region', { name: 'Watch variables' })).toContainText('x = 42', { timeout: 15000 });
  const logs = trace.getByRole('region', { name: 'Logpoints' });
  await expect(logs).toContainText('x=41');
  await trace.getByText('Continue execution').click();
  await expect(trace.getByRole('status')).toContainText('Completed 40 41 42 43');
  await expect(logs).toContainText('x=43');
  await expect(logs).not.toContainText('x=42');
});

test('debug controls step over and out across files, highlight the stop and run to the cursor once', async ({ page }) => {
  await createProject(page, [['main.ts', 'import {inc} from "./calc";\nlet n=1;\nn=inc(n);\nn=inc(n);\nn++;\nn++;\nconsole.log(n);'],
    ['calc.ts', 'export function inc(x:number){\n const result=x+1;\n return result;\n}']]);
  const { dialog, code, panel } = controls(page);
  const trace = panel.locator('.code-trace');
  await trace.locator('summary').click();
  await code.press('Control+Home');
  await code.press('ArrowDown');
  await code.press('ArrowDown');
  await code.press('F9');
  await expect(trace.getByLabel('Breakpoints')).toHaveValue('3');
  await trace.getByLabel('Watch variables').fill('n');
  await trace.getByText('Start live debugging').click();
  const status = trace.getByRole('status');
  const current = dialog.locator('.code-paused-line');
  await expect(status).toContainText('3 · main.ts', { timeout: 15000 });
  await expect(current).toHaveText('n=inc(n);');
  await expect(trace.getByText('Step out', { exact: true })).toBeDisabled();
  await trace.getByText('Step over', { exact: true }).click();
  await expect(status).toContainText('4 · main.ts');
  await expect(trace.locator('ins')).toHaveText('2');
  await expect(trace.locator('del')).toHaveText('1');
  await trace.getByText('Execute next step').click();
  await expect(status).toContainText('2 · calc.ts');
  await expect(current).toHaveCount(0);
  await trace.getByText('Step out', { exact: true }).click();
  await expect(status).toContainText('5 · main.ts');
  await code.press('Control+End');
  await trace.getByText('Run to cursor').click();
  await expect(status).toContainText('7 · main.ts');
  await expect(current).toHaveText('console.log(n);');
  await expect(trace.getByLabel('Breakpoints')).toHaveValue('3');
  await trace.getByText('Continue execution').click();
  await expect(status).toContainText('Completed 5');
  await expect(current).toHaveCount(0);
});

test('debug gutter follows edits and keeps stops in a parked module when starting another tab', async ({ page }) => {
  await createProject(page, [['calc.js', 'export function twice(n){\n return n*2;\n}'],
    ['main.js', 'import {twice} from "./calc";\nconsole.log(twice(21));']]);
  const { dialog, code, panel } = controls(page);
  const trace = panel.locator('.code-trace');
  const dots = dialog.locator('.code-break-gutter .code-break-dot:visible');
  await expect(dots).toHaveCount(3);
  await dots.nth(1).click();
  await expect(dots.nth(1)).toHaveClass(/is-stop/);
  await code.press('Control+Home');
  await code.press('Enter');
  await expect(dots.nth(2)).toHaveClass(/is-stop/);
  await trace.locator('summary').click();
  await expect(trace.getByLabel('Breakpoints')).toHaveValue('3');
  await trace.getByLabel('Watch variables').fill('n');
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  await dialog.getByRole('navigation', { name: 'Project files' }).getByRole('button', { name: 'main.js' }).click();
  await trace.locator('summary').click();
  await expect(trace.getByLabel('Watch variables')).toHaveValue('n');
  await expect(trace).toContainText('calc.js:3');
  await trace.getByText('Start live debugging').click();
  await expect(trace.getByRole('status')).toContainText('3 · calc.js', { timeout: 15000 });
  await expect(trace.getByRole('region', { name: 'Watch variables' })).toContainText('n = 21');
  await trace.getByText('Clear all breakpoints').click();
  await trace.getByText('Continue execution').click();
  await expect(trace.getByRole('status')).toContainText('Completed 42');
  await dialog.getByRole('group', { name: 'Open files' }).getByRole('button', { name: /^calc.js/ }).click();
  await expect(dialog.locator('.code-break-dot.is-stop')).toHaveCount(0);
  await expect(code).toContainText('return n*2;');
});

test('a conditional breakpoint interrupts step over and an unrelated program starts at its first step', async ({ page }) => {
  await createProject(page, [['main.js', 'import {twice} from "./calc";\nlet n=twice(21);\nconsole.log(n);'],
    ['calc.js', 'export function twice(n){\n return n*2;\n}'], ['other.js', 'let n=4;\nconsole.log(n);']]);
  const { dialog, panel } = controls(page);
  const trace = panel.locator('.code-trace');
  await trace.locator('summary').click();
  await trace.getByLabel('Breakpoints').fill('2');
  await trace.getByText('Add breakpoint').click();
  await trace.getByLabel('Source file').selectOption('calc.js');
  await trace.getByLabel('Line number', { exact: true }).fill('2');
  await trace.getByLabel('Condition (optional)').fill('n == 21');
  await trace.getByText('Start live debugging').click();
  const status = trace.getByRole('status');
  await expect(status).toContainText('2 · main.js', { timeout: 15000 });
  await trace.getByText('Step over', { exact: true }).click();
  await expect(status).toContainText('2 · calc.js');
  await trace.getByText('Continue execution').click();
  await expect(status).toContainText('Completed 42');
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  await dialog.getByRole('navigation', { name: 'Project files' }).getByRole('button', { name: 'other.js' }).click();
  await trace.locator('summary').click();
  await trace.getByText('Start live debugging').click();
  await expect(status).toContainText('1 · other.js', { timeout: 15000 });
  await trace.getByRole('button', { name: 'Stop', exact: true }).click();
  await dialog.getByRole('group', { name: 'Open files' }).getByRole('button', { name: 'main.js', exact: true }).click();
  await trace.locator('summary').click();
  await expect(trace.getByLabel('Condition (optional)')).toHaveValue('n == 21');
});

test('Python F2 checks capture and renames a project declaration with independent import aliases', async ({ page }) => {
  await createProject(page, [['lib.py', 'count = 42\nused = 3'], ['main.py', 'from lib import count as size\nprint(size) # count'],
    ['reader.py', 'import lib\nprint(lib.count, "count")']]);
  const { dialog, code } = controls(page);
  await code.press('Control+Home');
  await code.press('F2');
  const panel = dialog.getByRole('region', { name: 'Rename symbol' });
  await panel.getByLabel('New identifier').fill('used');
  await panel.getByText('Preview rename').click();
  await expect(panel).toContainText('Cannot verify');
  await panel.getByLabel('New identifier').fill('total');
  await panel.getByText('Preview rename').click();
  await expect(panel).toContainText('Files to change · 3');
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const blocks = editor.locator('pre code');
  await expect(blocks.first()).toContainText('count = 42');
  await panel.getByText('Apply symbol rename').click();
  await expect(blocks.first()).toContainText('total = 42');
  await expect(blocks.nth(1)).toContainText('from lib import total as size\nprint(size) # count');
  await expect(blocks.nth(2)).toContainText('print(lib.total, "count")');
  await editor.press('Control+z');
  await expect(blocks.nth(2)).toContainText('lib.count');
  await expect(blocks.first()).toContainText('count = 42');
});

for (const [main, entry, lib, body] of [
  ['main.py', 'import calc\ncalc.', 'calc.py', 'def combine(first: int, second: int):\n    """Add both values."""\n    return first+second'],
  ['main.ts', 'import * as calc from "./calc";\ncalc.', 'calc.ts', '/** Add both values. */\nexport function combine(first:number, second:number){return first+second}'],
] as const) {
  test('hover resolves imported documentation during the initial project check in ' + main, async ({ page }) => {
    await createProject(page, [[main, entry + 'combine(40, 2)'], [lib, body]]);
    const { dialog, button, code } = controls(page);
    await button.click();
    // The second line starts with calc.combine in both languages.
    await code.locator('.cm-line').nth(1).hover({ position: { x: 75, y: 9 } });
    await expect(dialog.locator('.code-function-help')).toContainText('Add both values.', { timeout: 15000 });
    await expect(dialog.locator('.code-function-help small')).toHaveText(lib + ':' + (main === 'main.py' ? 1 : 2));
  });

  test('typing offers project completions, parameter help and docs in ' + main, async ({ page }) => {
    await createProject(page, [[main, entry], [lib, body]]);
    const { dialog, code } = controls(page);
    await code.press('Control+End');
    await page.keyboard.type('com');
    const item = dialog.locator('.cm-completionLabel').filter({ hasText: /^combine$/ });
    await item.first().click({ timeout: 15000 });
    await expect(code).toContainText('calc.combine');
    await page.keyboard.type('(');
    const help = dialog.locator('.code-function-help');
    await expect(help).toContainText('Add both values.', { timeout: 15000 });
    await expect(help.locator('strong')).toContainText('first');
    await page.keyboard.type('1, ');
    await expect(help.locator('strong')).toContainText('second', { timeout: 15000 });
    await code.press('Escape');
    await expect(help).toHaveCount(0);
    await dialog.getByLabel('Automatic suggestions').uncheck();
    await code.press('Control+Shift+Space');
    await expect(help.locator('strong')).toContainText('second', { timeout: 15000 });
  });
}

test('split panes edit distinct files, run both drafts, swap and keep independent undo history', async ({ page }) => {
  await createProject(page, [['main.js', 'import {n} from "./data"; console.log(n);'], ['data.js', 'export const n = 1;']]);
  const { dialog } = controls(page);
  const split = dialog.getByRole('button', { name: 'Split editor', exact: true });
  await split.click();
  const left = dialog.getByRole('region', { name: 'Primary editor' }).locator('.cm-content');
  const right = dialog.getByRole('region', { name: 'Secondary editor' }).locator('.cm-content');
  await expect(right).toContainText('n = 1');
  await right.press('Control+a');
  await page.keyboard.insertText('export const n = 40;');
  await left.press('Control+a');
  await page.keyboard.insertText('import {n} from "./data"; console.log(n+2);');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
  await dialog.getByRole('button', { name: 'Make primary' }).click();
  await expect(left).toContainText('n = 40');
  await expect(right).toContainText('n+2');
  await left.press('Control+z');
  await expect(left).toContainText('n = 1');
  await expect(right).toContainText('n+2');
  await left.press('Control+Shift+z');
  await right.press('Control+z');
  await expect(right).toContainText('log(n);');
  await right.press('Control+Shift+z');
  await dialog.getByRole('button', { name: 'Close split' }).click();
  await expect(right).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await expect(editor.locator('pre code').first()).toContainText('n+2');
  await expect(editor.locator('pre code').nth(1)).toContainText('n = 40');
  await editor.press('Control+z');
  await expect(editor.locator('pre code').nth(1)).toContainText('n = 1');
});

test('split secondary pane completes against live primary drafts and restores hidden files on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [['calc.py', 'def old(): pass'], ['app.py', 'import calc\ncalc.'], ['other.py', 'n = 1']]);
  const { dialog, button } = controls(page);
  await button.click();
  await dialog.getByRole('button', { name: 'Split editor', exact: true }).click();
  const top = dialog.getByRole('region', { name: 'Primary editor' }).locator('.cm-content');
  const bottom = dialog.getByRole('region', { name: 'Secondary editor' }).locator('.cm-content');
  await top.press('Control+a');
  await page.keyboard.insertText('def fresh_name(x: int):\n    """A fresh function."""\n    return x');
  await bottom.press('Control+End');
  await page.keyboard.type('fre');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^fresh_name$/ }).first().click({ timeout: 15000 });
  await page.keyboard.type('(');
  await expect(dialog.locator('.code-function-help')).toContainText('A fresh function.');
  await bottom.press('Escape');
  await page.keyboard.type('4');
  await dialog.getByLabel('Secondary file', { exact: true }).selectOption({ label: 'other.py' });
  await expect(bottom).toContainText('n = 1');
  await dialog.getByLabel('Secondary file', { exact: true }).selectOption({ label: 'app.py' });
  await expect(bottom).toContainText('calc.fresh_name(4)');
  const first = await top.boundingBox();
  const second = await bottom.boundingBox();
  expect(second!.y).toBeGreaterThan(first!.y);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('quick navigation filters project symbols and goes back and forward across a draft', async ({ page }) => {
  await createProject(page, [['main.py', 'print(1)'], ['lib/calc.py', 'class Report:\n    def calculate(self): pass'],
    ['other.ts', 'class Other { calculate() {} }']]);
  const { dialog, code, replace } = controls(page);
  await replace('print(1)\n# draft');
  await code.press('Control+End');
  await code.press('Control+Alt+o');
  const box = page.getByRole('dialog', { name: 'Quick navigation' });
  const input = box.getByRole('combobox');
  await input.fill('calculate');
  await expect(box.getByRole('option')).toHaveCount(2);
  await input.press('ArrowDown');
  await expect(box.getByRole('option', { selected: true })).toContainText('Other.calculate');
  await input.fill('report.calc lib/');
  await expect(box.getByRole('option')).toContainText('lib/calc.py:2');
  await input.press('Enter');
  await expect(dialog.getByLabel('File name')).toHaveValue('lib/calc.py');
  await expect(dialog).toContainText('Line 2 · Column 18');
  await code.press('Control+Alt+ArrowLeft');
  await expect(code).toContainText('# draft');
  await expect(dialog).toContainText('Line 2 · Column 8');
  await dialog.getByRole('button', { name: 'Navigate forward' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('lib/calc.py');
  await page.keyboard.type('renamed');
  await expect(code).toContainText('def renamed(self)');
  await code.press('Control+z');
  await expect(code).toContainText('def calculate(self)');
});

test('quick navigation supports paths, rejects nonexistent positions and cancels on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [['app.ts', 'const start = 1;'], ['src/numbers.ts', 'const x = 1;\nexport const answer = 42;']]);
  const { dialog, code } = controls(page);
  await code.press('Control+p');
  const box = page.getByRole('dialog', { name: 'Quick navigation' });
  const input = box.getByRole('combobox');
  await input.fill('numbers:99');
  await input.press('Enter');
  await expect(box).toContainText('No such line or column');
  expect(await box.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await input.fill('src/ num:2:8');
  await input.press('Enter');
  await expect(dialog.getByLabel('File name')).toHaveValue('src/numbers.ts');
  await expect(dialog).toContainText('Line 2 · Column 8');
  await dialog.getByRole('button', { name: 'Quick navigation' }).click();
  await input.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(code).toBeFocused();
  await code.press('Control+p');
  await input.fill(':1:3');
  await input.press('Enter');
  await expect(dialog).toContainText('Line 1 · Column 3');
  await code.press('Control+Alt+ArrowLeft');
  await expect(dialog).toContainText('Line 2 · Column 8');
});

test('file outline sees the live split draft and navigation follows edits in the other pane', async ({ page }) => {
  await createProject(page, [['a.ts', 'export function first() {}'], ['b.ts', 'export const original = () => 1;']]);
  const { dialog, button } = controls(page);
  await button.click();
  await dialog.getByRole('button', { name: 'Split editor', exact: true }).click();
  const first = dialog.getByRole('region', { name: 'Primary editor' }).locator('.cm-content');
  const second = dialog.getByRole('region', { name: 'Secondary editor' }).locator('.cm-content');
  await second.press('Control+a');
  await page.keyboard.insertText('export const edited = () => 2;');
  await first.press('Control+End');
  await first.press('Control+Shift+o');
  const box = page.getByRole('dialog', { name: 'Quick navigation' });
  await expect(box.getByRole('option')).toHaveCount(1);
  await expect(box.getByRole('option')).toContainText('first');
  await box.getByRole('button', { name: 'Project symbols' }).click();
  await box.getByRole('option', { name: /edited/ }).click();
  await expect(first).toContainText('edited');
  await second.press('Control+Home');
  await page.keyboard.insertText('// inserted\n');
  await dialog.getByRole('button', { name: 'Navigate back' }).click();
  await expect(first).toContainText('inserted');
  await expect(dialog).toContainText('Line 2 · Column 27');
  await expect(second).toContainText('edited');
});

test('quick navigation refuses a stale location after a concurrent manuscript edit', async ({ page }) => {
  await createProject(page, [['a.py', 'print(1)'], ['b.py', 'def calculate(): pass']]);
  const { dialog, replace, code } = controls(page);
  await replace('# unsaved');
  await code.press('Control+Alt+o');
  const match = page.getByRole('option', { name: /calculate/ });
  await expect(match).toBeVisible();
  await page.locator('.omi-continuous-tiptap-editor').first().evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('remote');
  });
  await match.click();
  await expect(dialog.locator('.code-error')).toBeVisible();
  await expect(code).toContainText('# unsaved');
  await expect(dialog.getByRole('button', { name: 'Navigate back' })).toBeDisabled();
});

test('draft recovery restores both panes without writing the manuscript and blocks a changed base', async ({ page }) => {
  await createProject(page, [['a.py', 'x = 0'], ['b.py', 'y = 0']]);
  const { dialog, button, code } = controls(page);
  await button.click();
  await dialog.getByRole('button', { name: 'Split editor', exact: true }).click();
  for (const [i, text] of ['x = 41', 'y = 1'].entries()) {
    await code.nth(i).press('Control+a');
    await page.keyboard.insertText(text);
  }
  await expect(dialog.getByText('Saved locally', { exact: true })).toBeVisible();
  const snapshot = await page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith('omi.code.recovery.v1.'))!);
  expect(snapshot).toBeTruthy();
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  const reopen = async () => {
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), snapshot);
    await toolbar.getByRole('button', { name: 'Edit source' }).click();
  };
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(key => localStorage.getItem(key), snapshot[0])).toBeNull();
  await reopen();
  await dialog.getByRole('button', { name: 'Restore drafts' }).click();
  await expect(code).toContainText('x = 41');
  const blocks = page.locator('.omi-continuous-tiptap-editor pre code');
  await expect(blocks.first()).toHaveText('x = 0');
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  await expect(blocks.nth(1)).toHaveText('y = 1');
  await reopen();
  await expect(dialog.getByRole('button', { name: 'Restore drafts' })).toBeDisabled();
  await dialog.getByText(/Local drafts/).click();
  await expect(dialog.locator('textarea').first()).toHaveValue('x = 41');
  await dialog.getByRole('button', { name: 'Delete backup' }).click();
  await expect(dialog.getByText(/Local drafts/)).toHaveCount(0);
});

test('Python type checks follow project imports and quick fixes are undoable', async ({ page }) => {
  await createProject(page, [['main.py', 'result: str = double("x")'], ['calc.py', 'def double(n: int) -> int:\n    return n * 2']]);
  const { dialog, code, panel } = controls(page);
  await code.press('Control+Home');
  await code.press('End');
  for (let i = 0; i < 7; i++) await code.press('ArrowLeft');
  await code.press('Control+.');
  await dialog.getByRole('button', { name: 'from calc import double' }).click();
  await expect(code).toContainText('from calc import double');
  await expect(panel).toContainText('Argument type mismatch');
  await expect(panel).toContainText('Assignment type mismatch');
  await panel.getByLabel('Check types · Python').uncheck();
  await expect(panel).toContainText('No issues found');
  await panel.getByLabel('Check types · Python').check();
  await expect(panel).toContainText('Argument type mismatch');
  await code.press('Control+z');
  await expect(code).not.toContainText('from calc');
});

for (const [entry, lib, source, statement] of [
  ['app.py', 'calc.py', 'def increase(n): return n+1', 'from calc import increase'],
  ['app.ts', 'calc.ts', 'export function increase(n:number){return n+1}', 'import { increase } from "./calc.ts"'],
] as const) {
  test('completion inserts a unique project import with the name in ' + entry, async ({ page }) => {
    await createProject(page, [[entry, '1'], [lib, source]]);
    const { dialog, code } = controls(page);
    await code.press('Control+a');
    await page.keyboard.type('incr');
    await dialog.locator('.cm-completionLabel').filter({ hasText: /^increase$/ }).first().click({ timeout: 15000 });
    await expect(code).toContainText(statement);
    await expect(code.locator('.cm-line').last()).toHaveText('increase');
    await code.press('Control+z');
    await expect(code).toHaveText('incr');
  });
}

test('extract expression into a local function and move a stored function in one undoable transaction', async ({ page }) => {
  await createProject(page, [['calc.py', 'def inc(n):\n    return n + 1'], ['lib.py', 'k = 1']]);
  const { dialog, code } = controls(page);
  await code.press('Control+End');
  for (let i = 0; i < 5; i++) await code.press('Shift+ArrowLeft');
  await dialog.getByRole('button', { name: 'Quick fixes and refactoring' }).click();
  await dialog.getByRole('button', { name: 'Extract function' }).click();
  await dialog.getByLabel('New name', { exact: true }).fill('compute');
  await dialog.getByRole('button', { name: 'Apply refactoring' }).click();
  await expect(code).toContainText('def compute():');
  await expect(code).toContainText('return compute()');
  await code.press('Control+z');
  await expect(code).not.toContainText('compute');
  await code.press('Control+Home');
  await code.press('Control+.');
  await dialog.getByRole('button', { name: 'Move function' }).click();
  await dialog.getByLabel('Destination file').selectOption({ label: 'lib.py' });
  await dialog.getByRole('button', { name: 'Apply refactoring' }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const blocks = editor.locator('pre code');
  await expect(blocks.first()).toHaveText('from lib import inc');
  await expect(blocks.nth(1)).toContainText('def inc(n):');
  await editor.press('Control+z');
  await expect(blocks.first()).toContainText('return n + 1');
  await expect(blocks.nth(1)).toHaveText('k = 1');
});

test('standalone Python fixes a literal and restores a draft after page reload with autosave opt-out', async ({ page }) => {
  const launch = page.getByRole('button', { name: 'Code editor', exact: true });
  await launch.click();
  const { dialog, replace, code, button, panel, language } = controls(page);
  await language.selectOption('python');
  await replace('n: int = "42"');
  await button.click();
  await panel.getByRole('button', { name: '"42" → 42' }).click();
  await expect(code).toHaveText('n: int = 42');
  await expect(dialog.getByText('Saved locally', { exact: true })).toBeVisible();
  page.once('dialog', d => d.accept());
  await page.reload();
  await launch.click();
  await dialog.getByRole('button', { name: 'Restore drafts' }).click();
  await expect(code).toHaveText('n: int = 42');
  await expect(language).toHaveValue('python');
  await dialog.getByLabel('Local autosave').uncheck();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('omi.code.recovery.v1.')))).toEqual([]);
});

test('test explorer selects affected cases, skips overridden inputs and reruns failures on edited drafts', async ({ page }) => {
  await createProject(page, [
    ['data.json', '{"n":1}'],
    ['reader.js', 'import data from "./data.json"; export const n = data.n;'],
    ['main.js', 'import {n} from "./reader.js"; console.log("Total"); console.log(n);'],
    ['checks.test.json', JSON.stringify([
      { name: 'fixed', entry: 'main.js', fixtures: { 'data.json': '{"n":42}' }, expected: 'Total\n42' },
      { name: 'live', entry: 'main.js', expected: 'Total\n2' },
    ])],
  ]);
  const { panel, dialog, replace } = controls(page);
  const suite = panel.locator('.code-tests');
  const results = suite.locator('article');
  const run = suite.getByRole('button', { name: 'Run tests', exact: true });
  await suite.locator('summary').click();
  await suite.getByRole('button', { name: 'Clear selection' }).click();
  await expect(run).toBeDisabled();
  await suite.getByRole('button', { name: /Select affected tests \(1\) · data.json/ }).click();
  await expect(suite.getByLabel(/· fixed/)).not.toBeChecked();
  await expect(suite.getByLabel(/· live/)).toBeChecked();
  await expect(results).toHaveCount(0);
  await run.click();
  await expect(results).toHaveCount(1, { timeout: 15000 });
  await expect(results).toContainText('live · Failed');
  await expect(results).toContainText('First difference (line, column) · 2, 1');
  await expect(results.locator('mark')).toHaveText(['"2"', '"1"']);
  await expect(suite.getByRole('status')).toContainText('1 / 1 · Passed 0 · Failed 1');
  await replace('{"n":2}');
  await expect(suite).toHaveCount(0);
  await suite.locator('summary').click();
  await expect(results).toHaveCount(0);
  await suite.getByRole('button', { name: 'Select previously failed tests (1)' }).click();
  await expect(suite.getByLabel(/· fixed/)).not.toBeChecked();
  await run.click();
  await expect(results).toContainText('live · Passed', { timeout: 15000 });
  await expect(suite.getByRole('button', { name: /Select previously failed/ })).toBeDisabled();
  await suite.locator('.code-test-case').first().getByRole('button', { name: 'Run this test' }).click();
  await expect(results).toContainText('fixed · Passed');
  await expect(results).toHaveCount(1);
  await expect(dialog.locator('.cm-content')).toHaveText('{"n":2}');
});

test('test explorer opens the exact JSON case and the entry without losing the source draft', async ({ page }) => {
  const cases = [
    { name: 'first', entry: 'main.js', expected: '42' },
    { name: 'second', entry: 'main.js', expected: '43' },
  ];
  await createProject(page, [['main.js', 'console.log(41)'], ['checks.test.json', JSON.stringify(cases, null, 2)]]);
  const { panel, dialog, replace, code } = controls(page);
  await replace('console.log(42)');
  const suite = panel.locator('.code-tests');
  await suite.locator('summary').click();
  await suite.getByRole('button', { name: 'Run tests' }).click();
  const failure = suite.locator('article').filter({ hasText: 'second · Failed' });
  await failure.getByRole('button', { name: 'Open test definition' }).click({ timeout: 15000 });
  await expect(dialog.getByLabel('File name')).toHaveValue('checks.test.json');
  await code.focus();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toContain('"second"');
  await suite.locator('summary').click();
  await suite.getByRole('button', { name: 'Select previously failed tests (1)' }).click();
  await expect(suite.getByLabel(/· second/)).toBeChecked();
  await expect(suite.getByLabel(/· first/)).not.toBeChecked();
  await suite.locator('.code-test-case').last().getByRole('button', { name: /Open entry file/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.js');
  await expect(code).toHaveText('console.log(42)');
});

test('stopping a test batch keeps only completed results and never counts a cancellation as a failure', async ({ page }) => {
  await createProject(page, [
    ['ok.js', 'console.log(1)'],
    ['slow.js', 'while (true) {}'],
    ['checks.test.json', JSON.stringify([
      { name: 'short', entry: 'ok.js', expected: '1' },
      { name: 'long', entry: 'slow.js', expected: '' },
      { name: 'skipped', entry: 'ok.js', expected: '3' },
    ])],
  ]);
  const suite = controls(page).panel.locator('.code-tests');
  await suite.locator('summary').click();
  await suite.getByRole('button', { name: 'Run tests' }).click();
  await expect(suite.getByRole('status')).toContainText('· long · 1 / 3', { timeout: 15000 });
  await suite.getByRole('button', { name: 'Stop' }).click();
  await expect(suite.getByRole('status')).toContainText('Stopped · 1 / 3 · Passed 1 · Failed 0');
  await expect(suite.locator('article')).toHaveCount(1);
  await expect(suite.getByRole('button', { name: /Select previously failed/ })).toBeDisabled();
});

test('invalid suites block individual and bulk execution and link to the source on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createProject(page, [
    ['main.js', 'console.log(42)'],
    ['working.test.json', JSON.stringify([{ name: 'long'.repeat(30), entry: 'main.js', expected: '42' }])],
    ['broken.test.json', '[{"name":"incomplete"}]'],
  ]);
  const { panel, dialog } = controls(page);
  const suite = panel.locator('.code-tests');
  await suite.locator('summary').click();
  await expect(suite.getByRole('button', { name: 'Run this test' })).toBeDisabled();
  await expect(suite.getByRole('button', { name: 'Run tests' })).toBeDisabled();
  await expect(suite.getByRole('alert')).toContainText('broken.test.json');
  expect(await suite.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await suite.getByRole('alert').getByRole('button', { name: 'Open test definition' }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('broken.test.json');
});

for (const [file, source] of [
  ['main.js', 'console.log(scriptArgs[0],readline()); const x = prompt("Name?"); console.log(x);'],
  ['main.ts', 'console.log(scriptArgs[0],readline()); const x: string = prompt("Name?"); console.log(x);'],
  ['main.py', 'import sys\nprint(sys.argv[1],input())\nx=input("Name?")\nprint(x)'],
  ['main.lua', 'print(arg[1].." "..io.read()); io.write("Name?"); print(io.read())'],
] as const) {
  test('console saves parameters and waits for live input in ' + file, async ({ page }) => {
    await createProject(page, [[file, source]]);
    const { dialog } = controls(page);
    const toggle = dialog.getByRole('button', { name: 'Run profiles and console' });
    await toggle.click();
    const box = dialog.getByRole('region', { name: 'Run profiles and console' });
    await box.getByLabel('Profile name').fill('Example');
    await box.getByLabel('Arguments (one per line)').fill('test arg');
    await box.getByLabel('Input lines').fill('árvíz');
    await box.getByText('Save profile', { exact: true }).click();
    await toggle.click();
    await toggle.click();
    await box.getByLabel('Saved profile').selectOption({ label: 'Example' });
    await expect(box.getByLabel('Input lines')).toHaveValue('árvíz');
    await box.getByText('Run in console').click();
    await expect(box.locator('pre')).toContainText('test arg árvíz', { timeout: 15000 });
    await expect(box.locator('pre')).toContainText('Name?');
    await box.getByLabel('Console input').fill('Judit');
    await box.getByText('Send line').click();
    await expect(box.getByRole('status')).toHaveText('Completed');
    await expect(box.locator('pre')).toContainText('Judit');
    await box.getByText('Delete profile').click();
    await expect(box.getByLabel('Saved profile').locator('option')).toHaveCount(1);
  });
}

test('test coverage marks hit and missed lines, unions cases, clears on edits and opens dependencies', async ({ page }) => {
  const helper = 'export function choose(n) {\n  if (n > 0) {\n    return 42;\n  }\n  return 0;\n}';
  await createProject(page, [
    ['lib.js', helper],
    ['start.js', 'import {choose} from "./lib.js";\nimport data from "./data.json";\nconsole.log(choose(data.n))'],
    ['data.json', '{"n":1}'],
    ['cases.test.json', JSON.stringify([{ name: 'positive', entry: 'start.js', expected: '42' },
      { name: 'negative', entry: 'start.js', expected: '0', fixtures: { 'data.json': '{"n":-1}' } }])],
  ]);
  const { dialog, panel, replace } = controls(page);
  const suite = panel.locator('.code-tests');
  const summary = suite.getByRole('region', { name: 'Test coverage' });
  await suite.locator('summary').click();
  await suite.getByLabel('Measure line coverage').check();
  await suite.getByRole('button', { name: 'Run this test' }).first().click();
  await expect(summary).toContainText('lib.js · Executed 3 · Missed 1', { timeout: 15000 });
  await expect(dialog.locator('.code-line-miss')).toHaveText('  return 0;');
  await expect(dialog.locator('.code-line-hit')).toHaveCount(3);
  await suite.getByRole('button', { name: 'Run tests' }).click();
  await expect(summary).toContainText('(100%)');
  await expect(dialog.locator('.code-line-miss')).toHaveCount(0);
  await replace(helper + '\n// new edit');
  await expect(dialog.locator('.code-line-hit')).toHaveCount(0);
  await suite.locator('summary').first().click();
  await suite.getByLabel('Measure line coverage').check();
  await suite.getByRole('button', { name: 'Run tests' }).click();
  await summary.locator('summary').filter({ hasText: 'start.js' }).click();
  await summary.getByRole('button', { name: '3', exact: true }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('start.js');
});

test('local versions compare lines, restore one undoable draft and remain scoped to the file', async ({ page }) => {
  await createProject(page, [['a.js', 'let n = 1;\nconsole.log(n);'], ['b.js', 'console.log(0);']]);
  const { dialog, replace, code } = controls(page);
  const toggle = dialog.getByRole('button', { name: 'Local file history' });
  const panel = dialog.getByRole('region', { name: 'Local file history' });
  await toggle.click();
  await panel.getByRole('button', { name: 'Save version' }).click();
  await replace('let n = 2;\nconsole.log(n);');
  await expect(panel.locator('[data-added=false]')).toContainText('let n = 1;');
  await expect(panel.locator('[data-added=true]')).toContainText('let n = 2;');
  await panel.getByRole('button', { name: 'Restore to draft' }).click();
  await expect(code).toContainText('let n = 1;');
  await code.press('Control+z');
  await expect(code).toContainText('let n = 2;');
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  const files = dialog.getByRole('navigation', { name: 'Project files' });
  await files.getByRole('button', { name: 'b.js' }).click();
  await toggle.click();
  await expect(panel).toContainText('No local versions yet');
  await dialog.getByRole('group', { name: 'Open files' }).getByRole('button', { name: 'a.js', exact: true }).click();
  await toggle.click();
  await expect(panel.locator('[data-added=false]')).toContainText('let n = 1;');
  await panel.getByRole('button', { name: 'Delete version' }).click();
  await expect(panel).toContainText('No local versions yet');
});

test('console supports repeated prompts, EOF, stop and automatic cancellation on edit', async ({ page }) => {
  await createProject(page, [['main.js', 'console.log(prompt("First")); console.log(prompt("Second") === null);']]);
  const { dialog, replace } = controls(page);
  await dialog.getByRole('button', { name: 'Run profiles and console' }).click();
  const box = dialog.getByRole('region', { name: 'Run profiles and console' });
  const run = box.getByText('Run in console');
  await run.click();
  await box.getByLabel('Console input').fill('yes');
  await box.getByLabel('Console input').press('Enter');
  await expect(box.locator('pre')).toContainText('Second');
  await box.getByText('End input').click();
  await expect(box.locator('pre')).toContainText('yes\ntrue');
  await run.click();
  await expect(box.getByLabel('Console input')).toBeVisible();
  await box.getByRole('button', { name: 'Stop' }).click();
  await expect(box.getByRole('status')).toContainText('Stopped');
  await run.click();
  await expect(box.getByLabel('Console input')).toBeVisible();
  await replace('console.log(42)');
  await expect(box.getByLabel('Console input')).toHaveCount(0);
  await expect(box.getByRole('status')).toHaveCount(0);
  await run.click();
  await expect(box.locator('pre')).toContainText('42');
});

test('regex groups preview and replace across files with a single undo', async ({ page }) => {
  await createProject(page, [['a.py', 'name_21 = 1'], ['b.py', 'name_42 = 2']]);
  const { dialog, code } = controls(page);
  await code.press('Control+Shift+f');
  const search = dialog.getByRole('region', { name: 'Search project' });
  await search.getByLabel('Regular expression').check();
  await search.getByLabel('Find text').fill('(');
  await expect(search).toContainText('Invalid expression');
  await search.getByLabel('Find text').fill('(?<key>name)_(\\d+)');
  await expect(search.locator('li')).toHaveCount(2);
  await search.getByRole('button', { name: 'Preview replacement' }).click();
  const apply = search.getByRole('button', { name: 'Apply selected replacements' });
  await search.getByLabel('Replace with').fill('$3');
  await expect(apply).toBeDisabled();
  await search.getByLabel('Replace with').fill('$<key>[$2]');
  await expect(search.locator('ins')).toHaveText(['name[21]', 'name[42]']);
  await apply.click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const sources = editor.locator('pre code');
  await expect(sources).toHaveText(['name[21] = 1', 'name[42] = 2']);
  await editor.press('Control+z');
  await expect(sources).toHaveText(['name_21 = 1', 'name_42 = 2']);
});

test('quick commands persist locally, expand editable fields, and can be removed', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, language, code, replace } = controls(page);
  await language.selectOption('python');
  const toggle = dialog.getByRole('button', { name: 'Code snippets' });
  await toggle.click();
  const panel = dialog.getByRole('region', { name: 'Code snippets' });
  await panel.getByLabel('Quick command').fill('sumtwo');
  await panel.getByLabel('Template', { exact: true }).fill('print(#{1:x} + #{2:y})');
  await panel.getByText('Save snippet', { exact: true }).click();
  await toggle.click();
  await replace('sumtwo');
  await code.press('Control+Alt+Space');
  await expect(code).toHaveText('print(x + y)');
  await page.keyboard.insertText('20');
  await code.press('Tab');
  await page.keyboard.insertText('22');
  await expect(code).toHaveText('print(20 + 22)');
  await toggle.click();
  await panel.getByLabel('Choose snippet').selectOption('sumtwo');
  await panel.getByText('Delete snippet', { exact: true }).click();
  await expect(panel.locator('option', { hasText: 'sumtwo' })).toHaveCount(0);
  await panel.getByLabel('Choose snippet').selectOption('fn');
  await replace('fn');
  await code.press('Control+Alt+Space');
  await expect(code).toContainText('def name(arg):');
  await code.press('Control+z');
  await expect(code).toHaveText('fn');
});

test('live object watches expand nested values and mark circular references', async ({ page }) => {
  await createProject(page, [['main.py', 'data = {"rows": [42]}\ndata["self"] = data\nprint(data["rows"])'], ['other.py', 'pass']]);
  const { panel, code } = controls(page);
  const trace = panel.locator('.code-trace');
  await trace.locator('summary').click();
  if (!await page.evaluate(() => 'Suspending' in WebAssembly)) {
    await expect(trace).toContainText('JSPI');
    return;
  }
  await code.press('Control+End');
  await code.press('F9');
  await trace.getByLabel('Watch variables').fill('data');
  await trace.getByText('Start live debugging').click();
  const watches = trace.getByRole('region', { name: 'Watch variables' });
  await watches.getByText('data · dict', { exact: true }).click({ timeout: 15000 });
  await watches.getByText('rows · list', { exact: true }).click();
  await expect(watches.getByText('0 = 42', { exact: true })).toBeVisible();
  await expect(watches).toContainText('self · Circular reference');
});

test('Python package selector edits only the chosen pin and runs the active version', async ({ page }) => {
  const lock = '{"python": {"stats": "1.0.0"}, "packages": {}}';
  await createProject(page, [['main.py', 'from stats import n\nprint(n)'], ['omi.lock.json', lock],
    ['vendor/python/stats/1.0.0/stats.py', 'n = 42'], ['vendor/python/stats/2.0.0/stats.py', 'n = 24']]);
  const { panel, dialog, code } = controls(page);
  const packages = panel.locator('.code-python-packages');
  await packages.locator('summary').click();
  await expect(packages.locator('code')).toHaveText('vendor/python/stats/1.0.0/stats.py');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.getByRole('region', { name: 'Local output' }).locator('pre')).toHaveText('42', { timeout: 15000 });
  await packages.getByText('Edit omi.lock.json').click();
  await expect(code).toHaveText(lock);
  await packages.locator('summary').click();
  await packages.getByLabel('Package version · stats').selectOption('2.0.0');
  await expect(code).toHaveText(lock.replace('1.0.0', '2.0.0'));
  await code.press('Control+z');
  await expect(code).toHaveText(lock);
});

test('command palette filters by name or shortcut, edits selected lines and restores focus on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, code, replace } = controls(page);
  await replace('item10\nitem2\nitem2');
  await code.press('Control+a');
  await code.press('Control+Shift+p');
  const box = page.getByRole('dialog', { name: 'Command palette' });
  const input = box.getByRole('combobox');
  await expect(input).toBeFocused();
  await input.fill('notthere');
  await expect(box.getByRole('status')).toHaveText('No matches');
  await input.press('Enter');
  await expect(box).toBeVisible();
  await input.fill('Ctrl+Shift+L');
  await expect(box.getByRole('option')).toContainText('Select all occurrences');
  await input.fill('sort lines');
  await expect(box.getByRole('option')).toHaveCount(2);
  await input.press('ArrowDown');
  await expect(box.getByRole('option', { selected: true })).toContainText('descending');
  await input.press('ArrowUp');
  expect(await box.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await input.press('Enter');
  await expect(code).toBeFocused();
  await expect(code.locator('.cm-line')).toHaveText(['item2', 'item2', 'item10']);
  await dialog.getByRole('button', { name: 'Command palette' }).click();
  await input.fill('duplicate');
  await input.press('Enter');
  await expect(code.locator('.cm-line')).toHaveText(['item2', 'item10']);
  await code.press('Control+z');
  await expect(code.locator('.cm-line')).toHaveText(['item2', 'item2', 'item10']);
  await code.press('Control+z');
  await expect(code.locator('.cm-line')).toHaveText(['item10', 'item2', 'item2']);
  await code.press('Control+Shift+p');
  await input.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(code).toBeFocused();
});

test('split command palette edits only the active file and supports multiple cursors and snippets', async ({ page }) => {
  await createProject(page, [['main.js', 'console.log(42);'], ['data.py', 'value = value + value']]);
  const { dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Split editor', exact: true }).click();
  const left = dialog.getByRole('region', { name: 'Primary editor' }).locator('.cm-content');
  const pane = dialog.getByRole('region', { name: 'Secondary editor' });
  const right = pane.locator('.cm-content');
  await right.press('Control+Home');
  await right.press('Control+d');
  await dialog.getByRole('button', { name: 'Command palette' }).click();
  const box = page.getByRole('dialog', { name: 'Command palette' });
  const input = box.getByRole('combobox');
  await expect(box.locator('header')).toContainText('data.py');
  await box.getByRole('option', { name: /Select all occurrences/ }).click();
  await expect(pane).toContainText('Cursors 3');
  await right.press('Control+Shift+p');
  await input.fill('uppercase');
  await input.press('Enter');
  await expect(right).toHaveText('VALUE = VALUE + VALUE');
  await right.press('Control+z');
  await expect(right).toHaveText('value = value + value');
  await right.press('Control+a');
  await page.keyboard.insertText('fn');
  await right.press('Control+Alt+Space');
  await expect(right).toContainText('def name(arg):');
  await page.keyboard.insertText('calculate');
  await right.press('Tab');
  await page.keyboard.insertText('x');
  await expect(right).toContainText('def calculate(x):');
  await right.press('Control+a');
  await right.press('Control+Shift+p');
  await input.fill('snippet loop');
  await input.press('Enter');
  await expect(right).toContainText('for item in items:');
  await expect(left).toHaveText('console.log(42);');
  await left.press('Control+Shift+p');
  await input.fill('go to file');
  await input.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Quick navigation' }).getByRole('combobox')).toBeFocused();
});

test('command palette refuses a queued change after a concurrent edit', async ({ page }) => {
  await createProject(page, [['main.py', 'data = 42'], ['lib.py', 'pass']]);
  const { dialog, code } = controls(page);
  await code.press('Control+a');
  await code.press('Control+Shift+p');
  const command = page.getByRole('option', { name: 'Uppercase selection' });
  await expect(command).toBeVisible();
  await page.locator('.omi-continuous-tiptap-editor').first().evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('remote');
  });
  await command.click();
  await expect(dialog.locator('.code-error')).toBeVisible();
  await expect(code).toHaveText('data = 42');
});

test('command palette runs the selected entry against open drafts only when requested', async ({ page }) => {
  await createProject(page, [['lib.py', 'value = 1'], ['main.py', 'from lib import value\nprint(value)']]);
  const { dialog, code, replace } = controls(page);
  await replace('value = 42');
  await dialog.getByLabel('Entry file', { exact: true }).selectOption({ label: 'main.py' });
  await code.press('Control+Shift+p');
  const box = page.getByRole('dialog', { name: 'Command palette' });
  const input = box.getByRole('combobox');
  await input.fill('Ctrl+Enter');
  await expect(box.getByRole('option')).toContainText('main.py');
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  await input.press('Enter');
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
  await expect(code).toHaveText('value = 42');
});

test('Alt drag selects a rectangular column for one undoable edit', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, code, replace } = controls(page);
  await replace('a11x\nb22y\nc33z');
  const points = await code.locator('.cm-line').evaluateAll(lines => lines.map(line => {
    const range = document.createRange();
    range.selectNodeContents(line);
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y + rect.height / 2, width: rect.width / 4 };
  }));
  const [first, , last] = points;
  await page.keyboard.down('Alt');
  await page.mouse.move(first!.x + first!.width, first!.y);
  await page.mouse.down();
  await page.mouse.move(last!.x + last!.width * 3, last!.y, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(dialog.locator('.code-status')).toContainText('Cursors 3');
  await page.keyboard.type('0');
  await expect(code.locator('.cm-line')).toHaveText(['a0x', 'b0y', 'c0z']);
  await code.press('Control+z');
  await expect(code.locator('.cm-line')).toHaveText(['a11x', 'b22y', 'c33z']);
});

for (const ext of ['csv', 'xlsx']) test('project dataset feeds Python from ' + ext, async ({ page }) => {
  await createProject(page, [['main.py', 'import omi\nprint(omi.data("data/stats.' + ext + '.json")[1][0])']]);
  const { dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  await toolbar.getByRole('button', { name: 'Add source' }).click();
  await dialog.getByRole('button', { name: 'Import data' }).click();
  const data = ext === 'csv' ? Buffer.from('x\n42') : Buffer.from(createStoreZip([
    textZipEntry('xl/workbook.xml', '<workbook xmlns:r="urn:r"><sheets><sheet name="A" r:id="a"/><sheet name="Stats" r:id="b"/></sheets></workbook>'),
    textZipEntry('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>'),
    textZipEntry('xl/worksheets/sheet1.xml', '<worksheet/>'),
    textZipEntry('xl/worksheets/sheet2.xml', '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="2"><c r="A2"><f>6*7</f><v>42</v></c></row></sheetData></worksheet>'),
  ]));
  await dialog.getByLabel('Data file', { exact: true }).setInputFiles({ name: 'stats.' + ext, mimeType: 'application/octet-stream', buffer: data });
  if (ext === 'xlsx') {
    await dialog.getByRole('button', { name: 'Worksheet' }).click();
    await dialog.getByLabel('Worksheet').selectOption({ label: 'Stats' });
  }
  await dialog.getByText('Load into draft').click();
  await expect(dialog.getByLabel('Hide source in publication')).toBeChecked();
  await expect(dialog.getByLabel('File name')).toHaveValue('data/stats.' + ext + '.json');
  await dialog.getByRole('button', { name: 'Insert into manuscript' }).click();
  await toolbar.getByRole('button', { name: 'Check project' }).click();
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output pre')).toHaveText('42', { timeout: 15000 });
});

test('notebook replays Python, isolates output and clears it after edits', async ({ page }) => {
  await createProject(page, [['main.py', 'n = 41\nprint(n)\n# %% Next\nprint(n+1)']]);
  const { dialog, code } = controls(page);
  await dialog.getByRole('button', { name: 'Notebook' }).click();
  await dialog.getByText('Run cell 2').click();
  const output = dialog.locator('article pre');
  await expect(output).toHaveText('42', { timeout: 15000 });
  await dialog.getByText('Run all cells').click();
  await expect(output).toHaveText(['41', '42'], { timeout: 15000 });
  await dialog.getByText('Edit cell 2').click();
  await code.press('End');
  await code.press('Space');
  await expect(output).toHaveCount(0);
  await code.press('Shift+Enter');
  await expect(output).toHaveText('42', { timeout: 15000 });
  await dialog.getByText('Insert cell output as text').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('pre code.language-output')).toHaveText('42');
});

for (const [file, program, message] of [
  ['main.py', 'data = {"rows": [42]}\nprint(1)\n1/0', 'ZeroDivisionError'],
  ['main.js', 'const data = {rows:[42]};\nconsole.log(1);\nthrow Error("test");', 'throw'],
  ['main.lua', 'local data = {rows={[0]=42}}\nprint(1)\nerror("test")', 'Exception · Lua'],
] as const) test('exception stops and snapshot logpoints in ' + file, async ({ page }) => {
  await createProject(page, [[file, program]]);
  const trace = controls(page).panel.locator('.code-trace');
  await trace.locator('summary').click();
  if (!file.endsWith('js') && !await page.evaluate(() => 'Suspending' in WebAssembly)) return;
  await trace.getByText('Add breakpoint').click();
  await trace.getByLabel('Line number', { exact: true }).fill('2');
  await trace.getByLabel('Log message').fill('v={data.rows[0]}');
  await trace.getByLabel('Watch variables').fill('data.rows[0] + 1');
  await trace.getByLabel('Pause on exception').check();
  await trace.getByText('Start live debugging').click();
  await expect(trace.getByRole('status')).toContainText('3 · ' + file, { timeout: 15000 });
  await expect(trace).toContainText(message);
  await expect(trace.getByRole('region', { name: 'Logpoints' })).toContainText('v=42');
  await expect(trace.getByRole('region', { name: 'Watch variables' })).toContainText('= 43');
  await trace.getByText('Continue execution').click();
  await expect(trace.getByText('Continue execution')).toHaveCount(0);
});

test('linked result retains project parameters and runtime on reopening the source', async ({ page }) => {
  await createProject(page, [['main.py', 'import omi\nn=omi.data("omi.params.json")["inc"]\nomi.table([["X","Y"],["A",40+n]])'],
    ['omi.params.json', '{"inc":2}']]);
  const { dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  const result = dialog.getByRole('region', { name: 'Local output' });
  await result.getByRole('button', { name: 'Insert code and table' }).click({ timeout: 15000 });
  await page.getByRole('group', { name: 'Project sources' }).getByRole('button', { name: 'Check project' }).click();
  await dialog.getByText('Linked results (1)').click();
  await dialog.getByText('Run details').click();
  const details = dialog.locator('.code-run-record');
  await expect(details).toContainText('python-wasi');
  await expect(details).toContainText('omi.params.json');
  await expect(details).toContainText('{"inc":2}');
});

test('R project runs local statistical functions and reports time and linear memory', async ({ page }) => {
  await createProject(page, [['main.R', 'source("helper.R")\nx <- c(40, 42, 44)\nprint(average(x))'],
    ['helper.R', 'average <- function(x) { return(mean(x)) }']]);
  const { dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Profile run' }).click();
  await expect(dialog.locator('.code-output pre')).toHaveText('[1] 42', { timeout: 15000 });
  await expect(dialog.locator('.code-metrics')).toContainText('WASM memory');
  await expect(dialog.locator('.code-metrics')).toContainText('average · helper.R:1');
});

test('project profiling ranks functions and clears details after source changes', async ({ page }) => {
  await createProject(page, [['main.py', 'from calc import inc\nprint(inc(inc(40)))'], ['calc.py', 'def inc(x): return x+1']]);
  const { dialog, code } = controls(page);
  await dialog.getByRole('button', { name: 'Profile run' }).click();
  const stats = dialog.locator('.code-metrics');
  await expect(stats).toContainText('inc · calc.py:1', { timeout: 15000 });
  await expect(stats.locator('tbody td').nth(1)).toHaveText('2');
  await expect(dialog.locator('.code-output pre')).toHaveText('42');
  await code.press('Control+End');
  await code.press('Space');
  await expect(stats).toHaveCount(0);
});

for (const py of [true, false]) test('reorder parameters and project callers in ' + (py ? 'Python' : 'TypeScript'), async ({ page }) => {
  await createProject(page, py ? [['calc.py', 'def sub(x, y): return x-y'], ['app.py', 'from calc import sub\nprint(sub(45, 3))']]
    : [['calc.ts', 'export function sub(x: number, y: number) { return x-y }'], ['app.ts', 'import { sub } from "./calc"; console.log(sub(45, 3))']]);
  const { dialog, code } = controls(page);
  await code.press('Control+Home');
  for (let i = 0; i < (py ? 5 : 17); i++) await code.press('ArrowRight');
  await code.press('Control+.');
  await dialog.getByRole('button', { name: 'Reorder parameters' }).click();
  await dialog.getByLabel(/New order/).fill('y, x');
  await expect(dialog.locator('ins')).toContainText([py ? 'y, x' : 'y: number, x: number', '3, 45']);
  await dialog.getByRole('button', { name: 'Apply refactoring' }).click();
  await expect(dialog).toHaveCount(0);
  const blocks = page.locator('.omi-continuous-tiptap-editor').first().locator('pre code');
  await expect(blocks.nth(1)).toContainText('sub(3, 45)');
});

test('unused names are advisory and sorted imports undo as one edit', async ({ page }) => {
  await createProject(page, [['main.py', 'import sys\nimport os\nignored = 2\nprint(sys.version, os)']]);
  const { dialog, code } = controls(page);
  await code.press('Control+.');
  await dialog.getByText('Find unused code').click();
  await expect(dialog.locator('.code-search')).toContainText('ignored');
  await dialog.getByText('Sort imports').click();
  await dialog.getByRole('button', { name: 'Apply refactoring' }).click();
  await expect(code.locator('.cm-line').first()).toHaveText('import os');
  await code.press('Control+z');
  await expect(code.locator('.cm-line').first()).toHaveText('import sys');
});

test('function plot inserts TypeScript without running it and keeps a linked manuscript chart', async ({ page }) => {
  await createProject(page, [['main.ts', 'const a = 1;']]);
  const { dialog, button, code } = controls(page);
  await button.click();
  await dialog.getByRole('button', { name: 'Function plot', exact: true }).click();
  const plot = dialog.locator('.omi-plot-editor');
  await plot.getByLabel('Functions (one per line)').fill('sin(x)\ncos(x)');
  await plot.getByLabel('Chart title').fill('Waves');
  await plot.getByRole('button', { name: 'Insert plot code' }).click();
  await expect(code).toContainText('console.plot');
  const output = dialog.locator('.code-output');
  await expect(output).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(output.locator('svg[data-chart-type="function"]')).toHaveAccessibleName(/Waves.*sin.*cos/, { timeout: 15000 });
  await output.getByRole('button', { name: 'Insert chart', exact: true }).click();
  const chart = page.locator('.omi-continuous-tiptap-editor .omi-chart-block').first();
  await expect(chart.locator('svg[data-chart-type="function"]')).toBeVisible();
  await expect(chart).toContainText('Edit the functions in the linked code');
});

test('workspace controls resize both panes and keep the text size when switching files', async ({ page }) => {
  await createProject(page, [['main.py', 'print(42)'], ['lib.py', 'n = 2']]);
  const { dialog, button } = controls(page);
  await button.click();
  await dialog.getByRole('button', { name: 'Split editor', exact: true }).click();
  const editors = dialog.locator('.cm-editor');
  await expect(editors).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Larger text' }).click();
  await expect(editors.first()).toHaveCSS('font-size', '16px');
  await expect(editors.last()).toHaveCSS('font-size', '16px');
  await dialog.getByRole('button', { name: 'Make primary' }).click();
  await expect(editors.first()).toContainText('n = 2');
  await expect(editors.first()).toHaveCSS('font-size', '16px');
  await dialog.getByRole('button', { name: 'Close split' }).click();
  await dialog.getByRole('button', { name: 'Reset text size' }).click();
  await expect(editors).toHaveCSS('font-size', '15px');
});

test('named bookmarks follow their lines and navigate from the editor dock', async ({ page }) => {
  await createProject(page, [['main.py', 'x = 1\nprint(x)']]);
  const { dialog, code } = controls(page);
  await code.press('Control+End');
  await code.press('Control+F2');
  await dialog.getByRole('button', { name: 'Bookmarks', exact: true }).click();
  await dialog.getByLabel('Bookmark name · main.py:2').fill('Output');
  await code.press('Control+Home');
  await page.keyboard.insertText('# heading\n');
  await expect(dialog.getByLabel('Bookmark name · main.py:3')).toHaveValue('Output');
  await dialog.getByRole('button', { name: 'main.py:3', exact: true }).click();
  await expect(dialog.locator('.code-status')).toContainText('Line 3 · Column 1');
  await code.press('Control+F2');
  await expect(dialog.locator('.code-bookmark-flag')).toHaveCount(0);
});

test('watching tests runs just the affected draft after edits and stops with code checks', async ({ page }) => {
  await createProject(page, [
    ['input.json', '{"n":1}'],
    ['reader.js', 'import data from "./input.json"; export const n = data.n;'],
    ['main.js', 'import {n} from "./reader.js"; console.log(n);'],
    ['checks.test.json', JSON.stringify([
      { name: 'fixed', entry: 'main.js', fixtures: { 'input.json': '{"n":1}' }, expected: '1' },
      { name: 'live', entry: 'main.js', expected: '2' },
    ])],
  ]);
  const { panel, replace, button } = controls(page);
  const suite = panel.locator('.code-tests');
  const watch = suite.getByLabel('Run affected tests automatically');
  await suite.locator('summary').click();
  await expect(watch).not.toBeChecked();
  await watch.check();
  await expect(suite.getByRole('status')).toHaveCount(0);
  await replace('{"n":2}');
  await expect(suite.locator('article')).toHaveText(['checks.test.json · live · Passed'], { timeout: 15000 });
  await button.click();
  await button.click();
  await suite.locator('summary').click();
  await expect(watch).not.toBeChecked();
});

test('SQLite query plan uses the index in an included file and invalidates on edit', async ({ page }) => {
  await createProject(page, [
    ['query.sql', '-- omi:include db.sql\nSELECT * FROM t WHERE age=42;'],
    ['db.sql', 'CREATE TABLE t(age INTEGER); CREATE INDEX ix ON t(age);'],
  ]);
  const { panel, replace } = controls(page);
  const plan = panel.locator('.code-sql-plan');
  await plan.locator('summary').click();
  await plan.getByRole('button', { name: 'Show query plan' }).click();
  await expect(plan.getByRole('status')).toContainText('INDEX ix', { timeout: 15000 });
  await replace('SELECT 1;');
  await expect(plan.getByRole('status')).toHaveCount(0);
});

test('R debugger replays local statements and pauses live when supported', async ({ page }) => {
  await createProject(page, [['main.R', 'x <- 2\nz <- x + 1\nprint(z)']]);
  const trace = controls(page).panel.locator('.code-trace');
  await trace.locator('summary').click();
  await trace.getByLabel('Breakpoints').fill('3');
  await trace.getByRole('button', { name: 'Record execution' }).click();
  await expect(trace).toContainText('z = 3', { timeout: 15000 });
  if (await page.evaluate(() => 'Suspending' in WebAssembly && 'promising' in WebAssembly)) {
    await trace.getByText('Start live debugging').click();
    await expect(trace).toContainText('Paused at line · 3', { timeout: 15000 });
    await expect(trace).toContainText('z = 3');
    await trace.getByText('Continue execution').click();
    await expect(trace).toContainText('[1] 3');
  }
});

test('multiline project replacements only affect the reviewed page', async ({ page }) => {
  const block = 'x = 1\ny = 2\n';
  await createProject(page, [['main.py', block.repeat(302)]]);
  const { dialog, code } = controls(page);
  await code.press('Control+Shift+f');
  const search = dialog.getByRole('region', { name: 'Search project' });
  const input = search.getByLabel('Find text');
  await input.fill('x = 1');
  await input.press('End');
  await input.press('Control+Enter');
  await page.keyboard.insertText('y = 2');
  await expect(search.locator('li')).toHaveCount(300);
  await search.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(search.locator('li')).toHaveCount(2);
  await search.getByRole('button', { name: 'Preview replacement on this page' }).click();
  await search.getByLabel('Replace with').fill('x = 3\ny = 4');
  await search.getByRole('button', { name: 'Apply selected replacements on this page' }).click();
  await expect(dialog).toHaveCount(0);
  const source = page.locator('.omi-continuous-tiptap-editor pre code').first();
  await expect(source).toHaveText(block.repeat(300) + 'x = 3\ny = 4\nx = 3\ny = 4\n');
});

test('project guide follows dependencies and documents Python declarations', async ({ page }) => {
  await createProject(page, [['main.py', 'import lib\nprint(lib.f())'],
    ['lib.py', 'def f():\n    """Compute result."""\n    return 42']]);
  const { panel, dialog } = controls(page);
  const graph = panel.locator('.code-dependencies');
  await graph.locator('summary').click();
  await graph.getByRole('button', { name: 'lib.py' }).click();
  await expect(graph.getByLabel('Focus file')).toHaveValue('1');
  await graph.getByRole('button', { name: 'Go to import' }).click();
  await expect(dialog.locator('.code-status')).toContainText('Line 1 · Column 11');
  const docs = panel.locator('.code-guide');
  await docs.locator('summary').click();
  await expect(docs.locator('pre')).toContainText('Compute result.');
  await expect(docs.locator('pre')).toContainText('Imports** · lib.py');
  await expect(docs.getByRole('button', { name: 'Save Markdown' })).toBeEnabled();
});

const localToolImage = 'sha256:' + 'a'.repeat(64);

test('local C++ tools require pairing and explicit requests, then forget the key on disconnect', async ({ page }) => {
  const actions: string[] = [];
  const key = 'b'.repeat(64);
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(req.headers().authorization).toBe('Bearer ' + key);
    const job = req.postDataJSON();
    actions.push(job.action);
    if (job.action === 'probe') {
      expect(job).toEqual({ action: 'probe' });
      return route.fulfill({ headers, json: { imageId: localToolImage, version: 1, servers: ['cpp'], compilers: ['c', 'cpp', 'rust', 'julia'] } });
    }
    expect(job.files).toHaveLength(1);
    expect(job.language).toBe('cpp');
    if (job.action === 'inspect') return route.fulfill({ headers,
      json: { imageId: localToolImage, status: 'done', hover: 'int main()', definitions: [], diagnostics: [] } });
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', output: '42' } });
  });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, language, replace } = controls(page);
  await language.selectOption('cpp');
  await replace('int main(){}');
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  const tools = dialog.locator('.code-local').filter({ has: page.locator('input[type=password]') });
  await tools.getByLabel('Pairing key').fill(key);
  await tools.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog.getByText('Local tools connected', { exact: true })).toBeVisible();
  expect(actions).toEqual(['probe']);
  await dialog.getByRole('button', { name: 'Inspect at cursor' }).click();
  await expect(dialog.locator('.code-local pre')).toHaveText('int main()');
  await dialog.getByRole('button', { name: 'Run locally' }).click();
  await expect(dialog.locator('.code-output')).toContainText('42');
  expect(actions).toEqual(['probe', 'inspect', 'run']);
  await language.selectOption('java');
  await dialog.getByRole('button', { name: 'Update local tools' }).click();
  await expect(dialog.locator('.code-local [role=alert]')).toContainText('Rebuild the image');
  expect(actions).toEqual(['probe', 'inspect', 'run']);
  await dialog.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(dialog.getByLabel('Pairing key')).toHaveValue('');
  await expect(dialog.locator('.code-output')).toHaveCount(0);
});

test('updated local tools run each newly supported language only on request', async ({ page }) => {
  const cases = [
    ['java', 'java'], ['csharp', 'cs'], ['go', 'go'], ['php', 'php'], ['ruby', 'rb'],
    ['shell', 'sh'], ['powershell', 'ps1'], ['jsx', 'jsx'], ['tsx', 'tsx'],
  ] as const;
  const jobs: unknown[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: [], compilers: cases.map(([id]) => id),
    } });
    jobs.push(job);
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', output: 'result-' + job.language } });
  });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, language, replace } = controls(page);
  await language.selectOption('java');
  await replace('class Main {}');
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('a'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(dialog.getByText('Local tools connected', { exact: true })).toBeVisible();
  for (const [id, extension] of cases) {
    await language.selectOption(id);
    const source = 'example-' + id;
    await replace(source);
    expect(jobs).toHaveLength(0);
    await dialog.getByRole('button', { name: 'Run locally', exact: true }).click();
    await expect(dialog.locator('.code-output')).toContainText('result-' + id);
    expect(jobs.shift()).toEqual({ action: 'run', language: id, files: [{ name: expect.stringMatching(new RegExp('\\.' + extension + '$')), source }] });
  }
});

test('project LSP replaces a complete PowerShell verb prefix and navigates to a selected definition', async ({ page }) => {
  const calls: string[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    calls.push(job.action);
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: ['powershell'], compilers: ['powershell'], projectServers: ['powershell'], typeServers: ['powershell'], typePackages: true,
    } });
    expect(job.files.map((file: { name: string }) => file.name)).toEqual(['main.ps1', 'omi.lock.json',
      'vendor/powershell/Stats/1.0.0/stats.ps1', 'vendor/powershell/Stats/2.0.0/stats.ps1']);
    if (job.action === 'complete') return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done',
      items: [{ label: 'Get-Total', insert: 'Get-Total', detail: 'function Get-Total' }] } });
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', hover: 'Stats@2.0.0 · function Get-Total',
      definitions: [{ index: 3, position: { line: 0, character: 9 } }], diagnostics: [] } });
  });
  await createProject(page, [['main.ps1', 'Get-To'], ['omi.lock.json', '{"types":{"powershell":{"Stats":"2.0.0"}}}'],
    ['vendor/powershell/Stats/1.0.0/stats.ps1', 'function Get-Total { "str" }'], ['vendor/powershell/Stats/2.0.0/stats.ps1', 'function Get-Total { 42 }'],
    ['omit.ps1', 'Get-Other']]);
  const { code, dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('e'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const panel = dialog.locator('.code-local').filter({ hasText: 'OMI Project LSP' });
  await expect(panel).toContainText('Declared and inferred types');
  await panel.getByLabel('omi.lock.json').check();
  await expect(panel).toContainText('Missing selected sources');
  await panel.getByLabel('vendor/powershell/Stats/1.0.0/stats.ps1').check();
  await expect(panel).toContainText('Excluded versions');
  await panel.getByLabel('vendor/powershell/Stats/2.0.0/stats.ps1').check();
  await expect(panel).toContainText('Stats@2.0.0 · stats.ps1');
  await expect(panel).not.toContainText('Missing selected sources');
  await panel.getByLabel('Use LSP on Ctrl+Space').check();
  expect(calls).toEqual(['probe']);
  await code.press('Control+End');
  await code.press('Control+Space');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^Get-Total$/ }).first().click();
  await expect(code).toHaveText('Get-Total');
  await panel.getByRole('button', { name: 'Inspect at cursor' }).click();
  await expect(panel.locator('pre')).toContainText('Stats@2.0.0 · function Get-Total');
  await panel.getByRole('button', { name: /2.0.0.*stats.ps1/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('vendor/powershell/Stats/2.0.0/stats.ps1');
  expect(calls).toEqual(['probe', 'complete', 'inspect']);
});

test('runtime types feed automatic completion without another request and reset on input changes', async ({ page }) => {
  const calls: string[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    calls.push(job.action);
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: ['powershell'], compilers: ['powershell'], projectServers: ['powershell'],
      typeServers: ['powershell'], observationServers: ['powershell'],
    } });
    if (job.action === 'inspect') return route.fulfill({ headers, json: {
      imageId: localToolImage, status: 'done', hover: '$result', definitions: [], diagnostics: [],
    } });
    expect(job.position).toBe(1);
    expect(job.completion).toBe(true);
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', position: 0, name: '$result',
      hints: { after: 18, until: 18, members: [] },
      types: [{ name: 'DateTime', count: 1 }], truncated: false } });
  });
  await createProject(page, [['main.ps1', '$result = Get-Date'], ['other.ps1', '$x = 0']]);
  const { code, dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('e'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const panel = dialog.locator('.code-local').filter({ hasText: 'OMI Project LSP' });
  await panel.getByLabel('Use LSP on Ctrl+Space').check();
  await code.press('Control+Home');
  await code.press('ArrowRight');
  await panel.getByRole('button', { name: 'Inspect at cursor' }).click();
  await expect(panel.locator('pre')).toContainText('$result');
  expect(calls).toEqual(['probe', 'inspect']);
  await panel.getByRole('button', { name: 'Run and measure type' }).click();
  await expect(panel).toContainText('DateTime × 1');
  await code.press('Control+End');
  await code.press('Enter');
  await expect(panel).not.toContainText('DateTime × 1');
  await page.keyboard.type('$result.DayO');
  const item = dialog.locator('.cm-completionLabel').filter({ hasText: /^DayOfWeek$/ });
  await expect(item).toBeVisible();
  await expect(dialog.locator('.cm-completionDetail').filter({ hasText: 'Runtime · $result · DateTime' }).first()).toBeVisible();
  await item.click();
  await expect(code).toContainText('$result.DayOfWeek');
  await panel.getByLabel('other.ps1').check();
  await code.press('Control+End');
  await code.press('Enter');
  await page.keyboard.type('$result.DayO');
  await expect(dialog.locator('.cm-completionLabel').filter({ hasText: /^DayOfWeek$/ }).first()).toBeVisible();
  await expect(dialog.locator('.cm-completionDetail').filter({ hasText: 'Runtime ·' })).toHaveCount(0);
  expect(calls).toEqual(['probe', 'inspect', 'observe']);
});

test('paired F12 and Shift+F12 open selected files, highlight uses and discard stale results', async ({ page }) => {
  const calls: string[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    calls.push(job.action);
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: ['powershell'], compilers: ['powershell'], references: true,
    } });
    expect(job.files.map((file: { name: string }) => file.name)).toEqual(['main.ps1', 'calc.ps1']);
    expect(job.position).toBe(1);
    if (job.action === 'references') return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', truncated: false,
      references: [0, 1].map(line => ({ index: 0, position: { line, character: 0 }, end: { line, character: 9 } })) } });
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', hover: 'Get-Total',
      definitions: [{ index: 1, position: { line: 0, character: 9 } }],
      diagnostics: [{ position: { line: 0, character: 0 }, message: 'unrelated' }] } });
  });
  await createProject(page, [['main.ps1', 'Get-Total 1\nGet-Total 2'], ['calc.ps1', 'function Get-Total { 42 }'],
    ['omit.ps1', 'Get-Total 3']]);
  const { code, dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('e'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const panel = dialog.locator('.code-local');
  await panel.getByLabel('calc.ps1').check();
  await dialog.getByRole('button', { name: /Close tool/ }).click();
  await code.press('Control+Home');
  await code.press('ArrowRight');
  expect(calls).toEqual(['probe']);
  await code.press('Shift+F12');
  const second = panel.getByRole('button', { name: /main\.ps1:2:1.*Get-Total 2/ });
  await second.click();
  await page.keyboard.type('Test');
  await expect(code.locator('.cm-line').nth(1)).toHaveText('Test 2');
  await expect(second).toHaveCount(0);
  await code.press('Control+Home');
  await code.press('ArrowRight');
  await code.press('F12');
  await expect(dialog.getByLabel('File name')).toHaveValue('calc.ps1');
  expect(calls).toEqual(['probe', 'references', 'inspect']);
});

test('paired F2 maps selected files to the project, previews changes and undoes both sources together', async ({ page }) => {
  const calls: string[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    calls.push(job.action);
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: ['powershell'], compilers: ['powershell'], renameServers: ['powershell'],
    } });
    expect(job.files.map((file: { name: string }) => file.name)).toEqual(['main.ps1', 'calc.ps1']);
    expect(job.position).toBe(1);
    expect(job.next).toBe('Get-Amount');
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', edits: [
      { index: 0, from: 0, to: 9 }, { index: 1, from: 9, to: 18 },
    ] } });
  });
  await createProject(page, [['main.ps1', 'Get-Total'], ['skip.ps1', '# Get-Total'], ['calc.ps1', 'function Get-Total { 42 }']]);
  const { code, dialog } = controls(page);
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('d'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const local = dialog.locator('.code-local');
  await local.getByLabel('calc.ps1').check();
  await code.press('Control+Home');
  await code.press('ArrowRight');
  await code.press('F2');
  const panel = dialog.getByRole('region', { name: 'Rename symbol' });
  await expect(panel).toContainText('2 / 3');
  await panel.getByLabel('New identifier').fill('Get-Amount');
  expect(calls).toEqual(['probe']);
  await panel.getByRole('button', { name: 'Preview rename' }).click();
  await expect(panel).toContainText('Files to change · 2');
  await local.getByLabel('calc.ps1').uncheck();
  await expect(panel.getByRole('button', { name: 'Apply symbol rename' })).toHaveCount(0);
  await local.getByLabel('calc.ps1').check();
  await code.press('F2');
  await panel.getByLabel('New identifier').fill('Get-Amount');
  await panel.getByRole('button', { name: 'Preview rename' }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  const sources = editor.locator('pre code');
  await expect(sources.first()).toHaveText('Get-Total');
  await panel.getByRole('button', { name: 'Apply symbol rename' }).click();
  await expect(sources.first()).toHaveText('Get-Amount');
  await expect(sources.nth(1)).toHaveText('# Get-Total');
  await expect(sources.nth(2)).toHaveText('function Get-Amount { 42 }');
  await editor.press('Control+z');
  await expect(sources.first()).toHaveText('Get-Total');
  await expect(sources.nth(2)).toHaveText('function Get-Total { 42 }');
  expect(calls).toEqual(['probe', 'rename', 'rename']);
});

test('automatic call help switches project overloads without leaving the editor', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().startsWith('http://127.0.0.1:39761/')) requests.push(request.url());
  });
  await createProject(page, [['Main.java', 'Calc.combine'], ['Calc.java',
    'class Calc {\n/** Add numbers. */\nstatic int combine(int first, int second) {return first+second;}\n' +
    '/** Join strings. */\nstatic String combine(String left, String right) {return left+right;}\n}']]);
  const { dialog, code } = controls(page);
  await code.press('Control+End');
  await page.keyboard.type('(');
  const help = dialog.locator('.code-function-help');
  await expect(help).toContainText('Add numbers.');
  await expect(help.locator('strong')).toContainText('first');
  await help.getByRole('button', { name: 'Next overload' }).click();
  await expect(help).toContainText('Join strings.');
  await expect(help.locator('strong')).toContainText('left');
  await expect(code).toBeFocused();
  await code.press('Alt+PageUp');
  await expect(help).toContainText('Add numbers.');
  await page.keyboard.type('1, ');
  await expect(help.locator('strong')).toContainText('second');
  await code.press('Escape');
  await expect(help).toHaveCount(0);
  await dialog.getByLabel('Automatic suggestions').uncheck();
  await code.press('Control+Shift+Space');
  await expect(help.locator('strong')).toContainText('second');
  expect(requests).toEqual([]);
});

test('automatic call help tracks space-separated arguments in a PowerShell command', async ({ page }) => {
  await createProject(page, [['main.ps1', 'Get-Total'], ['lib.ps1',
    '# Sum values.\nfunction Get-Total { param([int]$first,[int]$second) $first + $second }']]);
  const { dialog, code } = controls(page);
  await code.press('Control+End');
  await page.keyboard.type(' ');
  const help = dialog.locator('.code-function-help');
  await expect(help).toContainText('Sum values.');
  await expect(help.locator('strong')).toContainText('first');
  await page.keyboard.type('10 ');
  await expect(help.locator('strong')).toContainText('second');
  await page.keyboard.type('20;');
  await expect(help).toHaveCount(0);
  await code.press('Control+Home');
  await code.press('Control+F1');
  await expect(help.locator('small')).toHaveText('lib.ps1:2');
});

test('automatic call help follows language changes in the standalone editor', async ({ page }) => {
  test.setTimeout(90000);
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { language, dialog, replace, code } = controls(page);
  for (const [mode, source, first] of [
    ['c', 'printf(', 'format'], ['cpp', 'std::max(', 'const T& a'], ['go', 'fmt.Printf(', 'format'],
    ['rust', 'println!(', 'format'], ['julia', 'println(', 'values'], ['csharp', 'Console.WriteLine(', 'value'],
    ['sql', 'SELECT ROUND(', 'value'], ['r', 'mean(', 'x'], ['lua', 'table.insert(', 'list'],
    ['php', '<?php substr(', 'string'], ['ruby', 'puts(', 'objects'], ['shell', 'printf ', 'format'],
    ...['javascript', 'jsx', 'tsx'].map(mode => [mode, '/** Add */\nfunction add(left, right) {return left+right}\nadd(', 'left']),
  ]) {
    await test.step(mode, async () => {
      await language.selectOption(mode);
      await replace(source);
      await expect(dialog.locator('.code-function-help strong')).toContainText(first, { timeout: 15000 });
      await code.press('Escape');
      await code.press('ArrowLeft');
      await code.press('ArrowLeft');
      await code.press('Control+F1');
      await expect(dialog.locator('.code-function-help code')).toContainText(first, { timeout: 15000 });
      await expect(dialog.locator('.code-function-help strong')).toHaveCount(0);
      await code.press('Escape');
    });
  }
});

test('function info shows cross-file locations and overloads by mouse and keyboard without the bridge', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().startsWith('http://127.0.0.1:39761/')) requests.push(request.url());
  });
  await createProject(page, [['Main.java', 'Calc.combine(1, 2)'], ['Calc.java',
    'class Calc {\n/** Add <b>numbers</b>. */\nstatic int combine(int first, int second) {return first+second;}\n' +
    '/** Join strings. */\nstatic String combine(String left, String right) {return left+right;}\n}']]);
  const { dialog, code } = controls(page);
  await dialog.getByLabel('Automatic suggestions').uncheck();
  await code.press('Control+Home');
  await code.locator('.cm-line').first().hover({ position: { x: 65, y: 9 } });
  const help = dialog.locator('.code-function-help');
  await expect(help).toContainText('Add <b>numbers</b>.');
  await expect(help.locator('b, strong')).toHaveCount(0);
  await expect(help.locator('small')).toHaveText('Calc.java:3');
  await code.press('Alt+PageDown');
  await expect(help).toContainText('Join strings.');
  await expect(help.locator('small')).toHaveText('Calc.java:5');
  await code.press('Escape');
  await expect(help).toHaveCount(0);
  await page.mouse.move(1, 1);
  for (let i = 0; i < 7; i++) await code.press('ArrowRight');
  await code.press('Control+F1');
  await expect(help.locator('small')).toHaveText('Calc.java:3');
  await help.getByRole('button', { name: 'Next overload' }).click();
  await expect(help).toContainText('Join strings.');
  await expect(code).toBeFocused();
  await page.keyboard.type('x');
  await expect(help).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('function info targets the nested function even with automatic hints off', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { language, dialog, replace, code } = controls(page);
  await language.selectOption('sql');
  await dialog.getByLabel('Automatic suggestions').uncheck();
  await replace('SELECT ROUND(SUBSTR(title, 1, 2))');
  await code.press('Control+Home');
  for (let i = 0; i < 15; i++) await code.press('ArrowRight');
  await code.press('Control+F1');
  const help = dialog.locator('.code-function-help');
  await expect(help).toContainText('SUBSTR(');
  await expect(help.locator('strong')).toHaveCount(0);
  await code.press('Control+Shift+Space');
  await expect(help).toContainText('ROUND(');
  await expect(help.locator('strong')).toHaveText('value');
});

for (const cases of [
  [['c', 'int n=3;', 'int n = 3;'], ['cpp', 'auto n=3;', 'auto n = 3;'],
    ['csharp', 'class Calc{int n=3;}', 'int n = 3;'], ['java', 'class Calc{int n=3;}', 'int n = 3;'],
    ['go', 'package main\nvar n=3', 'var n = 3'], ['shell', 'if true;then echo hi;fi', 'if true; then']],
  [['php', '<?php\n$n=3;', '$n = 3;'], ['lua', 'local n=3', 'local n = 3'],
    ['sql', 'SELECT 1,2 FROM data;', 'SELECT 1, 2 FROM data;'],
    ['r', 'n<-3', 'n <- 3'], ['rust', 'fn main(){let n=3;}', 'let n = 3;'],
    ['ruby', 'n=3', 'n = 3'], ['julia', 'n=3', 'n = 3'], ['powershell', '$n=3', '$n = 3']],
  [['javascript', 'let n=3', 'let n = 3;'], ['typescript', 'let n=3', 'let n = 3;'],
    ['jsx', 'let n=3', 'let n = 3;'], ['tsx', 'let n=3', 'let n = 3;'], ['python', 'n=3', 'n = 3']],
] as const) {
  test('local formatting and single undo starting with ' + cases[0][0], async ({ page }) => {
    test.setTimeout(90000);
    await page.getByRole('button', { name: 'Code editor', exact: true }).click();
    const { language, dialog, replace, code } = controls(page);
    for (const [mode, source, expected] of cases) {
      await test.step(mode, async () => {
        await language.selectOption(mode);
        await replace(source);
        await expect(dialog.getByLabel('Format on save')).toBeEnabled();
        await code.press('Alt+Shift+f');
        await expect(code).toContainText(expected, { timeout: 16000, useInnerText: true });
        await code.press('Control+z');
        await expect(code.locator('.cm-line')).toHaveText(source.split('\n'));
      });
    }
  });
}

for (const [main, before, lib, body, name, statement, replacement] of [
  ['main.go', 'package main\nfunc main(){ ', 'calc/add.go', 'package calc\nfunc Increase(x int) int {return x+1}', 'Increase', 'import "studio/calc"', 'calc.Increase'],
  ['main.r', '', 'calc.r', 'increase <- function(x) x+1', 'increase', 'source("calc.r")', 'increase'],
  ['main.sql', 'SELECT * FROM ', 'schema.sql', 'CREATE TABLE increases(id INTEGER);', 'increases', '-- omi:include ./schema.sql', 'increases'],
  ['main.ps1', '', 'calc.ps1', 'function Get-Increase { 42 }', 'Get-Increase', '. "$PSScriptRoot/calc.ps1"', 'Get-Increase'],
] as const) {
  test('project import completion and quick fix in ' + main, async ({ page }) => {
    const bridge: string[] = [];
    page.on('request', request => {
      if (request.url().startsWith('http://127.0.0.1:39761/')) bridge.push(request.url());
    });
    await createProject(page, [[main, '1'], [lib, body]]);
    const { dialog, code, replace } = controls(page);
    const prefix = name.slice(0, 5);
    await replace(before + prefix);
    const item = dialog.locator('.cm-completionLabel').filter({ hasText: name });
    await item.first().click({ timeout: 15000 });
    await expect(code).toContainText(statement);
    await expect(code.locator('.cm-line').last()).toContainText(replacement);
    await code.press('Control+z');
    await expect(code.locator('.cm-line')).toHaveText((before + prefix).split('\n'));
    await dialog.getByLabel('Automatic suggestions').uncheck();
    await replace(before + name);
    await code.press('Control+.');
    const panel = dialog.getByRole('region', { name: 'Quick fixes and refactoring' });
    await expect(panel.getByRole('button', { name: 'Extract function' })).toHaveCount(0);
    await panel.getByRole('button', { name: statement }).click();
    await expect(code).toContainText(statement);
    await code.press('Control+z');
    await expect(code.locator('.cm-line')).toHaveText((before + name).split('\n'));
    expect(bridge).toEqual([]);
  });
}

test('quick fixes repair a Lua draft and format both Lua and R on save', async ({ page }) => {
  await createProject(page, [['main.lua', 'local n = 0'], ['calc.r', 'x <- 0']]);
  const { dialog, replace, code } = controls(page);
  await replace('local n=math.abs(-3');
  await code.press('Control+.');
  const panel = dialog.getByRole('region', { name: 'Quick fixes and refactoring' });
  await panel.getByRole('button', { name: 'local n=math.abs(-3)' }).click();
  await expect(code).toContainText('local n=math.abs(-3)');
  await dialog.getByLabel('Format on save').check();
  await dialog.getByRole('button', { name: 'Project files', exact: true }).click();
  await dialog.getByRole('navigation').getByRole('button', { name: 'calc.r' }).click();
  await replace('x<-c(1,2)');
  await dialog.getByLabel('Format on save').check();
  await dialog.getByRole('button', { name: 'Apply all drafts (2)' }).click();
  const sources = page.locator('.omi-continuous-tiptap-editor').first().locator('pre code');
  await expect(sources.first()).toContainText('local n = math.abs(-3)');
  await expect(sources.nth(1)).toContainText('x <- c(1, 2)');
});

test('standalone C completion inserts the standard header and name together', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, replace, code, language } = controls(page);
  await language.selectOption('c');
  await replace('int main(){ prin');
  await dialog.locator('.cm-tooltip-autocomplete li').filter({ hasText: '#include <stdio.h>' })
    .filter({ hasText: 'printf' }).first().click();
  await expect(code.locator('.cm-line')).toHaveText(['#include <stdio.h>', 'int main(){ printf']);
  await code.press('Control+z');
  await expect(code).toHaveText('int main(){ prin');
});

for (const [main, lib, body] of [
  ['app.py', 'calc.py', 'def increase(x): return x+1'],
  ['main.rb', 'calc.rb', 'def increase(x)\nx+1\nend'],
] as const) {
  test('quick fixes let the user choose a source for an ambiguous name in ' + main, async ({ page }) => {
    await createProject(page, [[main, '1'], ['first/' + lib, body], ['second/' + lib, body]]);
    const { dialog, replace, code } = controls(page);
    await replace('increase');
    await code.press('Control+.');
    const panel = dialog.getByRole('region', { name: 'Quick fixes and refactoring' });
    await expect(panel).toContainText('Several sources');
    await expect(panel.getByRole('button', { name: 'first/' + lib })).toBeVisible();
    await expect(code).toHaveText('increase');
    await panel.getByRole('button', { name: 'second/' + lib }).click();
    await expect(code.locator('.cm-line').first()).toContainText('second');
    await expect(code).not.toContainText('first');
    await code.press('Control+z');
    await expect(code).toHaveText('increase');
  });
}

test('completion reuses namespaces and extends grouped imports in a single undo step', async ({ page }) => {
  await createProject(page, [['app.ts', '1'], ['calc.ts', 'export function increase() {} export const keep = 0;']]);
  const { dialog, replace, code } = controls(page);
  for (const [start, expected] of [
    ['import * as ops from "./calc";', ['import * as ops from "./calc";', 'ops.increase']],
    ['import { keep as k } from "./calc";', ['import { increase, keep as k } from "./calc";', 'increase']],
  ] as const) {
    await replace(start + '\nincr');
    await dialog.locator('.cm-completionLabel').filter({ hasText: /^increase$/ }).first().click({ timeout: 15000 });
    await expect(code.locator('.cm-line')).toHaveText([...expected]);
    await code.press('Control+z');
    await expect(code.locator('.cm-line')).toHaveText([start, 'incr']);
  }
});

for (const [main, library, body, before, expected] of [
  ['main.rs', 'calc.rs', 'pub fn increase() {}\npub fn keep() {}', 'mod calc;\nuse calc::{keep as k};\nfn main() { ',
    'mod calc;\nuse calc::{increase, keep as k};\nfn main() { increase'],
  ['app.lua', 'calc.lua', 'return { increase = 1 }', 'local ops=require("calc")\nlocal x = ', 'local ops=require("calc")\nlocal x = ops.increase'],
  ['app.php', 'calc.php', '<?php namespace Lib; function increase() {}', "<?php\nrequire_once __DIR__ . '/calc.php';\nuse function Lib\\{keep as k};\n",
    "<?php\nrequire_once __DIR__ . '/calc.php';\nuse function Lib\\{increase, keep as k};\nincrease"],
] as const) {
  test('extended import block completion and undo in ' + main, async ({ page }) => {
    await createProject(page, [[main, '1'], [library, body]]);
    const { dialog, replace, code } = controls(page);
    await replace(before + 'incr');
    await dialog.locator('.cm-completionLabel').filter({ hasText: /^increase$/ }).first().click({ timeout: 15000 });
    await expect(code.locator('.cm-line')).toHaveText(expected.split('\n'));
    await code.press('Control+z');
    await expect(code.locator('.cm-line')).toHaveText((before + 'incr').split('\n'));
  });
}

test('SQL table alias fix stays inside the active query and does not add another include', async ({ page }) => {
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, language, code, replace } = controls(page);
  await language.selectOption('sql');
  const prefix = 'SELECT * FROM books AS b WHERE ';
  await replace(prefix + 'books.id');
  await code.press('ArrowLeft');
  await code.press('ArrowLeft');
  await code.press('ArrowLeft');
  await code.press('Control+.');
  const panel = dialog.getByRole('region', { name: 'Quick fixes and refactoring' });
  await panel.getByRole('button', { name: 'books → b' }).click();
  await expect(code).toHaveText(prefix + 'b.id');
  await code.press('Control+z');
  await expect(code).toHaveText(prefix + 'books.id');
});

test('computed project imports distinguish resolved, conditional and runtime values without running code', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', request => {
    if (request.url().includes('never-load.invalid') || request.url().startsWith('http://127.0.0.1:39761/')) sent.push(request.url());
  });
  await createProject(page, [['main.js', 'const part = "a";\nimport("./" + part);\nimport(flag ? "./a" : "./b");\nimport(getName());\nimport("https://never-load.invalid/" + "x");'],
    ['a.js', 'export const a = 1;'], ['b.js', 'export const b = 1;']]);
  const { dialog, panel } = controls(page);
  const imports = panel.locator('details').filter({ hasText: 'Import analysis' });
  await imports.locator('summary').click();
  await expect(imports.getByRole('button', { name: /Resolved in project/ })).toHaveCount(1);
  await expect(imports.getByRole('button', { name: /Possible targets/ })).toHaveCount(1);
  await expect(imports.getByRole('button', { name: /No matching project file/ })).toHaveCount(1);
  await imports.getByRole('button', { name: /Runtime value needed/ }).click();
  await expect(dialog.locator('.code-status')).toContainText('Line 4');
  await expect(dialog.locator('.code-output')).toHaveCount(0);
  expect(sent).toEqual([]);
});

test('computed module completion uses the existing alias in one undo step', async ({ page }) => {
  await createProject(page, [['main.ts', '1'], ['calc.ts', 'export function increase() {}']]);
  const { dialog, replace, code } = controls(page);
  const start = 'const ops = await import("./" + "calc");';
  await replace(start + '\nincr');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^increase$/ }).first().click({ timeout: 15000 });
  await expect(code.locator('.cm-line')).toHaveText([start, 'ops.increase']);
  await code.press('Control+z');
  await expect(code.locator('.cm-line')).toHaveText([start, 'incr']);
});

test('runtime import requests use the selection only on demand and expire with edits', async ({ page }) => {
  const calls: string[] = [];
  const source = '$p = Get-Name\n. $p';
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    calls.push(job.action);
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: ['powershell'], compilers: ['powershell'], importLanguages: ['powershell'],
    } });
    expect(job.action).toBe('imports');
    expect(job.files.map((file: { name: string }) => file.name)).toEqual(['main.ps1', 'calc.ps1']);
    expect(job.sites).toEqual([{ from: source.lastIndexOf('$p'), to: source.length }]);
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'failed', truncated: false,
      samples: [{ site: 0, value: './calc.ps1', count: 2 }, { site: 0, value: './missing.ps1', count: 1 }] } });
  });
  await createProject(page, [['main.ps1', source], ['calc.ps1', '$n=1'], ['other.ps1', '$n=2']]);
  const { dialog, code } = controls(page);
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('d'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const panel = dialog.locator('.code-local').filter({ hasText: 'Local tools connected' });
  await panel.getByLabel('calc.ps1').check();
  expect(calls).toEqual(['probe']);
  const run = panel.getByRole('button', { name: 'Run and trace imports' });
  await run.click();
  const results = panel.getByRole('region', { name: 'Import requests in this run' });
  await expect(results).toContainText('The run failed');
  await results.getByRole('button', { name: /calc.ps1 × 2/ }).click();
  await expect(dialog.locator('.code-status')).toContainText('Line 2');
  await expect(results.getByRole('button', { name: 'calc.ps1', exact: true })).toBeVisible();
  await panel.getByLabel('calc.ps1').uncheck();
  await expect(results).toHaveCount(0);
  await panel.getByLabel('calc.ps1').check();
  await run.click();
  await expect(results).toContainText('./missing.ps1');
  await code.press('Control+End');
  await code.press('Enter');
  await expect(results).toHaveCount(0);
  expect(calls).toEqual(['probe', 'imports', 'imports']);
});

test('web project completes a class in HTML and navigates to the imported CSS and back', async ({ page }) => {
  await createProject(page, [
    ['main.html', '<link rel="stylesheet" href="style.css">\n<div class="block old"></div>'],
    ['style.css', '@import "base.css";'], ['base.css', '.project-title { color: red; }'],
    ['other.css', '.project-secret {}'],
  ]);
  const { code, dialog } = controls(page);
  await code.press('Control+End');
  for (let i = 0; i < 'old"></div>'.length; i++) await code.press('ArrowLeft');
  await page.keyboard.type('pr');
  const label = dialog.locator('.cm-completionLabel');
  await expect(label.filter({ hasText: /^project-title$/ })).toBeVisible({ timeout: 15000 });
  await expect(label.filter({ hasText: /^project-secret$/ })).toHaveCount(0);
  await label.filter({ hasText: /^project-title$/ }).click();
  await expect(code.locator('.cm-line').last()).toHaveText('<div class="block project-title"></div>');
  await code.press('F12');
  await dialog.getByRole('region', { name: 'Go to definition' }).getByRole('button', { name: /base.css/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('base.css');
  await code.press('Shift+F12');
  await dialog.getByRole('region', { name: 'Find references' }).getByRole('button', { name: /main.html/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('main.html');
  await expect(code).toContainText('block project-title');
});

test('web project completes selectors in CSS from linked HTML on demand', async ({ page }) => {
  await createProject(page, [
    ['main.css', '.art {}'], ['page.html', '<link rel="stylesheet" href="main.css"><p class="article-title"></p>'],
  ]);
  const { code, dialog } = controls(page);
  await code.press('Control+Home');
  for (let i = 0; i < 4; i++) await code.press('ArrowRight');
  await code.press('Control+Space');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^article-title$/ }).click({ timeout: 15000 });
  await expect(code).toHaveText('.article-title {}');
  await code.press('Control+z');
  await expect(code).toHaveText('.art {}');
});

test('web project inserts a linked CSS variable in an inline HTML style', async ({ page }) => {
  await createProject(page, [
    ['page.html', '<style>@import "vars.css";</style>\n<p style="color: var(--pa)">Title</p>'],
    ['vars.css', ':root { --paper-ink: #123; }'],
  ]);
  const { code, dialog } = controls(page);
  await code.press('Control+End');
  for (let i = 0; i < ')">Title</p>'.length; i++) await code.press('ArrowLeft');
  await code.press('Control+Space');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^--paper-ink$/ }).click({ timeout: 15000 });
  await expect(code.locator('.cm-line').last()).toHaveText('<p style="color: var(--paper-ink)">Title</p>');
});

test('LaTeX completes labels and opens their definition across project sources', async ({ page }) => {
  await createProject(page, [['main.tex', '\\input{part}\n\\ref{sec:in}'], ['part.tex', '\\section{Intro}\\label{sec:intro}']]);
  const { code, dialog } = controls(page);
  await code.press('Control+End');
  await code.press('ArrowLeft');
  await code.press('Control+Space');
  await dialog.locator('.cm-completionLabel').filter({ hasText: /^sec:intro$/ }).click({ timeout: 15000 });
  await expect(code.locator('.cm-line').last()).toHaveText('\\ref{sec:intro}');
  await code.press('F12');
  await dialog.getByRole('region', { name: 'Go to definition' }).getByRole('button', { name: /part.tex/ }).click();
  await expect(dialog.getByLabel('File name')).toHaveValue('part.tex');
});

test('LaTeX source syncs both project panes, converts once and reopens the linked manuscript from Code editor', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await createProject(page, [['main.tex', '\\input{part}\n'], ['part.tex', '\\section{Origins}\\label{one}\nBody.']]);
  const { dialog: code } = controls(page);
  const tex = page.getByRole('dialog', { name: 'LaTeX source' });
  await code.getByRole('button', { name: 'LaTeX source' }).click();
  await expect(tex.locator('aside h3')).toHaveText('Origins');
  const split = tex.getByRole('button', { name: 'Split editor', exact: true });
  await split.click();
  const part = tex.locator('.tex-draft .code-pane').last().locator('.cm-content');
  await part.press('Control+End');
  await page.keyboard.insertText(' See \\ref{one}.');
  await expect(tex.locator('.tex-cross-references summary')).toContainText('1 / 1');
  await tex.getByRole('button', { name: 'Close', exact: true }).click();
  await code.locator('.code-tabs').getByRole('button', { name: 'part.tex', exact: true }).click();
  await expect(code.locator('.cm-content')).toContainText('See \\ref{one}.');
  await code.getByRole('button', { name: 'LaTeX source' }).click();
  await expect(tex.locator('.tex-draft .cm-content')).toContainText('See \\ref{one}.');
  await tex.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(tex).toHaveCount(0);
  await expect(code).toHaveCount(0);
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  await expect(toolbar.locator('option')).toHaveCount(2);
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  await expect(tex.getByRole('button', { name: 'Links and bibliography' })).toBeVisible();
  await expect(tex.locator('.cm-content')).toContainText('Origins');
  await expect(tex.locator('.code-options')).toBeVisible();
  expect(errors).toEqual([]);
});

test('LaTeX source opens from a bibliography tab and syncs edits without applying the manuscript', async ({ page }) => {
  await createProject(page, [
    ['main.tex', '\\begin{document}\nSee \\cite{work}.\n\\bibliography{refs}\n\\end{document}'],
    ['refs.bib', '@book{work,author={Author},title={First title},year={2025}}'],
  ]);
  const { dialog: code } = controls(page);
  await code.getByRole('button', { name: 'Close', exact: true }).click();
  const toolbar = page.getByRole('group', { name: 'Project sources' });
  await toolbar.locator('select').selectOption({ label: '2 · refs.bib' });
  await toolbar.getByRole('button', { name: 'Edit source' }).click();
  await code.getByRole('button', { name: 'LaTeX source' }).click();
  const tex = page.getByRole('dialog', { name: 'LaTeX source' });
  const draft = tex.locator('.tex-draft .cm-content');
  await expect(draft).toContainText('First title');
  await draft.press('Control+a');
  await page.keyboard.insertText('@book{work,author={Author},title={New title},year={2025}}');
  await tex.locator('.tex-bibliography summary').click();
  await expect(tex.locator('.tex-bibliography')).toContainText('New title');
  await tex.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(code.locator('.cm-content')).toContainText('New title');
  await code.locator('.cm-content').press('Control+z');
  await expect(code.locator('.cm-content')).toContainText('First title');
});

test('isolated workspace executes only explicit commands and refreshes diagnostics with opt-in', async ({ page }) => {
  const jobs: { action: string; files?: { source: string }[]; command?: string }[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    jobs.push(job);
    if (job.action === 'probe') return route.fulfill({ headers, json: {
      imageId: localToolImage, version: 1, servers: ['cpp'], compilers: ['cpp'], workspaceTools: true,
    } });
    if (job.action === 'diagnose') return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done',
      reports: [{ index: 0, received: true, truncated: false, diagnostics: [] }] } });
    expect(job.action).toBe('terminal');
    return route.fulfill({ headers, json: { imageId: localToolImage, status: 'done', output: '42' } });
  });
  await page.getByRole('button', { name: 'Code editor', exact: true }).click();
  const { dialog, language, replace } = controls(page);
  await language.selectOption('cpp');
  await replace('int main(){}');
  await dialog.getByRole('button', { name: 'Set up local run' }).click();
  await dialog.getByLabel('Pairing key').fill('b'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const local = dialog.locator('.code-local');
  await local.getByText('Isolated workspace', { exact: true }).click();
  await local.getByLabel('Shell command').fill('echo 42');
  expect(jobs.map(job => job.action)).toEqual(['probe']);
  await local.getByRole('button', { name: 'Execute command' }).click();
  await expect(local).toContainText('42');
  expect(jobs[1]?.command).toBe('echo 42');
  await local.getByLabel('Refresh project diagnostics on edits').check();
  await expect(local).toContainText('Reported files: 1/1');
  await replace('int main(){return 0;}');
  await expect.poll(() => jobs.filter(job => job.action === 'diagnose').at(-1)?.files?.[0]?.source)
    .toBe('int main(){return 0;}');
  await local.getByLabel('Refresh project diagnostics on edits').uncheck();
  const count = jobs.length;
  await replace('int main(){return 1;}');
  await page.waitForTimeout(1400);
  expect(jobs.length).toBe(count);
});
