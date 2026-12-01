import { expect, test } from '@playwright/test';
import type { Editor } from '@tiptap/core';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const viewports: { width: number; height: number; nativePreview?: boolean }[] = [
  { width: 1917, height: 906 },
  { width: 1280, height: 600 },
  { width: 1024, height: 768 },
  { width: 393, height: 740 },
  { width: 851, height: 393 },
  { width: 1280, height: 600, nativePreview: true },
];

for (const viewport of viewports) {
  test(`cover canvas and settings stay reachable at ${viewport.width}×${viewport.height}${viewport.nativePreview ? ' in native preview' : ''}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
      const state = useStudioStore.getState();
      state.loadManuscript({ ...state.manuscript, documentStructure: createDocumentStructureProfile('volume') });
    });
    await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
    const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
    await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
    if (viewport.nativePreview) await menu.locator('.publication-style-editor').evaluate(element => element.classList.add('publication-style-editor--preview'));
    await menu.getByRole('tab', { name: 'Covers and title pages', exact: true }).click();
    const matter = menu.locator('.omi-publication-matter-editor');
    const paper = matter.locator('.omi-publication-matter-paper');
    const stage = matter.locator('.omi-matter-canvas-stage');
    if (viewport.height < 500) await stage.scrollIntoViewIfNeeded();
    // Opening the workspace must show the cover without scrolling past settings.
    await expect(paper).toBeInViewport({ ratio: 0.95 });
    await page.screenshot({ path: testInfo.outputPath('cover-workspace.png') });
    await expect(stage).toHaveCSS('overflow-y', 'auto');
    const inspector = matter.locator('.omi-matter-inspector');
    if (viewport.width > 1150 && !viewport.nativePreview) {
      await expect(inspector).toHaveCSS('overflow-y', 'auto');
      await inspector.locator('.omi-matter-spine-panel > summary').click();
      const before = await stage.boundingBox();
      const position = await inspector.boundingBox();
      await page.mouse.move(position!.x + position!.width / 2, position!.y + position!.height / 2);
      await page.mouse.wheel(0, 1200);
      await expect.poll(() => inspector.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      expect(await stage.boundingBox()).toEqual(before);
      await expect(paper).toBeInViewport({ ratio: 0.95 });
    }
    // A selected frame adds a substantial inspector; it must not displace the page.
    await matter.getByRole('button', { name: 'Add text frame', exact: true }).click();
    const text = matter.getByRole('textbox', { name: 'Text frame content', exact: true });
    await text.fill('Visible publication cover');
    await expect(paper).toBeInViewport({ ratio: 0.95 });
    const settings = matter.locator('.omi-matter-frame-settings');
    await settings.getByRole('textbox', { name: 'Frame name', exact: true }).fill('Cover title');
    await settings.getByRole('button', { name: 'Delete frame', exact: true }).scrollIntoViewIfNeeded();
    await settings.getByRole('button', { name: 'Delete frame', exact: true }).click();
    await matter.getByRole('tab', { name: 'Title page', exact: true }).click();
    const savedMatter = () => page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { getPublicationMatter } = await import('/src/model/publicationMatter.ts');
      return JSON.stringify(getPublicationMatter(useStudioStore.getState().manuscript));
    });
    const original = await savedMatter();
    // The tall title page has its own scroll area in a short window.
    await matter.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('100');
    const tallPaper = matter.locator('.omi-publication-matter-paper');
    await stage.scrollIntoViewIfNeeded();
    await expect(tallPaper).toBeInViewport();
    const stageBounds = await stage.boundingBox();
    await page.mouse.move(stageBounds!.x + stageBounds!.width / 2, stageBounds!.y + stageBounds!.height / 2);
    await page.mouse.wheel(0, 1200);
    await expect.poll(() => stage.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    if (viewport.width < 720) {
      await page.mouse.wheel(1200, 0);
      await expect.poll(() => stage.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
    }
    await matter.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('fit');
    await stage.scrollIntoViewIfNeeded();
    await expect(paper).toBeInViewport({ ratio: 0.95 });
    expect(await savedMatter()).toBe(original);
    const width = await matter.evaluate(element => ({ client: element.clientWidth, scroll: element.scrollWidth }));
    expect(width.scroll).toBeLessThanOrEqual(width.client + 1);
    await menu.getByRole('tab', { name: 'Publication content', exact: true }).click();
    await expect(menu.locator('.publication-document-canvas')).toBeVisible();
  });
}

test('large volume cover transitions suspend the body editor and preserve its instance and edits', async ({ page }, testInfo) => {
  // Initial pagination has its own 30s bound; leave room for typing and two
  // suspend/resume cycles on the same 320-paragraph editor in slower CI jobs.
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const started = Date.now();
  const mark = (phase: string) => {
    testInfo.annotations.push({ type: 'layout-phase', description: phase + ': ' + (Date.now() - started) + ' ms' });
  };
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /Maximum update depth|Cannot update a component/.test(message.text())) errors.push(message.text());
  });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createDocumentStructureProfile } = await import('/src/model/documentProfile.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript, documentStructure: createDocumentStructureProfile('volume'),
      sections: [{ id: 'cover-body', title: 'Body',
        blocks: Array.from({ length: 320 }, (_, index) => ({ id: 'cover-body-' + index, type: 'paragraph' as const,
          content: 'Body paragraph ' + index + ' — ' + 'Scholarly text. '.repeat(12) })) }] });
  });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const canvas = menu.locator('.publication-document-canvas');
  await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true', { timeout: 30_000 });
  mark('initial pagination ready');
  const body = canvas.locator('.omi-continuous-tiptap-editor');
  await expect(body).toBeVisible();
  // Retain the store before editing so persistence checks do not wait for a
  // dynamic module import while the large document is processing layout.
  const handle = await body.evaluateHandle(async element => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return { element, editor: (element as HTMLElement & { editor: Editor }).editor, useStudioStore };
  });
  const target = body.locator('> p[data-block-id="cover-body-0"]');
  await expect(target).toContainText('Body paragraph 0');
  // This checks editor suspension, not paginated hit testing. Establish the
  // caret in the model: a native click/End can land at the end of a long volume.
  await handle.evaluate(({ editor }) => {
    let position: number | undefined;
    editor.state.doc.forEach((node, offset) => {
      if (node.attrs.omiBlockId === 'cover-body-0') position = offset + node.nodeSize - 1;
    });
    if (position === undefined) throw new Error('Missing cover body fixture paragraph');
    editor.commands.setTextSelection(position);
    // Focus the existing editor without scrolling through a 320-paragraph
    // projected document. The test exercises suspension, not hit testing.
    editor.view.focus();
  });
  mark('caret positioned');
  await expect(body).toBeFocused();
  expect(await handle.evaluate(({ editor }) => editor.state.selection.$anchor.node(1).attrs.omiBlockId)).toBe('cover-body-0');
  // One native input transaction marks the edit without repaginating the
  // entire volume between individual synthetic key events.
  await page.keyboard.insertText(' EDITED');
  mark('native edit dispatched');
  await expect(target).toContainText('EDITED');
  // Projection materializes the named section's heading as its first block.
  // Locate the edited paragraph by stable identity, not by its old array slot.
  const savedBody = () => handle.evaluate(({ useStudioStore }) =>
    useStudioStore.getState().manuscript.sections
      .flatMap(section => section.blocks)
      .find(block => block.id === 'cover-body-0')?.content,
  );
  await expect.poll(savedBody).toContain('EDITED');
  mark('body edit stored');
  for (let cycle = 0; cycle < 2; cycle++) {
    await test.step(`Cover/body transition ${cycle + 1}`, async () => {
    mark('cover transition ' + (cycle + 1) + ' begins');
    await menu.getByRole('tab', { name: 'Covers and title pages', exact: true }).click();
    mark('cover transition ' + (cycle + 1) + ' clicked');
    const matter = menu.locator('.omi-publication-matter-editor');
    await expect(matter.locator('.omi-publication-matter-paper')).toBeInViewport({ ratio: .95 });
    expect(await handle.evaluate(({ editor }) => editor.isEditable)).toBe(false);
    await matter.getByRole('tab', { name: 'Title page', exact: true }).click();
    await expect(matter.locator('.omi-publication-matter-paper')).toBeInViewport({ ratio: .95 });
    await menu.getByRole('tab', { name: 'Publication content', exact: true }).click();
    await expect(body).toBeVisible();
    await expect(target).toContainText('EDITED');
    await expect.poll(savedBody).toContain('EDITED');
    expect(await handle.evaluate(({ editor, element }) => editor.isEditable && editor.view.dom === element && element.isConnected)).toBe(true);
    mark('body transition ' + (cycle + 1) + ' completed');
    });
  }
  expect(errors).toEqual([]);
  await handle.dispose();
});
