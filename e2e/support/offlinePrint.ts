import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices, expect, type APIRequestContext, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './mockStudioApi';

export async function checkOfflineInstallation(page: Page) {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.locator('#manuscript-title').fill('Never put my draft in CacheStorage');
  const switcher = page.locator('.focus-workspace-switcher:visible');
  await switcher.getByRole('button', { name: /^Workspace:/ }).click();
  await switcher.getByRole('menuitem', { name: 'Print preview', exact: true }).click();
  const settings = page.locator('.offline-print-settings');
  const toggle = settings.locator('summary');
  await toggle.click();
  const enable = settings.getByRole('button', { name: /^Enable/ });
  await expect(enable).toBeVisible();
  expect(await page.evaluate(async () => {
    await caches.open('other-application');
    return (await navigator.serviceWorker.getRegistrations()).length;
  })).toBe(0);
  await enable.click();
  const ready = settings.getByRole('link', { name: 'Open local file' });
  await expect(ready).toBeVisible({ timeout: 25_000 });
  await toggle.click();
  // A modified response with the right length must fail both status and launch.
  const stored = await page.evaluate(async () => {
    const keys = (await caches.keys()).filter(name => name.startsWith('omi-offline-print:'));
    const cache = await caches.open(keys[0]);
    const requests = await cache.keys();
    const response = await cache.match(requests[0]);
    const bytes = new Uint8Array(await response!.arrayBuffer());
    const containsDraft = new TextDecoder().decode(bytes).includes('Never put my draft in CacheStorage');
    bytes[0] ^= 1;
    await cache.put(requests[0], new Response(bytes, { headers: { 'Content-Type': 'text/html' } }));
    return { count: keys.length, paths: requests.map(req => new URL(req.url).pathname), containsDraft };
  });
  expect(stored).toEqual({ count: 1, paths: ['/offline-print.html'], containsDraft: false });
  const reader = await page.context().newPage();
  await expect(reader.goto('/offline-print.html')).rejects.toThrow();
  await reader.close();
  await toggle.click();
  await settings.getByRole('button', { name: /^Update/ }).click();
  await expect(ready).toBeVisible({ timeout: 25_000 });
  const repaired = await page.context().newPage();
  expect((await repaired.goto('/offline-print.html'))?.fromServiceWorker()).toBe(true);
  await expect(repaired.getByRole('button', { name: 'Open OMI file' })).toBeVisible();
  await repaired.close();
  await settings.getByRole('button', { name: 'Remove' }).click();
  await expect(enable).toBeVisible();
  expect(await page.evaluate(() => caches.keys())).toEqual(['other-application']);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
}

// A stopped origin and a second browser process avoid false positives from
// HTTP caches, the original tab's memory and emulated offline service workers.
export async function checkOfflineRestart(request: APIRequestContext) {
  const [worker, program] = await Promise.all(['/omi-offline-print.js', '/offline-print.html']
    .map(async path => (await request.get(path)).body()));
  const server = createServer((req, res) => {
    if (req.url === '/omi-offline-print.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(worker);
    if (req.url === '/offline-print.html') {
      if (req.headers.cookie || req.headers.referer) return res.writeHead(403).end();
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end(program);
    }
    res.writeHead(401, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }).end('<h1>Sign in</h1>');
  });
  const profile = await mkdtemp(join(tmpdir(), 'omi-offline-print-'));
  const options = { ...devices['Desktop Chrome'], executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH };
  let context;
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing fixture address');
    const base = 'http://127.0.0.1:' + address.port + '/';
    context = await chromium.launchPersistentContext(profile, options);
    const setup = context.pages()[0];
    await setup.goto(base);
    await setup.evaluate(async () => {
      document.cookie = 'sample=private';
      await navigator.serviceWorker.register('/omi-offline-print.js');
      await navigator.serviceWorker.ready;
    });
    const online = await context.newPage();
    expect((await online.goto(base))?.status()).toBe(401);
    await expect(online.locator('h1')).toHaveText('Sign in');
    await context.close();
    await new Promise<void>(resolve => { server.close(() => resolve()); });

    context = await chromium.launchPersistentContext(profile, { ...options, locale: 'hu-HU' });
    const page = context.pages()[0];
    const requests: string[] = [];
    page.on('request', req => requests.push(req.url()));
    expect((await page.goto(base))?.fromServiceWorker()).toBe(true);
    await expect(page.getByRole('button', { name: 'OMI-fájl megnyitása' })).toBeVisible();
    const { createVersionedTestManuscript } = await import('../../tests/testManuscriptFixture');
    const { buildOmiContainer } = await import('../../src/services/omiContainer');
    const { toPortableOmiManuscript } = await import('../../src/services/omiPortableFormat');
    const manuscript = createVersionedTestManuscript();
    const valid = Buffer.from((await buildOmiContainer(manuscript)).bytes);
    const damaged = Buffer.from(valid);
    damaged[damaged.indexOf('Test manuscript')] ^= 1;
    const input = page.locator('input[type=file]');
    await input.setInputFiles({ name: 'invalid.omi', mimeType: 'application/octet-stream', buffer: damaged });
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
    for (const file of [
      { name: 'study.omi', mimeType: 'application/octet-stream', buffer: valid },
      { name: 'study.omi.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(toPortableOmiManuscript(manuscript))) },
    ]) {
      await input.setInputFiles(file);
      const paper = page.frameLocator('iframe').locator('[data-vivliostyle-page-container]').first();
      await expect(paper).toContainText('Test manuscript');
      await page.getByRole('button', { name: /^Az összes oldal/ }).click();
      await expect(page.getByRole('button', { name: 'Nyomtatás / Mentés PDF-ként' })).toBeEnabled();
      await page.getByRole('button', { name: 'Fájl bezárása' }).click();
      await expect(page.locator('iframe')).toHaveCount(0);
      await expect(input).toHaveValue('');
    }
    expect(requests).toEqual([base]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0]);
    for (const route of ['?handoff=sample', 'api/session', 'integrations/ojs', 'index.html?resetPassword=sample']) {
      const probe = await context.newPage();
      await expect(probe.goto(base + route)).rejects.toThrow();
      await probe.close();
    }
  } finally {
    await context?.close();
    if (server.listening) server.close();
    await rm(profile, { recursive: true, force: true });
  }
}
