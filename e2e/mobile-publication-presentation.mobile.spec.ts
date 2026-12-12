import { openPublicationWorkspace } from './support/publicationWorkspace';
import { expect, test } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';
import { installMockAndroidRuntime } from './support/mockAndroidRuntime';

test('mobile publication uses an isolated reader without mounting the desktop editor', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    state.loadManuscript({ ...state.manuscript,
      title: 'Mobile presentation fixture', abstract: 'An overview of the fixture.',
      keywords: ['fixture'], sections: [{ id: 'mobile-body', title: 'Body', blocks: [
        { id: 'mobile-paragraph', type: 'paragraph', content: 'Read-only publication body.' },
      ] }] });
  });
  const snapshot = () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    return JSON.stringify(useStudioStore.getState().manuscript);
  });
  const before = await snapshot();
  const menu = await openPublicationWorkspace(page);
  const reader = menu.locator('.mobile-publication-presentation');
  await expect(reader).toBeVisible();
  await expect(reader.locator('iframe')).toHaveAttribute('sandbox', '');
  await expect(reader.frameLocator('iframe').getByText('Read-only publication body.', { exact: true })).toBeVisible();
  await expect(menu.locator('.publication-document-canvas, .publication-style-ribbon, .publication-frame-inspector-panel, .publication-matter-workspace, .publication-page-navigator')).toHaveCount(0);
  await expect(reader.locator('[contenteditable="true"], input, textarea, select')).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Refresh preview' })).toBeEnabled();
  await reader.getByRole('button', { name: 'Refresh preview' }).click();
  await expect(reader.frameLocator('iframe').getByText('Read-only publication body.', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 851, height: 393 });
  await expect(reader).toBeVisible();
  await expect(menu.locator('.publication-document-canvas, .publication-style-ribbon')).toHaveCount(0);
  expect(await snapshot()).toBe(before);
  await expect(page.locator('[data-authoring-suspended="true"]')).toHaveCount(0);
});

test('Android reader keeps valid artwork, labels and text when an issue image is missing', async ({ page }) => {
  await installMockAndroidRuntime(page);
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();
  const fixture = await page.evaluateHandle(() => ({ ready: (async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createAssetMetadata, sha256Hex } = await import('/src/model/assets.ts');
    const { createImageBlock } = await import('/src/model/visualBlocks.ts');
    const { createTextBox } = await import('/src/model/textBoxes.ts');
    const { putAssetPayload, getAssetPayload } = await import('/src/services/assetRepository.ts');
    const { manuscript, loadManuscript } = useStudioStore.getState();
    const canvas = document.createElement('canvas');
    canvas.width = 2400; canvas.height = 1200;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#224488'; context.fillRect(0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(blob => { if (blob) resolve(blob); else reject(new Error('PNG fixture failed')); });
    });
    const bytes = new Uint8Array(await png.arrayBuffer());
    canvas.width = canvas.height = 0;
    const image = await createAssetMetadata(bytes, { id: 'plate', mediaType: 'image/png' });
    const missing = { ...image, id: 'missing' };
    await putAssetPayload(manuscript.id, image.id, bytes);
    const artwork = { src: '', mediaType: 'image/png', width: 2400, height: 1200, assetId: image.id };
    loadManuscript({ ...manuscript, title: 'Illustrated issue', assets: [missing, image],
      sections: [{ id: 'images', title: 'Plates', blocks: [
        createImageBlock({ ...artwork, assetId: missing.id, alt: 'Missing plate', caption: 'Original caption' }, 'missing-art'),
        createImageBlock({ ...artwork, alt: 'Available plate' }, 'plain-art'),
        createImageBlock({ ...artwork, alt: 'Annotated plate', textBoxes: [createTextBox('Map label')] }, 'labelled-art'),
        ...Array.from({ length: 1000 }, (_, i) => ({ id: 'para-' + i, type: 'paragraph', content: 'Issue paragraph ' + i })),
      ] }] });
    return {
      restore: () => putAssetPayload(manuscript.id, missing.id, bytes),
      unchanged: async () => await sha256Hex((await getAssetPayload(manuscript.id, image.id))!) === image.checksum.value,
    };
  })() }));
  const assets = await fixture.evaluateHandle(({ ready }) => ready);
  await fixture.dispose();
  const requests: string[] = [];
  page.on('request', request => {
    if (/\/media\/images\/|\/api\/publication\//.test(request.url())) requests.push(request.url());
  });
  const reader = await openPublicationWorkspace(page);
  const frame = reader.frameLocator('iframe');
  await expect(reader.locator('iframe')).toHaveAttribute('sandbox', '', { timeout: 30_000 });
  await expect(frame.getByText('Issue paragraph 999', { exact: true })).toBeAttached();
  await expect(frame.getByText('Original caption', { exact: true })).toBeAttached();
  await expect(frame.getByText('Map label', { exact: true })).toBeAttached();
  await expect(reader.getByText(/Some images are unavailable/)).toBeVisible();
  await expect(frame.locator('img[alt="Missing plate"]')).not.toHaveAttribute('src', /.+/);
  const good = frame.locator('img[alt="Available plate"]');
  await expect(good).toHaveAttribute('src', /^data:image\//);
  await good.scrollIntoViewIfNeeded();
  await expect.poll(() => good.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(await good.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeLessThan(2400);
  expect(await frame.locator('svg image').getAttribute('href')).toBe(await good.getAttribute('src'));
  await assets.evaluate(({ restore }) => restore());
  await reader.getByRole('button', { name: 'Refresh preview' }).click();
  await expect(frame.locator('img[alt="Missing plate"]')).toHaveAttribute('src', /^data:image\//);
  await expect(reader.getByText(/Some images are unavailable/)).toHaveCount(0);
  await expect(page.locator('.publication-document-canvas')).toHaveCount(0);
  expect(await assets.evaluate(({ unchanged }) => unchanged())).toBe(true);
  await assets.dispose();
  expect(requests).toEqual([]);
});

test('mobile reader budgets repeated artwork and stops loading assets on cancellation', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  const remote: string[] = [];
  await page.route('https://images.invalid/**', route => {
    remote.push(route.request().url());
    return route.abort();
  });
  const result = await page.evaluate(async () => {
    const { prepareMobilePublicationPreview } = await import('/src/services/mobilePublicationPreview.ts');
    const { assetPath, createAssetMetadata } = await import('/src/model/assets.ts');
    const { clearMemoryAssetCache, putAssetPayload } = await import('/src/services/assetRepository.ts');
    const id = 'reader-assets';
    const encode = (size: number) => new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><!--' + 'x'.repeat(size) + '--></svg>');
    const small = encode(4), large = encode(3 * 1024 * 1024);
    const plate = await createAssetMetadata(large, { id: 'plate', mediaType: 'image/svg+xml' });
    const tail = await createAssetMetadata(small, { id: 'tail', mediaType: 'image/svg+xml' });
    const corrupt = { ...tail, id: 'corrupt', checksum: { ...tail.checksum, value: '0'.repeat(64) } };
    const huge = { ...tail, id: 'huge', size: 9 * 1024 * 1024 };
    const source = { id, assets: [plate, tail, corrupt, huge] };
    await putAssetPayload(id, plate.id, large);
    await putAssetPayload(id, tail.id, small);
    await putAssetPayload(id, corrupt.id, small);
    clearMemoryAssetCache();
    const image = (asset: typeof tail) => '<img src="' + assetPath(asset) + '">';
    const markup = '<p>Árvíztűrő</p>' + image(huge) + image(corrupt) + image(plate).repeat(2)
      + '<img src="https://images.invalid/x.png" srcset="https://images.invalid/y.png 2x">' + image(tail);
    const get = IDBObjectStore.prototype.get;
    const reads: string[] = [];
    let abort: AbortController | undefined;
    IDBObjectStore.prototype.get = function (key) {
      if (String(key).startsWith(id + ':')) {
        reads.push(String(key));
        abort?.abort();
      }
      return get.call(this, key);
    };
    try {
      const preview = await prepareMobilePublicationPreview(markup, source, new AbortController().signal);
      const doc = new DOMParser().parseFromString(preview.html, 'text/html');
      const loaded = Array.from(doc.images, img => img.hasAttribute('src'));
      const firstReads = reads.splice(0);
      clearMemoryAssetCache();
      abort = new AbortController();
      const cancelled = await prepareMobilePublicationPreview(image(tail) + image(plate), source, abort.signal)
        .then(() => false, (error: Error) => error.name === 'AbortError');
      return { loaded, firstReads, cancelled, reads, warning: preview.imageWarning,
        text: doc.body.textContent, size: new Blob([preview.html]).size,
        external: preview.html.includes('images.invalid') };
    } finally { IDBObjectStore.prototype.get = get; }
  });
  expect(result.loaded).toEqual([false, false, true, false, false, true]);
  expect(result.firstReads).toEqual(['reader-assets:corrupt', 'reader-assets:plate', 'reader-assets:tail']);
  expect(result.cancelled).toBe(true);
  expect(result.reads).toEqual(['reader-assets:tail']);
  expect(result.warning).toBe(true);
  expect(result.text).toBe('Árvíztűrő');
  expect(result.size).toBeLessThanOrEqual(8 * 1024 * 1024);
  expect(result.external).toBe(false);
  expect(remote).toEqual([]);
});
