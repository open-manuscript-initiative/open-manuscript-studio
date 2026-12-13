import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const code = 'c'.repeat(64);
const disabled = { protocol: 'omi-server-compute-policy/1', mode: 'coordination-only',
  operations: { renderPdf: false, pressPdf: false, pressProof: false, inspectPdf: false, slicePdf: false, importPdf: false, validateJats: false } };
const mixed = { protocol: 'omi-server-compute-policy/1', mode: 'shared',
  operations: { ...disabled.operations, importPdf: true, validateJats: true } };
const importResult = { result: {
  source: { fileName: 'specimen.pdf', pageCount: 1, kind: 'text' }, title: 'Reconstructed specimen',
  blocks: [{ kind: 'paragraph', text: 'Private document text.', page: 1, confidence: 1 }],
  warnings: [], stats: { headings: 0, paragraphs: 1, footnotes: 0, removedRunningHeaders: 0 },
} };

async function setup(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
}
async function openChooser(page: Page) {
  await page.evaluate(async () => { const { configureProcessor } = await import('/src/services/publicationProcessor.ts'); configureProcessor(); });
  return page.getByRole('dialog', { name: 'PDF processing' });
}
async function openImport(page: Page) {
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Manuscript menu' }).getByRole('button', { name: 'Document', exact: true }).click();
  return page.getByRole('region', { name: 'Import PDF', exact: true });
}

test('LCC-11: local dialog, pairing, PDF processing and PDF import make no server policy requests', async ({ page }) => {
  await setup(page);
  const remote: string[] = [], local: string[] = [];
  await page.route(/\/api\/(?:(?:v1\/)?publication|import\/pdf)(?:\/|$)/, route => {
    remote.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type,accept',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
  };
  await page.route(endpoint + '/**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe('Bearer ' + code);
    expect(request.headers().cookie).toBeUndefined();
    const path = new URL(request.url()).pathname;
    if (path === '/capability') return route.fulfill({ headers, body: 'omi-workstation-pdf/1' });
    local.push(path);
    return path === '/import/pdf' ? route.fulfill({ headers, json: importResult })
      : route.fulfill({ headers, contentType: 'application/pdf', body: '%PDF-1.7\nLocal result\n%%EOF\n' });
  });
  const chooser = await openChooser(page);
  await expect(chooser.getByRole('region', { name: 'Shared processing permissions' })).toContainText('This check sends no document content');
  expect(remote).toEqual([]);
  await chooser.getByLabel('Pairing code').fill(code);
  await chooser.getByRole('button', { name: 'Use this computer' }).click();
  await expect(chooser).toHaveCount(0);
  const result = await page.evaluate(async () => {
    const { capturePublicationProcessor } = await import('/src/services/publicationProcessor.ts');
    const { importPdfForStudio } = await import('/src/services/pdfImport.ts');
    const processor = await capturePublicationProcessor();
    const response = await processor.post('/render/pdf', 'application/json', 'application/pdf', JSON.stringify({ html: '<p>Private</p>' }));
    const pdf = await response.text();
    const imported = await importPdfForStudio(new File(['%PDF-1.7\nPrivate'], 'specimen.pdf', { type: 'application/pdf' }));
    return { kind: processor.kind, pdf, title: imported.title };
  });
  expect(result.kind).toBe('workstation');
  expect(result.pdf).toContain('%PDF-1.7');
  expect(result.title).toBe('Reconstructed specimen');
  expect(local).toEqual(['/render/pdf', '/import/pdf']);
  expect(remote).toEqual([]);
});

test('LCC-11: coordination-only server stays unselectable while manual local pairing remains available', async ({ page }) => {
  await setup(page);
  let probes = 0, posts = 0;
  await page.route(publicationApiRoute, route => {
    const request = route.request();
    if (request.method() === 'POST') { posts++; return route.abort(); }
    expect(new URL(request.url()).pathname).toBe('/api/v1/publication/compute-policy');
    expect(request.postData()).toBeNull();
    expect(request.headers().referer).toBeUndefined();
    probes++;
    return route.fulfill({ json: disabled });
  });
  const chooser = await openChooser(page);
  await chooser.getByRole('button', { name: 'Use Studio server for this tab' }).click();
  await expect(chooser).toContainText('This server only coordinates work.');
  await expect(chooser.getByRole('button', { name: 'Use Studio server for this tab' })).toBeDisabled();
  await chooser.getByLabel('Pairing code').fill(code);
  await expect(chooser.getByRole('button', { name: 'Use this computer' })).toBeEnabled();
  await expect(chooser.getByRole('button', { name: 'Check again', exact: true })).toBeEnabled();
  expect(probes).toBe(1);
  expect(posts).toBe(0);
});

test('LCC-11: PDF import explains unknown and disabled permissions, retries explicitly and rechecks before upload', async ({ page }) => {
  await setup(page);
  let current: unknown = { oldServer: true };
  let probes = 0;
  const uploads: string[] = [];
  await page.route('**/api/v1/publication/compute-policy', route => {
    probes++;
    expect(route.request().method()).toBe('GET');
    expect(route.request().postData()).toBeNull();
    expect(route.request().headers()['x-omi-file-name']).toBeUndefined();
    return route.fulfill({ json: current });
  });
  await page.route('**/api/import/pdf**', route => {
    if (route.request().method() === 'POST') uploads.push(route.request().postData()!);
    return route.fulfill({ json: route.request().url().endsWith('/result') ? importResult
      : { job: { id: 'specimen', status: 'completed', pagesProcessed: 1, pagesTotal: 1 } } });
  });
  const panel = await openImport(page);
  expect(probes).toBe(0);
  const destination = panel.getByLabel('PDF import processing location');
  const input = panel.locator('input[type="file"]');
  await expect(destination).toHaveValue('workstation');
  await expect(panel.getByRole('button', { name: 'Choose PDF' })).toBeEnabled();
  await destination.selectOption('server');
  await expect(panel.getByRole('alert')).toContainText('The server permissions could not be checked');
  await expect(input).toBeDisabled();
  current = disabled;
  await panel.getByRole('button', { name: 'Check again', exact: true }).click();
  await expect(panel).toContainText('PDF import: Disabled on this server');
  await expect(panel.getByRole('button', { name: 'Choose PDF' })).toBeDisabled();
  await destination.selectOption('workstation');
  await expect(panel.getByRole('button', { name: 'Choose PDF' })).toBeEnabled();
  expect(probes).toBe(2);
  current = mixed;
  await destination.selectOption('server');
  await expect(panel).toContainText('PDF import: Permitted');
  await expect(panel).toContainText('Processing tools and available capacity have not been checked');
  await expect(input).toBeEnabled();
  expect(probes).toBe(3);
  expect(uploads).toEqual([]);
  await input.setInputFiles({ name: 'specimen.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nPrivate manuscript') });
  await expect(page.getByRole('region', { name: 'Review import source', exact: true })).toBeVisible();
  expect(probes).toBe(4);
  expect(uploads).toEqual(['%PDF-1.7\nPrivate manuscript']);
});

test('LCC-11: partial policy and later revocation block only the affected shared upload', async ({ page }) => {
  await setup(page);
  let current = mixed;
  const calls: string[] = [];
  await page.route(publicationApiRoute, route => {
    const request = route.request();
    calls.push(`${request.method()} ${new URL(request.url()).pathname}`);
    if (request.method() === 'GET') return route.fulfill({ json: current });
    return route.fulfill({ json: { accepted: true } });
  });
  const chooser = await openChooser(page);
  await chooser.getByRole('button', { name: 'Check server permissions', exact: true }).click();
  await expect(chooser).toContainText('PDF creation: Disabled on this server');
  await expect(chooser).toContainText('JATS validation: Permitted');
  await chooser.getByRole('button', { name: 'Use Studio server for this tab' }).click();
  await expect(chooser).toHaveCount(0);
  calls.length = 0;
  const run = (path: string) => page.evaluate(async path => {
    const { capturePublicationProcessor } = await import('/src/services/publicationProcessor.ts');
    try { const session = await capturePublicationProcessor(); await session.post(path, 'application/json', 'application/json', 'private'); return 'allowed'; }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  }, path);
  expect(await run('/render/pdf')).toContain('does not permit');
  expect(await run('/validate/jats')).toBe('allowed');
  current = disabled;
  expect(await run('/validate/jats')).toContain('does not permit');
  expect(await run('/future/operation')).toContain('not supported');
  expect(calls).toEqual(['GET /api/v1/publication/compute-policy', 'GET /api/v1/publication/compute-policy',
    'POST /api/publication/validate/jats', 'GET /api/v1/publication/compute-policy']);
});

test('LCC-11: processor selection changing during discovery invalidates the waiting document upload', async ({ page }) => {
  await setup(page);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let posts = 0;
  await page.route(publicationApiRoute, async route => {
    if (route.request().method() === 'POST') { posts++; return route.abort(); }
    expect(route.request().postData()).toBeNull();
    await waiting;
    return route.fulfill({ json: { ...mixed, operations: { ...mixed.operations, renderPdf: true } } });
  });
  const discovery = page.waitForRequest('**/api/v1/publication/compute-policy');
  const result = page.evaluate(async () => {
    const { capturePublicationProcessor } = await import('/src/services/publicationProcessor.ts');
    const session = await capturePublicationProcessor();
    try { await session.post('/render/pdf', 'application/json', 'application/pdf', 'private'); return 'uploaded'; }
    catch (error) { return error instanceof Error ? error.message : String(error); }
  });
  await discovery;
  await page.evaluate(async () => { const { selectServerProcessor } = await import('/src/services/publicationProcessor.ts'); selectServerProcessor(); });
  release();
  expect(await result).toContain('destination changed');
  expect(posts).toBe(0);
});
