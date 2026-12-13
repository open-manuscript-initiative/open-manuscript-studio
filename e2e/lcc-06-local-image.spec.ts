import { expect, test } from '@playwright/test';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

test('LCC-06: local raster previews serialize decoding, cancel queued work and preserve the original', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  let remotePosts = 0;
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts++;
    return route.abort();
  });
  const result = await page.evaluate(async () => {
    const {screenImageRendition,imageSize} = await import('/src/services/screenImageRendition.ts');
    const {createAssetMetadata} = await import('/src/model/assets.ts');
    const {inspectLocalPublicationAsset} = await import('/src/services/publicationResourceEvidence.ts');
    const canvas = document.createElement('canvas');
    canvas.width = 2400; canvas.height = 1600;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#224488';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.fillStyle = '#cc8844';
    context.fillRect(200,100,500,700);
    const png = await new Promise<Blob>((resolve,reject) => {
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('PNG fixture failed'));
      }, 'image/png');
    });
    const bytes = new Uint8Array(await png.arrayBuffer());
    canvas.width = 0; canvas.height = 0;
    const metadata = await createAssetMetadata(bytes,{id:'local-image',mediaType:'image/png'});
    const native = window.createImageBitmap;
    const nativeWorker = window.Worker;
    // Keep the original LCC-06 concurrency regression on the compatibility
    // path; LCC-07 tests the actual worker path separately.
    Object.defineProperty(window, 'Worker', { value: undefined, configurable: true, writable: true });
    let active = 0, peak = 0, calls = 0;
    window.createImageBitmap = (async (source: ImageBitmapSource, options?: ImageBitmapOptions) => {
      active++; calls++; peak = Math.max(peak,active);
      try {
        await new Promise<void>(resolve => { window.setTimeout(resolve,20); });
        return await Reflect.apply(native,window,[source,options]) as ImageBitmap;
      } finally { active--; }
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
        outputs.push({source:rendition.originalDimensions,
          pixels:imageSize(new Uint8Array(await rendition.blob.arrayBuffer())),
          available:!rendition.previewUnavailable,type:rendition.blob.type});
      }
      const evidence = await inspectLocalPublicationAsset('doc','local-image',metadata,async () => bytes);
      return {outputs,calls,peak,verified:evidence.status === 'verified'};
    } finally {
      window.createImageBitmap = native;
      Object.defineProperty(window, 'Worker', { value: nativeWorker, configurable: true, writable: true });
    }
  });
  expect(result.calls).toBe(2);
  expect(result.peak).toBe(1);
  expect(result.outputs[0]).toEqual({source:{width:2400,height:1600},pixels:{width:640,height:426},available:true,type:'image/webp'});
  expect(result.outputs[1]).toBe(true);
  expect(result.outputs[2]).toEqual({source:{width:2400,height:1600},pixels:{width:960,height:640},available:true,type:'image/webp'});
  expect(result.verified).toBe(true);
  expect(remotePosts).toBe(0);
});
