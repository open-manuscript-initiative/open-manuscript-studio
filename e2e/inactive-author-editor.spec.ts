import { openPublicationWorkspace, switchEditorWorkspace } from './support/publicationWorkspace';
import { expect, test, type Page } from '@playwright/test';
import type { Editor } from '@tiptap/core';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
  test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

async function prepare(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  // Keep imports reachable through a browser handle while the editor mounts.
  // Chromium may collect a promise awaited through DevTools; perform the
  // fixture mutation synchronously after the read-only import poll.
  const modules = await page.evaluateHandle(() => {
    const pending = Promise.all([
      import('/src/app/useStudioStore.ts'),
      import('/src/model/documentProfile.ts'),
    ]);
    const state = { pending, value: undefined as Awaited<typeof pending> | undefined, error: undefined as string | undefined };
    void pending.then(value => { state.value = value; }, error => { state.error = String(error); });
    return state;
  });
  try {
    await expect.poll(() => modules.evaluate(state => {
      if (state.error !== undefined) throw new Error(state.error);
      return Boolean(state.value);
    })).toBe(true);
    await modules.evaluate(({ value }) => {
      const [{ useStudioStore }, { createDocumentStructureProfile }] = value!;
      const source = useStudioStore.getState().manuscript;
      useStudioStore.getState().loadManuscript({ ...source, documentStructure: createDocumentStructureProfile('volume'), title: 'Publication editing fixture', sections: [{ id: 'source-section', title: '',
        blocks: Array.from({ length: 100 }, (_, i) => ({ id: `source-${i}`, type: 'paragraph', content: `Paragraph ${i}` })),
      }] });
    });
  } finally {
    await modules.dispose();
  }
  return page.locator('.focus-workspace .omi-continuous-tiptap-editor');
}
async function openPublication(page: Page) {
  await openPublicationWorkspace(page);
  return page.locator('.publication-document-canvas');
}
async function returnToAuthor(page: Page) {
  await switchEditorWorkspace(page, 'manuscript');
}

test('inactive author view coalesces publication edits, preserves selection/history and saves canonical content', async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /Maximum update depth|Cannot update a component/.test(message.text()))
      runtimeErrors.push(message.text() + '\n' + message.location().url + ':' + message.location().lineNumber);
  });
  const author = await prepare(page);
  await expect(author).toBeVisible();
  // Load the portable-format modules before editing and keep their functions rooted
  // in the browser handle. The later checkpoint assertion must not await a lazy
  // module import while the publication editor is processing layout changes.
  const modules = await page.evaluateHandle(() => {
    const pending = Promise.all([
      import('/src/app/useStudioStore.ts'),
      import('/src/services/exportOmi.ts'),
      import('/src/services/omiPortableFormat.ts'),
    ]);
    const state = { pending, value: undefined as Awaited<typeof pending> | undefined, error: undefined as string | undefined };
    void pending.then(value => { state.value = value; }, error => { state.error = String(error); });
    return state;
  });
  await expect.poll(() => modules.evaluate(state => {
    if (state.error) throw new Error(state.error);
    return Boolean(state.value);
  })).toBe(true);
  const saved = await author.evaluateHandle((element, loaded) => {
    const [{ useStudioStore }, { serializeOmiJson }, { parseOmiJson }] = loaded.value!;
    const editor = (element as HTMLElement & { editor: Editor }).editor;
    let start = 0;
    editor.state.doc.forEach((node, offset) => { if (node.attrs.omiBlockId === 'source-90') start = offset + 1; });
    editor.commands.setTextSelection({ from: start, to: start + 9 });
    const state = { editor, element, changed: 0, replacements: 0, duplicateProofingUpdates: 0,
      lastProofingPayload: undefined as string | undefined, useStudioStore, serializeOmiJson, parseOmiJson };
    editor.on('transaction', ({ transaction }) => {
      const payload = transaction.getMeta('omiProofingMarks:set');
      if (payload) {
        const serialized = JSON.stringify(payload);
        if (serialized === state.lastProofingPayload) state.duplicateProofingUpdates++;
        state.lastProofingPayload = serialized;
      }
      if (!transaction.docChanged) return;
      state.changed++;
      if (transaction.steps.some(step => 'from' in step && step.from === 0 && 'to' in step && typeof step.to === 'number' && step.to > 1000)) state.replacements++;
    });
    return state;
  }, modules);
  await modules.dispose();
  const canvas = await openPublication(page);
  await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(1);
  expect(await saved.evaluate(value => value.editor.isEditable)).toBe(false);
  const target = canvas.locator('.omi-continuous-tiptap-editor > p[data-block-id="source-0"]');
  await target.click();
  const publication = await target.evaluateHandle(element => {
    const editor = (element.parentElement as HTMLElement & { editor: Editor }).editor;
    const state = { duplicateProofingUpdates: 0, lastPayload: undefined as string | undefined };
    editor.on('transaction', ({ transaction }) => {
      const payload = transaction.getMeta('omiProofingMarks:set');
      if (!payload) return;
      const serialized = JSON.stringify(payload);
      if (serialized === state.lastPayload) state.duplicateProofingUpdates++;
      state.lastPayload = serialized;
    });
    return state;
  });
  await page.keyboard.press('End');
  await page.keyboard.type(' EDITED' + 'x'.repeat(30), { delay: 20 });
  await expect(target).toContainText('EDITED');
  expect(await publication.evaluate(state => state.duplicateProofingUpdates)).toBe(0);
  await publication.dispose();
  expect(await saved.evaluate(value => ({ changed: value.changed, replacements: value.replacements }))).toEqual({ changed: 0, replacements: 0 });
  await page.keyboard.press('Control+z');
  await expect(target).not.toContainText('EDITED');
  await page.keyboard.press('Control+Shift+z');
  await expect(target).toContainText('EDITED');
  if (process.env.OMI_STRESS_PUBLICATION_TYPING === '1') {
    test.setTimeout(150_000);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const tail = ' sustained editing'.repeat(8);
    await page.keyboard.type(tail, { delay: 10 });
    await expect(target).toContainText(tail);
    await session.detach();
  }
  const persisted = await saved.evaluate(({ useStudioStore, serializeOmiJson, parseOmiJson }) => {
    useStudioStore.getState().checkpoint('manual');
    return parseOmiJson(serializeOmiJson(useStudioStore.getState().manuscript)).sections[0].blocks[0].content;
  });
  expect(persisted).toContain('EDITED');
  await returnToAuthor(page);
  await expect(page.locator('[data-authoring-suspended="false"]')).toHaveCount(1);
  await expect(author.locator('[data-block-id="source-0"]')).toContainText('EDITED');
  const restored = await saved.evaluate(value => ({
    sameInstance: value.element.isConnected && value.editor.view.dom === value.element,
    editable: value.editor.isEditable, changed: value.changed, replacements: value.replacements,
    block: value.editor.state.selection.$anchor.node(1).attrs.omiBlockId,
    selected: value.editor.state.doc.textBetween(value.editor.state.selection.from, value.editor.state.selection.to),
  }));
  expect(restored).toEqual({ sameInstance: true, editable: true, changed: 1, replacements: 0, block: 'source-90', selected: 'Paragraph' });
  await saved.evaluate(value => { value.editor.commands.insertContent('AUTHOR'); });
  await expect(author.locator('[data-block-id="source-90"]')).toContainText('AUTHOR');
  await saved.evaluate(value => { value.editor.commands.undo(); });
  await expect(author.locator('[data-block-id="source-90"]')).toContainText('Paragraph 90');
  await expect(author.locator('[data-block-id="source-0"]')).toContainText('EDITED');
  expect(await saved.evaluate(state => state.duplicateProofingUpdates)).toBe(0);
  expect(runtimeErrors).toEqual([]);
  await saved.dispose();
});

test('document switches while author view is suspended cannot restore stale manuscript content', async ({ page }) => {
  const author = await prepare(page);
  await expect(author).toBeVisible();
  // Root the already-loaded store module before opening the publication
  // workspace, as in the checkpoint test above. No awaited dynamic import
  // should cross the active editor's layout work during the document switch.
  const store = await page.evaluateHandle(() => {
    const pending = import('/src/app/useStudioStore.ts');
    const state = { pending, value: undefined as Awaited<typeof pending> | undefined, error: undefined as string | undefined };
    void pending.then(value => { state.value = value; }, error => { state.error = String(error); });
    return state;
  });
  try {
    await expect.poll(() => store.evaluate(state => {
      if (state.error) throw new Error(state.error);
      return Boolean(state.value);
    })).toBe(true);
    await openPublication(page);
    await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(1);
    await store.evaluate(({ value }) => {
      const { useStudioStore } = value!;
      const source = useStudioStore.getState().manuscript;
      useStudioStore.getState().loadManuscript({ ...source, id: 'other-manuscript', title: 'Other manuscript',
        sections: [{ id: 'other-section', title: '', blocks: [{ id: 'other-block', type: 'paragraph', content: 'Other document text' }] }],
      });
    });
    await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
    await expect(author).toBeVisible();
    await expect(page.locator('[data-authoring-suspended="false"]')).toHaveCount(1);
    await expect(author.locator('[data-block-id="other-block"]')).toContainText('Other document text');
    await expect(author.locator('[data-block-id="source-0"]')).toHaveCount(0);
    await openPublication(page);
    await expect(page.locator('.publication-document-canvas .omi-continuous-tiptap-editor > p[data-block-id="other-block"]')).toContainText('Other document text');
    await returnToAuthor(page);
    expect(await store.evaluate(({ value }) => value!.useStudioStore.getState().manuscript.id)).toBe('other-manuscript');
  } finally {
    await store.dispose();
  }
});

test('publication keeps the author view suspended through a responsive preview and releases it on close', async ({ page }) => {
  const author = await prepare(page);
  await expect(author).toBeVisible();
  for (let cycle = 0; cycle < 2; cycle++) {
    await openPublication(page);
    await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(1);
    if (cycle === 0) {
      await page.setViewportSize({ width: 393, height: 851 });
      await expect(page.locator('.publication-style-editor--preview')).toBeVisible();
      await expect(author).toBeHidden();
      await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(1);
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(1);
    }
    await returnToAuthor(page);
    await expect(page.locator('[data-authoring-suspended="false"]')).toHaveCount(1);
    expect(await author.evaluate(element => (element as HTMLElement & { editor: Editor }).editor.isEditable)).toBe(true);
  }
});

test('visual blocks synchronize in the publication and resumed author views without nested React commits', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/flushSync was called|Cannot update a component|Maximum update depth/.test(message.text())) errors.push(message.text());
  });
  const author = await prepare(page);
  await expect(author.locator('[data-block-id="source-90"]')).toBeAttached();
  const saved = await author.evaluateHandle(element => {
    const editor = (element as HTMLElement & { editor: Editor }).editor;
    let start = 0;
    editor.state.doc.forEach((node, offset) => { if (node.attrs.omiBlockId === 'source-90') start = offset + 1; });
    editor.commands.setTextSelection({ from: start, to: start + 9 });
    return { editor, element };
  });
  // Finish module loading before layout starts. DevTools can lose an awaited
  // import during layout, and retrying an insertion could duplicate the edit.
  await page.addScriptTag({ type: 'module', url: '/e2e/support/visualBlockFixture.ts' });
  await page.waitForFunction(() => typeof window.__omiInsertSyncedTable === 'function');
  const publication = await openPublication(page);
  await expect(publication.locator('p[data-block-id="source-0"]')).toBeVisible();
  expect(await page.evaluate(() => window.__omiInsertSyncedTable())).toBe(true);
  const table = '[data-block-id="synced-table"] .omi-table-editor';
  await expect(publication.locator(table)).toHaveCount(1);
  await expect(publication.locator(table).locator('textarea').last()).toHaveValue('Two');
  expect(await saved.evaluate(({ editor }) => editor.state.doc.content.content.some(node => node.attrs.omiBlockId === 'synced-table'))).toBe(false);
  await returnToAuthor(page);
  await expect(author.locator(table)).toHaveCount(1);
  await expect(author.locator(table).locator('textarea').last()).toHaveValue('Two');
  expect(await saved.evaluate(({ editor, element }) => ({
    sameView: editor.view.dom === element,
    block: editor.state.selection.$anchor.node(1).attrs.omiBlockId,
    selected: editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to),
    canUndo: editor.can().undo(),
  }))).toEqual({ sameView: true, block: 'source-90', selected: 'Paragraph', canUndo: false });
  await saved.dispose();
  expect(errors).toEqual([]);
});
