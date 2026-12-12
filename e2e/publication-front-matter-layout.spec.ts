import { openPublicationWorkspace, watchPublicationResizeErrors } from './support/publicationWorkspace';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
  test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });

for (const facing of [false, true]) {
  test(`front-matter input measures body layout only when geometry changes (${facing ? 'facing' : 'single'})`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    await page.evaluate(async facingPages => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { clonePublicationStyleTemplate, PUBLICATION_STYLE_STORAGE_KEY } = await import('/src/services/publicationStyleExport.ts');
      const style = clonePublicationStyleTemplate(); style.page.facingPages = facingPages;
      localStorage.setItem(PUBLICATION_STYLE_STORAGE_KEY, JSON.stringify(style));
      const source = useStudioStore.getState().manuscript;
      useStudioStore.getState().loadManuscript({ ...source, title: 'Short', subtitle: 'Short', motto: 'Short', abstract: 'Short',
        sections: [{ id: 'layout-section', title: '', blocks: Array.from({ length: 100 }, (_, index) => ({
          id: `layout-${index}`, type: 'paragraph', content: 'Synthetic scholarly text for publication layout measurement. '.repeat(5),
        })) }],
      });
    }, facing);
    await openPublicationWorkspace(page);
    const canvas = page.locator('.publication-document-canvas');
    await expect(canvas.locator('.publication-document-title')).toBeVisible();
    await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true', { timeout: 30_000 });
    const probe = await canvas.evaluateHandle(root => {
      const content = root.querySelector<HTMLElement>('.publication-document-content')!;
      const state = { reads: 0, lastRead: performance.now(), mutations: [] as { type: string; name: string; attribute: string | null }[], triggers: {} as Record<string, number>, samples: [] as { trigger: string; stack?: string }[] };
      const original = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () {
        if (this.hasAttribute('data-block-id') && content.contains(this)) {
          state.reads++; state.lastRead = performance.now();
          const trigger = content.dataset.publicationLayoutTrigger ?? 'external';
          state.triggers[trigger] = (state.triggers[trigger] ?? 0) + 1;
          if (state.triggers[trigger] === 1 && state.samples.length < 16) state.samples.push({ trigger, stack: new Error().stack });
        }
        return original.call(this);
      };
      const observer = new MutationObserver(records => {
        for (const record of records) {
          const target = record.target instanceof Element ? record.target : record.target.parentElement;
          if (target?.closest('.publication-document-front-matter textarea'))
            state.mutations.push({ type: record.type, name: target.tagName, attribute: record.attributeName });
        }
      });
      observer.observe(content, { childList: true, characterData: true, attributes: true, attributeFilter: ['style'], subtree: true });
      return { state, quiet: () => performance.now() - state.lastRead, reset: () => { state.reads = 0; state.mutations = []; state.triggers = {}; state.samples = []; },
        stop: () => { Element.prototype.getBoundingClientRect = original; observer.disconnect(); } };
    });
    try {
      await expect.poll(() => probe.evaluate(value => value.quiet()), { timeout: 30_000 }).toBeGreaterThan(300);
      // Identical DOM attribute writes must not invalidate an already settled layout.
      await probe.evaluate(value => { value.reset(); value.state.lastRead = performance.now(); });
      await canvas.locator('.publication-document-content').evaluate(element => {
        const style = element.getAttribute('style');
        if (style !== null) element.setAttribute('style', style);
      });
      await expect.poll(() => probe.evaluate(value => value.quiet())).toBeGreaterThan(300);
      expect(await probe.evaluate(value => value.state.reads)).toBe(0);
      const before = await page.evaluate(async () => {
        const { useStudioStore } = await import('/src/app/useStudioStore.ts');
        return JSON.stringify(useStudioStore.getState().manuscript.sections);
      });
      const first = canvas.locator('p[data-block-id="layout-0"]');
      const topInPaper = () => first.evaluate(element => element.getBoundingClientRect().top - element.closest('.publication-document-paper')!.getBoundingClientRect().top);
      const initialTop = await topInPaper();
      await probe.evaluate(value => value.reset());
      for (const field of ['title', 'subtitle', 'motto', 'abstract']) {
        const input = canvas.locator(`textarea.publication-document-${field}`);
        await input.click(); await page.keyboard.press('End'); await page.keyboard.type('xxx', { delay: 20 });
        await expect(input).toHaveValue('Shortxxx');
      }
      // Allow the observer and scheduled frames to drain before checking work.
      await page.evaluate(() => new Promise<void>(resolve => { requestAnimationFrame(() => { requestAnimationFrame(() => resolve()); }); }));
      await expect.poll(() => probe.evaluate(value => value.quiet())).toBeGreaterThan(300);
      const sameLineReads = await probe.evaluate(value => value.state.reads);
      await testInfo.attach('front-matter-observer.json', { body: JSON.stringify(await probe.evaluate(value => value.state)), contentType: 'application/json' });
      expect(sameLineReads).toBe(0);
      expect(await page.evaluate(async () => {
        const { useStudioStore } = await import('/src/app/useStudioStore.ts');
        const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
        const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
        const manuscript = parseOmiJson(serializeOmiJson(useStudioStore.getState().manuscript));
        return [manuscript.title, manuscript.subtitle, manuscript.motto, manuscript.abstract];
      })).toEqual(Array(4).fill('Shortxxx'));
      await probe.evaluate(value => value.reset());
      const title = canvas.locator('textarea.publication-document-title');
      await title.fill('A longer scholarly title with Hungarian őű, Ελληνικά and العربية. '.repeat(6));
      await expect.poll(() => probe.evaluate(value => value.state.reads)).toBeGreaterThan(0);
      await expect.poll(topInPaper).toBeGreaterThan(initialTop + 20);
      await expect.poll(() => probe.evaluate(value => value.quiet()), { timeout: 30_000 }).toBeGreaterThan(300);
      expect(await title.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
      await probe.evaluate(value => value.reset());
      await title.fill('Shortxxx');
      await expect.poll(() => probe.evaluate(value => value.state.reads)).toBeGreaterThan(0);
      await expect.poll(async () => Math.abs(await topInPaper() - initialTop)).toBeLessThan(1);
      expect(await page.evaluate(async () => {
        const { useStudioStore } = await import('/src/app/useStudioStore.ts');
        return JSON.stringify(useStudioStore.getState().manuscript.sections);
      })).toBe(before);
      // Projection-only DOM changes must be ignored, but a genuine body edit
      // must still invalidate the measured paragraph and update the layout.
      await expect.poll(() => probe.evaluate(value => value.quiet()), { timeout: 30_000 }).toBeGreaterThan(300);
      await probe.evaluate(value => value.reset());
      await first.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' edited');
      await expect(first).toContainText(' edited');
      await expect.poll(() => probe.evaluate(value => value.state.reads)).toBeGreaterThan(0);
    } finally {
      // Preserve the last observer state even if the long-title settling
      // assertion fails. Do not mask the original assertion or weaken it.
      try {
        await testInfo.attach('front-matter-final-observer.json', { body: JSON.stringify(await probe.evaluate(value => ({ ...value.state, quiet: value.quiet() }))), contentType: 'application/json' });
      } catch { /* The browser may already have closed on a test timeout. */ }
      await probe.evaluate(value => value.stop()); await probe.dispose();
    }
  });
}

for (const mode of ['print', 'html']) {
  test(`front matter rewraps and shrinks without observer feedback in ${mode}`, async ({ page }) => {
    await installMockStudioApi(page);
    await signInToStudio(page);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    const text = 'Egyháztörténeti tanulmány őű, Ελληνικά és العربية. '.repeat(2).trim();
    await page.evaluate(async value => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const store = useStudioStore.getState();
      store.loadManuscript({ ...store.manuscript, title: value, subtitle: value, motto: value, abstract: value });
    }, text);
    const workspace = await openPublicationWorkspace(page);
    const canvas = workspace.locator('.publication-document-canvas');
    if (mode === 'html') {
      await canvas.getByRole('button', { name: 'HTML5 visual editor', exact: true }).click();
      await expect(canvas.locator('.publication-document-content--html')).toBeVisible();
    } else {
      await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true');
    }
    const header = canvas.locator('.publication-document-front-matter');
    const fields = header.locator('textarea');
    await expect(fields).toHaveCount(4);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>(resolve => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())); });
    });
    const checkResize = await watchPublicationResizeErrors(page);
    const measure = () => fields.evaluateAll(nodes => nodes.map(node => ({
      value: (node as HTMLTextAreaElement).value,
      height: node.clientHeight,
      overflow: node.scrollHeight - node.clientHeight,
    })));
    const full = await measure();
    // Change the available line width independently of the text, scale or
    // paragraph style. An unchanged field can still wrap onto more lines.
    await header.evaluate(element => { element.style.width = '38%'; });
    await expect.poll(async () => (await measure()).every((field, i) =>
      field.height > full[i]!.height && field.overflow <= 1 && field.value === text)).toBe(true);
    await header.evaluate(element => { element.style.removeProperty('width'); });
    await expect.poll(measure).toEqual(full);
    await checkResize();
  });
}

test('font notifications share a single front-matter measurement and height changes settle', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const canvas = (await openPublicationWorkspace(page)).locator('.publication-document-canvas');
  await expect(canvas).toHaveAttribute('data-publication-layout-ready', 'true');
  const fields = canvas.locator('.publication-document-front-matter textarea');
  await expect(fields).toHaveCount(4);
  const checkResize = await watchPublicationResizeErrors(page);
  const result = await fields.evaluateAll(async nodes => {
    const nextFrame = () => new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); });
    await document.fonts.ready;
    await nextFrame();
    await nextFrame();
    const read = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')!.get!;
    const reads = nodes.map(() => 0);
    let batched = true;
    const inputs = nodes as HTMLTextAreaElement[];
    try {
      inputs.forEach((field, index) => {
        Object.defineProperty(field, 'scrollHeight', { configurable: true, get() {
          reads[index]++;
          batched &&= inputs.every(input => input.style.height === 'auto');
          return read.call(field);
        } });
        // A font can change text height without a width notification.
        field.style.lineHeight = '44px';
      });
      for (let i = 0; i < 3; i++) document.fonts.dispatchEvent(new Event('loadingdone'));
      const immediate = [...reads];
      await nextFrame();
      await nextFrame();
      await nextFrame();
      return { immediate, reads, batched, heights: inputs.map(input => input.clientHeight) };
    } finally {
      inputs.forEach(field => { Reflect.deleteProperty(field, 'scrollHeight'); });
    }
  });
  expect(result.immediate).toEqual([0, 0, 0, 0]);
  expect(result.reads).toEqual([1, 1, 1, 1]);
  expect(result.batched).toBe(true);
  expect(result.heights.every(height => height >= 44)).toBe(true);
  await checkResize();
});
