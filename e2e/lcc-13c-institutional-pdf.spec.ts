import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { expect, test, type Page } from '@playwright/test';
import { checkPdfDownloads, download } from './support/pdfEnvironmentReceipt';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_PATH, INSTITUTIONAL_PROTOCOL, institutionalCapabilities,
} from '../src/services/institutionalPdfProtocol';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const origin = 'https://provider.example.test:8443';
const policyPath = '/api/v1/publication/institutional-pdf';
const region = 'HU';
const title = 'Intézményi PDF – árvíztűrő tükörfúrógép';
const capabilities = institutionalCapabilities(region);
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const pdf = Buffer.from('%PDF-1.7\nSynthetic institutional export\n%%EOF\n');
const output = digest(pdf);
const environmentHeader = 'X-OMI-Compute-Environment';
const environmentFailures = {
  unsupported: 'an unknown manifest protocol',
  forged: 'a manifest whose bytes disagree with the advertised digest',
  drift: 'a changed digest at provider admission',
};
type Mode = 'rejected' | 'removed' | 'duplicate' | 'complete' | 'deny' | 'revoked' | 'change' | 'pending' | 'tamper' | 'compatible' | 'reference' | 'matchedReference' | keyof typeof environmentFailures;

async function prepare(page: Page, mode: Mode, inspectOnly = false) {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const studio = new URL(page.url()).origin;
  await page.context().addCookies([
    { url: studio, name: 'omi_session', value: 'studio-only', httpOnly: true },
    { url: origin, name: 'omi_session', value: 'private', secure: true, sameSite: 'None' },
  ]);
  const calls: string[] = [];
  const fallback: string[] = [];
  const manifest = JSON.stringify({
    protocol: mode === 'unsupported' ? 'omi-pdf-environment/2' : 'omi-pdf-environment/1',
    renderer: capabilities.renderer, rendererVersion: capabilities.rendererVersion,
    fonts: [{ family: 'eb garamond', versions: [65536] }, { family: 'Other provider font', versions: [130000] }],
    iccProfiles: [{ condition: 'fogra51', version: '4.3.0', sha256: 'a'.repeat(64) }],
  });
  const environment = ['compatible', 'reference', 'matchedReference'].includes(mode) || mode in environmentFailures ? digest(manifest) : undefined;
  const advertised: Record<string, string> = environment ? { [environmentHeader]: environment } : {};
  const userId = await page.evaluate(async () => (await import('/src/store/authStore.ts')).useAuthStore.getState().session!.userId);
  const transfer = { input: '', job: '', proof: '', permit: '', authorization: '', html: '' };
  await page.route(url => publicationApiRoute(url) || url.pathname.startsWith('/api/import/pdf') ||
    url.origin === 'http://127.0.0.1:43871', async route => {
    const request = route.request();
    if (request.url() !== studio + policyPath) {
      fallback.push(request.url());
      return route.abort();
    }
    const headers = await request.allHeaders();
    expect(headers.cookie).toContain('omi_session=studio-only');
    expect(headers.authorization).toBeUndefined();
    expect(headers['x-omi-compute-environment']).toBeUndefined();
    if (request.method() === 'GET') {
      calls.push('policy');
      expect(request.postDataBuffer()).toBeNull();
      return route.fulfill({ json: { protocol: INSTITUTIONAL_PROTOCOL, origin, region, userId } });
    }
    calls.push('permit');
    expect(request.method()).toBe('POST');
    expect(headers.origin).toBe(studio);
    const metadata = request.postDataJSON();
    expect(request.postData()).toBe(JSON.stringify(metadata));
    expect(metadata).toEqual({ userId, origin, region, approved: true, input: transfer.input,
      job: expect.stringMatching(/^[a-f0-9]{32}$/), proof: expect.stringMatching(/^[a-f0-9]{64}$/) });
    if (mode === 'deny') return route.fulfill({ status: 403, json: { error: { code: 'DENIED' } } });
    if (mode === 'change') {
      // The response is still in flight when an edit invalidates the consent.
      await page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().setTitle('Changed'));
    }
    transfer.job = metadata.job;
    transfer.proof = metadata.proof;
    transfer.permit = Math.floor(Date.now() / 1000) + '.' + Buffer.alloc(64, 37).toString('base64url');
    return route.fulfill({ json: { permit: transfer.permit } });
  });
  const cors = {
    'Access-Control-Allow-Origin': studio,
    'Access-Control-Allow-Methods': 'OPTIONS, HEAD, GET, PUT, DELETE',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-OMI-Compute-Input, X-OMI-Compute-Environment',
    'Access-Control-Expose-Headers': 'X-OMI-Compute-Environment, X-OMI-Compute-Profile, X-OMI-Compute-Job, X-OMI-Compute-Input, X-OMI-Compute-Output, X-OMI-PDF-Renderer, X-OMI-PDF-Renderer-Version, Content-Length',
  };
  await page.route(origin + '/**', async route => {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const headers = await request.allHeaders();
    expect(headers.origin).toBe(studio);
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers['x-omi-native-client']).toBeUndefined();
    const path = request.url().slice(origin.length);
    expect(headers['x-omi-compute-environment']).toBe(method === 'HEAD' || method === 'PUT' ? environment : undefined);
    if (method === 'GET' && [INSTITUTIONAL_PATH + '/capabilities', INSTITUTIONAL_PATH + '/environment'].includes(path)) {
      expect(headers.authorization).toBeUndefined();
      expect(headers['x-omi-compute-input']).toBeUndefined();
      expect(request.postDataBuffer()).toBeNull();
      if (path.endsWith('/environment')) {
        calls.push('environment');
        const body = mode === 'forged' ? manifest.replace('65536', '65537') : manifest;
        return route.fulfill({ headers: { ...cors, ...advertised }, body, contentType: 'application/json' });
      }
      calls.push('discover');
      return route.fulfill({ headers: { ...cors, ...advertised }, json: capabilities });
    }
    const { input, job, proof, permit } = transfer;
    const target = INSTITUTIONAL_PATH + '/jobs/' + job;
    expect(headers['x-omi-compute-input']).toBe(input);
    if (method === 'HEAD') {
      calls.push(method);
      expect(path).toBe(target);
      expect(request.postDataBuffer()).toBeNull();
      expect(transfer.authorization).toBe('');
      transfer.authorization = headers.authorization;
      const nonce = transfer.authorization.split('.').at(-1)!;
      expect(nonce).toMatch(/^[a-f0-9]{64}$/);
      expect(digest(Buffer.from(nonce, 'hex'))).toBe(proof);
      expect(transfer.authorization).toBe('Bearer omipdf2_' + permit + '.' + nonce);
      const echoed = mode === 'drift' ? { [environmentHeader]: 'b'.repeat(64) } : advertised;
      return route.fulfill({ status: mode === 'revoked' ? 403 : 204, headers: { ...cors, ...echoed } });
    }
    expect(headers.authorization).toBe(transfer.authorization);
    if (method === 'PUT') {
      expect(transfer.html).toBe('');
      const body = request.postDataBuffer()!;
      expect(digest(body)).toBe(input);
      transfer.html = request.postDataJSON().html;
      expect(transfer.html).toContain(title);
      expect(body.toString()).toBe(JSON.stringify({ html: transfer.html, fileName: INSTITUTIONAL_FILE }));
    } else expect(request.postDataBuffer()).toBeNull();
    if (method === 'GET' && path === target + '/artifact') {
      calls.push('artifact');
      const body = mode === 'tamper' ? Buffer.from(pdf.toString().replace('export', 'forged')) : pdf;
      return route.fulfill({ body, contentType: 'application/pdf', headers: {
        ...cors, 'Content-Length': String(body.length),
        'X-OMI-Compute-Profile': capabilities.profile, 'X-OMI-Compute-Job': job,
        'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': output,
        'X-OMI-PDF-Renderer': capabilities.renderer, 'X-OMI-PDF-Renderer-Version': capabilities.rendererVersion,
      } });
    }
    expect(path).toBe(target);
    calls.push(method);
    if ((method === 'PUT' && mode === 'rejected') || (method === 'GET' && mode === 'removed')) {
      return route.fulfill({ status: mode === 'rejected' ? 422 : 410, headers: cors, body: 'Private provider diagnostic' });
    }
    if (method === 'GET' && mode === 'duplicate') {
      const completed = JSON.stringify({ protocol: INSTITUTIONAL_PROTOCOL, job, input, status: 'completed', progress: 100, output });
      return route.fulfill({ headers: cors, contentType: 'application/json', body: '{"status":"failed",' + completed.slice(1) });
    }
    if (method === 'DELETE') return route.fulfill({ status: 204, headers: cors });
    expect(['GET', 'PUT']).toContain(method);
    const status = method === 'PUT' ? 'queued' : mode === 'pending' ? 'running' : 'completed';
    return route.fulfill({ status: method === 'PUT' ? 202 : 200, headers: cors, json: {
      protocol: INSTITUTIONAL_PROTOCOL, job, input, status, progress: status === 'queued' ? 0 : status === 'running' ? 50 : 100,
      output: status === 'completed' ? output : null,
    } });
  });

  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async title => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle(title);
    useStudioStore.getState().checkpoint('manual');
  }, title);
  const workspace = await openPublicationWorkspace(page);
  await workspace.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  if (mode === 'matchedReference') await workspace.getByLabel('PDF variant').selectOption('interactive');
  const panel = workspace.getByTestId('inst-pdf');
  await panel.locator(':scope > summary').click();
  if (mode === 'reference' || mode === 'matchedReference') {
    const reference = mode === 'reference' ? manifest.replace('65536', '131072') :
      manifest.replace('Other provider font', 'Local reference only');
    await panel.getByTestId('inst-pdf-reference-toggle').click();
    await panel.getByTestId('inst-pdf-reference').setInputFiles({
      name: 'local-environment.json', mimeType: 'application/json', buffer: Buffer.from(reference),
    });
  }
  expect(calls).toEqual([]);
  let reviewPath: string | undefined;
  if (inspectOnly) {
    await panel.getByTestId('inst-pdf-inspect').click();
    return { api, calls, fallback, transfer, panel, manifest, reviewPath };
  }
  await panel.getByTestId('inst-pdf-prepare').click();
  if (mode === 'unsupported' || mode === 'forged' || mode === 'reference') return { api, calls, fallback, transfer, panel, manifest, reviewPath };
  const input = panel.getByTestId('inst-pdf-input');
  await expect(input).toContainText(/[a-f0-9]{64}/);
  transfer.input = (await input.innerText()).match(/[a-f0-9]{64}/)![0];
  await expect(panel).toContainText(origin);
  const consent = panel.getByTestId('inst-pdf-consent');
  const start = panel.getByTestId('inst-pdf-start');
  await expect(consent).not.toBeChecked();
  await expect(start).toBeDisabled();
  if (mode === 'complete') {
    const local = await download(page, panel.getByTestId('inst-pdf-review'));
    reviewPath = local.path;
    expect(local.fileName).toBe('institutional-pdf-input.json');
    expect(digest(local.bytes)).toBe(transfer.input);
    expect(JSON.parse(local.bytes.toString()).html).toContain(title);
    await expect(consent).not.toBeChecked();
  }
  await consent.check();
  const report = panel.getByTestId('inst-pdf-environment');
  const acknowledge = panel.getByTestId('inst-pdf-environment-consent');
  await expect(report).toBeVisible();
  await expect(report).toContainText('without ICC conversion');
  if (environment) {
    await expect(report).toContainText(`${capabilities.renderer} ${capabilities.rendererVersion}`);
    await expect(report).toContainText('The declared font families are listed.');
    await expect(report).toContainText(/FOGRA\s?51/i);
    await expect(report).toContainText('v4.3.0');
    await report.locator('summary').click();
    await expect(report.getByText(/EB Garamond · 1$/i)).toBeVisible();
    await expect(report.getByText('a'.repeat(64), { exact: true })).toBeVisible();
    await expect(report.getByText(environment, { exact: true })).toBeVisible();
    await expect(acknowledge).toHaveCount(0);
    expect(calls).toEqual(['policy', 'discover', 'environment']);
  } else {
    await expect(report).toContainText('no font or ICC inventory');
    await expect(start).toBeDisabled();
    await expect(acknowledge).not.toBeChecked();
    await acknowledge.check();
    expect(calls).toEqual(['policy', 'discover']);
  }
  await expect(panel.getByTestId('inst-pdf-environment-download')).toHaveCount(0);
  await expect(start).toBeEnabled();
  await start.click();
  return { api, calls, fallback, transfer, panel, manifest, reviewPath };
}

test('LCC-13c: one approved snapshot goes directly to the institutional provider and yields a matching PDF and build record', async ({ page }) => {
  const { api, calls, fallback, transfer, panel, reviewPath } = await prepare(page, 'complete');
  await expect(panel.getByTestId('inst-pdf-success')).toBeVisible();
  const { artifact, sidecar, receipt, build, storage } = await checkPdfDownloads(page, panel, 'institutional', transfer, 'publication');
  await expect(panel.getByTestId('inst-pdf-declaration-download')).toHaveCount(0);
  expect(artifact.bytes).toEqual(pdf);
  expect(reviewPath).toBeTruthy();
  await promisify(execFile)(process.execPath, [
    'scripts/verify-pdf-environment.mjs', artifact.path, sidecar.path, receipt.path, '--input', reviewPath!,
  ], { timeout: 10_000 });
  const source = await page.evaluate(async () => {
    const { manuscript } = (await import('/src/app/useStudioStore.ts')).useStudioStore.getState();
    return { id: manuscript.id, revisionId: manuscript.headRevisionId };
  });
  expect(build.manuscript).toMatchObject(source);
  expect(build.output).toMatchObject({ format: 'pdf-print', mediaType: 'application/pdf', fileName: artifact.fileName,
    byteLength: pdf.length, digest: { algorithm: 'sha256', value: output } });
  expect(build.generator).toMatchObject({ renderer: capabilities.renderer, rendererVersion: capabilities.rendererVersion });
  for (const value of [sidecar.bytes.toString(), receipt.bytes.toString(), storage]) {
    expect(value).not.toContain(transfer.permit);
    expect(value).not.toContain(transfer.authorization.split('.').at(-1)!);
  }
  expect(calls).toEqual(['policy', 'discover', 'permit', 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
  expect(fallback).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-13e: matching font families need no extra approval for an ordinary PDF', async ({ page }) => {
  const { calls, panel, fallback } = await prepare(page, 'compatible');
  await expect(panel.getByTestId('inst-pdf-success')).toBeVisible();
  expect(calls).toEqual(['policy', 'discover', 'environment', 'permit', 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
  expect(fallback).toEqual([]);
});

test('LCC-13f: an interactive export binds a matched local reference to the PDF and build until an edit', async ({ page }) => {
  const downloads: string[] = [];
  page.on('download', file => downloads.push(file.suggestedFilename()));
  const { api, calls, panel, transfer, fallback, manifest } = await prepare(page, 'matchedReference');
  await expect(panel.getByTestId('inst-pdf-success')).toBeVisible();
  expect(downloads).toEqual([]);
  const { build, receipt, artifact, sidecar } = await checkPdfDownloads(page, panel, 'institutional', transfer, 'publication', {
    sha256: digest(manifest), fonts: [{ family: 'eb garamond', versions: [65536] }],
    missingFamilies: 0, icc: { version: '4.3.0', sha256: 'a'.repeat(64) }, reference: 'fonts-and-icc',
  });
  expect(build.output.format).toBe('pdf-interactive');
  expect(downloads).toEqual([artifact.fileName, sidecar.fileName, receipt.fileName]);
  const declaration = await download(page, panel.getByTestId('inst-pdf-declaration-download'));
  expect(declaration.fileName).toBe(artifact.fileName + '.omi-provider.json');
  expect(declaration.bytes).toEqual(Buffer.from(manifest));
  await promisify(execFile)(process.execPath, [
    'scripts/verify-pdf-environment.mjs', artifact.path, sidecar.path, receipt.path, declaration.path,
  ], { timeout: 10_000 });
  await page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().setTitle('Changed'));
  await expect(panel.getByTestId('inst-pdf-environment-download')).toHaveCount(0);
  await expect(panel.getByTestId('inst-pdf-declaration-download')).toHaveCount(0);
  await expect(panel.getByTestId('inst-pdf-success')).toHaveCount(0);
  expect(calls).toEqual(['policy', 'discover', 'environment', 'permit', 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
  expect(fallback).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-13e: a local reference with a different font revision blocks approval until a new review', async ({ page }) => {
  const { calls, panel, fallback } = await prepare(page, 'reference');
  const field = (name: string) => panel.getByTestId('inst-pdf-' + name);
  const discovery = ['policy', 'discover', 'environment'];
  await expect(field('environment')).toBeVisible();
  await expect(field('reference-error')).toBeVisible();
  await expect(field('environment-download')).toHaveCount(0);
  await expect(field('reference-error')).toContainText(/EB Garamond/i);
  await expect(field('start')).toHaveCount(0);
  expect(calls).toEqual(discovery);
  await field('reference-clear').click();
  await expect(field('environment')).toHaveCount(0);
  await expect(field('start')).toHaveCount(0);
  await field('prepare').click();
  await expect(field('environment')).toBeVisible();
  await expect(field('reference-error')).toHaveCount(0);
  await expect(field('consent')).not.toBeChecked();
  await expect(field('start')).toBeDisabled();
  expect(calls).toEqual([...discovery, ...discovery]);
  expect(fallback).toEqual([]);
});

for (const mode of Object.keys(environmentFailures) as Array<keyof typeof environmentFailures>) {
  test(`LCC-13e: ${environmentFailures[mode]} blocks institutional upload`, async ({ page }) => {
    const { calls, panel, fallback } = await prepare(page, mode);
    await expect(panel.getByTestId('inst-pdf-error')).toBeVisible();
    await expect(panel.getByTestId('inst-pdf-environment-download')).toHaveCount(0);
    await expect(panel.getByTestId('inst-pdf-consent')).toHaveCount(0);
    expect(calls).toEqual(['policy', 'discover', 'environment', ...(mode === 'drift' ? ['permit', 'HEAD'] : [])]);
    expect(fallback).toEqual([]);
  });
}

const failures = {
  rejected: { reason: 'a rejected upload', calls: ['HEAD', 'PUT', 'DELETE'] },
  removed: { reason: 'a removed job', calls: ['HEAD', 'PUT', 'DELETE'] },
  duplicate: { reason: 'an ambiguous completion receipt', calls: ['HEAD', 'PUT', 'DELETE'] },
  deny: { reason: 'institutional refusal', calls: [] },
  revoked: { reason: 'provider refusal before upload', calls: ['HEAD'] },
  change: { reason: 'a manuscript edit during permission checks', calls: [] },
  pending: { reason: 'cancellation during rendering', calls: ['HEAD', 'PUT', 'DELETE'] },
  tamper: { reason: 'an altered artifact', calls: ['HEAD', 'PUT', 'artifact', 'DELETE'] },
};
for (const mode of Object.keys(failures) as Array<keyof typeof failures>) {
  test(`LCC-13c: ${failures[mode].reason} stops delivery without fallback`, async ({ page }) => {
    const { calls, panel, fallback } = await prepare(page, mode);
    if (mode === 'pending') {
      await expect.poll(() => calls).toContain('GET');
      await panel.getByTestId('inst-pdf-cancel').click();
    }
    if (mode === 'change') {
      await expect.poll(() => calls).toContain('permit');
      await expect(panel.getByTestId('inst-pdf-prepare')).toBeEnabled();
      await expect(panel.getByTestId('inst-pdf-consent')).toHaveCount(0);
    } else await expect(panel.getByTestId('inst-pdf-error')).toBeVisible();
    const error = panel.getByTestId('inst-pdf-error');
    if (mode === 'rejected') await expect(error).toContainText('rejected the uploaded input');
    if (mode === 'removed') await expect(error).toContainText('job is gone');
    if (mode === 'duplicate' || mode === 'tamper') await expect(error).toContainText('could not verify');
    await expect(panel).not.toContainText('Private provider diagnostic');
    expect(calls.filter(call => call !== 'GET')).toEqual(['policy', 'discover', 'permit', ...failures[mode].calls]);
    await expect(panel.getByTestId('inst-pdf-success')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /^Download/ })).toHaveCount(0);
    expect(fallback).toEqual([]);
  });
}

test('LCC-13i: institutional inventory needs no permit and cannot bypass a mismatched reference', async ({ page }) => {
  const { calls, fallback, panel, manifest, api } = await prepare(page, 'reference', true);
  const field = (name: string) => panel.getByTestId('inst-pdf-' + name);
  const offer = field('offer');
  await expect(offer).toContainText(origin + ' · ' + region);
  await expect(offer).toContainText('Free. Job and PDF available for up to 5 minutes.');
  await expect(offer).toContainText('16,777,216 B');
  await expect(offer).toContainText('33,554,432 B');
  await offer.locator('summary').click();
  await expect(offer).toContainText('Other provider font');
  await expect(offer).toContainText('FOGRA51');
  await expect(offer).toContainText(digest(manifest));
  for (const name of ['consent', 'input', 'review', 'start']) await expect(field(name)).toHaveCount(0);
  expect(calls).toEqual(['policy', 'discover', 'environment']);
  await field('prepare').click();
  await expect(offer).toHaveCount(0);
  await expect(field('reference-error')).toBeVisible();
  await expect(field('start')).toHaveCount(0);
  expect(calls).toEqual(['policy', 'discover', 'environment', 'policy', 'discover', 'environment']);
  expect(fallback).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-13i: a forged inventory stops discovery before displaying an offer', async ({ page }) => {
  const { panel, calls, fallback } = await prepare(page, 'forged', true);
  await expect(panel.getByTestId('inst-pdf-error')).toBeVisible();
  await expect(panel.getByTestId('inst-pdf-offer')).toHaveCount(0);
  expect(calls).toEqual(['policy', 'discover', 'environment']);
  expect(fallback).toEqual([]);
});

test('LCC-13p: native institutional simulation stays offline and saves only a verified sample', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const workspace = await openPublicationWorkspace(page);
  const external: string[] = [];
  await page.route(url => url.origin !== new URL(page.url()).origin || publicationApiRoute(url), route => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.evaluate(() => {
    let pickers = 0;
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {
      invoke: async (method: string, value: Uint8Array) => {
        if (method === 'plugin:dialog|save') return ++pickers === 1 ? null : '/test/sample.pdf';
        if (method !== 'plugin:fs|write_file') throw new Error('Unexpected native call');
        const sha = await crypto.subtle.digest('SHA-256', new Uint8Array(value));
        document.body.dataset.sampleHash = Array.from(new Uint8Array(sha), byte => byte.toString(16).padStart(2, '0')).join('');
      },
    } });
  });
  await workspace.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  await expect(workspace.getByTestId('inst-pdf')).toHaveCount(0);
  const panel = workspace.getByTestId('institutional-pdf-simulation');
  await panel.locator('summary').click();
  await expect(panel.locator('input')).toHaveCount(0);
  const start = panel.getByRole('button', { name: 'Start simulation' });
  const approve = panel.getByRole('button', { name: 'Approve sample document' });
  const save = panel.getByRole('button', { name: 'Save sample PDF' });
  for (const [mode, message] of [['membership', 'Missing membership'], ['permission', 'denied'], ['corrupt', 'Verification failed']]) {
    await panel.locator('select').selectOption(mode);
    await start.click();
    if (mode !== 'membership') await approve.click();
    await expect(panel.getByRole('status')).toContainText(message);
    await expect(save).toHaveCount(0);
  }
  await panel.locator('select').selectOption('success');
  await start.click();
  await approve.click();
  await save.click();
  await expect(panel.getByRole('status')).toContainText('Save did not complete');
  await save.click();
  await expect(panel.getByRole('status')).toContainText('Sample saved');
  const hash = await page.locator('body').getAttribute('data-sample-hash');
  expect(hash).toMatch(/^[a-f0-9]{64}$/);
  await expect(panel.locator('code')).toContainText(hash!);
  await panel.locator('summary').click();
  await expect(save).toHaveCount(0);
  expect(external).toEqual([]);
});
