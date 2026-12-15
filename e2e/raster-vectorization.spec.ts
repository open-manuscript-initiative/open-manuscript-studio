import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

// The fixture, the preview and both image workers must work entirely on the
// test origin. Block third-party assets (including footer badges) before navigation.
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.origin !== origin,
    route => route.abort('blockedbyclient'));
});

const blockId = 'traced-raster-fixture';
const sourceAssetId = 'traced-raster-original';

async function openRasterFixture(page: Page, writing = false) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  return page.evaluate(async ({ blockId, sourceAssetId, writing }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { createVersionedTestManuscript }, { createDocumentStructureProfile }, repository, versioning] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/tests/testManuscriptFixture.ts'),
      import('/src/model/documentProfile.ts'), import('/src/services/assetRepository.ts'), import('/src/model/versioning.ts'),
    ]);
    const canvas = document.createElement('canvas'); canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#d03020'; context.fillRect(4, 4, 48, 64);
    context.clearRect(16, 20, 24, 32);
    context.fillStyle = '#2050d0'; context.fillRect(72, 12, 32, 48);
    if (writing) {
      // A faded letter with a broken top, an isolated dot and a stain on shaded paper.
      const paper = context.createLinearGradient(0, 0, 120, 0);
      paper.addColorStop(0, '#a08d66'); paper.addColorStop(1, '#fff2ce');
      context.fillStyle = paper; context.fillRect(0, 0, 120, 80);
      context.fillStyle = 'rgba(32,12,8,.35)';
      context.fillRect(60, 16, 1, 1);
      context.fillRect(90, 50, 1, 1);
      context.strokeStyle = '#58432c'; context.lineWidth = 3;
      context.beginPath();
      context.moveTo(50, 26); context.bezierCurveTo(26, 22, 31, 65, 50, 53);
      context.bezierCurveTo(61, 44, 60, 29, 55, 26); context.stroke();
      context.beginPath();
      context.moveTo(53, 50); context.bezierCurveTo(49, 72, 81, 24, 84, 34); context.stroke();
    }
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const asset = await createAssetMetadata(bytes, { id: sourceAssetId, mediaType: 'image/png', fileName: 'tracing-fixture.png', role: 'figure' });
    const manuscript = createVersionedTestManuscript();
    manuscript.documentStructure = createDocumentStructureProfile('study');
    manuscript.title = 'Local raster vectorization'; manuscript.assets = [asset];
    manuscript.sections = [{ id: 'trace-figures', title: 'Vectorization', blocks: [{
      id: blockId, type: 'image', content: '', visual: { kind: 'image', src: '', assetId: asset.id,
        mediaType: asset.mediaType, fileName: asset.fileName, alt: 'Red hollow rectangle and blue square', width: 120, height: 80 },
    }] }];
    await repository.putAssetPayload(manuscript.id, asset.id, bytes);
    const state = versioning.extractManuscriptState(manuscript);
    useStudioStore.getState().loadManuscript({ ...state, ...versioning.createInitialVersioningEnvelope(state, {
      summary: 'Synthetic tracing fixture', timestamp: state.updatedAt, completeness: 'complete',
    }) });
    return { sourceDigest: asset.checksum.value, manuscriptId: manuscript.id };
  }, { blockId, sourceAssetId, writing });
}

async function openEditor(page: Page) {
  await page.locator(`.omi-visual-block--image[data-block-id="${blockId}"]`).getByRole('button', { name: 'Edit image', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  return dialog;
}

test('real tracing worker preserves colour regions, holes, nested islands and alpha without bitmap embedding or upload', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const uploads: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && /\/api\//.test(request.url())) uploads.push(request.url()); });
  const result = await page.evaluate(async () => {
    const [{ vectorizeRasterImage }, { DEFAULT_RASTER_VECTORIZATION_OPTIONS }, { inspectVectorDocument, applyVectorDocumentEdit }, { sha256Hex }] = await Promise.all([
      import('/src/services/rasterVectorization.ts'), import('/src/services/rasterVectorizationProtocol.ts'),
      import('/src/services/vectorDocumentEditing.ts'), import('/src/model/assets.ts'),
    ]);
    const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 64;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#ff0000'; context.fillRect(4, 4, 48, 56); context.clearRect(16, 16, 24, 32);
    context.fillStyle = '#0000ff'; context.fillRect(24, 28, 8, 8);
    context.fillStyle = 'rgba(0,0,255,0.5)'; context.fillRect(64, 8, 24, 24);
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer()), before = await sha256Hex(bytes);
    const nativeWorker = window.Worker, workerNames: string[] = [];
    window.Worker = class extends nativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) { super(url, options); workerNames.push(String(url)); }
    };
    let traced;
    try { traced = await vectorizeRasterImage(bytes, 'image/png', { ...DEFAULT_RASTER_VECTORIZATION_OPTIONS, smoothing: 0, minArea: 0 }); }
    finally { window.Worker = nativeWorker; }
    const url = URL.createObjectURL(new Blob([traced.svg], { type: 'image/svg+xml' })), image = new Image();
    let pixels: number[][];
    try {
      image.src = url; await image.decode(); context.clearRect(0, 0, 96, 64); context.drawImage(image, 0, 0);
      pixels = [[8, 8], [20, 20], [28, 32], [72, 16], [90, 60]].map(([x, y]) => Array.from(context.getImageData(x!, y!, 1, 1).data));
    } finally { URL.revokeObjectURL(url); }
    const objects = inspectVectorDocument(traced.svg), first = objects.elements.find(element => element.tag === 'path')!;
    const moved = applyVectorDocumentEdit(traced.svg, { type: 'path-node', id: first.id, index: 0, point: 'end', x: 1, y: 1 });
    return { traced, pixels, workerNames, before, after: await sha256Hex(bytes), editable: moved !== traced.svg,
      pathCount: objects.elements.filter(element => element.tag === 'path').length };
  });
  expect(result.workerNames.some(name => name.includes('rasterVectorization.worker'))).toBe(true);
  expect(result.before).toBe(result.after); expect(result.editable).toBe(true);
  expect(result.traced.pathCount).toBe(3); expect(result.pathCount).toBe(3);
  expect(result.traced.svg).not.toMatch(/<image\b|data:image/);
  expect([result.traced.width, result.traced.height]).toEqual([96, 64]);
  expect(result.pixels[0]).toEqual([255, 0, 0, 255]);
  expect(result.pixels[1]).toEqual([0, 0, 0, 0]);
  expect(result.pixels[2]).toEqual([0, 0, 255, 255]);
  expect(result.pixels[3]!.slice(0, 3)).toEqual([0, 0, 255]);
  expect(Math.abs(result.pixels[3]![3]! - 128)).toBeLessThanOrEqual(2);
  expect(result.pixels[4]).toEqual([0, 0, 0, 0]);
  expect(uploads).toEqual([]);
});

test('monochrome, WebP and EXIF-oriented JPEG trace locally and large images retain their original viewport', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ vectorizeRasterImage }, { DEFAULT_RASTER_VECTORIZATION_OPTIONS }] = await Promise.all([
      import('/src/services/rasterVectorization.ts'), import('/src/services/rasterVectorizationProtocol.ts'),
    ]);
    const canvas = document.createElement('canvas'); canvas.width = 80; canvas.height = 40;
    let context = canvas.getContext('2d')!;
    context.fillStyle = '#ffffff'; context.fillRect(0, 0, 80, 40);
    context.fillStyle = '#000000'; context.fillRect(4, 4, 24, 32); context.fillStyle = '#ffffff'; context.fillRect(10, 10, 12, 20);
    const bytes = async (type: string) => new Uint8Array(await (await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), type, 1); })).arrayBuffer());
    const settings = { ...DEFAULT_RASTER_VECTORIZATION_OPTIONS, smoothing: 0, minArea: 0 };
    const mono = await vectorizeRasterImage(await bytes('image/png'), 'image/png', { ...settings, mode: 'monochrome' });
    const image = new Image(), url = URL.createObjectURL(new Blob([mono.svg], { type: 'image/svg+xml' }));
    let monoPixels: number[][];
    try { image.src = url; await image.decode(); context.clearRect(0, 0, 80, 40); context.drawImage(image, 0, 0);
      monoPixels = [[5, 5], [16, 20], [60, 20]].map(([x, y]) => Array.from(context.getImageData(x!, y!, 1, 1).data)); }
    finally { URL.revokeObjectURL(url); }
    context.fillStyle = '#ff0000'; context.fillRect(0, 0, 40, 40); context.fillStyle = '#0000ff'; context.fillRect(40, 0, 40, 40);
    const webp = await vectorizeRasterImage(await bytes('image/webp'), 'image/webp', settings);
    const jpeg = await bytes('image/jpeg'), exif = new Uint8Array([
      255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0,
      1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const orientedBytes = new Uint8Array(jpeg.length + exif.length);
    orientedBytes.set(jpeg.subarray(0, 2)); orientedBytes.set(exif, 2); orientedBytes.set(jpeg.subarray(2), exif.length + 2);
    const oriented = await vectorizeRasterImage(orientedBytes, 'image/jpeg', settings);
    canvas.width = 2000; canvas.height = 1000; context = canvas.getContext('2d')!;
    context.fillStyle = '#00a050'; context.fillRect(0, 0, 1000, 1000);
    const large = await vectorizeRasterImage(await bytes('image/png'), 'image/png', settings);
    return { monoPixels, monoCount: mono.pathCount, webp: [webp.width, webp.height],
      oriented: [oriented.width, oriented.height], large: [large.width, large.height, large.workingWidth, large.workingHeight], svg: large.svg };
  });
  expect(result.monoPixels).toEqual([[0, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]]);
  expect(result.monoCount).toBe(1); expect(result.webp).toEqual([80, 40]); expect(result.oriented).toEqual([40, 80]);
  expect(result.large.slice(0, 2)).toEqual([2000, 1000]);
  expect(result.large[2]).toBeLessThanOrEqual(1024); expect(result.large[2]! * result.large[3]!).toBeLessThanOrEqual(1_000_000);
  expect(result.svg).toContain('viewBox="0 0 2000 1000"');
});

test('cancellation and unavailable workers leave original bytes unchanged and a later attempt can succeed', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const result = await page.evaluate(async () => {
    const [{ vectorizeRasterImage }, { DEFAULT_RASTER_VECTORIZATION_OPTIONS }, { sha256Hex }] = await Promise.all([
      import('/src/services/rasterVectorization.ts'), import('/src/services/rasterVectorizationProtocol.ts'), import('/src/model/assets.ts'),
    ]);
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 32;
    canvas.getContext('2d')!.fillRect(0, 0, 32, 32);
    const blob = await new Promise<Blob>(resolve => { canvas.toBlob(value => resolve(value!), 'image/png'); });
    const bytes = new Uint8Array(await blob.arrayBuffer()), before = await sha256Hex(bytes);
    const rejected = async (operation: Promise<unknown>) => { try { await operation; return 'resolved'; } catch (error) { return (error as { code: string }).code; } };
    const controller = new AbortController();
    const pending = vectorizeRasterImage(bytes, 'image/png', DEFAULT_RASTER_VECTORIZATION_OPTIONS, { signal: controller.signal });
    controller.abort(); const cancelled = await rejected(pending);
    const nativeWorker = window.Worker; Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: undefined });
    let unavailable;
    try { unavailable = await rejected(vectorizeRasterImage(bytes, 'image/png', DEFAULT_RASTER_VECTORIZATION_OPTIONS)); }
    finally { Object.defineProperty(window, 'Worker', { configurable: true, writable: true, value: nativeWorker }); }
    const recovery = await vectorizeRasterImage(bytes, 'image/png', DEFAULT_RASTER_VECTORIZATION_OPTIONS);
    return { cancelled, unavailable, before, after: await sha256Hex(bytes), paths: recovery.pathCount };
  });
  expect(result.cancelled).toBe('cancelled'); expect(result.unavailable).toBe('unsupported-browser');
  expect(result.after).toBe(result.before); expect(result.paths).toBe(1);
});

test('image dialog previews, undoes, edits, saves and reopens vectorized graphics while preserving the original', async ({ page }, testInfo) => {
  const fixture = await openRasterFixture(page);
  let dialog = await openEditor(page);
  await dialog.getByText('Vectorize image', { exact: true }).click();
  await dialog.getByRole('slider', { name: 'Contour smoothing', exact: true }).press('Home');
  await dialog.getByRole('slider', { name: 'Minimum region size (px)', exact: true }).press('Home');
  await dialog.getByRole('button', { name: 'Create vector preview', exact: true }).click();
  await expect(dialog.getByText('The vector draft is ready.', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Object editing', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('vectorization-desktop.png') });
  await page.setViewportSize({ width: 480, height: 900 });
  const bounds = await dialog.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0); expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(481);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('vectorization-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  // Preview and draft changes have not touched the manuscript's raster source.
  const before = await page.evaluate(async blockId => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const visual = useStudioStore.getState().manuscript.sections[0]!.blocks.find(block => block.id === blockId)!.visual!;
    return visual.kind === 'image' ? { type: visual.mediaType, id: visual.assetId } : null;
  }, blockId);
  expect(before).toEqual({ type: 'image/png', id: sourceAssetId });
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Object editing', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  await expect(dialog.locator('[data-element-id="trace-1"]')).toBeVisible();
  await dialog.locator('[data-element-id="trace-1"]').click();
  await dialog.getByRole('button', { name: 'Nodes', exact: true }).click();
  await dialog.getByRole('combobox', { name: 'Node', exact: true }).selectOption('0');
  const nodeX = dialog.getByRole('spinbutton', { name: 'Node X', exact: true });
  const editedX = Number(await nodeX.inputValue()) + 1;
  await nodeX.fill(String(editedX)); await nodeX.press('Enter');
  await expect(nodeX).toHaveValue(String(editedX));
  await dialog.getByRole('button', { name: 'Whole image', exact: true }).click();
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const saved = await page.evaluate(async ({ blockId, sourceAssetId }) => {
    const [{ useStudioStore }, { getAssetPayload }, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/services/assetRepository.ts'), import('/src/model/assets.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript;
    const visual = manuscript.sections[0]!.blocks.find(block => block.id === blockId)!.visual!;
    if (visual.kind !== 'image') throw new Error('Missing fixture');
    return { type: visual.mediaType, sourceType: visual.imageEditing?.source.mediaType, svg: visual.imageEditing?.vector?.svg,
      sourceDigest: await sha256Hex((await getAssetPayload(manuscript.id, sourceAssetId))!) };
  }, { blockId, sourceAssetId });
  expect(saved.type).toBe('image/svg+xml'); expect(saved.sourceType).toBe('image/png');
  expect(saved.svg).toContain('<path'); expect(saved.sourceDigest).toBe(fixture.sourceDigest);
  dialog = await openEditor(page);
  await expect(dialog.getByRole('button', { name: 'Object editing', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Reset to original', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Object editing', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const restored = await page.evaluate(async blockId => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const visual = useStudioStore.getState().manuscript.sections[0]!.blocks.find(block => block.id === blockId)!.visual!;
    return visual.kind === 'image' ? { type: visual.mediaType, id: visual.assetId, profile: visual.imageEditing ?? null } : null;
  }, blockId);
  expect(restored).toEqual({ type: 'image/png', id: sourceAssetId, profile: null });
});

test('cancel and close terminate pending UI traces and never apply a partial image', async ({ page }) => {
  await openRasterFixture(page);
  await page.evaluate(() => {
    const NativeWorker = window.Worker;
    const state = { started: 0, terminated: 0 };
    Object.assign(window, { tracingWorkerTest: state, tracingNativeWorker: NativeWorker });
    window.Worker = class extends NativeWorker {
      trace = false;
      postMessage(message: unknown, transfer?: Transferable[]) {
        if (message && typeof message === 'object' && 'kind' in message && message.kind === 'raster-vectorization/1') {
          this.trace = true; state.started++; return;
        }
        super.postMessage(message, transfer ?? []);
      }
      terminate() { if (this.trace) state.terminated++; super.terminate(); }
    };
  });
  let dialog = await openEditor(page);
  await dialog.getByText('Vectorize image', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Create vector preview', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { tracingWorkerTest: { started: number } }).tracingWorkerTest.started)).toBe(1);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel vectorization', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel vectorization', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Object editing', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create vector preview', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { tracingWorkerTest: { started: number } }).tracingWorkerTest.started)).toBe(2);
  await dialog.getByRole('button', { name: 'Close image editor', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { tracingWorkerTest: { terminated: number } }).tracingWorkerTest.terminated)).toBe(2);
  await page.evaluate(() => { window.Worker = (window as unknown as { tracingNativeWorker: typeof Worker }).tracingNativeWorker; });
  dialog = await openEditor(page);
  await expect(dialog.getByRole('button', { name: 'Object editing', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeDisabled();
  await dialog.getByText('Vectorize image', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Create vector preview', exact: true }).click();
  await expect(dialog.getByText('The vector draft is ready.', { exact: false })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Apply changes', exact: true })).toBeEnabled();
});

test('handwriting review keeps manual corrections through detection, then saves editable paths without the reference scan', async ({ page }, testInfo) => {
  const fixture = await openRasterFixture(page, true);
  let editor = await openEditor(page);
  await editor.getByRole('button', { name: 'Trace handwriting' }).click();
  const panel = page.getByRole('dialog', { name: 'Trace handwriting' });
  const canvas = panel.locator('canvas');
  await expect(canvas).toBeVisible();
  const pixel = (x: number, y: number) => canvas.evaluate((el: HTMLCanvasElement, { x, y }) =>
    el.getContext('2d')!.getImageData(x, y, 1, 1).data[3], { x, y });
  const draw = async (x: number, y: number, end = x) => {
    const rect = (await canvas.boundingBox())!;
    const px = (value: number) => rect.x + (value + .5) * rect.width / 120;
    const py = rect.y + (y + .5) * rect.height / 80;
    await page.mouse.move(px(x), py); await page.mouse.down();
    if (end !== x) await page.mouse.move(px(end), py, { steps: 3 });
    await page.mouse.up();
  };
  await panel.getByRole('button', { name: 'Ink only' }).click();
  expect(await pixel(60, 16)).toBe(255);
  expect(await pixel(52, 26)).toBe(0);
  expect(await pixel(90, 50)).toBe(255);
  await draw(49, 26, 56);
  expect(await pixel(52, 26)).toBe(255);
  await panel.getByRole('button', { name: 'Erase ink' }).click();
  await draw(90, 50);
  expect(await pixel(90, 50)).toBe(0);
  await panel.getByRole('button', { name: 'Undo', exact: true }).click();
  expect(await pixel(90, 50)).toBe(255);
  await panel.getByRole('button', { name: 'Redo', exact: true }).click();
  await panel.getByRole('slider', { name: 'Minimum contrast' }).press('ArrowRight');
  await expect(canvas).toBeVisible();
  expect(await pixel(90, 50)).toBe(0);
  expect(await pixel(52, 26)).toBe(255);
  await panel.getByRole('button', { name: 'Overlay' }).click();
  await panel.screenshot({ path: testInfo.outputPath('manuscript-ink.png') });
  await panel.getByRole('button', { name: 'Create editable paths' }).click();
  await expect(panel).not.toBeVisible();
  const reference = editor.getByLabel('Show scan behind paths');
  await expect(reference).toBeChecked();
  await expect(editor.locator('.ink-underlay')).toBeVisible();
  await editor.getByLabel('Path opacity in preview').press('Home');
  await expect(editor.locator('.vector-editor-canvas img:not(.ink-underlay)')).toHaveCSS('opacity', '0');
  await reference.uncheck();
  await expect(editor.locator('.ink-underlay')).toHaveCount(0);
  await expect(editor.locator('.vector-editor-canvas img')).toHaveCSS('opacity', '1');
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(editor.getByRole('button', { name: 'Apply changes' })).toBeDisabled();
  await editor.getByRole('button', { name: 'Redo', exact: true }).click();
  await editor.locator('[data-element-id="trace-1"]').click();
  await editor.getByRole('button', { name: 'Nodes', exact: true }).click();
  const nodeX = editor.getByRole('spinbutton', { name: 'Node X', exact: true });
  const editedX = Number(await nodeX.inputValue()) + .25;
  await nodeX.fill(String(editedX)); await nodeX.press('Enter');
  await expect(nodeX).toHaveValue(String(editedX));
  await editor.getByRole('button', { name: 'Apply changes' }).click();
  await expect(editor).not.toBeVisible();
  const saved = await page.evaluate(async blockId => {
    const { loadImageEditingSession } = await import('/src/app/imageEditingActions.ts');
    const { sha256Hex } = await import('/src/model/assets.ts');
    const { inspectVectorDocument } = await import('/src/services/vectorDocumentEditing.ts');
    const session = await loadImageEditingSession(blockId);
    const svg = session.vectorSvg!;
    const objects = inspectVectorDocument(svg).elements;
    const hits = (x: number, y: number) => objects.some(o => document.createElement('canvas').getContext('2d')!
      .isPointInPath(new Path2D(o.attributes.d!), x + .5, y + .5, 'evenodd'));
    return { svg, source: await sha256Hex(session.sourceBytes), editedX: objects[0].path![0].x,
      gap: hits(52, 26), hole: hits(46, 40), stain: hits(90, 50) };
  }, blockId);
  expect(saved).toMatchObject({ source: fixture.sourceDigest, editedX, gap: true, hole: false, stain: false });
  expect(saved.svg).not.toMatch(/<image\b|data:image|blob:|ink-underlay/);
  editor = await openEditor(page);
  await editor.getByRole('button', { name: 'Object editing' }).click();
  await expect(editor.locator('[data-element-id="trace-1"]')).toBeVisible();
  await editor.getByLabel('Show scan behind paths').check();
  await expect(editor.locator('.ink-underlay')).toBeVisible();
});

test('handwriting on a cropped page supports keyboard repair, local restore, cancellation and aligned reference', async ({ page }) => {
  await openRasterFixture(page, true);
  const editor = await openEditor(page);
  const button = editor.getByRole('button', { name: 'Trace handwriting' });
  const panel = page.getByRole('dialog', { name: 'Trace handwriting' });
  await button.click();
  const canvas = panel.locator('canvas');
  await expect(canvas).toBeVisible();
  await panel.getByRole('button', { name: 'Ink only' }).click();
  await panel.getByLabel('Zoom').selectOption('16');
  await canvas.press('ArrowRight');
  await canvas.press('Space');
  const atCursor = () => canvas.evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(61, 40, 1, 1).data[3]);
  expect(await atCursor()).toBe(255);
  await panel.getByRole('button', { name: 'Restore detection' }).click();
  await canvas.press('Space');
  expect(await atCursor()).toBe(0);
  await canvas.press('Control+z');
  expect(await atCursor()).toBe(255);
  await panel.getByRole('button', { name: 'Clear corrections' }).click();
  expect(await atCursor()).toBe(0);
  await page.keyboard.press('Escape');
  await expect(panel).not.toBeVisible();
  await expect(editor.getByRole('button', { name: 'Apply changes' })).toBeDisabled();
  await editor.getByLabel('Crop width (px)').fill('72');
  await editor.getByLabel('Crop width (px)').press('Enter');
  await editor.getByLabel('Crop X (px)').fill('24');
  await editor.getByLabel('Crop X (px)').press('Enter');
  await button.click();
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('width', '72');
  await panel.getByRole('button', { name: 'Create editable paths' }).click();
  const paper = editor.locator('.ink-underlay');
  await expect(paper).toBeVisible();
  expect(await paper.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.style.left, img.style.width])).toEqual([72, '20%', '60%']);
  await editor.getByRole('button', { name: 'Apply changes' }).click();
  await expect(editor).not.toBeVisible();
  const result = await page.evaluate(async blockId => {
    const { loadImageEditingSession } = await import('/src/app/imageEditingActions.ts');
    const { vectorSvg, recipe } = await loadImageEditingSession(blockId);
    return { svg: vectorSvg, crop: recipe.crop };
  }, blockId);
  expect(result.crop.x).toBeCloseTo(.2);
  expect(result.svg).toContain('viewBox="0 0 120 80"');
  expect(result.svg).toContain('M60 16');
});

test('handwriting samples a line at full detail after page correction and preserves its offset and isolated ink', async ({ page }) => {
  await installMockStudioApi(page); await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const [{ prepareRasterGrid, vectorizeRasterPixels }, { detectManuscriptInk, inkTraceRequest },
      { rectangleCorners }, { inspectVectorDocument }] = await Promise.all([
      import('/src/services/rasterVectorization.ts'), import('/src/services/manuscriptInk.ts'),
      import('/src/model/scanCorrection.ts'), import('/src/services/vectorDocumentEditing.ts'),
    ]);
    const paper = document.createElement('canvas');
    paper.width = 2048; paper.height = 1536;
    const context = paper.getContext('2d')!;
    const shade = context.createLinearGradient(0, 0, 2048, 0);
    shade.addColorStop(0, '#9e8360'); shade.addColorStop(1, '#fff3d4');
    context.fillStyle = shade; context.fillRect(0, 0, paper.width, paper.height);
    context.strokeStyle = '#533625'; context.lineWidth = 3;
    // Repeated narrow loops, lighter downstrokes and isolated punctuation.
    for (const baseline of [550, 690]) {
      for (let word = 0; word < 5; word++) {
        const start = 552 + 172 * word;
        context.globalAlpha = .35 + word * .12;
        context.beginPath(); context.moveTo(start, baseline);
        for (let pen = 0; pen < 4; pen++) {
          const x = start + pen * 34;
          context.bezierCurveTo(x + 46, baseline - 54, x + 23, baseline - 80, x + 13, baseline - 12);
          context.quadraticCurveTo(x + 10, baseline + 12, x + 34, baseline);
        }
        context.stroke();
        context.fillStyle = '#533625'; context.fillRect(start + 48, baseline - 70, 1, 1);
      }
    }
    const png = await new Promise<Blob>(resolve => { paper.toBlob(blob => resolve(blob!), 'image/png'); });
    const bytes = new Uint8Array(await png.arrayBuffer());
    const grid = await prepareRasterGrid(bytes, 'image/png', {
      perspective: rectangleCorners({ x: .125, y: .125, width: .75, height: .75 }),
      crop: { x: 256 / 1536, y: 256 / 1152, width: 900 / 1536, height: 128 / 1152 },
    });
    const mask = detectManuscriptInk({ grid, settings: { contrast: 18, radius: 12, minArea: 1 } });
    const trace = await vectorizeRasterPixels(inkTraceRequest(grid, mask, new Int8Array(mask.length), 1.5));
    const elements = inspectVectorDocument(trace.svg).elements;
    return { width: grid.width, height: grid.height, viewport: [trace.width, trace.height],
      dots: elements.filter(o => o.bounds.width === 1 && o.bounds.height === 1 && o.bounds.y === 288).map(o => o.bounds.x),
      inRegion: elements.every(o => o.bounds.y >= 256 && o.bounds.y + o.bounds.height <= 384),
      paths: trace.pathCount, nodes: trace.nodeCount };
  });
  expect(evidence).toMatchObject({ width: 900, height: 128, viewport: [1536, 1152],
    dots: [344, 516, 688, 860, 1032], inRegion: true });
  expect(evidence.paths).toBeGreaterThanOrEqual(10);
  expect(evidence.nodes).toBeGreaterThan(100);
});
