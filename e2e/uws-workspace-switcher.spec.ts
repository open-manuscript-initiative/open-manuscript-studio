import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('compact workspace selector changes proofing presentation without remounting the authoring editor', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await expect(editor).toBeVisible();
  await editor.evaluate(element => element.setAttribute('data-uws-editor-identity', 'same-editor'));
  const root = page.locator('.focus-workspace-switcher');
  const trigger = root.getByRole('button', { name: /^Workspace:/ });
  const primary = page.locator('.focus-primary-menu-button');
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'manuscript');
  const row = await primary.boundingBox();
  const box = await trigger.boundingBox();
  expect(row).not.toBeNull();
  expect(box).not.toBeNull();
  expect(Math.abs((row!.y + row!.height / 2) - (box!.y + box!.height / 2))).toBeLessThan(3);

  await trigger.focus();
  await trigger.press('Enter');
  const menu = root.getByRole('menu', { name: 'Workspace', exact: true });
  const manuscript = menu.getByRole('menuitemradio', { name: 'Manuscript editing', exact: true });
  const proofing = menu.getByRole('menuitemradio', { name: 'Proofreading', exact: true });
  const publication = menu.getByRole('menuitemradio', { name: 'Publication layout', exact: true });
  await expect(manuscript).toBeFocused();
  await expect(manuscript).toHaveAttribute('aria-checked', 'true');
  await manuscript.press('ArrowDown');
  await expect(proofing).toBeFocused();
  await proofing.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'proofreading');
  await expect(page.locator('#omi-proofing-panel')).toBeVisible();
  await expect(editor).toHaveAttribute('data-uws-editor-identity', 'same-editor');

  await trigger.press('ArrowUp');
  await root.getByRole('menuitem', { name: 'Print preview' }).press('ArrowUp');
  await expect(publication).toBeFocused();
  await expect(publication).toHaveAttribute('aria-disabled', 'true');
  await expect(publication).toHaveAccessibleDescription('Not available in this session');
  await publication.press('Enter');
  await expect(menu).toBeVisible();
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'proofreading');
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
  await publication.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Existing close and toggle routes stay synchronized with the selector.
  await page.locator('.focus-proofing-button').click();
  await expect(root).toHaveAttribute('data-workspace-switcher-mode', 'manuscript');
  await expect(page.locator('#omi-proofing-panel')).toHaveCount(0);
  await expect(editor).toHaveAttribute('data-uws-editor-identity', 'same-editor');

  await page.setViewportSize({ width: 800, height: 900 });
  await trigger.click();
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(800);
  await editor.click();
  await expect(menu).toHaveCount(0);
});

test('LaTeX manuscript edits preserve the document and support undo, reopen and stale rejection', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Original');
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  const cm = dialog.locator('.cm-content');
  const open = async () => {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(cm).toBeVisible();
  };
  await open();
  const source = await cm.innerText();
  expect(source).toContain('Original');
  await cm.press('Control+a');
  await page.keyboard.insertText(source.replace('Original', 'Updated \\textbf{bold}'));
  const apply = dialog.getByRole('button', { name: 'Apply to manuscript' });
  await apply.click();
  await expect(editor).toContainText('Updated bold');
  await expect(editor.locator('strong')).toContainText('bold');
  await open();
  await expect(cm).toContainText('Updated');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await editor.press('Control+z');
  await expect(editor).toContainText('Original');
  await open();
  await editor.evaluate(element => {
    const { editor } = element as HTMLElement & { editor: import('@tiptap/core').Editor };
    editor.commands.insertContent('Concurrent');
  });
  await expect(dialog.getByRole('alert')).toContainText('manuscript changed');
  await expect(apply).toBeDisabled();
});

test('LaTeX resizes from a full-window split view to a single pane without losing source edits', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher', authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.omi-continuous-tiptap-editor').first().click();
  await page.keyboard.insertText('Original');
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  const source = dialog.locator('.cm-content');
  const pane = dialog.locator('.cm-scroller');
  const preview = dialog.locator('aside');
  await expect(source).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 900 });
  await expect.poll(() => dialog.boundingBox()).toEqual({ x: 0, y: 0, width: 1920, height: 900 });
  await expect(preview).toBeVisible();
  await dialog.getByRole('button', { name: 'Source only' }).click();
  await expect(preview).toBeHidden();
  await expect.poll(() => pane.evaluate(el => el.clientWidth)).toBe(1920);
  const doc = await source.innerText();
  await source.press('Control+a');
  await page.keyboard.insertText(doc.replace('Original', 'New draft'));
  await page.setViewportSize({ width: 375, height: 610 });
  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(preview).toContainText('New draft');
  await expect(source).toBeHidden();
  await dialog.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(source).toBeFocused();
  await page.setViewportSize({ width: 980, height: 1660 });
  await expect(preview).toBeVisible();
  await expect(source).toContainText('New draft');
  await source.press('Control+z');
  await expect(preview).toContainText('Original');
});

test('LaTeX preview uses a paired processor only on request and clears an obsolete PDF', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.type('Print this');
  const actions: string[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    actions.push(job.action);
    const imageId = 'sha256:' + 'b'.repeat(64);
    if (job.action === 'probe') {
      expect(job).toEqual({ action: 'probe' });
      return route.fulfill({ headers, json: { version: 1, imageId, servers: [], compilers: [], latex: ['pdflatex'] } });
    }
    expect(job.engine).toBe('pdflatex');
    expect(job.files).toHaveLength(1);
    expect(job.files[0].source).toContain('Print this');
    const pdf = '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
      '2 0 obj << /Type /Pages /Count 1 /Kids [3 0 R] >> endobj\n' +
      '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 500] >> endobj\n';
    const rows = [1, 2, 3].map(n => String(pdf.indexOf(n + ' 0 obj')).padStart(10, '0') + ' 00000 n \n');
    const bytes = pdf + 'xref\n0 4\n0000000000 65535 f \n' + rows.join('') +
      'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
    await route.fulfill({ headers, json: { imageId, status: 'done', output: '', pdf: btoa(bytes), locations: [[0, 3, 1]] } });
  });
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  await dialog.getByRole('button', { name: 'PDF and local tools' }).click();
  await dialog.getByLabel('Pairing key').fill('b'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  const compile = dialog.getByRole('button', { name: 'Compile PDF' });
  await expect(compile).toBeEnabled();
  expect(actions).toEqual(['probe']);
  await compile.click();
  await expect(dialog.locator('canvas')).toHaveAttribute('width', '1200');
  await dialog.getByRole('button', { name: /Go to source/ }).click();
  await page.keyboard.insertText('Changed');
  await expect(dialog.locator('canvas')).toHaveCount(0);
  expect(actions).toEqual(['probe', 'latex']);
});

test('LaTeX body import previews new headings and equations before one explicit application', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.type('Keep this');
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  const source = '\\documentclass{article}\n\\begin{document}\n\\section{Result}\nNew text\n\n\\[x^2\\]\n\\end{document}';
  await dialog.locator('input[type=file]').setInputFiles({ name: 'test.tex', mimeType: 'text/plain', buffer: Buffer.from(source) });
  await expect(dialog.locator('aside h3').filter({ hasText: 'Result' })).toBeVisible();
  await expect(dialog.locator('aside math')).toHaveCount(1);
  await expect(editor).not.toContainText('New text');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(editor).toContainText('Keep this');
  await expect(editor).toContainText('New text');
  await expect(editor.locator('h1').filter({ hasText: 'Result' })).toHaveCount(1);
});

test('LaTeX archive restores externally edited source through a second explicit preview', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Archive this');
  await page.getByRole('textbox', { name: 'Document title', exact: true }).fill('Archive test');
  await editor.click();
  await page.getByRole('button', { name: /^Workspace:/ }).click();
  await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  const button = dialog.getByRole('button', { name: 'Save private .omi.tex' });
  page.once('dialog', confirm => confirm.accept());
  const download = page.waitForEvent('download', { timeout: 12000 });
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('PRIVATE-manuscript.omi.tex');
  const source = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
  expect(source).toContain('% OMI-PACKAGE');
  const payload = source.split('% OMI-PACKAGE\n')[1]!.split('% OMI-END')[0]!.replace(/[%\n]/g, '');
  expect(Buffer.from(payload, 'base64').toString('utf8')).toContain('Archive this');
  expect(source).toContain('Archive this');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'edited.omi.tex', mimeType: 'text/plain',
    buffer: Buffer.from(source.replace('Archive this', 'Edit this')) });
  await expect(dialog.locator('aside')).toContainText('Edit this');
  await expect(editor).toContainText('Archive this');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(editor).toContainText('Edit this');
});

test('LaTeX retains the exact external source and writes back only the edited manuscript block', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const source = '\uFEFF% title\r\n\\documentclass{book}\r\n\\newcommand{\\specialname}{Hi}\r\n\\begin{document}\r\n' +
    '\\section{Heading}\r\n% leave this here\r\nText here\r\n\r\n\\specialname{}\r\n\\end{document}\r\n';
  await dialog.locator('input[type=file]').setInputFiles({ name: 'file.tex', mimeType: 'text/plain', buffer: Buffer.from(source) });
  await expect(dialog.locator('aside h3')).toContainText('Heading');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  const paragraph = editor.locator('p').filter({ hasText: 'Text here' }).first();
  await paragraph.click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(paragraph).toContainText('Text here!');
  await open();
  for (const [label, expected] of [['Stored .tex', source], ['Updated .tex', source.replace('Text here', 'Text here!')]]) {
    const download = page.waitForEvent('download', { timeout: 10000 });
    page.once('dialog', confirm => confirm.accept());
    await dialog.getByRole('button', { name: label }).click();
    const file = await download;
    expect(await (await import('node:fs/promises')).readFile(await file.path(), 'utf8')).toBe(expected);
  }
});

test('LaTeX plain linked drafts stay separate from full archives and reject stale edits', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  await page.keyboard.type('Old text');
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  await dialog.getByRole('button', { name: 'Save private .omi.tex' }).click();
  await expect(dialog.getByRole('alert')).toContainText('document title');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Save file', exact: true }).click();
  const file = await download;
  const source = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
  expect(source).toContain('% OMI-LINK/1');
  expect(source).not.toContain('OMI-PACKAGE');
  const input = { name: 'edited.tex', mimeType: 'text/plain', buffer: Buffer.from(source.replace('Old text', 'New text')) };
  await dialog.locator('input[type=file]').setInputFiles(input);
  await expect(dialog.locator('aside')).toContainText('New text');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(editor).toContainText('New text');
  await open();
  await dialog.locator('input[type=file]').setInputFiles(input);
  await expect(dialog.getByRole('alert')).toContainText('no longer match');
  await expect(dialog.getByRole('button', { name: 'Apply to manuscript' })).toBeDisabled();
});

test('LaTeX projects macros to formatted text, nested lists and inline math and writes back the argument', async ({ page }) => {
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const source = String.raw`\documentclass{article}
\newcommand{\writer}[1]{\textbf{#1}}
\newcommand{\square}[1]{#1^2}
\newenvironment{memo}{\begin{quote}}{\end{quote}}
\begin{document}
By \writer{Anna}. Result $\square{x}$.

\begin{memo}
\begin{enumerate}
\item Main
\begin{itemize}
\item Child
\end{itemize}
\end{enumerate}
\end{memo}
\unknown{keep}
\end{document}`;
  await dialog.locator('input[type=file]').setInputFiles({ name: 'study.tex', mimeType: 'text/plain', buffer: Buffer.from(source) });
  const preview = dialog.locator('aside');
  await expect(preview.locator('summary').first()).toContainText('Definitions · 3');
  await expect(preview.locator('math')).toHaveCount(1);
  await expect(preview.locator('blockquote ol ul')).toContainText('Child');
  await preview.locator('summary').last().click();
  await expect(preview).toContainText('Line 16');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(editor.locator('[data-omi-inline-math]')).toHaveText('x^2');
  await expect(editor.locator('blockquote ol ul')).toContainText('Child');
  await expect(editor.locator('strong')).toHaveText('Anna');
  await editor.locator('strong').evaluate(el => {
    const selection = document.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.insertText('Judit');
  await expect(editor.locator('strong')).toHaveText('Judit');
  await open();
  const download = page.waitForEvent('download', { timeout: 10000 });
  page.once('dialog', confirm => confirm.accept());
  await dialog.getByRole('button', { name: 'Updated .tex' }).click();
  const file = await download;
  expect(await (await import('node:fs/promises')).readFile(await file.path(), 'utf8')).toBe(source.replace('Anna', 'Judit'));
});

test('LaTeX project imports local macros, switches roots and exports only the edited chapter in a full source ZIP', async ({ page }) => {
  const { createStoreZip, textZipEntry } = await import('../src/services/simpleZip');
  const { OdtZip } = await import('../src/services/odtZip');
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const input = dialog.locator('input[type=file]');
  const main = '\\documentclass{article}\n\\usepackage{authors}\n\\begin{document}\n\\input{parts/one}\n\\end{document}';
  const macros = '\\newcommand{\\writer}[1]{\\textbf{#1}}';
  const chapter = '% keep\r\nBy \\writer{Anna}.\r\n\\input{absent}\r\n';
  const files = [textZipEntry('main.tex', main), textZipEntry('authors.sty', macros), textZipEntry('parts/one.tex', chapter),
    textZipEntry('other.tex', 'Other manuscript'), textZipEntry('image.png', 'omitted')];
  await input.setInputFiles({ name: 'example.zip', mimeType: 'application/zip', buffer: Buffer.from(createStoreZip(files)) });
  const preview = dialog.locator('aside');
  await expect(preview.locator('p strong, p span').filter({ hasText: 'Anna' })).toHaveText('Anna');
  await expect(dialog).toContainText('Attachments · 1');
  await preview.getByRole('button', { name: 'parts/one.tex · Line 3' }).click();
  await expect(dialog.locator('pre.tex-code')).toContainText('\\writer{Anna}');
  await expect(dialog.locator('pre.tex-code mark')).toHaveText('\\input{absent}');
  await dialog.getByLabel('Main file').selectOption('other.tex');
  await expect(preview).toContainText('Other manuscript');
  await dialog.getByLabel('Main file').selectOption('main.tex');
  await expect(preview).toContainText('By Anna.');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(editor.locator('strong')).toHaveText('Anna');
  await editor.locator('strong').evaluate(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.keyboard.insertText('Judit');
  await expect(editor.locator('strong')).toHaveText('Judit');
  await open();
  for (const original of [true, false]) {
    const pending = page.waitForEvent('download', { timeout: 10000 });
    page.once('dialog', confirm => confirm.accept());
    await dialog.getByRole('button', { name: original ? 'Stored .zip' : 'Updated .zip' }).click();
    const download = await pending;
    const bytes = await (await import('node:fs/promises')).readFile(await download.path());
    const zip = new OdtZip(Uint8Array.from(bytes).buffer);
    expect(zip.names()).toEqual(['main.tex', 'authors.sty', 'parts/one.tex', 'other.tex', 'image.png']);
    expect(await zip.text('image.png')).toBe('omitted');
    expect(await zip.text('main.tex')).toBe(main);
    expect(await zip.text('authors.sty')).toBe(macros);
    expect(await zip.text('parts/one.tex')).toBe(original ? chapter : chapter.replace('Anna', 'Judit'));
  }
  await input.setInputFiles([{ name: 'article.tex', mimeType: 'text/plain', buffer: Buffer.from(main.replace('parts/one', 'one')) },
    { name: 'one.tex', mimeType: 'text/plain', buffer: Buffer.from(chapter) },
    { name: 'authors.sty', mimeType: 'text/plain', buffer: Buffer.from(macros) }]);
  await expect(preview).toContainText('By Anna.');
  await dialog.getByRole('button', { name: 'Cancel import' }).click();
  await expect(editor.locator('strong')).toHaveText('Judit');
});

test('LaTeX runtime import waits for consent, lists observations and round-trips the original pictures, fonts and data', async ({ page }) => {
  const { createStoreZip, textZipEntry } = await import('../src/services/simpleZip');
  const { OdtZip } = await import('../src/services/odtZip');
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const editor = page.locator('.omi-continuous-tiptap-editor').first();
  await editor.click();
  const calls: string[] = [];
  await page.route('http://127.0.0.1:39761/v1', async route => {
    const req = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST', 'access-control-allow-private-network': 'true' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const job = req.postDataJSON();
    calls.push(job.action);
    const imageId = 'sha256:' + 'b'.repeat(64);
    if (job.action === 'probe') {
      expect(job).toEqual({ action: 'probe' });
      return route.fulfill({ headers, json: { version: 1, imageId, servers: [], compilers: [], latex: ['xelatex', 'pdflatex'], latexMeasurements: true } });
    }
    expect(job.measure).toMatch(/^[a-f0-9]{32}$/);
    expect(job.files).toHaveLength(1);
    expect(job.files[0].source).toContain('\\special{pdf:code /OMI' + job.measure + 'S0 BMC EMC}\\result\\special');
    const { tagged, latexPdf } = await import('../tests/fixtures/latexPdf');
    expect(job.figures.map((f: { name: string }) => f.name)).toEqual(['figs/star.png', 'font.ttf']);
    return route.fulfill({ headers, json: { imageId, status: 'done', output: '', pdf: btoa(latexPdf(tagged(job.measure, 'Passed'))), locations: [] } });
  });
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const source = String.raw`\documentclass{article}
\usepackage{graphicx}
\edef\result{Preview}
\begin{document}
Status \textbf{\result}.

\begin{figure}
\includegraphics{figs/star.png}
\caption{History}
\end{figure}
\end{document}`;
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const files = [textZipEntry('main.tex', source), { name: 'figs/star.png', bytes }, { name: 'font.ttf', bytes: Uint8Array.of(0, 1, 0, 0, 1) },
    textZipEntry('other.dat', 'Private'), textZipEntry('other.tex', 'Unused')];
  await dialog.locator('input[type=file]').setInputFiles({ name: 'package.zip', mimeType: 'application/zip',
    buffer: Buffer.from(createStoreZip(files)) });
  await expect(dialog.locator('figure img')).toHaveAttribute('alt', 'star.png');
  // The importer can now evaluate \edef without a compiler. Keep its value
  // distinct from the PDF sample so a local preview cannot satisfy the wait.
  const preview = dialog.locator('aside');
  const observations = preview.locator('.tex-samples').filter({ hasText: 'Observed values' });
  await expect(preview).toContainText('Status Preview.');
  await expect(observations).toHaveCount(0);
  expect(calls).toEqual([]);
  await dialog.getByText('Runtime macros', { exact: true }).click();
  await expect(dialog.getByLabel('Macro names')).toHaveValue('result');
  await dialog.getByLabel('Pairing key').fill('b'.repeat(64));
  await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Engine' }).selectOption('xelatex');
  await dialog.getByLabel('figs/star.png').check();
  await dialog.getByLabel('font.ttf').check();
  const measure = dialog.getByRole('button', { name: 'Compile and measure' });
  page.once('dialog', d => d.dismiss());
  await measure.click();
  await expect(measure).toBeEnabled();
  await expect(observations).toHaveCount(0);
  expect(calls).toEqual(['probe']);
  page.once('dialog', d => d.accept());
  await measure.click();
  await expect(observations).toContainText('\\result → Passed');
  await expect(preview).toContainText('Status Passed.');
  expect(calls).toEqual(['probe', 'latex']);
  await dialog.getByRole('button', { name: 'Edit source' }).click();
  await dialog.locator('.tex-draft .cm-content').press('Control+Home');
  await page.keyboard.insertText('% Edited\n');
  await expect(preview).toContainText('Status Preview.');
  await expect(observations).toHaveCount(0);
  await expect(preview).not.toContainText('Status Passed.');
  await dialog.getByRole('button', { name: 'Undo file edit' }).click();
  await expect(dialog.getByRole('button', { name: 'Apply to manuscript' })).toBeEnabled();
  await expect(preview).toContainText('Status Preview.');
  await expect(observations).toHaveCount(0);
  await expect(preview).not.toContainText('Status Passed.');
  expect(calls).toEqual(['probe', 'latex']);
  await dialog.getByText('Runtime macros', { exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Engine' }).selectOption('xelatex');
  await dialog.getByLabel('figs/star.png').check();
  await dialog.getByLabel('font.ttf').check();
  page.once('dialog', d => d.accept());
  await measure.click();
  await expect(observations).toContainText('\\result → Passed');
  await expect(preview).toContainText('Status Passed.');
  expect(calls).toEqual(['probe', 'latex', 'latex']);
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(editor).toContainText('Status Passed.');
  const measured = editor.locator('p').filter({ hasText: 'Status Passed.' }).first();
  await expect(measured.locator('strong')).toHaveText('Passed');
  await measured.click();
  await page.keyboard.press('Home');
  await page.keyboard.type('Final ');
  await expect(measured).toHaveText('Final Status Passed.');
  await open();
  await dialog.getByRole('button', { name: 'Attachments', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Attachments' }).selectOption('font.ttf');
  page.once('dialog', d => d.accept());
  await dialog.getByLabel('Replace file').setInputFiles({ name: 'new.ttf', mimeType: 'font/ttf', buffer: Buffer.from([0, 1, 0, 0, 7]) });
  await expect(dialog.getByLabel('Replace file')).toHaveCount(0);
  for (const original of [true, false]) {
    const pending = page.waitForEvent('download', { timeout: 10000 });
    page.once('dialog', confirm => confirm.accept());
    await dialog.getByRole('button', { name: original ? 'Stored .zip' : 'Updated .zip' }).click();
    const download = await pending;
    const saved = await (await import('node:fs/promises')).readFile(await download.path());
    const zip = new OdtZip(Uint8Array.from(saved).buffer);
    expect(await zip.text('main.tex')).toBe(original ? source : source.replace('Status ', 'Final Status '));
    expect(await zip.text('other.dat')).toBe('Private');
    expect(Buffer.from(await zip.data('figs/star.png')).equals(bytes)).toBe(true);
    expect([...await zip.data('font.ttf')]).toEqual([0, 1, 0, 0, original ? 1 : 7]);
  }
});

test('LaTeX imports PDF pages as native pictures, switches a single reference and preserves the multipage file', async ({ page }) => {
  const { latexPdf } = await import('../tests/fixtures/latexPdf');
  const { createStoreZip, textZipEntry } = await import('../src/services/simpleZip');
  const { OdtZip } = await import('../src/services/odtZip');
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.omi-continuous-tiptap-editor').first().click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const source = String.raw`\documentclass{article}
\usepackage{graphicx}
\begin{document}
\begin{figure}
\includegraphics[page=2,width=.7\linewidth]{plots}
\caption{Second}\label{fig:two}
\end{figure}

\includegraphics{plots.pdf}
\end{document}`;
  const pdf = latexPdf('1 0 0 rg 10 5 80 40 re f', '0 0 1 rg 20 30 90 40 re f');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'figures.zip', mimeType: 'application/zip',
    buffer: Buffer.from(createStoreZip([textZipEntry('main.tex', source), textZipEntry('plots.pdf', pdf)])) });
  await expect(dialog.locator('figure img')).toHaveCount(2);
  await expect(dialog.locator('aside')).toContainText('PDF page 2/2 · SVG');
  await expect(dialog.locator('aside')).toContainText('PDF page 1/2 · SVG');
  expect(await dialog.locator('figure img').first().getAttribute('src')).not.toBe(await dialog.locator('figure img').last().getAttribute('src'));
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(dialog).toBeHidden();
  await open();
  await dialog.getByRole('button', { name: 'Attachments', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Attachments' }).selectOption('plots.pdf');
  const pages = dialog.getByRole('spinbutton', { name: /PDF page/ });
  await expect(pages).toHaveCount(2);
  await expect(pages.first()).toHaveValue('2');
  await pages.first().fill('1');
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name: 'Use page' }).first().click();
  await expect(pages).toHaveCount(0);
  const portable = page.waitForEvent('download', { timeout: 10000 });
  page.once('dialog', d => d.accept());
  await dialog.getByRole('button', { name: 'Manuscript and pictures' }).click();
  const saved = await (await import('node:fs/promises')).readFile(await (await portable).path());
  const visible = new OdtZip(Uint8Array.from(saved).buffer);
  const tex = await visible.text('main.tex');
  const pictures = [...tex.matchAll(/\{(figures\/omi-\d+\.pdf)\}/g)].map(m => m[1]!);
  expect(pictures).toHaveLength(2);
  for (const name of pictures) {
    const data = Buffer.from(await visible.data(name)).toString('latin1');
    expect(data).toContain('/Count 1');
    expect(data).toContain('1 0 0 rg');
    expect(data).not.toContain('0 0 1 rg');
  }
  for (const original of [false, true]) {
    const pending = page.waitForEvent('download', { timeout: 10000 });
    page.once('dialog', confirm => confirm.accept());
    await dialog.getByRole('button', { name: original ? 'Stored .zip' : 'Updated .zip' }).click();
    const saved = await (await import('node:fs/promises')).readFile(await (await pending).path());
    const zip = new OdtZip(Uint8Array.from(saved).buffer);
    expect(await zip.text('main.tex')).toBe(original ? source : source.replace('page=2', 'page=1'));
    expect(await zip.text('plots.pdf')).toBe(pdf);
  }
});

test('LaTeX requires consent before exporting complex SVG as a PDF with transparency', async ({ page }) => {
  const { createStoreZip, textZipEntry } = await import('../src/services/simpleZip');
  const { OdtZip } = await import('../src/services/odtZip');
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.omi-continuous-tiptap-editor').first().click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><g opacity=".6"><circle cx="26" cy="20" r="15" fill="red"/><circle cx="34" cy="20" r="15" fill="blue"/></g></svg>';
  const entries = [textZipEntry('main.tex', '\\begin{document}\n\\includesvg{plot}\n\\end{document}'), textZipEntry('plot.svg', svg)];
  await dialog.locator('input[type=file]').setInputFiles({ name: 'figures.zip', mimeType: 'application/zip',
    buffer: Buffer.from(createStoreZip(entries)) });
  await expect(dialog.locator('figure img')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(dialog).toBeHidden();
  await open();
  let confirm = false;
  const prompts: string[] = [];
  page.on('dialog', async d => {
    prompts.push(d.message());
    if (confirm || !d.message().includes('300 dpi')) await d.accept();
    else await d.dismiss();
  });
  const button = dialog.getByRole('button', { name: 'Manuscript and pictures' });
  await button.click();
  await expect.poll(() => prompts.length).toBe(2);
  expect(prompts[1]).toContain('300 dpi');
  confirm = true;
  const pending = page.waitForEvent('download', { timeout: 10000 });
  await button.click();
  const saved = await (await import('node:fs/promises')).readFile(await (await pending).path());
  const zip = new OdtZip(Uint8Array.from(saved).buffer);
  const name = /\{(figures\/omi-\d+\.pdf)\}/.exec(await zip.text('main.tex'))![1]!;
  const bytes = await zip.data(name);
  expect(Buffer.from(bytes).toString('latin1')).toContain('/SMask 6 0 R');
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: Uint8Array.from(bytes) });
  try {
    const doc = await task.promise;
    const sheet = await doc.getPage(1);
    expect(sheet.view).toEqual([0, 0, 45, 30]);
    expect((await sheet.getOperatorList()).fnArray).toContain(OPS.paintImageXObject);
  } finally { await task.destroy(); }
});

test('LaTeX keeps clipped translucent paths and dashes vector in the visible manuscript PDF', async ({ page }) => {
  const { pdfArtwork } = await import('../tests/fixtures/pdfArtwork');
  const { OdtZip } = await import('../src/services/odtZip');
  await installMockStudioApi(page, { workflowRole: 'researcher' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('.omi-continuous-tiptap-editor').first().click();
  const dialog = page.getByRole('dialog', { name: 'LaTeX source' });
  async function open() {
    await page.getByRole('button', { name: /^Workspace:/ }).click();
    await page.getByRole('menuitem', { name: 'LaTeX source' }).click();
    await expect(dialog).toBeVisible();
  }
  await open();
  const source = '\\begin{document}\n\\includegraphics[page=1]{drawing.pdf}\n\\end{document}';
  await dialog.locator('input[type=file]').setInputFiles([
    { name: 'main.tex', mimeType: 'text/plain', buffer: Buffer.from(source) },
    { name: 'drawing.pdf', mimeType: 'application/pdf', buffer: pdfArtwork() },
  ]);
  await expect(dialog.locator('aside')).toContainText('PDF page 1/6 · SVG');
  await dialog.getByRole('button', { name: 'Apply to manuscript' }).click();
  await expect(dialog).toBeHidden();
  await open();
  const prompts: string[] = [];
  page.on('dialog', async d => { prompts.push(d.message()); await d.accept(); });
  const pending = page.waitForEvent('download', { timeout: 10000 });
  await dialog.getByRole('button', { name: 'Manuscript and pictures' }).click();
  const bytes = await (await import('node:fs/promises')).readFile(await (await pending).path());
  expect(prompts).toHaveLength(1);
  const zip = new OdtZip(Uint8Array.from(bytes).buffer);
  const name = /\{(figures\/omi-\d+\.pdf)\}/.exec(await zip.text('main.tex'))![1]!;
  const sheet = Buffer.from(await zip.data(name)).toString('latin1');
  expect(sheet).toContain('/Count 1');
  expect(sheet).toContain('/ca 0.6 /CA 0.8');
  expect(sheet).toContain('W* n');
  expect(sheet).toContain('[6 2] 1 d');
  expect(sheet).not.toMatch(/\/Subtype \/Image|example\.invalid|secret/);
});
