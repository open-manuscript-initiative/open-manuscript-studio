import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('large fixed-scale publication does not repaginate for workspace-only changes', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { clonePublicationStyleTemplate, PUBLICATION_STYLE_STORAGE_KEY } = await import('/src/services/publicationStyleExport.ts');
    const style = clonePublicationStyleTemplate();
    style.page.facingPages = true;
    localStorage.setItem(PUBLICATION_STYLE_STORAGE_KEY, JSON.stringify(style));
    const store = useStudioStore.getState();
    store.loadManuscript({ ...store.manuscript, title: 'Workspace performance fixture',
      sections: [{ id: 'performance-section', title: 'Synthetic study', blocks: Array.from({ length: 300 }, (_, index) => ({
        id: 'performance-' + index, type: 'paragraph',
        content: ('Synthetic publication paragraph ' + index + '. Scholarly text for layout regression. ').repeat(8),
      })) }],
    });
  });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  const canvas = menu.locator('.publication-document-canvas');
  const content = canvas.locator('.publication-document-content');
  await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true', { timeout: 60_000 });
  const read = () => content.evaluate(el => {
    const data = (el as HTMLElement).dataset;
    return { passes: Number(data.publicationLayoutPasses ?? 0), commits: Number(data.publicationLayoutCommits ?? 0), durationMs: Number(data.publicationLayoutDurationMs ?? 0), scale: Number(data.publicationLayoutScale ?? 0), phase: data.publicationLayoutPhase ?? 'unknown', trigger: data.publicationLayoutTrigger ?? 'unknown' };
  });
  // Wait for completed work and a quiet period rather than imposing a
  // hardware-dependent absolute millisecond benchmark.
  // Fit may already resolve to 75% (or another fixed scale). Select a
  // genuinely different scale rather than requiring work for a no-op zoom.
  const currentScale = Number(await canvas.getAttribute('data-publication-layout-scale'));
  expect(currentScale).toBeGreaterThan(0);
  const targetZoom = currentScale >= 0.625 ? '50' : '75';
  const beforeZoom = await read();
  await canvas.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption(targetZoom);
  const targetScale = Number(await canvas.getAttribute('data-publication-layout-scale'));
  expect(targetScale).not.toBe(currentScale);
  try {
    await expect.poll(async () => {
      const result = await read();
      return result.commits > beforeZoom.commits && result.scale === targetScale;
    }, { timeout: 60_000 }).toBe(true);
    await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true');
  } finally {
    await testInfo.attach('workspace-zoom-layout-counters.json', {
      body: JSON.stringify({ fixtureBlocks: 300, currentScale, targetScale, beforeZoom, afterZoom: await read() }),
      contentType: 'application/json',
    });
  }
  let last = await read(), quietSince = Date.now();
  await expect.poll(async () => {
    const now = await read();
    if (now.passes !== last.passes || now.commits !== last.commits) quietSince = Date.now();
    last = now;
    return now.commits > 0 && now.phase === 'idle' && Date.now() - quietSince > 700;
  }, { timeout: 60_000 }).toBe(true);
  const baseline = await read();
  await canvas.evaluate(el => el.setAttribute('data-workspace-performance-identity', 'retained'));
  const rail = menu.locator('.publication-style-ribbon');
  const workspace = rail.getByRole('button', { name: 'Workspace', exact: true });
  await workspace.click();
  const settings = menu.locator('.publication-workspace-settings');
  await settings.getByRole('combobox', { name: 'Preset', exact: true }).selectOption('graphics');
  await settings.getByRole('combobox', { name: 'Panel position', exact: true }).selectOption('left');
  await rail.getByRole('separator', { name: 'Sidebar width' }).press('ArrowRight');
  await workspace.click();
  const stage = canvas.locator('.publication-document-canvas-stage');
  const initialGuide = await canvas.locator('.publication-document-page-guide').first().getAttribute('data-page-number');
  await stage.evaluate(el => {
    el.scrollTop = el.scrollHeight / 2;
    for (let i = 0; i < 50; i++) el.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(() => canvas.locator('.publication-document-page-guide').first().getAttribute('data-page-number')).not.toBe(initialGuide);
  // Observe across the debounce window; count passes, not wall-clock speed.
  await page.waitForTimeout(1000);
  const after = await read();
  await testInfo.attach('workspace-layout-counters.json', { body: JSON.stringify({ fixtureBlocks: 300, baseline, after }), contentType: 'application/json' });
  expect(after.passes).toBe(baseline.passes);
  expect(after.commits).toBe(baseline.commits);
  expect(after.scale).toBe(baseline.scale);
  expect(after.phase).toBe('idle');
  await expect(canvas).toHaveAttribute('data-workspace-performance-identity', 'retained');
  await expect(canvas.locator('.publication-document-page-guide').first()).toBeAttached();
});
