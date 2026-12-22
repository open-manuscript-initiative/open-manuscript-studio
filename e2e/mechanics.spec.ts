import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('mechanics recalculates loads, isolates cases and inserts only reviewed results', async ({ page }) => {
  const activeModuleIds = ['org.omi.mechanics'];
  await installMockStudioApi(page);
  await page.route('**/api/v1/modules/policy?*', (route) =>
    route.fulfill({
      json: {
        workspaceId: 'default',
        revision: 1,
        enabledModuleIds: activeModuleIds,
        activeModuleIds,
      },
    }),
  );
  await page.addInitScript((ids) => {
    localStorage.setItem(
      'omi:studio-module-preferences:v1:user%3Ae2e-editor:default',
      JSON.stringify({ version: 1, activeModuleIds: ids }),
    );
  }, activeModuleIds);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const toggle = page.locator('.focus-research-button');
  await toggle.click();
  const panel = page.locator('#omi-research-dock .mechanics');
  await expect(panel.locator('output')).toContainText('18 kN·m');
  await panel.getByRole('button', { name: /Expand workspace/ }).click();
  const dialog = page.getByRole('dialog', { name: /Beam 1|Imported beam/ });
  await expect(dialog.getByRole('img')).toBeVisible();
  const svgDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'SVG' }).click();
  expect((await svgDownload).suggestedFilename()).toEqual('beam-1.svg');
  const analysis = dialog.getByRole('combobox', { name: 'Analysis' });
  await analysis.selectOption('dynamic');
  await expect(dialog.locator('output')).toContainText('13.0296');
  await expect(dialog.locator('output')).toContainText('-3.85714');
  await dialog.getByRole('slider', { name: /^t =/ }).fill('0.25');
  await expect(dialog).toContainText('t = 0.05 s');
  await expect(dialog).toContainText('a(t)');
  await dialog.getByLabel('E [GPa]').fill('0');
  await expect(dialog.locator('output')).toHaveCount(0);
  await dialog.getByLabel('E [GPa]').fill('210');
  const femDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'FEM · SVG' }).click();
  expect((await femDownload).suggestedFilename()).toEqual('beam-1-fem.svg');
  const caseDownload = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Case JSON' }).click();
  const imported = await (await caseDownload).path();
  // A project and an individual case have separate file pickers. Exercise the
  // case import control rather than selecting either hidden input by position.
  const casePicker = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Import JSON', exact: true }).click();
  await (await casePicker).setFiles(imported);
  await expect(dialog.getByRole('combobox', { name: 'Case name' }).locator('option')).toHaveCount(2);
  await expect(analysis).toHaveValue('dynamic');
  await expect(dialog.locator('output')).toContainText('13.0296');
  await dialog.getByRole('textbox', { name: 'Case name' }).fill('Imported beam');
  await dialog.getByRole('combobox', { name: 'Case name' }).selectOption({ index: 0 });
  await analysis.selectOption('static');
  await dialog.getByRole('button', { name: /Close/ }).click();
  await panel.getByLabel('Fy [kN]').fill('');
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel.locator('output')).toHaveCount(0);
  await panel.getByLabel('Fy [kN]').fill('-8,5');
  await expect(panel.locator('output')).toContainText('12.75 kN·m');
  await panel.getByLabel('Source or calculation reference').fill('Statics notebook 5');
  const publication = panel.locator('.research-publication');
  await publication.getByRole('button', { name: 'Prepare public export', exact: true }).click();
  const prepare = publication.getByRole('button', { name: 'Preview exact output', exact: true });
  await expect(prepare).toBeDisabled();
  await publication.getByRole('checkbox', { name: 'x [m]', exact: true }).check();
  await publication.getByRole('checkbox', { name: 'Fy [kN]', exact: true }).check();
  await publication.getByRole('checkbox', { name: /^1 · reaction/ }).check();
  await prepare.click();
  const publicSave = publication.getByRole('button', { name: 'Save approved public JSON', exact: true });
  await expect(publicSave).toBeDisabled();
  const previewText = (await publication.locator('pre').textContent())!;
  expect(JSON.parse(previewText).projection).toEqual({ kind: 'result-table',
    columns: [{ label: 'x', unit: 'm' }, { label: 'Fy', unit: 'kN' }], rows: [[0, 4.25]] });
  expect(previewText).not.toContain('Statics notebook 5');
  await publication.getByRole('checkbox', { name: 'I reviewed this exact output, including identifying data, and approve it for public release.', exact: true }).check();
  const publicFile = page.waitForEvent('download');
  await publicSave.click();
  expect(await readFile((await (await publicFile).path())!, 'utf8')).toBe(previewText);
  await publication.getByRole('button', { name: 'Close review', exact: true }).click();

  await panel.getByRole('combobox', { name: 'Model', exact: true }).selectOption('truss');
  await panel.getByRole('button', { name: /New case/ }).click();
  await expect(panel.locator('output')).toContainText('Compression');
  await panel.getByRole('combobox', { name: 'Analysis' }).selectOption('elastic');
  await expect(panel.getByRole('img')).toHaveCount(2);
  await expect(panel.locator('output')).toContainText('-0.5 MPa');
  await toggle.click();
  await toggle.click();
  await expect(panel.locator('output')).toContainText('Compression');
  const cases = panel.getByRole('combobox', { name: 'Case name' });
  await cases.selectOption({ index: 1 });
  await panel.locator('summary').filter({ hasText: 'New case from this cut' }).click();
  await panel.getByRole('button', { name: /Section, bending and buckling · Left/ }).click();
  await expect(panel.locator('output')).toContainText('σmin = -27 MPa');
  await expect(panel.locator('output')).toContainText('Ncr =');
  await expect(panel.getByRole('img')).toBeVisible();
  await cases.selectOption({ index: 1 });
  await panel.locator('summary').filter({ hasText: 'New case from this cut' }).click();
  await panel.getByRole('button', { name: /Plane stress · Mohr circle · Right/ }).click();
  await expect(panel.locator('output')).toContainText('σ₁ = 0.45');
  await panel.getByLabel('ν', { exact: true }).fill('0.5');
  await expect(panel.getByRole('alert')).toBeVisible();
  await panel.getByLabel('ν', { exact: true }).fill('0,3');
  await expect(panel.getByRole('img')).toBeVisible();
  for (const [model, value] of [
    ['shaft', 'τ(D/2)'],
    ['thermal', '1.44 mm'],
    ['plastic', 'Mp = 235'],
  ]) {
    await panel.getByRole('combobox', { name: 'Model', exact: true }).selectOption(model);
    await panel.getByRole('button', { name: /New case/ }).click();
    await expect(panel.locator('output')).toContainText(value);
    await expect(panel.getByRole('img')).toBeVisible();
  }
  const projectDownload = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Save project JSON' }).click();
  const projectFile = await (await projectDownload).path();
  const exported = JSON.parse(await readFile(projectFile, 'utf8'));
  expect(exported.version).toBe('0.1.0');
  expect(exported.resources[0].schemaVersion).toBe('2');
  expect(exported.resources[0].inline.cases.map((item: { version: number }) => item.version)).toEqual([
    1, 1, 1, 2, 2, 2, 2, 2,
  ]);
  page.once('dialog', (prompt) => prompt.accept());
  await panel.getByRole('button', { name: 'New project', exact: true }).click();
  await expect(panel.getByRole('combobox', { name: 'Case name' }).locator('option')).toHaveCount(1);
  const projectPicker = page.waitForEvent('filechooser');
  await panel.getByRole('button', { name: 'Open project JSON' }).click();
  page.once('dialog', (prompt) => prompt.accept());
  await (await projectPicker).setFiles(projectFile);
  await expect(panel.getByRole('combobox', { name: 'Case name' }).locator('option')).toHaveCount(8);
  await expect(panel.locator('output')).toContainText('Mp = 235');
  await toggle.click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  const menu = page.locator('.focus-insert-menu-popover');
  await menu
    .locator('summary')
    .filter({ hasText: /^Research modules$/ })
    .click();
  await menu.getByRole('button', { name: 'Select saved excerpt: Mechanics' }).click();
  const preview = menu.locator('.omi-module-excerpt-preview');
  await preview.locator('select').selectOption({ label: 'Beam 1' });
  await expect(preview).toContainText('12.75 kN·m');
  await expect(preview.locator('button')).toBeDisabled();
  await preview.getByRole('checkbox').check();
  await preview.locator('button').click();
  await expect(page.locator('.omi-continuous-tiptap-editor').first()).toContainText('Statics notebook 5');
});
