import { openPublicationWorkspace } from './support/publicationWorkspace';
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
  // Collect content-free browser diagnostics from the actual layout surface.
  await page.evaluate(() => {
    const samples = { count: 0, totalMs: 0, maxMs: 0 };
    const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
      ? new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            samples.count++;
            samples.totalMs += entry.duration;
            samples.maxMs = Math.max(samples.maxMs, entry.duration);
          }
        }) : undefined;
    observer?.observe({ entryTypes: ['longtask'] });
    Object.assign(window, { omiPublicationBenchmark: { samples, observer, startedAt: performance.now() } });
  });
  // Count range identities in actual text measurements. A WeakSet avoids
  // extending the lifetime of the live ranges the test is checking.
  const rangeProbe = await page.evaluateHandle(() => {
    const select = Range.prototype.selectNodeContents;
    const blocks = new Set<string>();
    const passes = new Map<string, { seen: WeakSet<Range>; count: number }>();
    Range.prototype.selectNodeContents = function (node) {
      select.call(this, node);
      if (node.nodeType !== Node.TEXT_NODE) return;
      const block = node.parentElement?.closest<HTMLElement>('[data-block-id^="performance-"]');
      const pass = block?.closest<HTMLElement>('[data-publication-layout-phase="measuring"]')?.dataset.publicationLayoutPasses;
      if (!block || !pass) return;
      blocks.add(block.dataset.blockId!);
      const entry = passes.get(pass) ?? { seen: new WeakSet<Range>(), count: 0 };
      if (!entry.seen.has(this)) {
        entry.seen.add(this);
        entry.count++;
        passes.set(pass, entry);
      }
    };
    return () => {
      Range.prototype.selectNodeContents = select;
      return { blocks: blocks.size, rangesPerPass: Array.from(passes.values(), entry => entry.count) };
    };
  });
  const menu = await openPublicationWorkspace(page);
  const canvas = menu.locator('.publication-document-canvas');
  const content = canvas.locator('.publication-document-content');
  await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true', { timeout: 60_000 });
  const read = () => content.evaluate(el => {
    const data = (el as HTMLElement).dataset;
    return { passes: Number(data.publicationLayoutPasses ?? 0), commits: Number(data.publicationLayoutCommits ?? 0), durationMs: Number(data.publicationLayoutDurationMs ?? 0), scale: Number(data.publicationLayoutScale ?? 0), phase: data.publicationLayoutPhase ?? 'unknown', trigger: data.publicationLayoutTrigger ?? 'unknown' };
  });
  const captureBrowser = () => canvas.evaluate(el => {
    const benchmark = (window as Window & { omiPublicationBenchmark?: {
      samples: { count: number; totalMs: number; maxMs: number };
      observer?: PerformanceObserver; startedAt: number;
    } }).omiPublicationBenchmark;
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
    return {
      elapsedMs: benchmark ? performance.now() - benchmark.startedAt : null,
      longTasks: benchmark?.observer ? { ...benchmark.samples } : null,
      heapUsedBytes: memory?.usedJSHeapSize ?? null,
      heapAllocatedBytes: memory?.totalJSHeapSize ?? null,
      domElements: el.querySelectorAll('*').length,
      mountedEditors: el.querySelectorAll('.omi-continuous-tiptap-editor').length,
      mountedPageGuides: el.querySelectorAll('.publication-document-page-guide').length,
    };
  });
  const initialBrowser = await captureBrowser();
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
  const measurements = await rangeProbe.evaluate(stop => stop());
  await rangeProbe.dispose();
  expect(measurements.blocks).toBe(300);
  expect(Math.max(...measurements.rangesPerPass)).toBe(1);
  const baselineBrowser = await captureBrowser();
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
  const scrollBrowser = await captureBrowser();
  // Observe across the debounce window; count passes, not wall-clock speed.
  await page.waitForTimeout(1000);
  const after = await read();
  await testInfo.attach('workspace-layout-counters.json', { body: JSON.stringify({ fixtureBlocks: 300, baseline, after }), contentType: 'application/json' });
  await testInfo.attach('workspace-browser-performance.json', {
    body: JSON.stringify({ fixtureBlocks: 300, browser: testInfo.project.name,
      viewport: page.viewportSize(), initialBrowser, baselineBrowser, scrollBrowser,
      finalBrowser: await captureBrowser(), baseline, after,
      scope: 'Cumulative long tasks and sampled heap; elapsed time includes automation and polling; not peak memory or input-to-paint latency' }, null, 2),
    contentType: 'application/json',
  });
  await page.evaluate(() => {
    const benchmark = (window as Window & { omiPublicationBenchmark?: { observer?: PerformanceObserver } }).omiPublicationBenchmark;
    benchmark?.observer?.disconnect();
  });
  expect(after.passes).toBe(baseline.passes);
  expect(after.commits).toBe(baseline.commits);
  expect(after.scale).toBe(baseline.scale);
  expect(after.phase).toBe('idle');
  await expect(canvas).toHaveAttribute('data-workspace-performance-identity', 'retained');
  await expect(canvas.locator('.publication-document-page-guide').first()).toBeAttached();
});
