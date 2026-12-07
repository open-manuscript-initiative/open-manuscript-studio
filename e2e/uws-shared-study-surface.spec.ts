import type { Editor } from '@tiptap/core';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

for (const entry of ['switcher', 'menu'] as const) {
  test(`${entry} print and HTML retain the study editor and its native history`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await installMockStudioApi(page); await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, title: 'Shared study', sections: [{ id: 'shared-section', title: '', blocks: [
        { id: 'shared-a', type: 'paragraph', content: 'Alpha' }, { id: 'shared-b', type: 'paragraph', content: 'Beta' },
      ] }] });
    });
    const initial = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor');
    await expect(initial).toBeVisible();
    await initial.evaluate(element => element.setAttribute('data-shared-owner', 'original'));
    const editor = page.locator('[data-shared-owner="original"]');
    const saved = await editor.evaluateHandle(element => {
      const editor = (element as HTMLElement & { editor: Editor }).editor;
      return { editor, view: editor.view, element, doc: editor.state.doc };
    });
    const switcher = page.locator('.focus-workspace-switcher');
    const open = async () => {
      if (entry === 'menu') {
        await page.locator('.focus-primary-menu-button').click();
        await page.getByRole('dialog', { name: 'Manuscript menu' }).getByRole('button', { name: 'Publication editor', exact: true }).click();
      } else {
        await switcher.getByRole('button', { name: /^Workspace:/ }).click();
        const option = switcher.locator('[data-workspace-option="publication"]');
        await expect(option).not.toHaveAttribute('aria-disabled', 'true');
        await option.click();
      }
      await expect(page.locator('.publication-document-canvas [data-shared-owner="original"]')).toBeVisible();
      await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(1);
      expect(await editor.evaluate(element => Boolean(element.closest('[hidden], [inert]')))).toBe(false);
    };
    const close = async () => {
      if (entry === 'menu') {
        const drawer = page.getByRole('dialog', { name: 'Manuscript menu' });
        await drawer.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
        await drawer.locator('[data-home-navigation]').click();
      } else {
        await switcher.getByRole('button', { name: /^Workspace:/ }).click();
        await switcher.locator('[data-workspace-option="manuscript"]').click();
      }
      await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
      await expect(page.locator('.omi-authoring-workspace [data-shared-owner="original"]')).toBeVisible();
    };
    await open();
    expect(await saved.evaluate(s => s.editor.view === s.view && s.editor.state.doc === s.doc && s.editor.view.dom === s.element)).toBe(true);
    await close();
    await editor.locator('> p[data-block-id="shared-a"]').click();
    await page.keyboard.press('End'); await page.keyboard.type(' AUTHOR');
    await open();
    await editor.locator('> p[data-block-id="shared-b"]').click();
    await page.keyboard.press('End'); await page.keyboard.type(' PRINT');
    await close();
    await editor.click();
    const undo = page.locator('.focus-history-controls:visible').getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true });
    const redo = page.locator('.focus-history-controls:visible').getByRole('button', { name: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', exact: true });
    await undo.click();
    await expect(editor.locator('[data-block-id="shared-b"]')).toHaveText('Beta');
    await expect(editor.locator('[data-block-id="shared-a"]')).toHaveText('Alpha AUTHOR');
    await undo.click();
    await expect(editor.locator('[data-block-id="shared-a"]')).toHaveText('Alpha');
    await redo.click(); await redo.click();
    await expect(editor).toContainText('Beta PRINT');
    await open();
    const menu = page.locator('.publication-command-menu');
    await menu.getByRole('button', { name: entry === 'menu' ? 'Publication commands: Edit' : 'Workspace commands: Edit', exact: true }).click();
    await menu.locator('[data-editor-history-command="undo"]').click();
    await expect(editor.locator('[data-block-id="shared-b"]')).toHaveText('Beta');
    await close();
    await editor.click(); await redo.click();
    await expect(editor).toContainText('Beta PRINT');
    expect(await saved.evaluate(s => !s.editor.isDestroyed && s.editor.view === s.view && s.editor.view.dom === s.element)).toBe(true);
    await open();
    const canvas = page.locator('.publication-document-canvas');
    await canvas.getByRole('button', { name: 'HTML5 visual editor', exact: true }).click();
    await expect(canvas.locator('.publication-html-section-editor [data-shared-owner="original"]')).toBeVisible();
    expect(await saved.evaluate(s => s.editor.isEditable && s.editor.view === s.view)).toBe(true);
    const htmlParagraph = canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="shared-b"]');
    await htmlParagraph.click(); await page.keyboard.press('End'); await page.keyboard.type(' HTML');
    await canvas.getByRole('button', { name: 'Print layout', exact: true }).click();
    await expect(canvas.locator('[data-shared-owner="original"]')).toBeVisible();
    await expect(editor.locator('[data-block-id="shared-b"]')).toHaveText('Beta PRINT HTML');
    await close();
    await editor.locator('[data-block-id="shared-b"]').click();
    await undo.click();
    await expect(editor.locator('[data-block-id="shared-b"]')).toHaveText('Beta PRINT');
    await redo.click();
    await expect(editor.locator('[data-block-id="shared-b"]')).toHaveText('Beta PRINT HTML');
    expect(await saved.evaluate(s => s.editor.view === s.view)).toBe(true);
    await open();
    await editor.click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Backspace');
    await page.keyboard.type('Replaced study body');
    await expect(editor).toContainText('Replaced study body');
    await close();
    expect(await saved.evaluate(s => !s.editor.isDestroyed && s.editor.view === s.view)).toBe(true);
    expect(errors).toEqual([]);
    await saved.dispose();
  });
}

test('shared study projection retains table node views, note identity and print-only row pagination', async ({ page }) => {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createTableBlock } = await import('/src/model/visualBlocks.ts');
    const { createNoteAnnotation } = await import('/src/model/notes.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, title: 'Shared table and note', sections: [{ id: 'shared-table-section', title: '', blocks: [
      { id: 'shared-note-block', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
        { type: 'text', text: 'Before table' }, { type: 'omiNote', attrs: { noteId: 'shared-note', anchorId: 'shared-anchor', label: '1', noteType: 'footnote' } },
      ] }] }) },
      createTableBlock([['Name', 'Text'], ...Array.from({ length: 30 }, (_, i) => [`Row ${i}`, 'Long cell text. '.repeat(5)])], {}, 'shared-table'),
    ] }], annotations: [createNoteAnnotation({ id: 'shared-note', anchorId: 'shared-anchor', targetBlockId: 'shared-note-block', body: 'Shared footnote body' })] });
  });
  const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor');
  await expect(author).toBeVisible();
  await author.evaluate(element => element.setAttribute('data-rich-shared-owner', 'original'));
  const table = page.locator('.omi-table-editor');
  await table.evaluate(element => element.setAttribute('data-rich-shared-table', 'original'));
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const option = switcher.locator('[data-workspace-option="publication"]');
  await expect(option).not.toHaveAttribute('aria-disabled', 'true'); await option.click();
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-rich-shared-owner="original"]')).toBeVisible();
  await expect(canvas.locator('[data-rich-shared-table="original"]')).toBeVisible();
  await expect(canvas.locator('.omi-table-page-break')).not.toHaveCount(0);
  await expect(canvas.locator('[data-note-id="shared-note"]').first()).toHaveCount(1);
  await expect(canvas.locator('.publication-page-footnotes:not(.publication-page-footnotes--measure)').filter({ hasText: 'Shared footnote body' }).first()).toBeVisible();
  const cell = canvas.getByRole('textbox', { name: 'Cell 2, 2', exact: true });
  await cell.fill('Edited shared table cell');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  await switcher.locator('[data-workspace-option="manuscript"]').click();
  await expect(page.locator('.omi-authoring-workspace [data-rich-shared-table="original"]')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Cell 2, 2', exact: true })).toHaveValue('Edited shared table cell');
  await expect(page.locator('.omi-table-page-break')).toHaveCount(0);
  await expect(page.locator('.omi-authoring-workspace [data-note-id="shared-note"]')).toHaveCount(1);
});

test('shared publication next-style policy applies on Enter without replacing the editor', async ({ page }) => {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor');
  await author.fill('Styled shared paragraph');
  await author.evaluate(element => element.setAttribute('data-style-shared-owner', 'original'));
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const option = switcher.locator('[data-workspace-option="publication"]');
  await expect(option).not.toHaveAttribute('aria-disabled', 'true'); await option.click();
  const editor = page.locator('.publication-document-canvas [data-style-shared-owner="original"]');
  await expect(editor).toBeVisible(); await editor.locator('> p').first().click();
  const dtp = page.locator('.publication-style-editor');
  const toggle = dtp.getByRole('button', { name: 'Paragraph styles', exact: true });
  await toggle.click();
  const panel = dtp.locator('#publication-style-ribbon-panel-paragraphStyles');
  const assignment = panel.locator('.publication-paragraph-style-assignment select');
  const defaultStyle = await assignment.inputValue();
  await panel.getByRole('button', { name: 'New paragraph style', exact: true }).click();
  const settings = panel.locator('.indesign-paragraph-style-settings');
  await settings.locator('nav').getByRole('button', { name: 'General', exact: true }).click();
  await settings.getByRole('textbox', { name: 'Style name', exact: true }).fill('Shared next style');
  await assignment.selectOption({ label: 'Shared next style' });
  await toggle.click();
  await editor.locator('> p').first().click();
  await page.keyboard.press('End'); await page.keyboard.press('Enter');
  await page.keyboard.type('Next paragraph');
  await expect(editor.locator('> p').last()).toHaveAttribute('data-paragraph-style-id', defaultStyle);
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  await switcher.locator('[data-workspace-option="manuscript"]').click();
  await expect(page.locator('.omi-authoring-workspace [data-style-shared-owner="original"]')).toContainText('Next paragraph');
});

test('document and role changes release a shared projection without retaining a stale editable surface', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor');
  await author.fill('First shared document');
  const saved = await author.evaluateHandle(element => (element as HTMLElement & { editor: Editor }).editor);
  const switcher = page.locator('.focus-workspace-switcher');
  const open = async () => {
    await switcher.getByRole('button', { name: /^Workspace:/ }).click();
    const option = switcher.locator('[data-workspace-option="publication"]');
    await expect(option).not.toHaveAttribute('aria-disabled', 'true'); await option.click();
    await expect(page.locator('[data-shared-study-projection="true"]')).toBeVisible();
  };
  await open();
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title: 'Second shared document' });
  });
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
  await expect.poll(() => saved.evaluate(editor => editor.isDestroyed)).toBe(true);
  await expect(author).not.toContainText('First shared document');
  await open();
  await page.evaluate(async () => {
    const { useAuthStore, getCurrentUser } = await import('/src/store/authStore.ts');
    const user = getCurrentUser(useAuthStore.getState())!;
    useAuthStore.setState({ users: [{ ...user, preferences: { ...user.preferences, workflowRole: 'researcher' } }] });
  });
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
  await expect(author).toBeVisible();
  await expect(author).toHaveAttribute('contenteditable', 'true');
  expect(errors).toEqual([]); await saved.dispose();
});

test('a 320-paragraph shared study uses one editor and terminates its pagination worker on return', async ({ page }) => {
  await page.addInitScript(() => {
    const counts = { created: 0, active: 0 };
    Object.assign(window, { sharedPaginationWorkers: counts });
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
      private tracked: boolean;
      private closed = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.tracked = String(url).includes('publicationPagination');
        if (this.tracked) { counts.created++; counts.active++; }
      }
      terminate() {
        if (this.tracked && !this.closed) { counts.active--; this.closed = true; }
        super.terminate();
      }
    };
  });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, title: 'Large shared study', sections: [{ id: 'large-shared-section', title: '', blocks:
      Array.from({ length: 320 }, (_, i) => ({ id: `large-shared-${i}`, type: 'paragraph', content: `Paragraph ${i}. ` + 'Scholarly text. '.repeat(7) })),
    }] });
  });
  const author = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor');
  await expect(author).toBeVisible();
  await author.evaluate(element => element.setAttribute('data-large-shared-owner', 'original'));
  const switcher = page.locator('.focus-workspace-switcher');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const option = switcher.locator('[data-workspace-option="publication"]');
  await expect(option).not.toHaveAttribute('aria-disabled', 'true'); await option.click();
  const counts = () => page.evaluate(() => (window as unknown as { sharedPaginationWorkers: { created: number; active: number } }).sharedPaginationWorkers);
  await expect(page.locator('.publication-document-canvas [data-large-shared-owner="original"]')).toBeVisible();
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(1);
  await expect.poll(async () => (await counts()).created).toBeGreaterThan(0);
  await expect.poll(async () => (await counts()).active).toBe(1);
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  await switcher.locator('[data-workspace-option="manuscript"]').click();
  await expect(page.locator('.omi-authoring-workspace [data-large-shared-owner="original"]')).toBeVisible();
  await expect.poll(async () => (await counts()).active).toBe(0);
});
