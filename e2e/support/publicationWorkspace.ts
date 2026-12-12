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

/** Chromium reports a skipped resize notification as a window error. Leave it
 * visible to the browser and collect it across the layout transition. */
export async function watchPublicationResizeErrors(page: Page) {
  const probe = await page.evaluateHandle(() => {
    const errors: string[] = [];
    const onError = (event: ErrorEvent) => {
      if (/ResizeObserver loop/i.test(event.message)) errors.push(event.message);
    };
    window.addEventListener('error', onError);
    return () => {
      window.removeEventListener('error', onError);
      return errors;
    };
  });
  return async () => {
    try {
      const errors = await probe.evaluate(async finish => {
        await new Promise<void>(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); });
        return finish();
      });
      expect(errors).toEqual([]);
    } finally { await probe.dispose(); }
  };
}
