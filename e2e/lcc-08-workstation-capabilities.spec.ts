import { expect, test } from '@playwright/test';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const code = 'b'.repeat(64);

test('LCC-08: explicit content-free capability discovery never authorizes or falls back to server work', async ({page}) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  let remote = 0, probes = 0, invalid = false;
  await page.route(publicationApiRoute, route => {
    remote++;
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type,accept',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
  };
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({status:204, headers});
    expect(request.method()).toBe('GET');
    expect(request.headers().authorization).toBe('Bearer ' + code);
    expect(request.headers().cookie).toBeUndefined();
    expect(request.postData()).toBeNull();
    if (new URL(request.url()).pathname === '/capability') return route.fulfill({headers, body:'omi-workstation-pdf/1'});
    expect(new URL(request.url()).pathname).toBe('/capabilities');
    probes++;
    return route.fulfill({headers, json:{protocol:'omi-workstation-capabilities/1', platform:'linux', runtime:'node24',
      operations:{renderPdf:'detected', inspectPdf:'detected', slicePdf:'detected',
        importPdf:'detected', validateJats:'missing-or-incompatible',
        validateEpub:invalid ? 'arbitrary text' : 'missing-or-incompatible',
        pressPdf:'not-checked', pressProof:'not-checked'}}});
  });
  const inspect = () => page.evaluate(async code => {
    const {inspectWorkstationCapabilities, hasPairedWorkstation} = await import('/src/services/publicationProcessor.ts');
    try {
      const report = await inspectWorkstationCapabilities(code, AbortSignal.timeout(5000));
      return { paired:hasPairedWorkstation(), importPdf:report.operations.importPdf, pressPdf:report.operations.pressPdf };
    } catch { return { paired:hasPairedWorkstation(), invalid:true }; }
  }, code);
  expect(await inspect()).toEqual({paired:false, importPdf:'detected', pressPdf:'not-checked'});
  await page.evaluate(async code => {
    const {connectWorkstation} = await import('/src/services/publicationProcessor.ts');
    await connectWorkstation(code, AbortSignal.timeout(5000));
  }, code);
  expect(probes).toBe(1); // pairing did not implicitly run discovery
  invalid = true;
  expect(await inspect()).toEqual({paired:true, invalid:true});
  expect(probes).toBe(2);
  expect(remote).toBe(0);
});
