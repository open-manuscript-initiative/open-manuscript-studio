import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PROBE_BODY, PROBE_CAPABILITIES, PROBE_PATH, PROBE_PROTOCOL } from '../src/services/pdfProviderProtocol';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const origin = 'https://provider.example.test:8443';
const token = 'omipdf1_' + 'e'.repeat(64);
const pdf = '%PDF-1.7\nSynthetic probe response\n%%EOF\n';
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const input = digest(PROBE_BODY);
const output = digest(pdf);

async function openProbe(page: Page, mode: 'complete' | 'stale' | 'pending') {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.context().addCookies([{ url: origin, name: 'studio_session', value: 'private', secure: true, sameSite: 'None' }]);
  const calls: string[] = [];
  const fallback: string[] = [];
  await page.route(url => publicationApiRoute(url) || url.pathname.startsWith('/api/import/pdf') ||
    url.origin === 'http://127.0.0.1:43871', route => {
    fallback.push(route.request().url());
    return route.abort();
  });
  const cors = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Methods': 'OPTIONS, GET, PUT, DELETE',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-OMI-Compute-Input',
    'Access-Control-Expose-Headers': 'X-OMI-Compute-Profile, X-OMI-Compute-Job, X-OMI-Compute-Input, X-OMI-Compute-Output, X-OMI-PDF-Renderer, X-OMI-PDF-Renderer-Version, Content-Length',
  };
  let job = '';
  await page.route(origin + '/**', async route => {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const headers = await request.allHeaders();
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers['x-omi-native-client']).toBeUndefined();
    const path = request.url().slice(origin.length);
    if (method === 'GET' && path === PROBE_PATH + '/capabilities') {
      expect(headers.authorization).toBeUndefined();
      expect(headers['x-omi-compute-input']).toBeUndefined();
      expect(request.postDataBuffer()).toBeNull();
      calls.push('discover');
      return route.fulfill({ headers: cors, json: PROBE_CAPABILITIES });
    }
    expect(headers.authorization).toBe('Bearer ' + token);
    expect(headers['x-omi-compute-input']).toBe(input);
    if (method === 'PUT') {
      expect(job).toBe('');
      job = path.split('/').at(-1)!;
      expect(job).toMatch(/^[a-f0-9]{32}$/);
      expect(headers['content-type']).toContain('application/json');
      expect(request.postDataBuffer()?.toString()).toBe(PROBE_BODY);
    } else expect(request.postDataBuffer()).toBeNull();
    const target = PROBE_PATH + '/jobs/' + job;
    if (method === 'GET' && path === target + '/artifact') {
      calls.push('artifact');
      return route.fulfill({ body: pdf, contentType: 'application/pdf', headers: {
        ...cors, 'Content-Length': String(Buffer.byteLength(pdf)),
        'X-OMI-Compute-Profile': PROBE_CAPABILITIES.profile, 'X-OMI-Compute-Job': job,
        'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': output,
        'X-OMI-PDF-Renderer': PROBE_CAPABILITIES.renderer, 'X-OMI-PDF-Renderer-Version': PROBE_CAPABILITIES.rendererVersion,
      } });
    }
    expect(path).toBe(target);
    calls.push(method);
    if (method === 'DELETE') return route.fulfill({ status: 204, headers: cors });
    expect(['GET', 'PUT']).toContain(method);
    const status = method === 'PUT' ? 'queued' : mode === 'pending' ? 'running' : 'completed';
    const stale = method === 'GET' && mode === 'stale';
    return route.fulfill({ status: method === 'PUT' ? 202 : 200, headers: cors, json: {
      protocol: PROBE_PROTOCOL, job: stale ? (job.startsWith('0') ? '1' : '0') + job.slice(1) : job,
      input, status, progress: status === 'queued' ? 0 : status === 'running' ? 50 : 100,
      output: status === 'completed' ? output : null,
    } });
  });

  await page.evaluate(async () => (await import('/src/services/publicationProcessor.ts')).configureProcessor());
  const probe = page.getByTestId('pdf-probe');
  await probe.locator('summary').click();
  await page.getByTestId('pdf-probe-origin').fill(origin);
  expect(calls).toEqual([]);
  await page.getByTestId('pdf-probe-discover').click();
  const key = page.getByTestId('pdf-probe-token');
  const consent = page.getByTestId('pdf-probe-consent');
  const start = page.getByTestId('pdf-probe-start');
  await expect(key).toHaveAttribute('type', 'password');
  await expect(probe.getByText(origin, { exact: true })).toBeVisible();
  await expect(probe.getByText(PROBE_CAPABILITIES.renderer + ' ' + PROBE_CAPABILITIES.rendererVersion, { exact: true })).toBeVisible();
  await expect(consent).not.toBeChecked();
  await key.fill(token);
  await expect(start).toBeDisabled();
  expect(calls).toEqual(['discover']);
  await consent.check();
  return { calls, fallback, key, consent, start };
}

test('LCC-13b: only an approved fixed specimen goes directly to the provider and is purged after verification', async ({ page }) => {
  const { calls, fallback, start } = await openProbe(page, 'complete');
  await start.click();
  await expect(page.getByTestId('pdf-probe-success')).toContainText(output);
  await expect(page.getByTestId('pdf-probe')).toContainText('confirmed deletion');
  expect(calls).toEqual(['discover', 'PUT', 'GET', 'artifact', 'DELETE']);
  expect(fallback).toEqual([]);
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  expect(storage).not.toContain(token);
  expect(storage).not.toContain('omi-probe.pdf');
});

test('LCC-13b: a stale receipt is rejected before retrieval and cleanup targets the original job', async ({ page }) => {
  const { calls, fallback, start } = await openProbe(page, 'stale');
  await start.click();
  await expect(page.getByTestId('pdf-probe-error')).toBeVisible();
  expect(calls).toEqual(['discover', 'PUT', 'GET', 'DELETE']);
  await expect(page.getByTestId('pdf-probe-success')).toHaveCount(0);
  expect(fallback).toEqual([]);
});

test('LCC-13b: cancelling a running job requests deletion without a second submission or fallback', async ({ page }) => {
  const { calls, fallback, start, key } = await openProbe(page, 'pending');
  await start.click();
  await expect(page.getByTestId('pdf-probe').getByRole('progressbar')).toHaveAttribute('value', '50');
  await expect(key).toHaveCount(0);
  await page.getByTestId('pdf-probe-cancel').click();
  await expect(page.getByTestId('pdf-probe-error')).toContainText('cancelled');
  await expect(page.getByTestId('pdf-probe')).toContainText('confirmed deletion');
  expect(calls.filter(call => call !== 'GET')).toEqual(['discover', 'PUT', 'DELETE']);
  await expect(page.getByTestId('pdf-probe-success')).toHaveCount(0);
  expect(fallback).toEqual([]);
});

test('LCC-13b: changing the destination invalidates earlier consent and the temporary key', async ({ page }) => {
  const { calls, fallback, key, consent, start } = await openProbe(page, 'complete');
  const endpoint = page.getByTestId('pdf-probe-origin');
  await endpoint.fill('https://other.example.test');
  await endpoint.fill(origin);
  await page.getByTestId('pdf-probe-discover').click();
  await expect(key).toHaveValue('');
  await expect(consent).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(calls).toEqual(['discover', 'discover']);
  expect(fallback).toEqual([]);
});

test('LCC-13b: idle approval expires with no upload and a second check requires a fresh key', async ({ page }) => {
  await page.clock.install();
  const { calls, fallback, key, consent, start } = await openProbe(page, 'complete');
  const field = await key.elementHandle();
  await page.clock.fastForward(121_000);
  await expect(page.getByTestId('pdf-probe-error')).toBeVisible();
  expect(await field!.evaluate(el => (el as HTMLInputElement).value)).toBe('');
  await expect(start).toHaveCount(0);
  expect(calls).toEqual(['discover']);
  await page.getByTestId('pdf-probe-discover').click();
  await expect(key).toHaveValue('');
  await expect(consent).not.toBeChecked();
  await expect(start).toBeDisabled();
  expect(calls).toEqual(['discover', 'discover']);
  expect(fallback).toEqual([]);
});

test('LCC-13m: compare two declarations offline and clear the result on replacement or close', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.evaluate(async () => (await import('/src/services/publicationProcessor.ts')).configureProcessor());
  const panel = page.getByTestId('pdf-compare');
  const toggle = panel.locator('summary');
  await toggle.click();
  const previous = panel.getByTestId('pdf-compare-previous');
  const current = panel.getByTestId('pdf-compare-current');
  const report = panel.getByTestId('pdf-comparison');
  const file = (version: number) => ({
    name: 'local.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
      fonts: [{ family: 'Private Árvíz', versions: [version] }], iccProfiles: [],
    })),
  });
  await page.context().setOffline(true);
  try {
    await previous.setInputFiles(file(65536));
    await current.setInputFiles(file(65537));
    await expect(report).toContainText('Changed · Private Árvíz');
    await expect(report).toContainText('65536');
    await expect(report).toContainText('65537');
    await current.setInputFiles({ ...file(1), buffer: Buffer.from('invalid') });
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(report).toHaveCount(0);
    await current.setInputFiles(file(65536));
    await expect(report).toContainText('No changes');
    await toggle.click();
    await expect(previous).toHaveCount(0);
    await toggle.click();
    await expect(previous).toHaveValue('');
    await expect(current).toHaveValue('');
    await expect(report).toHaveCount(0);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('Private Árvíz');
  } finally { await page.context().setOffline(false); }
});
