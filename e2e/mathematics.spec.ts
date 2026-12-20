import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
test(`mathematics inserts and edits validated equations at ${viewport.width}px`, async ({ page }) => {
  await page.setViewportSize(viewport);
  await installMockStudioApi(page);
  await page.addInitScript(() => {
    localStorage.setItem('omi:studio-module-preferences:v1:user%3Ae2e-editor:default',
      JSON.stringify({ version: 1, activeModuleIds: ['org.omi.mathematics'] }));
  });
  await page.goto('/');
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  const popover = page.locator('.focus-insert-menu-popover');
  await popover.locator('summary').filter({ hasText: /^Research modules$/ }).click();
  await popover.locator('summary').filter({ hasText: /^Mathematics$/ }).click();
  const input = popover.getByLabel('LaTeX equation');
  await input.fill('x_{');
  await expect(popover.getByRole('alert')).toContainText('Invalid or unsupported LaTeX');
  await expect(popover.getByRole('button', { name: 'Insert equation' })).toBeDisabled();
  await input.fill('x_i^2');
  await expect(popover.locator('msubsup')).toHaveCount(1);
  await popover.getByRole('button', { name: 'Insert equation' }).click();
  await expect(popover).toBeHidden();
  const equation = page.locator('.omi-equation-block').first();
  await expect(equation.getByLabel('LaTeX equation')).toHaveValue('x_i^2');
  await equation.getByLabel('LaTeX equation').fill('\\sqrt[3]{x}');
  await expect(equation.locator('mroot')).toHaveCount(1);
});

}

test('mathematics insertion follows module activation instead of the generic equation button', async ({ page }) => {
  await installMockStudioApi(page);
  await page.goto('/');
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  const popover = page.locator('.focus-insert-menu-popover');
  await expect(popover.getByRole('button', { name: 'Equation', exact: true })).toHaveCount(0);
  await expect(popover.getByRole('button', { name: 'Insert equation' })).toHaveCount(0);
});

for (const width of [1440, 390]) {
  test('function plot validates, inserts and edits a vector chart at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await installMockStudioApi(page);
    await page.addInitScript(() => {
      localStorage.setItem('omi:studio-module-preferences:v1:user%3Ae2e-editor:default',
        JSON.stringify({ version: 1, activeModuleIds: ['org.omi.mathematics'] }));
    });
    await page.goto('/');
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    const menu = page.locator('.focus-insert-menu-popover');
    await menu.locator('summary').filter({ hasText: /^Research modules$/ }).click();
    await menu.locator('summary').filter({ hasText: /^Mathematics$/ }).click();
    await menu.getByRole('button', { name: 'Function plot', exact: true }).click();
    const form = menu.locator('.omi-plot-editor');
    await form.getByLabel('Functions (one per line)').fill('window.alert()');
    await expect(form.getByRole('alert')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Insert function plot' })).toBeDisabled();
    await form.getByRole('button', { name: '1/x' }).click();
    await form.getByLabel('X-axis label').fill('Time');
    await form.getByLabel('Chart title').fill('Reciprocal');
    await expect(form.locator('svg')).toBeVisible();
    expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await form.getByRole('button', { name: 'Insert function plot' }).click();
    const chart = page.locator('.omi-continuous-tiptap-editor .omi-chart-block').first();
    const svg = chart.locator('svg[data-chart-type="function"]').first();
    await expect(svg).toHaveAccessibleName(/Reciprocal.*1\/x/);
    await expect(svg).toContainText('Time');
    expect((await svg.locator('path').first().getAttribute('d'))?.match(/M/g)).toHaveLength(2);
    await chart.getByRole('button', { name: 'Function plot' }).click();
    await chart.getByLabel('Functions (one per line)').fill('x^2\n-x');
    await chart.getByRole('button', { name: 'Update plot' }).click();
    await expect(svg).toHaveAccessibleName(/Reciprocal.*x\^2, -x/);
    await expect(chart.locator('.omi-plot-editor')).toHaveCount(0);
  });
}
