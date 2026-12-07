import { expect, type Page } from '@playwright/test';

export async function switchEditorWorkspace(page: Page, mode: 'manuscript' | 'publication') {
  const switcher = page.locator('.focus-workspace-switcher:visible');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  const option = switcher.locator(`[data-workspace-option="${mode}"]`);
  await expect(option).not.toHaveAttribute('aria-disabled', 'true');
  await option.click();
  await expect(switcher).toHaveAttribute('data-workspace-switcher-mode', mode);
}

export async function openPublicationWorkspace(page: Page) {
  await switchEditorWorkspace(page, 'publication');
  return page.locator('[data-integrated-publication-workspace], [data-publication-reader-workspace]');
}
