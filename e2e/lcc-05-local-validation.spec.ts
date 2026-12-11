import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const code = 'a'.repeat(64);
const xml = '<?xml version="1.0"?><article>Local validation specimen</article>';
const epub = Buffer.from([0x50, 0x4b, 3, 4, 1, 2]);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

test('LCC-05: local JATS and EPUBCheck bind exact bytes and never fall back to hosted validation', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  let remotePosts = 0;
  let mismatch = false;
  const jobs: string[] = [];
  await page.route('**/api/publication/validate/**', route => {
    remotePosts++;
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
  };
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    expect(request.headers().authorization).toBe('Bearer ' + code);
    expect(request.headers().cookie).toBeUndefined();
    const path = new URL(request.url()).pathname;
    if (path === '/capability') return route.fulfill({headers, body:'omi-workstation-pdf/1'});
    jobs.push(path);
    const bytes = request.postDataBuffer()!;
    const digest = mismatch ? '0'.repeat(64) : sha(bytes);
    if (path === '/validate/jats') {
      expect(bytes.toString('utf8')).toBe(xml);
      expect(request.headers()['content-type']).toBe('application/xml');
      return route.fulfill({headers, json:{standard:'NISO JATS',version:'1.4',tagSet:'articleauthoring',
        schema:'DTD',schemaVariant:'MathML3',schemaPackage:'@jats4r/dtds@0.0.10',engine:'libxml2-wasm@0.7.2',
        valid:true,diagnostics:[],xmlSha256:digest}});
    }
    expect(path).toBe('/validate/epub');
    expect(bytes).toEqual(epub);
    expect(request.headers()['content-type']).toBe('application/epub+zip');
    return route.fulfill({headers, json:{protocol:'omi-epubcheck/1',version:'5.3.0',sha256:digest,valid:true,codes:[]}});
  });
  await page.evaluate(async code => {
    const {connectWorkstation} = await import('/src/services/publicationProcessor.ts');
    await connectWorkstation(code, AbortSignal.timeout(10000));
  }, code);
  const run = () => page.evaluate(async ({xml, epub}) => {
    const {validateJatsSchema} = await import('/src/services/jatsValidationApi.ts');
    const {validateEpubLocally} = await import('/src/services/epubValidationApi.ts');
    const results: boolean[] = [];
    for (const attempt of [() => validateJatsSchema(xml), () => validateEpubLocally(new Blob([new Uint8Array(epub)]))]) {
      try { results.push((await attempt()).valid); } catch { results.push(false); }
    }
    return results;
  }, {xml,epub:Array.from(epub)});
  expect(await run()).toEqual([true,true]);
  mismatch = true;
  expect(await run()).toEqual([false,false]);
  expect(jobs).toEqual(['/validate/jats','/validate/epub','/validate/jats','/validate/epub']);
  expect(remotePosts).toBe(0);
});

test('LCC-05: local EPUB preflight refuses a previously selected shared server', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  let requests = 0;
  await page.route('**/api/publication/validate/**', route => {
    requests++;
    return route.abort();
  });
  const running = page.evaluate(async epub => {
    const {selectServerProcessor} = await import('/src/services/publicationProcessor.ts');
    const {validateEpubLocally} = await import('/src/services/epubValidationApi.ts');
    selectServerProcessor();
    try { await validateEpubLocally(new Blob([new Uint8Array(epub)])); return false; }
    catch (error) { return error instanceof Error && error.message.includes('requires the selected local workstation'); }
  }, Array.from(epub));
  const chooser = page.getByRole('dialog',{name:'PDF processing'});
  await chooser.getByRole('button',{name:'Use Studio server for this tab'}).click();
  expect(await running).toBe(true);
  expect(requests).toBe(0);
});
