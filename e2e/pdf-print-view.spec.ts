import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';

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
  await page.goto('/');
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
