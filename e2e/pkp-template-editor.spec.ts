import { expect, test } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';

for (const system of ['OJS', 'OMP'] as const) {
  test(`${system} template draft previews metadata and can be saved without editing the publication`, async ({ page }) => {
    await installMockStudioApi(page, { authenticated: true });
    await page.goto('/');
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    const previous = await page.evaluate(async (source) => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const connect = { protocol: 'omi-integration/1', installation: { installationId: 'publisher' }, context: { externalId: '2', name: { en: 'Example Review' } } };
      let manuscript;
      if (source === 'OJS') {
        const { createJournalIssueFromOjsHandoff } = await import('/src/integrations/ojs/importOjsIssue.ts');
        manuscript = createJournalIssueFromOjsHandoff({ ...connect, profile: 'omi-integration/1/ojs', kind: 'issue',
          issue: { externalId: '3', published: false, volume: 12, number: 2, year: 2027, printIssn: '1234-5679' }, sections: [] }, 'en');
      } else {
        const { createVolumeFromOmpHandoff } = await import('/src/integrations/omp/importOmpVolume.ts');
        manuscript = createVolumeFromOmpHandoff({ ...connect, profile: 'omi-integration/1/omp', kind: 'volume',
          volume: { externalId: '3', publicationExternalId: '4', primaryLocale: 'en', title: { en: 'Example Book' } },
          publicationMatter: { series: { title: { en: 'Modern History' }, position: 3 } },
          workType: 'authored-work', mode: 'full-manuscript', contributors: [], chapters: [],
          sources: [{ chapterExternalId: null, sourceDocument: { kind: 'docx', fileExternalId: '9', paragraphs: [{ text: 'Book body' }] } }] }, 'en');
      }
      useStudioStore.getState().loadManuscript(manuscript);
      return JSON.stringify(manuscript.extensions);
    }, system);
    const switcher = page.locator('.focus-workspace-switcher:visible');
    await switcher.getByRole('button', { name: /^Workspace:/ }).click();
    await switcher.locator('[data-workspace-option="publication"]').click();
    const panel = page.locator('[data-integrated-publication-workspace] .publication-template-panel');
    await panel.locator(':scope > summary').click();
    await expect(panel.getByRole('combobox', { name: 'Publication template', exact: true })).toHaveValue(system === 'OJS' ? 'omi-ojs-journal-issue' : 'omi-omp-volume');
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    const draft = page.getByRole('dialog', { name: 'Publication templates', exact: true });
    await draft.getByRole('tab', { name: 'Title page', exact: true }).click();
    await draft.getByLabel('Preview metadata fields').check();
    await expect(draft.locator('.omi-matter-base-text')).toContainText(system === 'OJS' ? 'Example Review' : 'Example Book');
    if (system === 'OJS') await expect(draft.locator('.omi-matter-base-text')).toContainText('12 / 2 / 2027');
    await draft.getByLabel('Preview metadata fields').uncheck();
    await draft.getByRole('button', { name: 'Add text frame', exact: true }).click();
    const frame = draft.getByRole('textbox', { name: 'Text frame content', exact: true });
    await frame.fill(system === 'OJS' ? '[omi:volume] / [omi:number]' : '[omi:series] / [omi:series-number]');
    await draft.getByLabel('Preview metadata fields').check();
    await expect(draft.locator('.omi-matter-frame-text')).toContainText(system === 'OJS' ? '12 / 2' : 'Modern History / 3');
    await draft.getByLabel('Template name', { exact: true }).fill('Reusable ' + system);
    await draft.getByLabel('Trim width (mm)').fill('161');
    await draft.getByLabel('Trim width (mm)').press('Tab');
    await draft.getByRole('button', { name: 'Save as new template' }).click();
    await expect(draft).not.toBeVisible();
    await expect(panel.getByRole('combobox').locator('option:checked')).toHaveText('Reusable ' + system);
    expect(await page.evaluate(async () => JSON.stringify((await import('/src/app/useStudioStore.ts')).useStudioStore.getState().manuscript.extensions))).toBe(previous);
    await panel.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(draft.getByLabel('Trim width (mm)')).toHaveValue('161');
    await draft.getByLabel('Template name', { exact: true }).fill('Discard this');
    await draft.getByRole('button', { name: 'Cancel' }).click();
    await expect(panel.getByRole('combobox').locator('option:checked')).toHaveText('Reusable ' + system);
  });
}
