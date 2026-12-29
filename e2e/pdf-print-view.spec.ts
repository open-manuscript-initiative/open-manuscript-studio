import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

type PrintEvidence = { calls: number; fonts: string; width: number; height: number; source: string; openerIsNull: boolean };
type PrintTestWindow = Window & {
  printViewEvidence?: PrintEvidence;
  printViewCompletion?: Promise<{ status: string; error?: string }>;
  printViewRevoked: string[];
};

async function preparePrintButton(page: Page, missing = false) {
  await installMockStudioApi(page);
  await page.context().addInitScript(() => {
    const target = window as PrintTestWindow;
    target.printViewRevoked = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => { target.printViewRevoked.push(url); revoke(url); };
    // Exercise the real popup/navigation/decode path without opening an OS dialog.
    window.print = () => {
      const image = document.querySelector<HTMLImageElement>('img[alt="Vector print fixture"]');
      target.printViewEvidence = { calls: (target.printViewEvidence?.calls ?? 0) + 1,
        fonts: document.fonts.status, width: image?.naturalWidth ?? 0, height: image?.naturalHeight ?? 0,
        source: image?.getAttribute('src') ?? '', openerIsNull: window.opener === null };
    };
  });
  await signInToStudio(page);
  await page.evaluate(async (missing) => {
    const [{ createTestManuscript }, { createAssetMetadata }, { putAssetPayload }, { openPdfPrintView }] = await Promise.all([
      import('/tests/testManuscriptFixture.ts'), import('/src/model/assets.ts'),
      import('/src/services/assetRepository.ts'), import('/src/services/exportPdf.ts'),
    ]);
    const manuscript = createTestManuscript();
    const source = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><path d="M0 0H100V50H0Z" fill="#123456"/></svg>';
    const bytes = new TextEncoder().encode(source);
    const asset = await createAssetMetadata(bytes, { id: 'pdf-popup-vector', mediaType: 'image/svg+xml',
      fileName: 'popup.svg', role: 'figure', createdAt: manuscript.createdAt });
    manuscript.assets = [asset];
    manuscript.sections[0]!.blocks.push({ id: 'popup-figure', type: 'image', content: '',
      visual: { kind: 'image', src: '', assetId: asset.id, mediaType: asset.mediaType,
        fileName: asset.fileName, alt: 'Vector print fixture', width: 100, height: 50 } });
    if (!missing) await putAssetPayload(manuscript.id, asset.id, bytes);
    const button = document.createElement('button'); button.textContent = 'Print SVG fixture';
    button.addEventListener('click', () => {
      (window as PrintTestWindow).printViewCompletion = openPdfPrintView(manuscript).then(
        () => ({ status: 'printed' }),
        (error: unknown) => ({ status: 'failed', error: error instanceof Error ? error.message : String(error) }),
      );
    });
    document.body.prepend(button);
  }, missing);
}

test('real browser print popup receives an intact externalized SVG before printing', async ({ page }) => {
  await preparePrintButton(page);
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Print SVG fixture', exact: true }).click();
  const popup = await opened;
  const result = await page.evaluate(() => (window as PrintTestWindow).printViewCompletion);
  expect(result).toEqual({ status: 'printed' });
  const evidence = await popup.evaluate(() => (window as PrintTestWindow).printViewEvidence);
  expect(evidence).toMatchObject({ calls: 1, fonts: 'loaded', width: 100, height: 50, openerIsNull: true });
  expect(evidence?.source).toMatch(/^data:image\/svg\+xml;base64,/);
  expect(await page.evaluate(() => (window as PrintTestWindow).printViewRevoked)).toContain(popup.url());
  await expect(popup).toHaveTitle('Test manuscript');
});

test('real browser print popup closes when an externalized SVG is missing', async ({ page }) => {
  await preparePrintButton(page, true);
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Print SVG fixture', exact: true }).click();
  const popup = await opened;
  const result = await page.evaluate(() => (window as PrintTestWindow).printViewCompletion);
  expect(result?.status).toBe('failed');
  expect(result?.error).toMatch(/missing from local storage/);
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(await page.evaluate(() => (window as PrintTestWindow).printViewRevoked)).toEqual([]);
});

test('rotated Studio patterns print as clipped vector paths with transparent gaps', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Printing a PDF requires Chromium.');
  await installMockStudioApi(page);
  await page.goto('/');
  const proof = await page.evaluate(async () => {
    const [{ applyVectorDocumentEdit: edit, inspectVectorDocument }, { projectPdfImages }] = await Promise.all([
      import('/src/services/vectorDocumentEditing.ts'), import('/src/services/pdfImageProjection.ts'),
    ]);
    const master = edit('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160">' +
      '<rect id="stamp" x="4" y="6" width="14" height="14" fill="#007799"/>' +
      '<rect id="paper" x="45" y="15" rx="8" width="170" height="125" fill="red" stroke="#cc3300" stroke-width="4"/></svg>',
    { type: 'symbol-save', ids: ['stamp'], name: 'Square' });
    const symbol = inspectVectorDocument(master).symbols[0]!.id;
    const source = edit(master, { type: 'pattern', id: 'paper', tile: {
      symbol, width: 14, gapX: 10, gapY: 10, angle: -17, x: -9, y: 7,
    } });
    const img = '<img src="data:image/svg+xml;base64,' + btoa(source) + '">';
    const print = projectPdfImages(img);
    const pixels = async (html: string) => {
      const image = new Image();
      image.src = html.split('"')[1]!;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 960; canvas.height = 640;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [before, after] = await Promise.all([pixels(img), pixels(print)]);
    let coverage = 0, different = 0;
    for (let i = 3; i < before.length; i += 4) {
      if (after[i]! > 240) coverage++;
      if (Math.abs(before[i]! - after[i]!) > 128) different++;
    }
    return { print, coverage, different, stable: projectPdfImages(print) === print };
  });
  expect(proof.stable).toBe(true);
  expect(proof.coverage).toBeGreaterThan(100_000);
  expect(proof.coverage).toBeLessThan(160_000);
  expect(proof.different).toBeLessThan(4000);
  await page.setContent('<style>@page{size:240px 160px;margin:0}body{margin:0}img{display:block}</style>' + proof.print);
  await page.evaluate(() => document.images[0]!.decode());
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const job = getDocument({ data: Uint8Array.from(pdf) });
  try {
    const doc = await job.promise;
    expect(doc.numPages).toBe(1);
    const { fnArray } = await (await doc.getPage(1)).getOperatorList();
    // A rasterized tiling pattern is nested in a colour-space operator.
    // Looking only for image paints on the page would miss that loss.
    expect(fnArray).not.toContain(OPS.setFillColorN);
    expect(fnArray).not.toContain(OPS.paintImageXObject);
    expect(fnArray).not.toContain(OPS.paintInlineImageXObject);
    expect(fnArray.filter(op => op === OPS.constructPath).length).toBeGreaterThan(20);
  } finally { await job.destroy(); }
});
