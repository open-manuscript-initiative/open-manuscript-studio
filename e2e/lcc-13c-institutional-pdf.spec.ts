import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { OmiPublicationBuild } from '../src/model/publicationBuild';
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

async function prepare(page: Page, mode: 'complete' | 'deny' | 'revoked' | 'change' | 'pending' | 'tamper') {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const studio = new URL(page.url()).origin;
  await page.context().addCookies([
    { url: studio, name: 'omi_session', value: 'studio-only', httpOnly: true },
    { url: origin, name: 'omi_session', value: 'private', secure: true, sameSite: 'None' },
  ]);
  const calls: string[] = [];
  const fallback: string[] = [];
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
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-OMI-Compute-Input',
    'Access-Control-Expose-Headers': 'X-OMI-Compute-Profile, X-OMI-Compute-Job, X-OMI-Compute-Input, X-OMI-Compute-Output, X-OMI-PDF-Renderer, X-OMI-PDF-Renderer-Version, Content-Length',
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
    if (method === 'GET' && path === INSTITUTIONAL_PATH + '/capabilities') {
      calls.push('discover');
      expect(headers.authorization).toBeUndefined();
      expect(headers['x-omi-compute-input']).toBeUndefined();
      expect(request.postDataBuffer()).toBeNull();
      return route.fulfill({ headers: cors, json: capabilities });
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
      return route.fulfill({ status: mode === 'revoked' ? 403 : 204, headers: cors });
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
  const panel = workspace.getByTestId('inst-pdf');
  await panel.locator('summary').click();
  expect(calls).toEqual([]);
  await panel.getByTestId('inst-pdf-prepare').click();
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
    expect(local.fileName).toBe('institutional-pdf-input.json');
    expect(digest(local.bytes)).toBe(transfer.input);
    expect(JSON.parse(local.bytes.toString()).html).toContain(title);
    await expect(consent).not.toBeChecked();
  }
  await consent.check();
  expect(calls).toEqual(['policy', 'discover']);
  await start.click();
  return { api, calls, fallback, transfer, panel };
}

async function download(page: Page, button: Locator) {
  const pending = page.waitForEvent('download');
  await button.click();
  const item = await pending;
  return { fileName: item.suggestedFilename(), bytes: await readFile((await item.path())!) };
}

test('LCC-13c: one approved snapshot goes directly to the institutional provider and yields a matching PDF and build record', async ({ page }) => {
  const { api, calls, fallback, transfer, panel } = await prepare(page, 'complete');
  await expect(panel.getByTestId('inst-pdf-success')).toBeVisible();
  const artifact = await download(page, panel.getByRole('button', { name: /^Download document/ }));
  const sidecar = await download(page, panel.getByRole('button', { name: 'Download verification JSON' }));
  expect(artifact.bytes).toEqual(pdf);
  const build = JSON.parse(sidecar.bytes.toString()) as OmiPublicationBuild;
  const source = await page.evaluate(async () => {
    const { manuscript } = (await import('/src/app/useStudioStore.ts')).useStudioStore.getState();
    return { id: manuscript.id, revisionId: manuscript.headRevisionId };
  });
  expect(build.manuscript).toMatchObject(source);
  expect(build.output).toMatchObject({ format: 'pdf-print', mediaType: 'application/pdf', fileName: artifact.fileName,
    byteLength: pdf.length, digest: { algorithm: 'sha256', value: output } });
  expect(build.rendererInput?.digest.value).toBe(digest(transfer.html));
  expect(build.generator).toMatchObject({ renderer: capabilities.renderer, rendererVersion: capabilities.rendererVersion });
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  for (const value of [sidecar.bytes.toString(), storage]) {
    expect(value).not.toContain(transfer.permit);
    expect(value).not.toContain(transfer.authorization.split('.').at(-1)!);
  }
  expect(calls).toEqual(['policy', 'discover', 'permit', 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
  expect(fallback).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

const failures = {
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
    expect(calls.filter(call => call !== 'GET')).toEqual(['policy', 'discover', 'permit', ...failures[mode].calls]);
    await expect(panel.getByTestId('inst-pdf-success')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /^Download/ })).toHaveCount(0);
    expect(fallback).toEqual([]);
  });
}
