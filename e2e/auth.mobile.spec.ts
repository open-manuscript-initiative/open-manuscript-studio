import { expect, test } from '@playwright/test';

import { installMockAndroidRuntime } from './support/mockAndroidRuntime';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('mobile account and language are available through the single menu', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const header = page.locator('.focus-header-top-row');
  await expect(header.getByRole('button', { name: 'Account', exact: true })).toHaveCount(0);
  await expect(header.getByRole('combobox', { name: 'Interface language', exact: true })).toHaveCount(0);
  await expect(header.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
  await header.getByRole('button', { name: 'Menu', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Menu', exact: true });
  const nav = dialog.getByRole('navigation', { name: 'Menu', exact: true });
  const toggle = dialog.getByRole('button', { name: 'Menu', exact: true });
  const signOut = nav.getByRole('button', { name: 'Sign out', exact: true });
  const account = nav.getByRole('button', { name: 'Account', exact: true });
  await expect(signOut).toBeInViewport({ ratio: 1 });
  await account.scrollIntoViewIfNeeded();
  await expect(signOut).toBeInViewport({ ratio: 1 });
  await account.click();
  await expect(nav).toBeHidden();
  await expect(dialog.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(dialog.locator('.studio-menu-content').getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
  await toggle.click();
  await nav.getByRole('button', { name: 'Interface language', exact: true }).click();
  await expect(dialog.getByRole('combobox', { name: 'Interface language', exact: true })).toBeVisible();
  await toggle.click();
  await nav.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();
});

test('Android offers sign out directly in the Hungarian menu for a focused role', async ({ page }) => {
  await installMockAndroidRuntime(page);
  await installMockStudioApi(page, { workflowRole: 'author' });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('button', { name: 'Interface language', exact: true }).click();
  await page.getByRole('combobox', { name: 'Interface language' }).selectOption('hu');
  const dialog = page.getByRole('dialog', { name: 'Menü', exact: true });
  await dialog.getByRole('button', { name: 'Menü', exact: true }).click();
  const navigation = dialog.getByRole('navigation', { name: 'Menü', exact: true });
  const signOut = navigation.getByRole('button', { name: 'Kijelentkezés', exact: true });
  await expect(signOut).toBeInViewport({ ratio: 1 });
  await signOut.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#login-email')).toBeEditable();
});

test('the responsive login and editor fit a phone viewport', async ({ page }) => {
  const api = await installMockStudioApi(page);

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const primaryHeader = page.locator('.focus-header-top-row');
  await expect(primaryHeader.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await expect(primaryHeader.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
  await expect(primaryHeader.getByRole('button', { name: 'Account', exact: true })).toHaveCount(0);
  await expect(primaryHeader.getByRole('combobox', { name: 'Interface language', exact: true })).toHaveCount(0);
  await expect(primaryHeader.getByRole('button', { name: 'Sign out', exact: true })).toHaveCount(0);
  await expect(page.locator('.focus-header-secondary-row').getByRole('button', { name: 'Search', exact: true })).toBeVisible();

  const menuTrigger = page.getByRole('button', { name: 'Menu', exact: true });
  const triggerPosition = await menuTrigger.boundingBox();
  expect(triggerPosition).not.toBeNull();
  await menuTrigger.click();

  const dialog = page.getByRole('dialog', { name: 'Menu', exact: true });
  const menuToggle = dialog.getByRole('button', { name: 'Menu', exact: true });
  const menuNavigation = dialog.getByRole('navigation', { name: 'Menu', exact: true });
  await expect(menuToggle).toBeVisible();
  await expect(menuNavigation).toBeVisible();
  const togglePosition = await menuToggle.boundingBox();
  expect(togglePosition).not.toBeNull();
  expect(Math.abs((togglePosition?.x ?? 0) - (triggerPosition?.x ?? 0))).toBeLessThanOrEqual(1);
  expect(Math.abs((togglePosition?.y ?? 0) - (triggerPosition?.y ?? 0))).toBeLessThanOrEqual(1);

  await expect(dialog.locator('.studio-menu-content')).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Document', exact: true })).not.toHaveAttribute('aria-current', 'page');

  await menuToggle.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();

  await menuTrigger.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'References', exact: true }).click();
  await expect(dialog.locator('.studio-menu-content')).toBeVisible();
  await expect(menuNavigation).toBeHidden();

  await menuToggle.click();
  await expect(menuNavigation).toBeVisible();
  await dialog.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();

  const searchTrigger = page.locator('.focus-header-secondary-row').getByRole('button', { name: 'Search', exact: true });
  const searchTriggerPosition = await searchTrigger.boundingBox();
  expect(searchTriggerPosition).not.toBeNull();
  await searchTrigger.click();

  const searchClose = page.getByRole('button', { name: 'Close search', exact: true });
  await expect(searchClose).toBeVisible();
  const searchClosePosition = await searchClose.boundingBox();
  expect(searchClosePosition).not.toBeNull();
  expect(Math.abs((searchClosePosition?.x ?? 0) - (searchTriggerPosition?.x ?? 0))).toBeLessThanOrEqual(1);
  expect(Math.abs((searchClosePosition?.y ?? 0) - (searchTriggerPosition?.y ?? 0))).toBeLessThanOrEqual(1);
  await searchClose.click();
  await expect(page.getByRole('search', { name: 'Find' })).toBeHidden();

  expect(api.unhandledRequests).toEqual([]);
});

test('native sign-out retries the original session after reload and clears it only on confirmation', async ({ page }) => {
  test.setTimeout(90_000);
  await installMockAndroidRuntime(page);
  await installMockStudioApi(page, { authenticated: true });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'isTauri', { value: true });
    localStorage.setItem('omi-studio-ui-installation-v1', JSON.stringify({ active: 'en', locales: ['en'] }));
    if (!sessionStorage.getItem('mock-session-seeded')) {
      localStorage.setItem('omi_native_session_token', 'synthetic-session');
      sessionStorage.setItem('mock-session-seeded', '1');
    }
  });
  const attempts: (string | null)[] = [];
  await page.route('**/api/auth/logout', async route => {
    attempts.push(await route.request().headerValue('authorization'));
    if (attempts.length === 1) return route.abort('failed');
    await route.fallback();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('server has not confirmed');
  await page.reload();
  await page.getByRole('button', { name: 'Retry sign-out' }).click();
  await expect(page.locator('#login-email')).toBeEditable();
  expect(attempts).toEqual(['Bearer synthetic-session', 'Bearer synthetic-session']);
  expect(await page.evaluate(() => localStorage.getItem('omi_native_session_token'))).toBeNull();
});
