import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { OmiPublicationBuild } from '../src/model/publicationBuild';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'a'.repeat(64);
// Transport specimens only, not PDF renderer/conformance evidence.
const fullPdf = Buffer.from('%PDF-1.7\nPublication admission panel specimen\n%%EOF\n');
const servicePdf = Buffer.from('%PDF-1.7\nPublication admission service specimen\n%%EOF\n');
const serviceHtml = '<html><body>Publication admission service specimen</body></html>';
const nativeFailure = 'Synthetic admission native digest failure';
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const busyMessage = /another export is being verified in this tab/i;

type DigestKind = 'state' | 'profile' | 'panel' | 'service' | 'serviceRenderer';
interface DigestGate {
  reached: boolean;
  calls: Record<DigestKind, number>;
  release(): void;
  restore(): void;
}
type AdmissionWindow = typeof window & {
  __lcc09AdmissionGate?: DigestGate;
  __lcc09ServiceSettled?: boolean;
  __lcc09AdmissionReservation?: { release(): void };
};

async function openLocalExportPanel(page: Page, deviceMemory = 2) {
  // The singleton reads this hint once, before the application imports it.
  await page.addInitScript(memory => {
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: memory });
  }, deviceMemory);
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const remotePosts: string[] = [];
  const downloads: string[] = [];
  page.on('download', item => downloads.push(item.suggestedFilename()));
  const renders: Array<{ html: string; fileName: string }> = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts.push(route.request().url());
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Expose-Headers': 'X-OMI-PDF-Renderer,X-OMI-PDF-Renderer-Version',
  };
  await page.route(endpoint + '/**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe('Bearer ' + pairingCode);
    expect(request.headers().cookie).toBeUndefined();
    const path = new URL(request.url()).pathname;
    if (path === '/capability') return route.fulfill({ headers, body: 'omi-workstation-pdf/1' });
    expect(path).toBe('/render/pdf');
    renders.push(request.postDataJSON());
    return route.fulfill({
      headers: { ...headers, 'X-OMI-PDF-Renderer': 'vivliostyle-cli', 'X-OMI-PDF-Renderer-Version': '11.0.4' },
      contentType: 'application/pdf', body: fullPdf,
    });
  });
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async code => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
    useStudioStore.getState().setTitle('Publication admission specimen');
    useStudioStore.getState().checkpoint('manual');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
  }, pairingCode);
  const workspace = await openPublicationWorkspace(page);
  await workspace.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  const panel = workspace.locator('.publication-style-export-panel');
  await expect(panel).toBeVisible();
  // Keep the explicit recovery assertions independent of optional PDF reuse.
  await panel.getByLabel('Reuse the last unchanged local PDF', { exact: true }).uncheck();
  return { panel, renders, remotePosts, downloads, api };
}

async function installDigestGate(page: Page, target: 'state' | 'service' | 'panel' | null, failService = false) {
  await page.evaluate(async ({ target, failService, panelPdf, otherPdf, html, failure }) => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { canonicalizeManuscriptState } = await import('/src/model/stateDigest.ts');
    const { extractManuscriptState } = await import('/src/model/versioning.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const source = useStudioStore.getState().manuscript;
    const canonicalProfile = JSON.stringify(resolvePublicationProfile(source), (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
    const encode = (value: string) => new TextEncoder().encode(value);
    const expected = {
      state: encode(canonicalizeManuscriptState(extractManuscriptState(source))),
      profile: encode(canonicalProfile), panel: Uint8Array.from(panelPdf),
      service: Uint8Array.from(otherPdf), serviceRenderer: encode(html),
    };
    const original = crypto.subtle.digest;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const gate: DigestGate = {
      reached: false, calls: { state: 0, profile: 0, panel: 0, service: 0, serviceRenderer: 0 },
      release,
      restore: () => { crypto.subtle.digest = original; release(); },
    };
    (window as AdmissionWindow).__lcc09AdmissionGate = gate;
    crypto.subtle.digest = function (algorithm, data) {
      // Start genuine WebCrypto immediately, preserving its byte snapshot.
      // Only result delivery/failure is controlled, never the hashing itself.
      const computation = original.call(this, algorithm, data);
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
      const kind = (['state', 'profile', 'panel', 'service', 'serviceRenderer'] as const).find(name =>
        bytes.length === expected[name].length && expected[name].every((value, index) => bytes[index] === value));
      if (!kind) return computation;
      gate.calls[kind]++;
      if (failService && kind === 'service' && gate.calls.service === 1) {
        return computation.then(() => { throw new Error(failure); });
      }
      if (kind === target && !gate.reached) {
        gate.reached = true;
        return computation.then(async result => { await pending; return result; });
      }
      return computation;
    };
  }, { target, failService, panelPdf: Array.from(fullPdf), otherPdf: Array.from(servicePdf), html: serviceHtml, failure: nativeFailure });
}

async function waitForDigest(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as AdmissionWindow).__lcc09AdmissionGate?.reached)).toBe(true);
}
async function releaseDigest(page: Page) {
  await page.evaluate(() => (window as AdmissionWindow).__lcc09AdmissionGate?.release());
}
async function restoreDigest(page: Page) {
  await page.evaluate(() => {
    (window as AdmissionWindow).__lcc09AdmissionGate?.restore();
    delete (window as AdmissionWindow).__lcc09AdmissionGate;
  });
}
async function digestCalls(page: Page) {
  return page.evaluate(() => (window as AdmissionWindow).__lcc09AdmissionGate!.calls);
}
async function budgetState(page: Page) {
  return page.evaluate(async () => {
    const { publicationProvenanceBudget: budget } = await import('/src/services/publicationProvenanceBudget.ts');
    return { active: budget.activeBuilds, bytes: budget.inputBytes, limits: budget.limits };
  });
}
async function expectDrained(page: Page) {
  await expect.poll(async () => {
    const { active, bytes } = await budgetState(page);
    return { active, bytes };
  }).toEqual({ active: 0, bytes: 0 });
}

async function prepareServiceSidecar(page: Page) {
  return page.evaluate(async ({ artifact, html }) => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const { preparePublicationArtifactWithBuildSidecar } = await import('/src/services/publicationBuildSidecar.ts');
    const source = useStudioStore.getState().manuscript;
    (window as AdmissionWindow).__lcc09ServiceSettled = false;
    try {
      const prepared = await preparePublicationArtifactWithBuildSidecar({
        manuscript: source, profile: resolvePublicationProfile(source),
        artifact: new Blob([Uint8Array.from(artifact)], { type: 'application/pdf' }),
        fileName: 'service.pdf', format: 'pdf-print', mediaType: 'application/pdf',
        renderer: 'test-local-service', rendererVersion: '1',
        rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' },
      }, () => {
        if (useStudioStore.getState().manuscript !== source) throw new Error('Service manuscript changed during verification.');
      });
      return { ok: true as const, prepared };
    } catch (error) { return { ok: false as const, error: error instanceof Error ? error.message : String(error) }; }
    finally { (window as AdmissionWindow).__lcc09ServiceSettled = true; }
  }, { artifact: Array.from(servicePdf), html: serviceHtml });
}

async function assertNoDelivery(panel: Locator, downloads: string[]) {
  await expect(panel.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
  expect(downloads).toEqual([]);
}

async function download(page: Page, button: Locator) {
  const pending = page.waitForEvent('download');
  await button.click();
  const item = await pending;
  const path = await item.path();
  if (!path) throw new Error('The prepared export did not create a downloadable file.');
  return { fileName: item.suggestedFilename(), bytes: await readFile(path) };
}

async function assertPreparedDownload(page: Page, panel: Locator, html: string, downloads: string[]) {
  const artifact = await download(page, panel.getByRole('button', { name: /^Download document/ }));
  const sidecar = await download(page, panel.getByRole('button', { name: 'Download verification JSON', exact: true }));
  const build = JSON.parse(sidecar.bytes.toString('utf8')) as OmiPublicationBuild;
  expect(artifact.bytes).toEqual(fullPdf);
  expect(build.output.fileName).toBe(artifact.fileName);
  expect(build.output.byteLength).toBe(fullPdf.byteLength);
  expect(build.output.digest.value).toBe(digest(fullPdf));
  expect(build.rendererInput?.digest.value).toBe(digest(html));
  expect(build.generator).toMatchObject({ renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' });
  expect(sidecar.fileName).toBe(artifact.fileName + '.omi-build.json');
  const current = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { canonicalizeManuscriptState } = await import('/src/model/stateDigest.ts');
    const { extractManuscriptState } = await import('/src/model/versioning.ts');
    const source = useStudioStore.getState().manuscript;
    return { id: source.id, revisionId: source.headRevisionId, canonical: canonicalizeManuscriptState(extractManuscriptState(source)) };
  });
  expect(build.manuscript).toMatchObject({ id: current.id, revisionId: current.revisionId });
  expect(build.manuscript.stateDigest.value).toBe(digest(current.canonical));
  expect(downloads).toEqual([artifact.fileName, sidecar.fileName]);
  await expectDrained(page);
}

test('LCC-09n: a service sidecar and the real export panel share admission, with explicit recovery after drain', async ({ page }) => {
  const { panel, renders, downloads, remotePosts, api } = await openLocalExportPanel(page);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await installDigestGate(page, 'service');
  const pending = prepareServiceSidecar(page);
  try {
    await waitForDigest(page);
    const held = await budgetState(page);
    expect(held.active).toBe(1);
    expect(held.limits.maxActiveBuilds).toBe(1);
    expect(held.bytes).toBeGreaterThan(servicePdf.byteLength);
    expect(await page.evaluate(() => (window as AdmissionWindow).__lcc09ServiceSettled)).toBe(false);
    const calls = await digestCalls(page);
    expect(calls).toEqual({ state: 2, profile: 1, panel: 0, service: 1, serviceRenderer: 1 });

    await createPdf.click();
    await expect(panel.locator('.publication-style-export-message')).toContainText(busyMessage);
    await expect(createPdf).toBeEnabled();
    await assertNoDelivery(panel, downloads);
    // A saturated slot is already visible before rendering. Do not start a
    // local render, queue a retry, or redirect work to the shared server.
    expect(renders).toHaveLength(0);
    expect(await digestCalls(page)).toEqual(calls);
    expect(await budgetState(page)).toEqual(held);
    expect(remotePosts).toEqual([]);
    await releaseDigest(page);
    const service = await pending;
    expect(service.ok).toBe(true);
    if (!service.ok) throw new Error(service.error);
    const serviceBuild = JSON.parse(service.prepared.sidecarText) as OmiPublicationBuild;
    expect(serviceBuild.output.digest.value).toBe(digest(servicePdf));
    expect(serviceBuild.rendererInput?.digest.value).toBe(digest(serviceHtml));
    await expectDrained(page);
    await assertNoDelivery(panel, downloads);
    expect(renders).toHaveLength(0);
  } finally { await restoreDigest(page); await pending; }

  await createPdf.click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(1);
  await assertPreparedDownload(page, panel, renders[0]!.html, downloads);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09n: a failed native job retains admission until its held sibling settles', async ({ page }) => {
  const { panel, renders, downloads, remotePosts, api } = await openLocalExportPanel(page);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await installDigestGate(page, 'state', true);
  const pending = prepareServiceSidecar(page);
  try {
    await waitForDigest(page);
    // The artifact job fails promptly while genuine head hashing still has a
    // deferred result. Releasing on Promise.all rejection would over-admit.
    expect(await pending).toEqual({ ok: false, error: nativeFailure });
    const held = await budgetState(page);
    expect(held.active).toBe(1);
    expect(held.bytes).toBeGreaterThan(servicePdf.byteLength);
    const calls = await digestCalls(page);
    expect(calls).toEqual({ state: 2, profile: 1, panel: 0, service: 1, serviceRenderer: 1 });
    await createPdf.click();
    await expect(panel.locator('.publication-style-export-message')).toContainText(busyMessage);
    await expect(createPdf).toBeEnabled();
    await assertNoDelivery(panel, downloads);
    expect(await digestCalls(page)).toEqual(calls);
    expect(await budgetState(page)).toEqual(held);
    expect(renders).toHaveLength(0);
    expect(remotePosts).toEqual([]);
    await releaseDigest(page);
    await expectDrained(page);
    await assertNoDelivery(panel, downloads);
    expect(renders).toHaveLength(0);
  } finally { await restoreDigest(page); await pending; }

  await createPdf.click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(1);
  await assertPreparedDownload(page, panel, renders[0]!.html, downloads);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09n: aggregate input-byte admission rejects the panel despite an open build slot and recovers after release', async ({ page }) => {
  const { panel, renders, downloads, remotePosts, api } = await openLocalExportPanel(page, 8);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await installDigestGate(page, null);
  try {
    const held = await page.evaluate(async () => {
      const { publicationProvenanceBudget: budget } = await import('/src/services/publicationProvenanceBudget.ts');
      const reservation = budget.acquire();
      // Numeric accounting only: leave a real slot open and one byte available
      // without allocating a large manuscript or native digest snapshot.
      reservation.reserve(budget.limits.maxInputBytes - 1);
      (window as AdmissionWindow).__lcc09AdmissionReservation = reservation;
      return { active: budget.activeBuilds, bytes: budget.inputBytes, limits: budget.limits };
    });
    expect(held.limits.maxActiveBuilds).toBe(2);
    expect(held.active).toBe(1);
    expect(held.bytes).toBe(held.limits.maxInputBytes - 1);
    await createPdf.click();
    await expect(panel.locator('.publication-style-export-message')).toContainText(busyMessage);
    await expect(createPdf).toBeEnabled();
    await assertNoDelivery(panel, downloads);
    expect(await digestCalls(page)).toEqual({ state: 0, profile: 0, panel: 0, service: 0, serviceRenderer: 0 });
    expect(await budgetState(page)).toEqual(held);
    expect(renders).toHaveLength(1);
    expect(remotePosts).toEqual([]);
  } finally {
    await page.evaluate(() => {
      (window as AdmissionWindow).__lcc09AdmissionReservation?.release();
      delete (window as AdmissionWindow).__lcc09AdmissionReservation;
    });
    await restoreDigest(page);
  }
  await expectDrained(page);
  await assertNoDelivery(panel, downloads);
  expect(renders).toHaveLength(1);
  await createPdf.click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(2);
  await assertPreparedDownload(page, panel, renders[1]!.html, downloads);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09n: stale held panel work keeps its reservation, rejects late delivery and releases for a fresh export', async ({ page }) => {
  const { panel, renders, downloads, remotePosts, api } = await openLocalExportPanel(page);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await installDigestGate(page, 'panel');
  try {
    await createPdf.click();
    await waitForDigest(page);
    const held = await budgetState(page);
    expect(held.active).toBe(1);
    const calls = await digestCalls(page);
    expect(calls).toEqual({ state: 2, profile: 1, panel: 1, service: 0, serviceRenderer: 0 });
    await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      useStudioStore.getState().setTitle('Changed while publication verification was admitted');
    });
    const contender = await prepareServiceSidecar(page);
    expect(contender.ok).toBe(false);
    if (contender.ok) throw new Error('An occupied publication slot admitted a competing service call.');
    expect(contender.error).toMatch(/another publication export is still being verified/i);
    expect(await digestCalls(page)).toEqual(calls);
    expect(await budgetState(page)).toEqual(held);
    await assertNoDelivery(panel, downloads);
    await releaseDigest(page);
    await expect(panel.locator('.publication-style-export-message')).toContainText('changed');
    await expect(createPdf).toBeEnabled();
    await expectDrained(page);
    await assertNoDelivery(panel, downloads);
    expect(renders).toHaveLength(1);
    expect(remotePosts).toEqual([]);
  } finally { await restoreDigest(page); }

  await createPdf.click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(2);
  await assertPreparedDownload(page, panel, renders[1]!.html, downloads);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09p: a multi-chunk Hungarian abstract keeps its exact state digest through real PDF and sidecar delivery', async ({ page }) => {
  const { panel, renders, downloads, remotePosts, api } = await openLocalExportPanel(page);
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setAbstract('Á'.repeat(8191) + '😀' + 'Ősz, „árvíztűrő” és 漢字.\n'.repeat(1000));
    useStudioStore.getState().checkpoint('manual');
  });
  await panel.getByRole('button', { name: 'Create PDF', exact: true }).click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(1);
  expect(renders[0]!.html).toContain('Ősz, „árvíztűrő”');
  await assertPreparedDownload(page, panel, renders[0]!.html, downloads);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09p: contention stops midway through metadata before a Blob read, then an explicit retry verifies both states', async ({ page }) => {
  const { renders, downloads, remotePosts, api } = await openLocalExportPanel(page, 8);
  const result = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const { publicationProvenanceBudget: budget, PublicationProvenanceBudgetError } =
      await import('/src/services/publicationProvenanceBudget.ts');
    const { createPublicationBuildManifest, createPublicationBuildManifestAsync } =
      await import('/src/services/publicationBuildManifest.ts');
    const manuscript = structuredClone(useStudioStore.getState().manuscript);
    const head = manuscript.revisionHistory.revisions.find((item) => item.id === manuscript.headRevisionId)!;
    const profile = structuredClone(resolvePublicationProfile(manuscript));
    profile.description = 'Magyar szöveg 😃'.repeat(16000);
    let tailReads = 0, fileReads = 0;
    Object.defineProperty(profile, 'zzTail', { enumerable: true, get() { tailReads++; return 'last'; } });
    const text = '%PDF-1.7\nLocal metadata test\n%%EOF';
    const artifact = new Blob([text]);
    const read = artifact.arrayBuffer.bind(artifact);
    artifact.arrayBuffer = () => { fileReads++; return read(); };
    const input = {
      manuscript, profile, artifact,
      output: { format: 'pdf-print' as const, mediaType: 'application/pdf', fileName: 'test.pdf' },
      generator: { applicationVersion: '1', renderer: 'test', rendererVersion: '1' },
    };
    const { canonicalizeManuscriptState } = await import('/src/model/stateDigest.ts');
    const allowance = artifact.size + 2 * new TextEncoder().encode(canonicalizeManuscriptState(head.snapshot.state)).length + 32768;
    const held = budget.acquire();
    held.reserve(budget.limits.maxInputBytes - allowance);
    let reason = '';
    try {
      await createPublicationBuildManifestAsync(input);
    } catch (error) {
      if (!(error instanceof PublicationProvenanceBudgetError)) throw error;
      reason = error.reason;
    } finally { held.release(); }
    const blocked = { reason, tailReads, fileReads, active: budget.activeBuilds, bytes: budget.inputBytes };
    const actual = await createPublicationBuildManifestAsync(input);
    const recovered = { fileReads, tailReads };
    const expected = createPublicationBuildManifest({ ...input, artifact: text });
    return { blocked, recovered, sameBuild: actual.id === expected.id };
  });
  expect(result.blocked).toEqual({ reason: 'busy', tailReads: 0, fileReads: 0, active: 0, bytes: 0 });
  expect(result.recovered).toEqual({ fileReads: 1, tailReads: 1 });
  expect(result.sameBuild).toBe(true);
  await expectDrained(page);
  expect(downloads).toEqual([]);
  expect(renders).toEqual([]);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});
