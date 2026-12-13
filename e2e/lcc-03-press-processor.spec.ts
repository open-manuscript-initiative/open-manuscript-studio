import { expect, test } from '@playwright/test';
import { createHash } from 'node:crypto';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const code = 'a'.repeat(64);
// These are transport fixtures, not independently validated print PDFs.
const pdf = Buffer.from('%PDF-1.6\nSynthetic press output\n%%EOF\n');
const source = Buffer.from('%PDF-1.6\nSynthetic source output\n%%EOF\n');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const iccSha256 = 'b'.repeat(64);

for (const standard of ['pdfx-4', 'pdfx-1a'] as const) {
  test(`LCC-03: ${standard} and all subsequent proofs remain bound to the local workstation`, async ({page}) => {
    await installMockStudioApi(page);
    await signInToStudio(page);
    let remotePosts = 0;
    let localRenders = 0;
    const proofs: string[] = [];
    await page.route(publicationApiRoute, route => {
      if (route.request().method() === 'POST') remotePosts++;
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
      if (path === '/render/press') {
        localRenders++;
        const {html, settings, retainGamutSource} = request.postDataJSON();
        expect(html).toContain('Local press specimen');
        expect(settings.standard).toBe(standard);
        expect(retainGamutSource).toBe(true);
        return route.fulfill({headers, json:{pdf:pdf.toString('base64'), gamutSourcePdf:source.toString('base64'),
          report:{protocol:'omi-press-pdf/1', pdfSha256:digest(pdf), sourcePdfSha256:digest(source), iccSha256,
            standard, settings, engine:{version:'10.05.1'}, structuralChecks:'passed',
            independentPdfXValidation:'not-run', independentPdfXValidationRequired:false,
            pages:[{trimMm:[148,210],bleedMm:3}], embeddedFontCount:1, spotPlates:[]}}});
      }
      expect(path).toBe('/render/press-proof');
      const body = request.postDataBuffer()!;
      const end = 4 + body.readUInt32BE(0);
      const metadata = JSON.parse(body.subarray(4,end).toString());
      const mode = metadata.mode ?? 'separations';
      proofs.push(mode);
      const expectedPdf = mode === 'source-gamut-map' ? source : pdf;
      expect(metadata.pdfSha256).toBe(digest(expectedPdf));
      expect(metadata.iccSha256).toBe(iccSha256);
      expect(body.subarray(end,end+expectedPdf.length)).toEqual(expectedPdf);
      // A local failure must never trigger a remote retry.
      return route.fulfill({headers,status:503,body:'Unavailable'});
    });
    const result = await page.evaluate(async ({standard, code}) => {
      const {defaultPrintProductionSettings} = await import('/src/model/printProduction.ts');
      const {connectWorkstation, selectServerProcessor} = await import('/src/services/publicationProcessor.ts');
      const {requestPressPackage, pressArtifactProcessor} = await import('/src/services/printProductionExport.ts');
      const {requestAutomaticPressProof, requestAutomaticOverprintComparison, requestAutomaticMonitorProof, requestSourceGamutPage} =
        await import('/src/services/pressProofRequest.ts');
      await connectWorkstation(code, AbortSignal.timeout(10000));
      const settings = {...defaultPrintProductionSettings(),standard};
      const pack = await requestPressPackage('<p>Local press specimen</p>',settings,undefined,1,true);
      if (!pack.gamutSource) throw new Error('Missing retained source');
      const source = pack.gamutSource;
      const binding = {pdfSha256:pack.report.pdfSha256,iccSha256:pack.report.iccSha256,pageCount:1,spotCount:0};
      const monitorBytes = new Uint8Array(132);
      const monitor = {bytes:monitorBytes,sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',monitorBytes)),
        n=>n.toString(16).padStart(2,'0')).join('')};
      const run = [
        () => requestAutomaticPressProof(pack.pdf,binding,1,300,AbortSignal.timeout(10000)),
        () => requestAutomaticOverprintComparison(pack.pdf,binding,1,AbortSignal.timeout(10000)),
        () => requestAutomaticMonitorProof(pack.pdf,binding,1,monitor,AbortSignal.timeout(10000)),
        () => requestSourceGamutPage(source,1,AbortSignal.timeout(10000)),
      ];
      const rejected = async (attempt: () => Promise<unknown>) => {
        try { await attempt(); return false; } catch { return true; }
      };
      const local = [];
      for (const attempt of run) local.push(await rejected(attempt));
      const sameProcessor = pressArtifactProcessor(pack.pdf) === pressArtifactProcessor(source.pdf);
      selectServerProcessor();
      const stale = [];
      for (const attempt of run) stale.push(await rejected(attempt));
      const unbound = await rejected(() => requestAutomaticPressProof(pack.pdf.slice(0,pack.pdf.size,'application/pdf'),
        binding,1,300,AbortSignal.timeout(10000)));
      // Already verified delivery bytes can be packaged without contacting any processor.
      const archive = await pack.buildArchive();
      return {local,stale,unbound,sameProcessor,kind:pack.processorKind,validation:pack.report.independentPdfXValidation,
        archive:Array.from(new Uint8Array(await archive.arrayBuffer()))};
    }, {standard,code});
    expect(result.local).toEqual([true,true,true,true]);
    expect(result.stale).toEqual([true,true,true,true]);
    expect(result.unbound).toBe(true);
    expect(result.sameProcessor).toBe(true);
    expect(result.kind).toBe('workstation');
    expect(result.validation).toBe('not-run');
    const archive = Buffer.from(result.archive);
    expect(archive.includes(pdf)).toBe(true);
    expect(archive.includes(source)).toBe(false);
    expect(archive.includes(Buffer.from(code))).toBe(false);
    expect(localRenders).toBe(1);
    expect(proofs).toEqual(['separations','overprint-comparison','monitor-proof','source-gamut-map']);
    expect(remotePosts).toBe(0);
  });
}
