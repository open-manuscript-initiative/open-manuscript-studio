import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './mockStudioApi';

export const advancedVectorBlock = 'advanced-vector-fixture';
export const advancedVectorSource = readFileSync(new URL('../../tests/fixtures/vector-editing/advanced-tools.svg', import.meta.url), 'utf8');

export async function openAdvancedVectorEditor(page: Page, svgSource = advancedVectorSource) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async ({ source, blockId }) => {
    const [{ useStudioStore }, { createAssetMetadata }, { createVersionedTestManuscript }, { createDocumentStructureProfile },
      { putAssetPayload }, { extractManuscriptState, createInitialVersioningEnvelope }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/tests/testManuscriptFixture.ts'),
      import('/src/model/documentProfile.ts'), import('/src/services/assetRepository.ts'), import('/src/model/versioning.ts'),
    ]);
    const bytes = new TextEncoder().encode(source), manuscript = createVersionedTestManuscript();
    const asset = await createAssetMetadata(bytes, { id: 'advanced-vector-original', mediaType: 'image/svg+xml', fileName: 'advanced-tools.svg', role: 'figure' });
    manuscript.title = 'Advanced vector editing';
    manuscript.documentStructure = createDocumentStructureProfile('study');
    manuscript.assets = [asset];
    manuscript.sections = [{ id: 'vectors', title: 'Vector fixture', blocks: [{
      id: blockId, type: 'image', content: '', visual: { kind: 'image', src: '', assetId: asset.id, mediaType: asset.mediaType,
        fileName: asset.fileName, alt: 'Synthetic shapes, curves and text', width: 400, height: 240 },
    }] }];
    await putAssetPayload(manuscript.id, asset.id, bytes);
    const state = extractManuscriptState(manuscript);
    useStudioStore.getState().loadManuscript({ ...state, ...createInitialVersioningEnvelope(state, {
      summary: 'Synthetic advanced vector fixture', timestamp: state.updatedAt, completeness: 'complete',
    }) });
  }, { source: svgSource, blockId: advancedVectorBlock });
  await page.locator(`.omi-visual-block--image[data-block-id="${advancedVectorBlock}"]`).getByRole('button', { name: 'Edit image', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit image', exact: true });
  await expect(dialog.getByText('Preview ready', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Object editing', exact: true }).click();
  return dialog;
}

export async function vectorDraft(page: Page): Promise<string> {
  return page.locator('.vector-editor-canvas img').evaluate(async image => {
    const response = await fetch((image as HTMLImageElement).src);
    return response.text();
  });
}

export async function vectorDraftAttribute(page: Page, id: string, name: string): Promise<string | null> {
  return page.locator('.vector-editor-canvas img').evaluate(async (image, { id, name }) => {
    const document = new DOMParser().parseFromString(await (await fetch((image as HTMLImageElement).src)).text(), 'image/svg+xml');
    return document.getElementById(id)?.getAttribute(name) ?? null;
  }, { id, name });
}

export async function vectorCanvasPoint(page: Page, x: number, y: number) {
  return page.locator('.vector-editor-canvas svg[role="application"]').evaluate((canvas, { x, y }) => {
    const matrix = (canvas as SVGSVGElement).getScreenCTM();
    if (!matrix) throw new Error('Vector canvas is unavailable');
    const point = new DOMPoint(x, y).matrixTransform(matrix);
    return { x: point.x, y: point.y };
  }, { x, y });
}

export async function vectorDraftPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.locator('.vector-editor-canvas img').evaluate(async (image, { x, y }) => {
    const snapshot = new Image();
    snapshot.src = (image as HTMLImageElement).src;
    await snapshot.decode();
    const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 240;
    const context = canvas.getContext('2d')!; context.drawImage(snapshot, 0, 0, 400, 240);
    return Array.from(context.getImageData(x, y, 1, 1).data);
  }, { x, y });
}

export async function reopenPortableVector(page: Page) {
  return page.evaluate(async blockId => {
    const [{ useStudioStore }, { findManuscriptBlock }, { buildOmiContainer }, { inspectOmiContainer },
      { buildRegisteredExport }, repository, { readLocalManuscriptBytes }, { loadImageEditingSession }, { sha256Hex }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/manuscriptTreeTraversal.ts'), import('/src/services/omiContainer.ts'),
      import('/src/services/omiContainerImport.ts'), import('/src/services/exchangeAdapters.ts'), import('/src/services/assetRepository.ts'),
      import('/src/services/localManuscriptImport.ts'), import('/src/app/imageEditingActions.ts'), import('/src/model/assets.ts'),
    ]);
    const manuscript = useStudioStore.getState().manuscript;
    const container = await buildOmiContainer(manuscript), plan = await inspectOmiContainer(container.bytes);
    if (!plan.manuscript || !plan.validForImport) throw new Error(JSON.stringify(plan.diagnostics));
    const visual = findManuscriptBlock(plan.manuscript.sections, blockId)!.block.visual!;
    if (visual.kind !== 'image') throw new Error('Missing portable vector');
    const json = await buildRegisteredExport('omi-json', manuscript);
    for (const asset of manuscript.assets ?? []) await repository.deleteAssetPayload(manuscript.id, asset.id);
    const reopened = await readLocalManuscriptBytes(new Uint8Array(await json.blob.arrayBuffer()));
    useStudioStore.getState().loadManuscript(reopened.manuscript);
    const session = await loadImageEditingSession(blockId);
    return { valid: container.validForExport, nativeSvg: visual.imageEditing?.vector?.svg, jsonSvg: session.vectorSvg,
      sourceDigest: await sha256Hex((await repository.getAssetPayload(manuscript.id, 'advanced-vector-original'))!) };
  }, advancedVectorBlock);
}
