import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { createVersionedTestManuscript } from '../tests/testManuscriptFixture';
import { buildDocxExport } from '../src/services/exportDocx';
import { buildOdtExport } from '../src/services/exportOdt';
import { buildOmiContainer } from '../src/services/omiContainer';
import { createBlankManuscript } from '../src/document/createBlankManuscript';

async function openDocumentMenu(page: Page) {
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Manuscript menu' })
    .getByRole('button', { name: 'Document', exact: true }).click();
}

for (const width of [1440, 393]) {
  for (const format of ['docx', 'odt', 'pdf'] as const) {
    test(`${format} import explains confirmation then reveals the editor (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 851 });
      await installMockStudioApi(page);
      if (format === 'pdf') {
        // The conversion service is outside this UI regression; exercise its
        // real queued/poll/result client with a deterministic response.
        await page.route('**/api/import/pdf**', async (route) => {
          const payload = route.request().url().endsWith('/result')
            ? { result: {
              source: { fileName: 'candidate.pdf', pageCount: 1, kind: 'text' },
              title: 'Test manuscript',
              blocks: [{ kind: 'paragraph', text: 'Test paragraph.', page: 1, confidence: 1 }],
              warnings: [],
              stats: { headings: 0, paragraphs: 1, footnotes: 0, removedRunningHeaders: 0 },
            } }
            : { job: { id: 'test-pdf', status: 'completed', pagesProcessed: 1, pagesTotal: 1 } };
          await route.fulfill({ json: payload });
        });
      }
      await signInToStudio(page);
      await page.getByRole('button', { name: /^New OMI study/ }).click();
      await openDocumentMenu(page);
      const manuscript = createVersionedTestManuscript();
      const bytes = format === 'docx' ? buildDocxExport(manuscript).bytes
        : format === 'odt' ? buildOdtExport(manuscript).bytes
          : new TextEncoder().encode('%PDF-1.7\nSynthetic UI fixture');
      if (format === 'pdf') await page.getByLabel('PDF import processing location').selectOption('server');
      const input = page.locator(`input[type="file"][accept^=".${format}"]`);
      if (format === 'pdf') await expect(input).toBeEnabled();
      const file = { name: `candidate.${format}`, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) };
      await input.setInputFiles(file);
      const review = page.getByRole('region', { name: 'Review import source', exact: true });
      await expect(review.getByRole('heading')).toBeFocused();
      await expect(review.getByRole('heading')).toBeInViewport();
      await expect(review.getByRole('status')).toContainText('confirmation is still required');
      await expect(review).toContainText('Then click “Create manuscript”');
      const confirm = review.getByRole('button', { name: 'Create manuscript', exact: true });
      await expect(confirm).toBeDisabled();

      // Cancelling preparation leaves the current document and menu in place.
      await review.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(review).toHaveCount(0);
      await expect(page.getByRole('dialog', { name: 'Manuscript menu' })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Test manuscript', exact: true })).toHaveCount(0);
      await input.setInputFiles(file);
      await expect(review.getByRole('heading')).toBeFocused();
      if (width === 1440) {
        await review.getByRole('combobox', { name: 'Import purpose' }).selectOption('own-work');
      } else {
        await review.getByRole('checkbox', { name: /^I checked the source/ }).check();
      }
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(page.getByRole('dialog', { name: 'Manuscript menu' })).toHaveCount(0);
      await expect(page.locator('section.editor')).toContainText('Test paragraph.');
      await expect(page.getByRole('tab', { name: 'Test manuscript', exact: true })).toBeVisible();
    });
  }

  for (const format of ['docx', 'odt', 'pdf'] as const) {
    for (const role of ['editor', 'author'] as const) {
      test(`${role} ${format} import controls attribution and preserves a paragraph opening (${width}px)`, async ({ page }) => {
        await page.setViewportSize({ width, height: 851 });
        await installMockStudioApi(page, { workflowRole: role });
        if (format === 'pdf') {
          await page.route('**/api/import/pdf**', async route => {
            await route.fulfill({ json: route.request().url().endsWith('/result') ? { result: {
              source: { fileName: 'candidate.pdf', pageCount: 1, kind: 'text' },
              title: 'Test manuscript', blocks: [{ kind: 'paragraph', text: 'Opening body paragraph.', page: 1, confidence: 1 }],
              warnings: [], stats: { headings: 0, paragraphs: 1, footnotes: 0, removedRunningHeaders: 0 },
            } } : { job: { id: 'test-pdf', status: 'completed', pagesProcessed: 1, pagesTotal: 1 } } });
          });
        }
        await signInToStudio(page);
        await page.getByRole('button', { name: /^New OMI study/ }).click();
        await openDocumentMenu(page);
        const manuscript = createBlankManuscript({ kind: 'study', locale: 'en', title: 'Test manuscript' });
        manuscript.sections = [{ id: 'body-section', title: '', blocks: [{ id: 'body', type: 'paragraph', content: 'Opening body paragraph.' }] }];
        const bytes = format === 'docx' ? buildDocxExport(manuscript).bytes
          : format === 'odt' ? buildOdtExport(manuscript).bytes : new TextEncoder().encode('%PDF-1.7\nFixture');
        if (format === 'pdf') await page.getByLabel('PDF import processing location').selectOption('server');
        if (format === 'pdf') await expect(page.locator('input[type="file"][accept^=".pdf"]')).toBeEnabled();
        await page.locator(`input[type="file"][accept^=".${format}"]`).setInputFiles({
          name: `candidate.${format}`, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes),
        });
        const review = page.getByRole('region', { name: 'Review import source', exact: true });
        await expect(review.getByRole('combobox', { name: 'Import purpose' })).toHaveValue(role === 'editor' ? 'editorial' : 'own-work');
        const confirm = review.getByRole('button', { name: 'Create manuscript', exact: true });
        await expect(confirm).toBeEnabled();
        const includeSource = role === 'author' && width === 1440;
        if (role === 'author') {
          const toggle = review.getByRole('checkbox', { name: 'Include source at the beginning of the document' });
          await expect(toggle).not.toBeChecked();
          await toggle.check();
          await review.getByRole('textbox', { name: 'Source', exact: true }).fill('');
          await expect(confirm).toBeDisabled();
          await review.getByRole('textbox', { name: 'Source', exact: true }).fill('Earlier edition');
          await expect(confirm).toBeEnabled();
          if (!includeSource) await toggle.uncheck();
        } else await expect(review.getByRole('textbox')).toHaveCount(0);
        await confirm.click();
        const editor = page.locator('section.editor');
        await expect(editor).toContainText('Opening body paragraph.');
        if (includeSource) await expect(editor).toContainText('Source: Earlier edition');
        else await expect(editor).not.toContainText('Source:');
        await expect(editor.locator('.tiptap h1, .tiptap h2, .tiptap h3')).toHaveCount(0);
      });
    }
  }

  test(`opening a saved cloud manuscript reveals the editor (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 851 });
    const manuscript = createVersionedTestManuscript();
    const packed = await buildOmiContainer(manuscript);
    await installMockStudioApi(page, { savedDocuments: [{
      id: 'saved-test', title: 'Test manuscript', connectionName: 'Test cloud',
      createdAt: '2026-08-07T12:00:00.000Z', sizeBytes: String(packed.bytes.length),
      locationUrl: null, providerPath: '/test.omi',
    }] });
    await page.route('**/api/backups/saved-test/content', (route) => route.fulfill({ body: Buffer.from(packed.bytes) }));
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await openDocumentMenu(page);
    page.once('dialog', (dialog) => dialog.accept());
    await page.locator('[data-profile-saved-documents="true"]')
      .getByRole('button', { name: 'Open in Studio', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Manuscript menu' })).toHaveCount(0);
    await expect(page.locator('section.editor')).toContainText('Test paragraph.');
  });
}


test('canonical Word fixture: imported underline is recognized, removed and reapplied by the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await openDocumentMenu(page);
  await page.locator('input[type="file"][accept^=".docx"]').setInputFiles('tests/fixtures/omi-formatting-master-test.docx');
  const review = page.getByRole('region', { name: 'Review import source', exact: true });
  await review.getByRole('combobox', { name: 'Import purpose' }).selectOption('own-work');
  await review.getByRole('button', { name: 'Create manuscript', exact: true }).click();
  const editor = page.locator('section.editor');
  const paragraph = editor.locator('.tiptap p').filter({ hasText: 'C03 |' });
  await expect(paragraph).toBeVisible();
  const underlined = paragraph.locator('u[data-omi-underline]');
  await expect(underlined).toHaveCount(1);
  await underlined.scrollIntoViewIfNeeded();
  await underlined.click();
  await underlined.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  const toolbar = page.locator('.omi-rich-text-toolbar');
  const underline = toolbar.getByRole('button', { name: 'Underline', exact: true });
  await expect(underline).toHaveAttribute('aria-pressed', 'true');
  await underline.click();
  await expect(underlined).toHaveCount(0);
  await expect(paragraph).toContainText('Árvíztűrő tükörfúrógép – Manuscript 123');
  await expect(underline).toHaveAttribute('aria-pressed', 'false');
  await underline.click();
  await expect(underlined).toHaveCount(1);
});


const canonicalLanguageTags = ['hu-HU', 'de-DE', 'en-GB', 'el-GR', 'he-IL', 'ar-SA'];
for (const [index, tag] of canonicalLanguageTags.entries()) {
  const id = 'N0' + (index + 1);
  test(`canonical Word fixture: ${id} ${tag} language mark can be changed and cleared in the shared toolbar`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await openDocumentMenu(page);
    await page.locator('input[type="file"][accept^=".docx"]').setInputFiles('tests/fixtures/omi-formatting-master-test.docx');
    const review = page.getByRole('region', { name: 'Review import source', exact: true });
    await review.getByRole('combobox', { name: 'Import purpose' }).selectOption('own-work');
    await review.getByRole('button', { name: 'Create manuscript', exact: true }).click();
    const paragraph = page.locator('section.editor .tiptap p').filter({ hasText: id + ' |' });
    const marked = paragraph.locator('span[data-omi-language="' + tag + '"]');
    await expect(marked).toHaveCount(1);
    const sample = await marked.textContent();
    expect(sample).toBeTruthy();

    const toolbar = page.locator('.omi-rich-text-toolbar');
    const more = toolbar.getByRole('button', { name: 'More text tools', exact: true });
    const language = toolbar.locator('.omi-rich-text-language-editor');
    const select = language.locator('select');
    async function selectLanguageRange(target: typeof marked, expected: string) {
      await target.scrollIntoViewIfNeeded();
      await target.click();
      await target.evaluate(element => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = document.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
      });
      await expect(more).toBeVisible();
      // Refresh the expanded panel from the current selection, not its previous draft.
      if (await language.isVisible()) await more.click();
      await more.click();
      await expect(select).toHaveValue(expected);
    }

    await selectLanguageRange(marked, tag);
    const alternative = await select.locator('option').evaluateAll((options, old) =>
      options.map(option => (option as HTMLOptionElement).value).find(value => value !== old), tag);
    expect(alternative, 'An alternative document language is needed to test editing').toBeTruthy();
    if (!alternative) throw new Error('No alternative document language');
    await select.selectOption(alternative);
    await language.getByRole('button', { name: 'Apply', exact: true }).click();
    const changed = paragraph.locator('span[data-omi-language="' + alternative + '"]');
    await expect(changed).toHaveCount(1);
    await expect(marked).toHaveCount(0);
    await expect(changed).toHaveText(sample!);

    // Applying a mark can replace the selected DOM range and dismiss the
    // contextual toolbar. Select the newly rendered range as a user would,
    // then exercise the actual removal command rather than assuming the old
    // menu is still open.
    await selectLanguageRange(changed, alternative);
    const remove = language.getByRole('button', { name: 'Remove language mark', exact: true });
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(paragraph.locator('span[data-omi-language]')).toHaveCount(0);
    await expect(paragraph).toContainText(sample!);
  });
}
