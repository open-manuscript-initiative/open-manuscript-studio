import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { researchUpgrade } from '../tests/research-upgrade.mjs';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('RC13 research projects and preferences reopen in Studio and survive a second launch', async ({ page }) => {
  await installMockStudioApi(page);
  const modules = ['org.omi.genealogy', 'org.omi.statistical-analysis'];
  await page.route('**/api/v1/modules/**', route => route.fulfill({ json: {
    workspaceId: 'default', revision: 1, enabledModuleIds: modules, activeModuleIds: modules,
  } }));
  await page.goto('/');
  await researchUpgrade(page, true);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  for (const secondLaunch of [false, true]) {
    if (secondLaunch) await page.reload();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.locator('[data-modules-navigation="true"]').click();
    const tree = page.getByRole('region', { name: 'Family tree', exact: true });
    await expect(tree.locator('.genealogy-node')).toHaveCount(2);
    await expect(tree.locator('.genealogy-node').filter({ hasText: 'Írnok B' })).toHaveCount(1);
    await expect(page.locator('.discipline-workspace__grid input').first()).toHaveValue('Források száma');
    await researchUpgrade(page);
  }
});

const keyPrefix = 'omi:discipline-workspace:v1:user%3Ae2e-editor:default:org.omi.';
const archaeologyKey = keyPrefix + 'archaeology';
const project = { project: 'Excavation', site: '', country: '', coordinates: '', contexts: [] };

async function prepareResearch(page: Page, ids = ['archaeology']) {
  await installMockStudioApi(page);
  const modules = ids.map(id => 'org.omi.' + id);
  await page.route('**/api/v1/modules/**', route => route.fulfill({ json: {
    workspaceId: 'default', revision: 1, enabledModuleIds: modules, activeModuleIds: modules,
  } }));
  await page.goto('/');
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
}

async function openResearch(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.locator('[data-modules-navigation="true"]').click();
  await expect(page.locator('.discipline-workspace').first()).toBeVisible();
}

for (const [kind, raw] of [
  ['incomplete', '  { "project": "Excavation", "contexts": [] }  '],
  ['broken', '{"project":'],
  ['unsupported', JSON.stringify({ ...project, schemaVersion: 99 })],
]) {
  test(`archaeology protects ${kind} local data until confirmed reset`, async ({ page }) => {
    await prepareResearch(page);
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [archaeologyKey, raw]);
    await openResearch(page);
    const stored = () => page.evaluate(key => localStorage.getItem(key), archaeologyKey);
    expect(await stored()).toBe(raw);
    const recovery = page.locator('.discipline-workspace [role="alert"]');
    await expect(recovery).toContainText(kind === 'unsupported' ? 'unsupported version' : 'invalid');
    const download = page.waitForEvent('download');
    await recovery.getByRole('button', { name: 'Download original' }).click();
    const file = await download;
    expect(await readFile(await file.path(), 'utf8')).toBe(raw);
    const reset = recovery.getByRole('button', { name: 'Reset workspace' });
    await reset.click();
    await recovery.getByRole('button', { name: 'Cancel' }).click();
    expect(await stored()).toBe(raw);
    await reset.click();
    await recovery.getByRole('button', { name: 'Confirm reset' }).click();
    const input = page.locator('.discipline-workspace__grid input').first();
    await expect(input).toHaveValue('');
    expect(await stored()).toBeNull();
    await input.fill('New study');
    await expect.poll(async () => JSON.parse((await stored()) ?? '{}').project).toBe('New study');
  });
}

test('all other discipline panels retain damaged data alongside a valid archaeology workspace', async ({ page }) => {
  const others = [
    'musicology', 'social-research-methods', 'legal-sources', 'research-reproducibility',
    'spatial-research', 'experimental-laboratory', 'literary-studies', 'psychology',
  ];
  await prepareResearch(page, ['archaeology', ...others]);
  const keys = others.map(id => (id === 'musicology' ? 'omi:musicology:v1:' : '') + keyPrefix + id);
  keys.push('omi:cultural-heritage:v1:' + keyPrefix + 'cultural-heritage');
  const originals = Object.fromEntries(keys.map(key => [key, '  {"incomplete":true}  ']));
  originals[archaeologyKey] = JSON.stringify(project, null, 2);
  await page.evaluate(entries => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
  }, originals);
  await openResearch(page);
  const input = page.locator('[data-module-id="org.omi.archaeology"] .discipline-workspace__grid input').first();
  await expect(input).toHaveValue(project.project);
  await expect(page.getByRole('button', { name: 'Download original' })).toHaveCount(keys.length);
  expect(await page.evaluate(ids => Object.fromEntries(ids.map(key => [key, localStorage.getItem(key)])),
    Object.keys(originals))).toEqual(originals);
});

test('a reset cannot remove a newer record and opening a fresh nested workspace makes no writes', async ({ page }) => {
  await prepareResearch(page);
  await page.evaluate(key => localStorage.setItem(key, ''), archaeologyKey);
  await openResearch(page);
  const recovery = page.locator('.discipline-workspace [role="alert"]');
  await recovery.getByRole('button', { name: 'Reset workspace' }).click();
  const newer = JSON.stringify(project, null, 2);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [archaeologyKey, newer]);
  await recovery.getByRole('button', { name: 'Confirm reset' }).click();
  const input = page.locator('.discipline-workspace__grid input').first();
  await expect(input).toHaveValue(project.project);
  expect(await page.evaluate(key => localStorage.getItem(key), archaeologyKey)).toBe(newer);
  await input.fill('Revised');
  await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)!).project, archaeologyKey)).toBe('Revised');
  expect(await page.evaluate(key => localStorage.getItem(key), 'omi:cultural-heritage:v1:' + keyPrefix + 'cultural-heritage')).toBeNull();
});

test('blocked storage can be retried and an edit conflict preserves both versions', async ({ page }) => {
  await prepareResearch(page);
  await page.evaluate(key => {
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (id) {
      if (id === key) throw new DOMException('Storage blocked', 'SecurityError');
      return read.call(this, id);
    };
    window.addEventListener('restore-storage', () => { Storage.prototype.getItem = read; }, { once: true });
  }, archaeologyKey);
  await openResearch(page);
  const alert = page.locator('.discipline-workspace [role="alert"]');
  await expect(alert).toContainText('Storage could not be read');
  await expect(alert.getByRole('button', { name: 'Reset workspace' })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('restore-storage')));
  await alert.getByRole('button', { name: 'Try again' }).click();
  const input = page.locator('.discipline-workspace__grid input').first();
  await expect(input).toHaveValue('');
  const other = JSON.stringify(project);
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [archaeologyKey, other]);
  await input.fill('Local edits');
  const download = page.waitForEvent('download');
  await alert.getByRole('button', { name: 'Download changes' }).click();
  const file = await download;
  expect(JSON.parse(await readFile(await file.path(), 'utf8')).project).toBe('Local edits');
  expect(await page.evaluate(key => localStorage.getItem(key), archaeologyKey)).toBe(other);
});
