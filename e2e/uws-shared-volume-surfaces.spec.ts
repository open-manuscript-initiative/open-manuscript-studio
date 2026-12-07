import type { Editor } from '@tiptap/core';
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { holdDeferredStudyObservers } from './support/progressiveStudyObservers';

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

async function prepare(page: Page, count = 2, layout = false, facing = false) {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await page.evaluate(async ({ count, layout, facing }) => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
    const { createNoteAnnotation } = await import('/src/model/notes.ts');
    const { createTableBlock } = await import('/src/model/visualBlocks.ts');
    const { clonePublicationStyleTemplate, PUBLICATION_STYLE_STORAGE_KEY } = await import('/src/services/publicationStyleExport.ts');
    const style = clonePublicationStyleTemplate(); style.page.facingPages = facing;
    localStorage.setItem(PUBLICATION_STYLE_STORAGE_KEY, JSON.stringify(style));
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, title: 'Independent volume contributions', documentStructure: createDocumentStructureProfile('volume'),
      sections: Array.from({ length: count }, (_, i) => ({ id: `volume-${i}`, title: `Study ${i}`, blocks: [
        { id: `volume-body-${i}`, type: 'paragraph', content: layout ? JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
          { type: 'text', text: `Paragraph ${i}` }, { type: 'omiNote', attrs: { noteId: `volume-note-${i}`, anchorId: `volume-anchor-${i}`, label: '1', noteType: 'footnote' } },
        ] }] }) : `Paragraph ${i}` },
        ...(layout && i === 0 ? Array.from({ length: 16 }, (_, j) => ({ id: `long-${j}`, type: 'paragraph', content: 'Scholarly publication content. '.repeat(14) })) : []),
        ...(layout && i === 1 ? [createTableBlock([['Name', 'Text'], ...Array.from({ length: 30 }, (_, j) => [`Row ${j}`, 'Table text. '.repeat(6)])], {}, 'volume-table')] : []),
      ] })), annotations: layout ? Array.from({ length: count }, (_, i) => createNoteAnnotation({ id: `volume-note-${i}`, anchorId: `volume-anchor-${i}`, targetBlockId: `volume-body-${i}`, body: `Footnote for study ${i}` })) : [],
    });
  }, { count, layout, facing });
  await expect(page.locator('.omi-study-editor[data-study-id="volume-0"] .omi-continuous-tiptap-editor')).toBeVisible();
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

test('volume print retains each contribution editor and routes undo only to the focused study', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page);
  const owners = [];
  for (let i = 0; i < 2; i++) {
    const editor = page.locator(`.omi-study-editor[data-study-id="volume-${i}"] .omi-continuous-tiptap-editor`);
    await expect(editor).toBeVisible();
    await editor.evaluate((element, index) => element.setAttribute('data-volume-owner', String(index)), i);
    owners.push(await editor.evaluateHandle(element => {
      const editor = (element as HTMLElement & { editor: Editor }).editor;
      return { editor, view: editor.view, element };
    }));
  }
  const a = page.locator('[data-volume-owner="0"]'), b = page.locator('[data-volume-owner="1"]');
  await a.locator('> p').click(); await page.keyboard.press('End'); await page.keyboard.type(' AUTHOR');
  const aDocument = await owners[0]!.evaluate(s => JSON.stringify(s.editor.getJSON()));
  await open(page);
  await expect(page.locator('.publication-document-canvas [data-shared-study-projection]')).toHaveCount(2);
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(2);
  await expect(page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor')).toHaveCount(0);
  await expect(a).toBeVisible(); await expect(b).toBeVisible();
  const canvas = page.locator('.publication-document-canvas');
  await canvas.getByRole('button', { name: 'HTML5 visual editor', exact: true }).click();
  for (const index of [0, 1]) {
    const section = canvas.locator(`[data-publication-section-id="volume-${index}"]`);
    await expect(section.locator(`[data-volume-owner="${index}"]`)).toBeVisible();
  }
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(2);
  await canvas.getByRole('button', { name: 'Print layout', exact: true }).click();
  await b.locator('> p').click(); await page.keyboard.press('End'); await page.keyboard.type(' PRINT');
  expect(await owners[0]!.evaluate(s => JSON.stringify(s.editor.getJSON()))).toBe(aDocument);
  await expect.poll(() => page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().selectedSectionId)).toBe('volume-1');
  const menu = page.locator('.publication-command-menu');
  await menu.getByRole('button', { name: 'Workspace commands: Edit', exact: true }).click();
  await menu.locator('[data-editor-history-command="undo"]').click();
  await expect(b.locator('> p')).toHaveText('Paragraph 1');
  await expect(a.locator('> p')).toHaveText('Paragraph 0 AUTHOR');
  await menu.getByRole('button', { name: 'Workspace commands: Edit', exact: true }).click();
  await menu.locator('[data-editor-history-command="redo"]').click();
  await close(page);
  await a.locator('> p').click();
  const controls = page.locator('.focus-history-controls:visible');
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(a.locator('> p')).toHaveText('Paragraph 0');
  await expect(b.locator('> p')).toHaveText('Paragraph 1 PRINT');
  await controls.getByRole('button', { name: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', exact: true }).click();
  await open(page); await b.locator('> p').click();
  await menu.getByRole('button', { name: 'Workspace commands: Edit', exact: true }).click();
  await menu.locator('[data-editor-history-command="undo"]').click();
  await expect(b.locator('> p')).toHaveText('Paragraph 1');
  await expect(a.locator('> p')).toHaveText('Paragraph 0 AUTHOR');
  await a.locator('> p').click();
  await expect.poll(() => page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().selectedSectionId)).toBe('volume-0');
  await close(page);
  await expect.poll(() => page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().selectedSectionId)).toBe('volume-0');
  // The header must retain that owner without requiring another body click.
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(a.locator('> p')).toHaveText('Paragraph 0');
  await expect(b.locator('> p')).toHaveText('Paragraph 1');
  for (const owner of owners) {
    expect(await owner.evaluate(s => !s.editor.isDestroyed && s.editor.view === s.view && s.editor.view.dom === s.element)).toBe(true);
    await owner.dispose();
  }
  expect(errors).toEqual([]);
});

test('aggregate contribution size uses one pagination worker and releases it on return', async ({ page }) => {
  let created = 0;
  const active = new Set<object>();
  page.on('worker', worker => {
    if (!worker.url().includes('publicationPagination')) return;
    created++; active.add(worker);
    worker.on('close', () => active.delete(worker));
  });
  await prepare(page);
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, sections: state.manuscript.sections.map((section, index) => ({ ...section,
      blocks: Array.from({ length: 140 }, (_, i) => ({ id: `aggregate-${index}-${i}`, type: 'paragraph', content: `Contribution ${index}, paragraph ${i}. ` + 'Scholarly text. '.repeat(5) })),
    })) });
  });
  for (let i = 0; i < 2; i++) await expect(page.locator(`.omi-study-editor[data-study-id="volume-${i}"] .omi-continuous-tiptap-editor > p`)).toHaveCount(140);
  await open(page);
  await expect(page.locator('.publication-document-canvas [data-shared-study-projection]')).toHaveCount(2);
  await expect(page.locator('.omi-continuous-tiptap-editor')).toHaveCount(2);
  await expect.poll(() => created).toBeGreaterThan(0);
  await expect.poll(() => active.size).toBe(1);
  await close(page);
  await expect.poll(() => active.size).toBe(0);
});

for (const facing of [false, true]) test(`later contributions paginate with notes and tables (${facing ? 'facing pages' : 'single pages'})`, async ({ page }) => {
  await prepare(page, 2, true, facing); await open(page);
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(2);
  await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true');
  const note = canvas.locator('.publication-page-footnotes:not(.publication-page-footnotes--measure)').filter({ hasText: 'Footnote for study 1' }).first();
  await expect(note).toBeVisible();
  expect(Number(await note.getAttribute('data-footnote-page'))).toBeGreaterThan(0);
  await expect(canvas.locator('.omi-table-page-break')).not.toHaveCount(0);
  await expect(canvas.locator('[data-note-id="volume-note-0"]')).toHaveCount(1);
  await expect(canvas.locator('[data-note-id="volume-note-1"]')).toHaveCount(1);
  const cell = canvas.getByRole('textbox', { name: 'Cell 2, 2', exact: true });
  await cell.fill('Second contribution table edit');
  await close(page);
  await expect(page.getByRole('textbox', { name: 'Cell 2, 2', exact: true })).toHaveValue('Second contribution table edit');
  await expect(page.locator('.omi-table-page-break')).toHaveCount(0);
});

test('progressive volumes keep the whole-volume compatibility editor and reconcile its canonical changes', async ({ page }) => {
  await holdDeferredStudyObservers(page);
  await prepare(page, 8);
  await expect(page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor')).toHaveCount(1);
  await open(page);
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(0);
  await expect(canvas.locator('.omi-continuous-tiptap-editor')).toHaveCount(1);
  await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(1);
  const paragraph = canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="volume-body-7"]');
  await paragraph.click(); await page.keyboard.press('End'); await page.keyboard.type(' COMPATIBILITY');
  await close(page);
  await page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().selectSection('volume-7'));
  await expect(page.locator('.omi-study-editor[data-study-id="volume-7"] .omi-continuous-tiptap-editor > p')).toHaveText('Paragraph 7 COMPATIBILITY');
});

test('removing a contribution releases the shared plan and keeps the remaining canonical volume editable', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await prepare(page); await open(page);
  await expect(page.locator('[data-shared-study-projection]')).toHaveCount(2);
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, sections: state.manuscript.sections.filter(section => section.id !== 'volume-0') });
  });
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(0);
  await expect(canvas.locator('.omi-continuous-tiptap-editor')).toHaveCount(1);
  const remaining = canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="volume-body-1"]');
  await remaining.click(); await page.keyboard.press('End'); await page.keyboard.type(' REMAINING');
  await close(page);
  await expect(page.locator('.omi-study-editor[data-study-id="volume-1"] .omi-continuous-tiptap-editor > p')).toHaveText('Paragraph 1 REMAINING');
  expect(errors).toEqual([]);
});

test('volume commands remain opt-in and ordinary local history stays isolated', async ({ page }) => {
  await prepare(page);
  const a = page.locator('.omi-study-editor[data-study-id="volume-0"] .omi-continuous-tiptap-editor > p');
  const b = page.locator('.omi-study-editor[data-study-id="volume-1"] .omi-continuous-tiptap-editor > p');
  const controls = page.locator('.focus-history-controls:visible');
  await a.click(); await page.keyboard.press('End'); await page.keyboard.type(' FIRST');
  await b.click(); await page.keyboard.press('End'); await page.keyboard.type(' SECOND');
  await expect(page.locator('[data-volume-history-command]')).toHaveCount(0);
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(a).toHaveText('Paragraph 0 FIRST');
  await expect(b).toHaveText('Paragraph 1');
  await controls.getByRole('button', { name: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', exact: true }).click();
  await expect(b).toHaveText('Paragraph 1 SECOND');
});

test('experimental controls cannot dispatch when the volume is only partly resident', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('omi.experimental.volumeHistory', 'true'));
  await holdDeferredStudyObservers(page);
  await prepare(page, 8);
  await expect(page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor')).toHaveCount(1);
  const paragraph = page.locator('.omi-study-editor[data-study-id="volume-0"] .omi-continuous-tiptap-editor > p');
  await paragraph.click(); await page.keyboard.press('End'); await page.keyboard.type(' PARTIAL');
  const controls = page.locator('.focus-history-controls:visible');
  await expect(controls.locator('[data-volume-history-command="undo"]')).toBeDisabled();
  await expect(controls.locator('[data-volume-history-command="redo"]')).toBeDisabled();
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(paragraph).toHaveText('Paragraph 0');
});

test('experimental controls disappear when opening an independent study', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('omi.experimental.volumeHistory', 'true'));
  await prepare(page);
  const paragraph = page.locator('.omi-study-editor[data-study-id="volume-0"] .omi-continuous-tiptap-editor > p');
  await paragraph.click();
  const controls = page.locator('.focus-history-controls:visible');
  await expect(controls.locator('[data-volume-history-command="undo"]')).toBeVisible();
  await page.evaluate(async () => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title: 'Independent history scope' });
  });
  const independent = page.locator('.omi-authoring-workspace .omi-continuous-tiptap-editor:visible').first();
  await expect(independent).toBeVisible();
  await independent.click();
  await expect(controls.locator('[data-volume-history-command]')).toHaveCount(0);
});

test('experimental volume commands undo across owners and preserve canonical text through DTP', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('omi.experimental.volumeHistory', 'true'));
  await prepare(page);
  const a = page.locator('.omi-continuous-tiptap-editor > p[data-block-id="volume-body-0"]');
  const b = page.locator('.omi-continuous-tiptap-editor > p[data-block-id="volume-body-1"]');
  await expect(a).toBeVisible(); await expect(b).toBeVisible();
  const canonical = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return useStudioStore.getState().manuscript.sections.flatMap(section => section.blocks)
      .filter(block => /^volume-body-[01]$/.test(block.id)).map(block => ({ id: block.id, content: block.content }));
  });
  const checkCanonical = async (first: string, second: string) => {
    await expect.poll(async () => (await canonical()).map(block => block.id)).toEqual(['volume-body-0', 'volume-body-1']);
    await expect.poll(async () => (await canonical())[0]?.content).toContain(first);
    await expect.poll(async () => (await canonical())[1]?.content).toContain(second);
  };
  await a.click(); await page.keyboard.press('End'); await page.keyboard.insertText(' FIRST');
  await b.click(); await page.keyboard.press('End'); await page.keyboard.insertText(' SECOND');
  await checkCanonical('Paragraph 0 FIRST', 'Paragraph 1 SECOND');
  const controls = page.locator('.focus-history-controls:visible');
  const undo = controls.locator('[data-volume-history-command="undo"]');
  const redo = controls.locator('[data-volume-history-command="redo"]');
  // Focus the older owner: global undo must still select the newer event.
  await a.click();
  const diagnostic = await page.evaluate(async () => {
    const { useFormattingStore } = await import('/src/editor/useFormattingEditor.ts');
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const target = useFormattingStore.getState().target;
    const surface = target?.volumeSurface?.();
    const manuscript = useStudioStore.getState().manuscript;
    return { valid: surface?.historyObservation.valid, invalidationReason: surface?.historyObservation.invalidationReason, ownerCount: surface?.store.getState().owners.size,
      matchingDocument: surface?.matchesManuscript(manuscript.id),
      eligible: target && surface?.canUseVolumeHistory(manuscript, target.editor),
      undo: surface?.historyObservation.canExecute('undo') };
  });
  test.info().annotations.push({ type: 'volume-history-diagnostics', description: JSON.stringify(diagnostic) });
  console.log('Volume history diagnostics:', JSON.stringify(diagnostic));
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(a).toHaveText('Paragraph 0 FIRST');
  await expect(b).toHaveText('Paragraph 1');
  await expect.poll(async () => (await canonical())[1]?.content).not.toContain('SECOND');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(a).toHaveText('Paragraph 0');
  await expect.poll(async () => (await canonical())[0]?.content).not.toContain('FIRST');
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(a).toHaveText('Paragraph 0 FIRST');
  await expect(b).toHaveText('Paragraph 1');
  await open(page);
  await expect(page.locator('.publication-document-canvas [data-shared-study-projection]')).toHaveCount(2);
  await a.click();
  const menu = page.locator('.publication-command-menu');
  await menu.getByRole('button', { name: 'Workspace commands: Edit', exact: true }).click();
  const dtpRedo = menu.locator('[data-volume-history-command="redo"]');
  await expect(dtpRedo).toBeEnabled();
  await dtpRedo.click();
  await expect(b).toHaveText('Paragraph 1 SECOND');
  await checkCanonical('Paragraph 0 FIRST', 'Paragraph 1 SECOND');
  await close(page);
  await expect(a).toHaveText('Paragraph 0 FIRST');
  await expect(b).toHaveText('Paragraph 1 SECOND');
});

test('experimental volume preview blocks native clipboard mutations and restores editing on Escape', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('omi.experimental.volumeSelection', 'true'));
  await prepare(page);
  const a = page.locator('.omi-study-editor[data-study-id="volume-0"] .omi-continuous-tiptap-editor > p[data-block-id="volume-body-0"]');
  const b = page.locator('.omi-study-editor[data-study-id="volume-1"] .omi-continuous-tiptap-editor > p[data-block-id="volume-body-1"]');
  await expect(a).toBeVisible();
  await expect(b).toBeVisible();
  await a.click();
  await page.keyboard.press('Home');
  const highlighted = () => page.evaluate(() => CSS.highlights.has('omi-volume-selection'));
  await page.keyboard.press('Alt+Shift+PageDown');
  await expect.poll(highlighted).toBe(true);
  await page.keyboard.press('Backspace');
  await expect(a).toHaveText('Paragraph 0');
  await expect(b).toHaveText('Paragraph 1');
  for (const type of ['cut', 'paste', 'drop']) {
    const prevented = await a.evaluate((element, type) => {
      const transfer = new DataTransfer();
      transfer.setData('text/plain', 'Unexpected edit');
      const event = type === 'drop'
        ? new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer })
        : new ClipboardEvent(type, { bubbles: true, cancelable: true, clipboardData: transfer });
      return !element.dispatchEvent(event) && event.defaultPrevented;
    }, type);
    expect(prevented).toBe(true);
    await expect.poll(highlighted).toBe(true);
  }
  await expect(a).toHaveText('Paragraph 0');
  await expect(b).toHaveText('Paragraph 1');
  await page.keyboard.press('Escape');
  await expect.poll(highlighted).toBe(false);
  await a.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' LOCAL');
  await expect(a).toHaveText('Paragraph 0 LOCAL');
  await expect(b).toHaveText('Paragraph 1');
});

test('opt-in single print editor formats across contributions with native undo and redo', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('omi.experimental.singleVolumePrintEditor', 'true'));
  await prepare(page);
  const authorA = page.locator('.omi-study-editor[data-study-id="volume-0"] p[data-block-id="volume-body-0"]');
  const authorB = page.locator('.omi-study-editor[data-study-id="volume-1"] p[data-block-id="volume-body-1"]');
  await authorA.click();
  await page.keyboard.press('End');
  await page.keyboard.insertText(' AUTHOR');
  await expect(authorA).toHaveText('Paragraph 0 AUTHOR');
  await open(page);
  const canvas = page.locator('.publication-document-canvas');
  await expect(canvas.locator('[data-shared-study-projection]')).toHaveCount(0);
  const editor = canvas.locator('.omi-continuous-tiptap-editor');
  await expect(editor).toHaveCount(1);
  const a = editor.locator('> p[data-block-id="volume-body-0"]');
  const b = editor.locator('> p[data-block-id="volume-body-1"]');
  await expect(a).toHaveText('Paragraph 0 AUTHOR');
  await expect(b).toHaveText('Paragraph 1');
  // Select exact text endpoints using the actual single native editor.
  await editor.evaluate(element => {
    const editor = (element as HTMLElement & { editor: Editor }).editor;
    const positions: number[] = [];
    editor.state.doc.forEach((node, pos) => {
      if (node.attrs.omiBlockId === 'volume-body-0') positions[0] = pos + 1;
      if (node.attrs.omiBlockId === 'volume-body-1') positions[1] = pos + node.nodeSize - 1;
    });
    if (positions.length !== 2 || positions.some(pos => !Number.isInteger(pos))) throw new Error('Missing contribution endpoints');
    editor.commands.focus();
    editor.commands.setTextSelection({ from: positions[0]!, to: positions[1]! });
  });
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(modifier + '+b');
  await expect(a.locator('strong')).toHaveText('Paragraph 0 AUTHOR');
  await expect(b.locator('strong')).toHaveText('Paragraph 1');
  await page.keyboard.press(modifier + '+z');
  await expect(a.locator('strong')).toHaveCount(0);
  await expect(b.locator('strong')).toHaveCount(0);
  await page.keyboard.press(modifier + '+Shift+z');
  await expect(a.locator('strong')).toHaveText('Paragraph 0 AUTHOR');
  await expect(b.locator('strong')).toHaveText('Paragraph 1');
  await close(page);
  await expect(page.locator('.omi-study-editor[data-study-id="volume-0"] p[data-block-id="volume-body-0"] strong')).toHaveText('Paragraph 0 AUTHOR');
  await expect(authorB.locator('strong')).toHaveText('Paragraph 1');
  await authorA.click();
  const controls = page.locator('.focus-history-controls:visible');
  await controls.getByRole('button', { name: 'Undo (Ctrl+Z)', exact: true }).click();
  await expect(authorA).toHaveText('Paragraph 0');
  await expect(authorA.locator('strong')).toHaveText('Paragraph 0');
  await expect(authorB.locator('strong')).toHaveText('Paragraph 1');
  await controls.getByRole('button', { name: 'Redo (Ctrl+Y / Ctrl+Shift+Z)', exact: true }).click();
  await expect(authorA).toHaveText('Paragraph 0 AUTHOR');
  await expect(authorB.locator('strong')).toHaveText('Paragraph 1');
  // Reopen the publication workspace: the canonical state must agree with
  // both author editors after the local history operations.
  await open(page);
  await expect(canvas.locator('p[data-block-id="volume-body-0"]')).toHaveText('Paragraph 0 AUTHOR');
  await expect(canvas.locator('p[data-block-id="volume-body-1"] strong')).toHaveText('Paragraph 1');
});
