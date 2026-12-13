import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const code = 'b'.repeat(64);
const profile = 'render-pdf/1';
const source = { html: '<p>Árvíztűrő próba 📖</p>', fileName: 'issue.pdf' };
// Synthetic transport specimen. The real renderer is exercised separately.
const pdf = '%PDF-1.7\nLocal receipt 1\n%%EOF\n';
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
type Reply = 'valid' | 'tampered' | 'missing' | 'replayed';

async function exercise(page: Page, advertised: string | null, replies: Reply[]) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.context().addCookies([{ url: endpoint, name: 'studio_session', value: 'private' }]);
  const remote: string[] = [], local: string[] = [], jobs: string[] = [];
  await page.route(url => publicationApiRoute(url) || url.pathname.startsWith('/api/import/pdf'), route => {
    remote.push(new URL(route.request().url()).pathname);
    return route.abort();
  });
  const binding = 'X-OMI-Compute-Profile, X-OMI-Compute-Job, X-OMI-Compute-Input';
  const cors = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, ' + binding,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Expose-Headers': binding + ', X-OMI-Compute-Output, Content-Length, X-OMI-PDF-Renderer, X-OMI-PDF-Renderer-Version',
  };
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const headers = await request.allHeaders();
    expect(headers.authorization).toBe('Bearer ' + code);
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers['x-omi-native-client']).toBeUndefined();
    local.push(request.method() + ' ' + request.url().slice(endpoint.length));
    const fields = Object.keys(headers).filter(key => key.startsWith('x-omi-compute-'));
    if (request.method() === 'GET') {
      expect(fields).toEqual([]);
      return route.fulfill({ body: 'omi-workstation-pdf/1', headers: {
        ...cors, ...(advertised ? { 'X-OMI-Compute-Profile': advertised } : {}),
      } });
    }
    const body = request.postDataBuffer()!;
    expect(body.toString()).toBe(JSON.stringify(source));
    const reply = replies[local.length - 2];
    const response: Record<string, string> = { ...cors, 'Content-Length': String(Buffer.byteLength(pdf)),
      'X-OMI-PDF-Renderer': 'vivliostyle-cli', 'X-OMI-PDF-Renderer-Version': '11.0.4' };
    if (advertised === profile) {
      const job = headers['x-omi-compute-job'];
      expect(headers['x-omi-compute-profile']).toBe(profile);
      expect(headers['x-omi-compute-input']).toBe(digest(body));
      expect(job).toMatch(/^[a-f0-9]{32}$/);
      expect(jobs).not.toContain(job);
      jobs.push(job);
      if (reply !== 'missing') Object.assign(response, {
        'X-OMI-Compute-Profile': profile, 'X-OMI-Compute-Job': reply === 'replayed' ? jobs[0] : job,
        'X-OMI-Compute-Input': digest(body), 'X-OMI-Compute-Output': digest(pdf),
      });
    } else expect(fields).toEqual([]);
    return route.fulfill({ headers: response, contentType: 'application/pdf',
      body: reply === 'tampered' ? pdf.replace('receipt 1', 'receipt 2') : pdf });
  });

  const results = await page.evaluate(async ({ code, source, attempts }) => {
    const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
    const { renderPdfArtifact } = await import('/src/services/vivliostylePdfApi.ts');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
    const results = [];
    for (let i = 0; i < attempts; i++) {
      try {
        const artifact = await renderPdfArtifact(source.html, source.fileName, AbortSignal.timeout(10_000));
        results.push(await artifact.blob.text());
      } catch { results.push(null); }
    }
    return results;
  }, { code, source, attempts: Math.max(1, replies.length) });
  await page.evaluate(async () => (await import('/src/services/publicationProcessor.ts')).configureProcessor());
  const chooser = page.getByRole('dialog', { name: 'PDF processing' });
  const expected = advertised === null ? /older PDF protocol/ :
    advertised === profile ? /standard PDF exports.*SHA-256 digests/ : /incompatible PDF protocol.*standard PDF exports/;
  await expect(chooser.getByRole('status').filter({ hasText: expected })).toBeVisible();
  await chooser.getByLabel('Pairing code').fill('another code');
  await expect(chooser.getByText(expected)).toHaveCount(0);
  expect(remote).toEqual([]);
  expect(local).toEqual(['GET /capability', ...replies.map(() => 'POST /render/pdf')]);
  return results;
}

test('LCC-13: repeated input requires a fresh job and a receipt for the exact PDF', async ({ page }) => {
  const results = await exercise(page, profile, ['valid', 'replayed', 'tampered', 'missing', 'valid']);
  expect(results).toEqual([pdf, null, null, null, pdf]);
});

test('LCC-13: unsupported advertised profile blocks the upload', async ({ page }) => {
  expect(await exercise(page, 'render-pdf/2', [])).toEqual([null]);
});

test('LCC-13: a legacy workstation receives the original request without compute headers', async ({ page }) => {
  expect(await exercise(page, null, ['valid'])).toEqual([pdf]);
});
