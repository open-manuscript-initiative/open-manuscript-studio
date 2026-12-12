import type { Editor } from '@tiptap/core';
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { holdDeferredStudyObservers } from './support/progressiveStudyObservers';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

async function prepare(page: Page, mixedColumns = false) {
  await holdDeferredStudyObservers(page);
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async mixed => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, title: 'Resident progressive volume', documentStructure: createDocumentStructureProfile('volume'), sections:
      Array.from({ length: 8 }, (_, unit) => ({ id: `progressive-${unit}`, title: `Study ${unit}`, ...(mixed ? { layout:{columns: unit === 6 ? 2 : unit === 7 ? 3 : 1} } : {}), blocks:
        Array.from({ length: 40 }, (_, block) => ({ id: `progressive-body-${unit}-${block}`, type: 'paragraph', content: `Study ${unit}, paragraph ${block}. ` + 'Scholarly content. '.repeat(3) })),
      })),
    });
  }, mixedColumns);
  await expect(page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor')).toHaveCount(1);
  await expect(page.locator('[data-progressive-study-placeholder]')).toHaveCount(7);
}
const source = (page: Page, unit: number) => page.locator(`.omi-study-editor[data-study-id="progressive-${unit}"] .omi-continuous-tiptap-editor`);
async function visit(page: Page, unit: number) {
  await page.evaluate(async unit => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().selectSection(`progressive-${unit}`), unit);
  await expect(source(page, unit)).toHaveCount(1);
}
async function open(page: Page) {
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const option = switcher.locator('[data-workspace-option="publication"]');
  await expect(option).not.toHaveAttribute('aria-disabled', 'true'); await option.click();
  await expect(page.locator('.publication-document-canvas')).toBeVisible();
}
async function close(page: Page) {
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  await switcher.locator('[data-workspace-option="manuscript"]').click();
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
}

test('eight visited studies reuse all original views and histories without a second complete volume editor', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const workers = new Set<object>(); let created = 0;
  page.on('worker', worker => {
    if (!worker.url().includes('publicationPagination')) return;
    created++; workers.add(worker); worker.on('close', () => workers.delete(worker));
  });
  await prepare(page);
  await source(page, 0).locator('> p').first().click();
  await page.keyboard.press('End'); await page.keyboard.type(' AUTHOR');
  for (let unit = 1; unit < 8; unit++) await visit(page, unit);
  await expect(page.locator('[data-progressive-study-placeholder]')).toHaveCount(0);
  const saved = [];
  for (let unit = 0; unit < 8; unit++) {
    await source(page, unit).evaluate((element, index) => element.setAttribute('data-resident-owner', String(index)), unit);
    saved.push(await source(page, unit).evaluateHandle(element => {
      const editor = (element as HTMLElement & { editor: Editor }).editor;
      return { editor, view: editor.view, element, doc: editor.state.doc };
    }));
  }
  const sections = () => page.evaluate(async () => JSON.stringify((await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript.sections));
  const before = await sections();
  await open(page);
  await expect(page.locator('.publication-document-canvas [data-shared-study-projection]')).toHaveCount(8);
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(8);
  await expect(page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor')).toHaveCount(0);
  await expect.poll(() => created).toBeGreaterThan(0);
  await expect.poll(() => workers.size).toBe(1);
  expect(await sections()).toBe(before);
  for (const owner of saved) expect(await owner.evaluate(s => s.editor.view === s.view && s.editor.state.doc === s.doc && s.editor.view.dom === s.element)).toBe(true);
  const last = page.locator('[data-resident-owner="7"]');
  await last.locator('> p').first().click(); await page.keyboard.press('End'); await page.keyboard.type(' PRINT');
  await close(page);
  await expect.poll(() => workers.size).toBe(0);
  const controls = page.locator('.focus-history-controls:visible');
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(last.locator('> p').first()).not.toContainText('PRINT');
  const first = page.locator('[data-resident-owner="0"]');
  await expect(first.locator('> p').first()).toContainText('AUTHOR');
  await first.locator('> p').first().click();
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(first.locator('> p').first()).not.toContainText('AUTHOR');
  await open(page);
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title: 'New independent scope' });
  });
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(1);
  await expect.poll(() => workers.size).toBe(0);
  for (const owner of saved) {
    await expect.poll(() => owner.evaluate(s => s.editor.isDestroyed)).toBe(true);
    await owner.dispose();
  }
  expect(errors).toEqual([]);
});

test('an incomplete open volume cannot adopt late owners until return and a fresh print entry', async ({ page }) => {
  await prepare(page);
  await source(page, 0).locator('> p').first().click();
  await page.keyboard.press('End'); await page.keyboard.type(' AUTHOR');
  const first = await source(page, 0).evaluateHandle(element => (element as HTMLElement & { editor: Editor }).editor);
  const original = await first.evaluate(editor => JSON.stringify(editor.getJSON()));
  await open(page);
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(0);
  await expect(page.locator('[data-progressive-study-placeholder]')).toHaveCount(7);
  const paragraph = canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="progressive-body-7-0"]');
  await paragraph.click(); await page.keyboard.press('End'); await page.keyboard.type(' COMPATIBILITY');
  for (let unit = 1; unit < 8; unit++) await visit(page, unit);
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(0);
  await expect(canvas.locator('.omi-continuous-tiptap-editor')).toHaveCount(1);
  expect(await first.evaluate(editor => JSON.stringify(editor.getJSON()))).toBe(original);
  expect(await first.evaluate(editor => editor.isEditable)).toBe(false);
  await close(page);
  await expect(source(page, 7).locator('> p').first()).toContainText('COMPATIBILITY');
  await open(page);
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(8);
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(8);
  const liveFirst = canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="progressive-body-0-0"]');
  await liveFirst.click();
  const menu = page.locator('.publication-command-menu');
  await menu.getByRole('button', { name: 'Workspace commands: Edit', exact: true }).click();
  await menu.locator('[data-editor-history-command="undo"]').click();
  await expect(liveFirst).not.toContainText('AUTHOR');
  await expect(canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="progressive-body-7-0"]')).toContainText('COMPATIBILITY');
  await close(page); await first.dispose();
});

test('whole-volume selection and history follow unvisited studies through print, HTML and manuscript', async ({ page }) => {
  await prepare(page);
  const individual = page.locator('[data-individual-history-test]');
  await source(page, 0).evaluate(el => el.setAttribute('data-individual-history-test', 'first'));
  await individual.locator('> p').first().click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' individual');
  const mode = page.getByRole('button', { name: 'Edit across contributions' });
  await mode.click();
  const whole = page.locator('[data-whole-volume-editor] .omi-continuous-tiptap-editor');
  await expect(whole).toBeVisible();
  await whole.evaluate(node => node.setAttribute('data-volume-history-test', 'original'));
  const live = page.locator('[data-volume-history-test]');
  await expect(individual).toHaveAttribute('contenteditable', 'false');
  await expect(page.locator('[data-progressive-study-placeholder]')).toHaveCount(7);
  const first = live.locator('> p[data-block-id="progressive-body-6-39"]');
  const last = live.locator('> p[data-block-id="progressive-body-7-0"]');
  const selected = () => live.evaluate(el => {
    const selection = (el as HTMLElement & {editor: Editor}).editor.state.selection;
    return [selection.anchor, selection.head];
  });
  // The key event moves the DOM selection before ProseMirror processes
  // selectionchange. Wait for both endpoints before sending the next key.
  const waitForSelection = async () => {
    const native = await live.evaluate(el => {
      const { view } = (el as HTMLElement & {editor: Editor}).editor;
      const range = el.ownerDocument.getSelection();
      if (!range?.anchorNode || !range.focusNode) throw new Error('Missing native volume selection');
      return [view.posAtDOM(range.anchorNode, range.anchorOffset), view.posAtDOM(range.focusNode, range.focusOffset)];
    });
    await expect.poll(selected).toEqual(native);
    return native;
  };
  await first.click();
  await page.keyboard.press('Home');
  await waitForSelection();
  // Extend the browser's native selection across the next study heading.
  for (let step = 0; step < 4; step++) {
    await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
    await waitForSelection();
    const reached = await live.evaluate(el => {
      const selection = (el as HTMLElement & {editor: Editor}).editor.state.selection;
      return selection.$head.parent.attrs.omiBlockId === 'progressive-body-7-0';
    });
    if (reached) break;
  }
  await page.keyboard.press('Shift+End');
  const endpoints = await waitForSelection();
  expect(endpoints[0]).not.toBe(endpoints[1]);
  await page.keyboard.press('ControlOrMeta+b');
  await expect(first.locator('strong')).toBeVisible();
  await expect(last.locator('strong')).toBeVisible();
  await open(page);
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-volume-history-test]')).toHaveCount(1);
  await canvas.getByRole('button', {name:'HTML5 visual editor', exact:true}).click();
  await expect(canvas.locator('[data-continuous-html-sections] [data-volume-history-test]')).toHaveCount(1);
  expect(await selected()).toEqual(endpoints);
  await close(page);
  await expect(whole).toBeVisible();
  expect(await selected()).toEqual(endpoints);
  const controls = page.locator('.focus-history-controls:visible');
  await controls.getByRole('button', {name:'Undo (Ctrl+Z)', exact:true}).click();
  await expect(first.locator('strong')).toHaveCount(0);
  await expect(last.locator('strong')).toHaveCount(0);
  await controls.getByRole('button', {name:/^Redo /}).click();
  await expect(first.locator('strong')).toBeVisible();
  await expect(last.locator('strong')).toBeVisible();
  await mode.click();
  await expect(individual).toHaveAttribute('contenteditable','true');
  await expect(individual.locator('> p').first()).toContainText('individual');
  await individual.locator('> p').first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(individual.locator('> p').first()).not.toContainText('individual');
});

test('mixed-column HTML uses the original editor for two- and three-column sections', async ({page}) => {
  await prepare(page, true);
  await page.getByRole('button', {name:'Edit across contributions'}).click();
  const live = page.locator('[data-mixed-original]');
  await page.locator('[data-whole-volume-editor] .omi-continuous-tiptap-editor').evaluate(el => el.setAttribute('data-mixed-original','true'));
  await open(page);
  const canvas = page.locator('.publication-document-canvas');
  await canvas.getByRole('button',{name:'HTML5 visual editor',exact:true}).click();
  const chooser = canvas.getByRole('combobox',{name:'HTML section',exact:true});
  await chooser.selectOption('progressive-6');
  await expect(live).toHaveCSS('column-count','2');
  const first = live.locator('[data-block-id="progressive-body-6-0"]');
  const last = live.locator('[data-block-id="progressive-body-7-0"]');
  await expect(first).toBeVisible();
  await expect(last).toBeHidden();
  await first.click(); await page.keyboard.press('End'); await page.keyboard.insertText(' MIXED');
  await chooser.selectOption('progressive-7');
  await expect(live).toHaveCSS('column-count','3');
  await expect(last).toBeVisible();
  await expect(first).toBeHidden();
  await chooser.selectOption('');
  await expect(first).toBeVisible();
  await expect(last).toBeVisible();
  await close(page);
  await expect(live).toBeVisible();
  await expect(first).toContainText(' MIXED');
  await first.click(); await page.keyboard.press('ControlOrMeta+z');
  await expect(first).not.toContainText(' MIXED');
});
