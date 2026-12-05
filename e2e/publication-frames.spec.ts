import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

// Keep asynchronous Vite imports strongly reachable in the page realm until
// completion. Poll a serializable status instead of awaiting the module-load
// promise across the DevTools protocol (Chromium can collect that promise).
async function initializeFrameFixture(page: Page, kind: 'image' | 'chart') {
  await page.evaluate((kind) => {
    const host = window as Window & { __omiFrameFixture?: {
      status: 'pending' | 'done' | 'failed'; error?: string; task?: Promise<void>;
    } };
    const fixture: NonNullable<typeof host.__omiFrameFixture> = { status: 'pending' };
    host.__omiFrameFixture = fixture;
    fixture.task = (async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      const { createImageBlock, createChartBlock } = await import('/src/model/visualBlocks.ts');
      const manuscript = useStudioStore.getState().manuscript;
      if (kind === 'image') {
        useStudioStore.getState().loadManuscript({ ...manuscript, title: 'Frame publication',
          sections: [{ id: 'frame-source', title: 'Source', blocks: [
            { id: 'original-paragraph', type: 'paragraph', content: 'Original structured manuscript text.' },
            createImageBlock({ src: 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 150"><rect width="200" height="150" fill="#ddbb88"/><circle cx="100" cy="75" r="45" fill="#739883"/></svg>'), mediaType: 'image/svg+xml', alt: 'Geometric test graphic' }, 'frame-graphic'),
          ] }],
        });
      } else {
        useStudioStore.getState().loadManuscript({ ...manuscript, title: 'Chart publication',
          sections: [{ id: 'charts', title: '', blocks: [createChartBlock([['Year', 'Count'], ['2026', '14'], ['2027', '17']], {}, 'chart-source')] }],
        });
      }
      fixture.status = 'done';
    })().catch(error => {
      fixture.error = String(error);
      fixture.status = 'failed';
    });
  }, kind);
  try {
    await expect.poll(() => page.evaluate(() => {
      const fixture = (window as Window & { __omiFrameFixture?: { status: string; error?: string } }).__omiFrameFixture;
      if (fixture?.status === 'failed') throw new Error(fixture.error);
      return fixture?.status;
    }), { timeout: 20_000, message: 'Frame fixture initialization must complete' }).toBe('done');
  } finally {
    await page.evaluate(() => { delete (window as Window & { __omiFrameFixture?: unknown }).__omiFrameFixture; });
  }
}

test('frame stories link, split and reflow with shared/local styles, shapes, graphics and mobile preview', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await initializeFrameFixture(page, 'image');
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  // Exercise the original manual frame-chain model independently of the new
  // default automatic story, so legacy save/reopen behaviour remains tested.
  await page.evaluate(async () => {
    const { createFrameLayout } = await import('/src/model/publicationFrames.ts');
    const { stageFrameLayout } = await import('/src/app/publicationFrameActions.ts');
    stageFrameLayout(createFrameLayout());
  });
  const editor = menu.locator('.omi-frame-editor');
  const model = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { getFrameLayout } = await import('/src/model/publicationFrames.ts');
    return getFrameLayout(useStudioStore.getState().manuscript)!;
  });
  await editor.getByRole('button', { name: 'Add text frame' }).click();
  const first = (await model()).frames[0]!.id;
  await editor.getByRole('spinbutton', { name: 'Height (mm)', exact: true }).fill('30');
  const text = 'Flow words through connected frames. '.repeat(20);
  await editor.getByRole('textbox', { name: 'Story text', exact: true }).fill(text);
  await expect(editor.getByRole('status').getByRole('img', { name: /^Text does not fit/ })).toBeVisible();
  await editor.getByRole('button', { name: 'Add text frame' }).click();
  const second = (await model()).frames[1]!.id;
  await editor.getByRole('spinbutton', { name: 'X (mm)', exact: true }).fill('80');
  await editor.getByRole('spinbutton', { name: 'Height (mm)', exact: true }).fill('150');
  await editor.getByRole('combobox', { name: 'Select frame', exact: true }).selectOption(first);
  await editor.getByRole('combobox', { name: 'Link to text frame', exact: true }).selectOption(second);
  await editor.getByRole('button', { name: 'Link frames', exact: true }).click();
  await expect.poll(async () => (await model()).stories.length).toBe(1);
  await expect(editor.getByRole('status')).toHaveCount(0);
  await expect(editor.locator(`[data-frame-id="${second}"] [data-frame-line]`)).not.toHaveCount(0);
  await expect.poll(async () => await editor.locator('[data-frame-line]').evaluateAll((lines) => lines.map((line) => line.hasAttribute('data-hyphenated') ? line.textContent!.slice(0, -1) : line.textContent).join(''))).toBe(text);
  await editor.getByRole('button', { name: 'Unlink continuation' }).click();
  await expect.poll(async () => (await model()).stories.map((story) => story.text).join('')).toBe(text);
  await expect.poll(async () => (await model()).stories.length).toBe(2);
  await editor.getByRole('combobox', { name: 'Link to text frame', exact: true }).selectOption(second);
  await editor.getByRole('button', { name: 'Link frames', exact: true }).click();
  await editor.getByText('Edit shared style', { exact: true }).click();
  await editor.getByRole('spinbutton', { name: 'Font size (pt)' }).fill('12');
  await expect.poll(async () => (await model()).styles[0]!.properties.fontSizePt).toBe(12);
  await editor.getByRole('combobox', { name: 'Select frame', exact: true }).selectOption(second);
  await editor.getByRole('checkbox', { name: 'Local style overrides' }).check();
  await editor.getByRole('spinbutton', { name: 'Font size (pt)' }).last().fill('9');
  await expect.poll(async () => (await model()).frames[1]!.overrides?.fontSizePt).toBe(9);
  await editor.getByRole('combobox', { name: 'Select frame', exact: true }).selectOption(first);
  const move = editor.locator(`[data-frame-selection-id="${first}"] .omi-frame-move`);
  const beforeX = (await model()).frames[0]!.xMm;
  await move.scrollIntoViewIfNeeded();
  const box = await move.boundingBox(); expect(box).not.toBeNull();
  await page.mouse.move(box!.x + 10, box!.y + 5); await page.mouse.down();
  await page.mouse.move(box!.x + 30, box!.y + 10, { steps: 3 }); await page.mouse.up();
  await expect.poll(async () => (await model()).frames[0]!.xMm).toBeGreaterThan(beforeX);
  const resize = editor.locator(`[data-frame-selection-id="${first}"] .omi-frame-resize`);
  const beforeWidth = (await model()).frames[0]!.widthMm;
  const beforeOrder = (await model()).frames.map((frame) => frame.id);
  await resize.scrollIntoViewIfNeeded();
  const resizeBox = await resize.boundingBox(); expect(resizeBox).not.toBeNull();
  await page.mouse.move(resizeBox!.x + 4, resizeBox!.y + 4); await page.mouse.down();
  await page.mouse.move(resizeBox!.x + 14, resizeBox!.y + 10, { steps: 3 }); await page.mouse.up();
  await expect.poll(async () => (await model()).frames[0]!.widthMm).toBeGreaterThan(beforeWidth);
  expect((await model()).frames.map((frame) => frame.id)).toEqual(beforeOrder);
  await editor.getByRole('spinbutton', { name: 'Rotation (°)' }).fill('37.5');
  await editor.getByRole('combobox', { name: 'Frame shape' }).selectOption('polygon');
  await editor.getByRole('spinbutton', { name: 'X 2 (%)', exact: true }).fill('75');
  await editor.getByRole('spinbutton', { name: 'Y 2 (%)', exact: true }).fill('20');
  await expect(editor.locator(`[data-frame-id="${first}"]`)).toHaveCSS('transform', /matrix/);
  await expect.poll(async () => (await model()).frames[0]!.points[1]!.x).toBe(75);
  const outlinePoint = editor.locator(`[data-frame-selection-id="${first}"] .omi-frame-point`).nth(1);
  await outlinePoint.scrollIntoViewIfNeeded();
  const pointBox = await outlinePoint.boundingBox(); expect(pointBox).not.toBeNull();
  await page.mouse.move(pointBox!.x + 5, pointBox!.y + 5); await page.mouse.down();
  await page.mouse.move(pointBox!.x + 10, pointBox!.y + 10, { steps: 3 }); await page.mouse.up();
  await expect.poll(async () => (await model()).frames[0]!.points[1]!.x).not.toBe(75);

  await editor.getByRole('button', { name: 'Add graphic frame' }).click();
  await editor.getByRole('combobox', { name: 'Frame shape' }).selectOption('ellipse');
  await editor.getByRole('spinbutton', { name: 'Y (mm)', exact: true }).fill('150');
  await editor.getByRole('spinbutton', { name: 'Height (mm)', exact: true }).fill('55');
  await expect(editor.locator('.omi-frame-graphic-content img')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Download frame HTML' })).toBeEnabled();
  const downloadPromise = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Download frame HTML' }).click();
  const download = await downloadPromise; const html = await readFile((await download.path())!, 'utf8');
  expect(html).toContain('rotate(37.5deg)'); expect(html).toContain('data:image/svg+xml;base64,');
  expect((html.match(/class="omi-publication-frame"/g) ?? []).length).toBe(3);
  await download.saveAs(testInfo.outputPath('frames-publication.html'));
  const printProof = await page.context().newPage();
  await printProof.setContent(html);
  await printProof.pdf({ path: testInfo.outputPath('frames-publication.pdf'), preferCSSPageSize: true });
  await printProof.close();
  await page.setViewportSize({ width: 480, height: 900 });
  await expect(editor.locator('.omi-frame-inspector')).toHaveCount(0);
  await expect(editor.locator('.omi-frame-tools')).toHaveCount(0);
  await expect(editor.locator('.omi-frame-object')).toHaveCount(3);
  await expect(menu.locator('.publication-mobile-preview-note')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('mobile-frames.png') });
  const serialized = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { serializeOmiJson } = await import('/src/services/exportOmi.ts');
    const { parseOmiJson } = await import('/src/services/omiPortableFormat.ts');
    return JSON.stringify(parseOmiJson(serializeOmiJson(useStudioStore.getState().manuscript)).sections);
  });
  expect(serialized).toContain('Original structured manuscript text.');
});

test('graphic frame exports retain the rendered vector chart and printable page size', async ({ page, context }, testInfo) => {
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await initializeFrameFixture(page, 'chart');
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  const editor = menu.locator('.omi-frame-editor');
  await editor.getByRole('button', { name: 'Add graphic frame' }).click();
  // Fast layout must not mount an expensive chart SVG during normal editing.
  await expect(editor.locator('.omi-visual-block--lightweight')).toBeVisible();
  await expect(editor.locator('.omi-chart-svg')).toHaveCount(0);
  const pending = page.waitForEvent('download');
  await editor.getByRole('button', { name: 'Download frame HTML' }).click();
  const download = await pending;
  const html = await readFile((await download.path())!, 'utf8');
  expect(html).toContain('omi-chart-svg'); expect(html).toContain('<rect');
  expect(html).not.toContain('<table');
  // Export capture must restore the user's quick-view selection.
  await expect(editor.locator('.omi-visual-block--lightweight')).toBeVisible();
  await expect(editor.locator('.omi-chart-svg')).toHaveCount(0);
  const proof = await context.newPage();
  await proof.setContent(html);
  await proof.pdf({ path: testInfo.outputPath('frame-chart.pdf'), preferCSSPageSize: true });
  await proof.close();
});


test('object style manager duplicates and safely replaces a shared definition', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  const editor = menu.locator('.omi-frame-editor');
  const manager = editor.locator('.publication-object-styles');
  await manager.getByText('Object styles', { exact: true }).click();
  const selection = manager.getByRole('combobox', { name: 'Style to manage' });
  const original = await selection.inputValue();
  const count = await selection.locator('option').count();
  await manager.getByRole('button', { name: 'Duplicate object style', exact: true }).click();
  await expect(selection.locator('option')).toHaveCount(count + 1);
  await expect(selection).not.toHaveValue(original);
  await manager.getByRole('combobox', { name: 'Replacement style' }).selectOption(original);
  await manager.getByRole('button', { name: 'Remove style and preserve appearance', exact: true }).click();
  await expect(selection.locator('option')).toHaveCount(count);
  await expect(selection).toHaveValue(original);
});


test('page object stack hides and locks only editing, leaving frame model intact', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  const editor = menu.locator('.omi-frame-editor');
  const row = editor.locator('[data-layer-frame-id]').first();
  await expect(row).toBeVisible();
  const id = await row.getAttribute('data-layer-frame-id');
  const object = editor.locator(`[data-frame-id="${id}"]`);
  const model = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript.extensions);
  });
  const before = await model();
  await row.getByRole('button', { name: /^Hide in editor:/ }).click();
  await expect(object).toHaveAttribute('data-editor-hidden', 'true');
  await expect(object).toBeHidden();
  await row.getByRole('button', { name: /^Show in editor:/ }).click();
  await expect(object).toBeVisible();
  await row.getByRole('button', { name: /^Lock direct editing:/ }).click();
  await expect(object).toHaveAttribute('data-editor-locked', 'true');
  await expect(editor.locator(`[data-frame-selection-id="${id}"]`)).toHaveCount(0);
  await expect(editor.getByRole('spinbutton', { name: 'Width (mm)', exact: true })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Delete frame', exact: true })).toBeDisabled();
  await row.getByRole('button', { name: /^Unlock direct editing:/ }).click();
  await expect(editor.getByRole('spinbutton', { name: 'Width (mm)', exact: true })).toBeEnabled();
  expect(await model()).toBe(before);
});


test('vector tools scale a selected frame and construct a polygon', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  const editor = menu.locator('.omi-frame-editor');
  const panel = editor.locator('.publication-frame-transforms');
  await panel.getByText('Vector and transform tools', { exact: true }).click();
  const width = editor.getByRole('spinbutton', { name: 'Width (mm)', exact: true });
  const originalWidth = Number(await width.inputValue());
  await panel.getByRole('spinbutton', { name: 'Scale (%)' }).fill('50');
  await panel.getByRole('button', { name: 'Scale frame', exact: true }).click();
  await expect(width).toHaveValue(String(Math.round(originalWidth * 50) / 100));
  await panel.getByRole('button', { name: 'Rotate right 90°', exact: true }).click();
  await expect(editor.getByRole('spinbutton', { name: 'Rotation (°)', exact: true })).toHaveValue('90');
  await panel.getByRole('spinbutton', { name: 'Polygon sides' }).fill('5');
  await panel.getByRole('button', { name: 'Create regular polygon', exact: true }).click();
  await expect(editor.getByRole('combobox', { name: 'Frame shape', exact: true })).toHaveValue('polygon');
  await expect(editor.locator('.omi-frame-point')).toHaveCount(5);
  await panel.getByRole('button', { name: 'Mirror outline horizontally', exact: true }).click();
  await expect(editor.locator('.omi-frame-point')).toHaveCount(5);
});


test('configured print ink swatch assigns the RGB selector to the shared frame style', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installMockStudioApi(page); await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.getByRole('button', { name: 'Manuscript menu', exact: true }).first()).toBeVisible();
  await page.evaluate(async () => {
    const { clonePublicationStyleTemplate, PUBLICATION_STYLE_STORAGE_KEY } = await import('/src/services/publicationStyleExport.ts');
    const { defaultPrintProductionSettings } = await import('/src/model/printProduction.ts');
    const style = clonePublicationStyleTemplate();
    style.printProduction = { ...defaultPrintProductionSettings(), inks: [
      { name: 'Journal ink', kind: 'spot', sourceRgb: '#123abc', cmyk: [0, 100, 50, 0], overprint: true },
    ] };
    localStorage.setItem(PUBLICATION_STYLE_STORAGE_KEY, JSON.stringify(style));
  });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).first().click();
  const menu = page.getByRole('dialog', { name: 'Manuscript menu' });
  await menu.getByRole('button', { name: 'Publication editor', exact: true }).click();
  await menu.getByRole('button', { name: 'Frames and page styles', exact: true }).click();
  const editor = menu.locator('.omi-frame-editor');
  await editor.getByText('Edit shared style', { exact: true }).click();
  await editor.getByRole('combobox', { name: 'Frame fill — Print ink swatches', exact: true }).selectOption('#123abc');
  await expect(editor.getByLabel('Frame fill', { exact: true })).toHaveValue('#123abc');
  await expect(editor.locator('.publication-ink-selector').filter({ hasText: 'Frame fill' }).getByText(/CMYK 0 \/ 100 \/ 50 \/ 0/)).toBeVisible();
  const inventory = editor.locator('.publication-frame-color-inventory');
  await inventory.getByText('Frame color inventory', { exact: true }).click();
  await expect(inventory.getByText('#123ABC — Journal ink', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { getFrameLayout } = await import('/src/model/publicationFrames.ts');
    return getFrameLayout(useStudioStore.getState().manuscript)?.styles[0]?.properties.fill;
  })).toBe('#123abc');
});
