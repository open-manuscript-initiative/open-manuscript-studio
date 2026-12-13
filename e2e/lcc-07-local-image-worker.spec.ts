import { expect, test } from '@playwright/test';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

test('LCC-07: raster previews use a real dedicated worker without main-thread bitmap decoding', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  let remotePosts = 0;
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts++;
    return route.abort();
  });
  const result = await page.evaluate(async () => {
    const {screenImageRendition,imageSize} = await import('/src/services/screenImageRendition.ts');
    const {sha256Hex} = await import('/src/model/assets.ts');
    if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') {
      return { supported: false as const };
    }
    const canvas = document.createElement('canvas');
    canvas.width = 2400; canvas.height = 1600;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#224488'; context.fillRect(0,0,2400,1600);
    context.fillStyle = '#cc8844'; context.fillRect(200,100,500,700);
    const png = await new Promise<Blob>((resolve,reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('PNG fixture failed'));
      }, 'image/png');
    });
    const bytes = new Uint8Array(await png.arrayBuffer());
    canvas.width = 0; canvas.height = 0;
    const digest = await sha256Hex(bytes);
    const native = window.createImageBitmap;
    let mainThreadCalls = 0;
    window.createImageBitmap = (async () => {
      mainThreadCalls++;
      throw new Error('Main-thread decode is not permitted by this test.');
    }) as typeof window.createImageBitmap;
    try {
      const first = screenImageRendition(bytes,'image/png',640);
      const controller = new AbortController();
      const canceled = screenImageRendition(bytes,'image/png',800,undefined,controller.signal);
      const next = screenImageRendition(bytes,'image/png',960);
      const pending = Promise.allSettled([first,canceled,next]);
      controller.abort();
      const results = await pending;
      const outputs = [];
      for (const [index,entry] of results.entries()) {
        if (index === 1) {
          outputs.push(entry.status === 'rejected' && entry.reason?.name === 'AbortError');
          continue;
        }
        if (entry.status !== 'fulfilled') throw entry.reason;
        const rendition = entry.value;
        outputs.push({backend:rendition.backend,source:rendition.originalDimensions,
          pixels:imageSize(new Uint8Array(await rendition.blob.arrayBuffer())),available:!rendition.previewUnavailable});
      }
      return {supported:true as const,outputs,mainThreadCalls,unchanged:digest === await sha256Hex(bytes)};
    } finally { window.createImageBitmap = native; }
  });
  expect(result.supported).toBe(true);
  if (!result.supported) throw new Error('The CI browser must support the dedicated raster worker.');
  expect(result.outputs).toEqual([
    {backend:'worker',source:{width:2400,height:1600},pixels:{width:640,height:426},available:true},
    true,
    {backend:'worker',source:{width:2400,height:1600},pixels:{width:960,height:640},available:true},
  ]);
  expect(result.mainThreadCalls).toBe(0);
  expect(result.unchanged).toBe(true);
  expect(remotePosts).toBe(0);
});
