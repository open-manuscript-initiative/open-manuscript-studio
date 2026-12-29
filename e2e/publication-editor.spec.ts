import { openPublicationWorkspace } from './support/publicationWorkspace';
import { expect, test, type Page } from '@playwright/test';

import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('only the editor workspace switcher opens the publication editor', async ({ page }) => {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();

  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();

  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await expect(menu).toBeVisible();

  const viewport = page.viewportSize();
  const menuBox = await menu.boundingBox();
  expect(viewport).not.toBeNull();
  expect(menuBox).not.toBeNull();
  expect(menuBox?.width).toBeGreaterThanOrEqual((viewport?.width ?? 0) - 1);
  expect(menuBox?.height).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 1);

  await expect(menu.getByRole('navigation', { name: 'Manuscript menu' })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Publication editor', exact: true })).toHaveCount(0);
  await menu.locator('[data-home-navigation]').click();
  const workspace = await openPublicationWorkspace(page);

  await expect(workspace.getByRole('heading', { name: 'Publication editor' })).toBeVisible();
  await expect(workspace.getByRole('toolbar', { name: 'Publication editor' })).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Paragraph styles', exact: true })).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Typesetting proofing', exact: true })).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'HTML5 visual editor', exact: true })).toBeVisible();
  await expect(workspace.locator('.publication-document-canvas')).toBeVisible();
  expect(api.unhandledRequests).toEqual([]);
});

test('HTML5 visual editing is responsive and preserves changes when returning to print', async ({ page }) => {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const zoomSlider = page.locator('.omi-editor-zoom input[type="range"]').first();
  await zoomSlider.fill('150');
  const menu = await openPublicationWorkspace(page);
  const canvas = menu.locator('.publication-document-canvas');
  const printView = canvas.getByRole('button', { name: 'Print layout', exact: true });
  const htmlView = canvas.getByRole('button', { name: 'HTML5 visual editor', exact: true });

  await expect(printView).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas.locator('.publication-document-page-guide')).not.toHaveCount(0);
  await expect(canvas.getByRole('combobox', { name: 'Zoom', exact: true })).toBeVisible();

  await htmlView.click();
  await expect(htmlView).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas.locator('[data-publication-view="html"]')).toBeVisible();
  await expect(canvas.locator('.publication-document-page-guide')).toHaveCount(0);
  await expect(canvas.locator('.publication-document-ruler')).toBeVisible();
  const sectionColumns = canvas.getByRole('combobox', { name: 'Columns', exact: true });
  await expect(sectionColumns).toBeVisible();
  await sectionColumns.selectOption('2');
  await expect.poll(() => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const selected = useStudioStore.getState().selectedSectionId;
    return useStudioStore.getState().manuscript.sections.find(
      (section) => section.id === selected,
    )?.layout?.columns ?? 1;
  })).toBe(2);
  const activeHtmlSection = canvas.locator('.publication-html-section-editor').first();
  await expect(activeHtmlSection).toHaveAttribute('data-publication-columns', '2');
  await expect.poll(() => activeHtmlSection.locator('.omi-continuous-tiptap-editor').evaluate(
    (element) => getComputedStyle(element).columnCount,
  )).toBe('2');

  const ruler = canvas.locator('.publication-document-ruler');
  const rulerBox = await ruler.boundingBox();
  expect(rulerBox).not.toBeNull();
  if (rulerBox) {
    await ruler.click({
      position: {
        x: rulerBox.width * 0.6,
        y: rulerBox.height * 0.55,
      },
    });
  }
  await expect.poll(() => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const selected = useStudioStore.getState().selectedSectionId;
    return useStudioStore.getState().manuscript.sections.find(
      (section) => section.id === selected,
    )?.layout?.tabStopsMm?.length ?? 0;
  })).toBeGreaterThan(0);
  await expect(canvas.getByRole('combobox', { name: 'Zoom', exact: true })).toHaveCount(0);
  await expect(canvas.getByText('Responsive width', { exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Print page', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Typesetting proofing', exact: true })).toHaveCount(0);

  const visualPaper = canvas.locator('.publication-document-paper--html');
  await expect.poll(() => visualPaper.evaluate(
    (element) => getComputedStyle(element).zoom,
  )).toBe('1.5');

  const sectionEditor = activeHtmlSection.locator('.omi-continuous-tiptap-editor');
  await sectionEditor.click();
  await page.keyboard.type('Name');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Value');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Alpha');
  await page.keyboard.press('Tab');
  await page.keyboard.type('12');
  const tabNodes = sectionEditor.locator('[data-omi-tab]');
  await expect(tabNodes).toHaveCount(2);
  await expect.poll(() => tabNodes.first().evaluate(
    (element) => Number.parseFloat(getComputedStyle(element).width),
  )).toBeGreaterThan(2);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  const textToTable = page.getByRole('toolbar', { name: 'Semantic text tools', exact: true }).getByRole('button', {
    name: 'Convert text to table',
    exact: true,
  });
  await expect(textToTable).toBeVisible();
  await textToTable.click();
  await expect(activeHtmlSection.locator('.omi-visual-block--table')).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await activeHtmlSection.getByRole('button', {
    name: 'Convert table to text',
    exact: true,
  }).click();
  await expect(activeHtmlSection.locator('.omi-visual-block--table')).toHaveCount(0);
  await expect(activeHtmlSection.locator('.omi-continuous-tiptap-editor')).toContainText('Name');
  await expect(activeHtmlSection.locator('.omi-continuous-tiptap-editor')).toContainText('Alpha');

  const title = canvas.getByRole('textbox', { name: 'Document title', exact: true });
  await title.fill('Edited in the HTML5 visual editor');
  expect(await canvas.locator('.publication-document-canvas-stage--html').evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);

  await printView.click();
  await expect(printView).toHaveAttribute('aria-pressed', 'true');
  await expect(canvas.locator('.publication-document-page-guide')).not.toHaveCount(0);
  await expect(title).toHaveValue('Edited in the HTML5 visual editor');

  const printPaper = canvas.locator('.publication-document-paper--print');
  const printZoom = canvas.getByRole('combobox', { name: 'Zoom', exact: true });
  await printZoom.selectOption('50');
  const printWidthAt50 = await printPaper.evaluate(
    (element) => Number.parseFloat(getComputedStyle(element).width),
  );
  await printZoom.selectOption('100');
  await expect.poll(() => printPaper.evaluate(
    (element) => Number.parseFloat(getComputedStyle(element).width),
  )).toBeGreaterThan(printWidthAt50 * 1.95);

  expect(api.unhandledRequests).toEqual([]);
});

test('live pages place each footnote below its anchor and reflow after zoom and editing', async ({ page }) => {
  await checkPageFootnotes(page);
});

test('raised note markers remain on the page of their owning text line', async ({ page }) => {
  await checkPageFootnotes(page, true);
});

async function checkPageFootnotes(page: Page, raisedMarkers = false) {
  // This stress fixture paginates 18 note-heavy blocks and audits every text line against footnote areas.
  // Hosted CI can need more than the suite-wide 45-second timeout when other browser tests run concurrently.
  test.setTimeout(90_000);
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  // Cover font-engine differences that raise the marker into the preceding line.
  if (raisedMarkers) await page.addStyleTag({ content: '.publication-document-canvas .omi-note { position: relative; top: -2px; }' });
  // Hold the original store through pagination. The formatting-only edit
  // can then run synchronously in the same page without a second import.
  const store = await page.evaluateHandle(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createNoteAnnotation } = await import('/src/model/notes.ts');
    const manuscript = useStudioStore.getState().manuscript;
    const blocks = Array.from({ length: 18 }, (_, index) => ({
      id: `footnote-block-${index}`, type: 'paragraph',
      content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
        { type: 'text', text: `Paragraph ${index}. ` + 'Text flows across publication pages. '.repeat(16) },
        { type: 'omiNote', attrs: { noteId: `note-${index}`, anchorId: `anchor-${index}`, label: String(index + 1), noteType: 'footnote' } },
        { type: 'text', text: ' Following text.' },
      ] }] }),
    }));
    useStudioStore.getState().loadManuscript({
      ...manuscript, title: 'Page footnotes',
      sections: [{ id: 'footnote-section', title: '', blocks }],
      annotations: blocks.map((block, index) => ({
        ...createNoteAnnotation({
          id: `note-${index}`, anchorId: `anchor-${index}`, targetBlockId: block.id,
          body: `Footnote ${index + 1}. ` + 'A note belonging to the referenced page. '.repeat(index === 17 ? 120 : 3),
        }),
        bodyContent: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
          { type: 'text', text: `Footnote ${index + 1}. `, marks: [{ type: 'bold' }] },
          { type: 'text', text: 'A note belonging to the referenced page. '.repeat(index === 17 ? 120 : 3), marks: [{ type: 'italic' }] },
        ] }] }),
      })),
    });
    return useStudioStore;
  });
  const menu = await openPublicationWorkspace(page);
  const canvas = menu.locator('.publication-document-canvas');
  const audit = () => canvas.evaluate((root) => {
    const paper = root.querySelector<HTMLElement>('.publication-document-paper');
    const notes = Array.from(root.querySelectorAll<HTMLElement>('[data-footnote-page]'));
    if (!paper || !notes.length) return ['no footnotes'];
    const paperStyle = getComputedStyle(paper);
    const pageHeight = Number.parseFloat(paperStyle.getPropertyValue('--omi-publication-page-height'));
    const pageGap = Number.parseFloat(paperStyle.getPropertyValue('--omi-publication-page-gap'));
    const pageStride = pageHeight + pageGap;
    const failures: string[] = [];
    for (const anchor of root.querySelectorAll<HTMLElement>('[data-omi-note]')) {
      const rect = anchor.getBoundingClientRect();
      const paperTop = paper.getBoundingClientRect().top;
      const pageIndex = Math.floor((rect.top - paperTop) / pageStride);
      const area = notes.find((note) => Number(note.dataset.footnotePage) === pageIndex);
      const note = area?.querySelector(`[data-publication-note-id="${anchor.dataset.noteId}"]`);
      if (!note || rect.bottom > area!.getBoundingClientRect().top + 1) failures.push(anchor.dataset.noteId!);
    }
    // Every text line, including lines without a note marker, must clear the note area.
    const walker = document.createTreeWalker(root.querySelector('.omi-continuous-tiptap-editor')!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.parentElement?.closest('[contenteditable="false"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(walker.currentNode);
      for (const rect of range.getClientRects()) {
        for (const area of notes) {
          const box = area.getBoundingClientRect();
          if (rect.top < box.bottom && rect.bottom > box.top + 1) failures.push(`text overlaps footnotes: ${walker.currentNode.textContent?.slice(0, 35)} at ${rect.top}..${rect.bottom}, notes ${area.dataset.footnotePage}: ${box.top}..${box.bottom}`);
        }
      }
    }
    return failures;
  });
  await expect.poll(audit).toEqual([]);
  const measuredNote = canvas.locator('.publication-page-footnotes--measure [data-publication-note-id="note-0"]');
  const printedNote = canvas.locator('[data-footnote-page] [data-publication-note-id="note-0"]');
  await expect(measuredNote.locator('strong')).toHaveText('Footnote 1. ');
  await expect(printedNote.locator('strong')).toHaveText('Footnote 1. ');
  // The plain body is identical: a formatting-only edit must invalidate the preview cache.
  await store.evaluate(useStudioStore => {
    useStudioStore.setState((state) => ({ manuscript: {
      ...state.manuscript, annotations: state.manuscript.annotations.map((note) => {
        if (note.id !== 'note-0') return note;
        const content = JSON.parse(note.bodyContent!);
        content.content[0].content[0].marks = [{ type: 'omiUnderline' }];
        return { ...note, bodyContent: JSON.stringify(content) };
      }),
    } }));
  });
  await store.dispose();
  await expect(measuredNote.locator('u')).toHaveText('Footnote 1. ');
  await expect(printedNote.locator('u')).toHaveText('Footnote 1. ');
  await expect.poll(audit).toEqual([]);
  for (const zoom of ['50', '100', '75', '100']) {
    await canvas.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption(zoom);
    await expect.poll(audit).toEqual([]);
  }
  const editor = canvas.locator('.omi-continuous-tiptap-editor');
  const firstNoteAnchor = canvas.locator('[data-omi-note][data-note-id="note-0"]').first();
  // Compare coordinates inside the paper: focusing a paragraph can scroll
  // the canvas, especially when the thumbnail panel reduces viewport height.
  const anchorTopInPaper = () => firstNoteAnchor.evaluate((anchor) => anchor.getBoundingClientRect().top - anchor.closest('.publication-document-paper')!.getBoundingClientRect().top);
  const firstNoteAnchorTopBeforeEdit = await anchorTopInPaper();
  await editor.locator('p').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.insertText('Additional content changes the page breaks. '.repeat(8));
  await expect.poll(anchorTopInPaper)
    .toBeGreaterThan(firstNoteAnchorTopBeforeEdit);
  await expect.poll(audit).toEqual([]);
  await expect(canvas.locator('[data-note-continuation]')).not.toHaveCount(0);
  await expect(canvas.locator('[data-note-continuation] .omi-publication-note-body em').first()).toContainText('A note belonging');
  await canvas.getByRole('button', { name: 'HTML5 visual editor', exact: true }).click();
  await expect(canvas.locator('.publication-document-html-notes u')).toHaveText('Footnote 1. ');
}
