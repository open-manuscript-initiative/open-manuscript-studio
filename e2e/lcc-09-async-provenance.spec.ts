import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { OmiPublicationBuild } from '../src/model/publicationBuild';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'a'.repeat(64);
// Transport specimen, not renderer or PDF conformance evidence.
const fullPdf = Buffer.from('%PDF-1.7\nNative digest provenance specimen\n%%EOF\n');
const reusedMessage = 'Previously rendered local PDF reused; no new rendering request was sent.';

interface DigestGate {
  reached: boolean;
  outputCalls: number;
  release(): void;
  restore(): void;
}
type GateWindow = typeof window & { __lcc09DigestGate?: DigestGate };

async function openLocalExportPanel(page: Page) {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const remotePosts: string[] = [];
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
    useStudioStore.getState().setTitle('Async provenance specimen');
    useStudioStore.getState().checkpoint('manual');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
  }, pairingCode);
  const workspace = await openPublicationWorkspace(page);
  await workspace.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  const panel = workspace.locator('.publication-style-export-panel');
  await expect(panel).toBeVisible();
  await panel.getByLabel('Reuse the last unchanged local PDF', { exact: true }).check();
  return { panel, renders, remotePosts, api };
}

async function holdArtifactDigest(page: Page, fail = false) {
  await page.evaluate(({ expected, fail }) => {
    const original = crypto.subtle.digest;
    let settle!: (failure: boolean) => void;
    const pending = new Promise<boolean>(resolve => { settle = resolve; });
    const gate: DigestGate = {
      reached: false,
      outputCalls: 0,
      release: () => settle(fail),
      restore: () => { crypto.subtle.digest = original; settle(false); },
    };
    (window as GateWindow).__lcc09DigestGate = gate;
    crypto.subtle.digest = function (algorithm, data) {
      // Start the real WebCrypto operation first: it snapshots the exact input
      // bytes now. Only its Promise delivery is delayed, never native hashing.
      const computation = original.call(this, algorithm, data);
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      // Unrelated asset/identity digests must not trigger the provenance gate.
      if (bytes.length === expected.length && expected.every((value, index) => bytes[index] === value)) {
        gate.outputCalls++;
        if (!gate.reached) {
          gate.reached = true;
          return computation.then(async result => {
            if (await pending) throw new Error('Synthetic provenance digest failure');
            return result;
          });
        }
      }
      return computation;
    };
  }, { expected: Array.from(fullPdf), fail });
}

async function waitForDigest(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as GateWindow).__lcc09DigestGate?.reached)).toBe(true);
}

async function releaseDigest(page: Page) {
  await page.evaluate(() => (window as GateWindow).__lcc09DigestGate?.release());
}

async function restoreDigest(page: Page) {
  await page.evaluate(() => {
    (window as GateWindow).__lcc09DigestGate?.restore();
    delete (window as GateWindow).__lcc09DigestGate;
  });
}

async function download(page: Page, button: Locator) {
  const pending = page.waitForEvent('download');
  await button.click();
  const item = await pending;
  const path = await item.path();
  if (!path) throw new Error('The prepared export did not create a downloadable file.');
  return { fileName: item.suggestedFilename(), bytes: await readFile(path) };
}

async function readPreparedExport(page: Page, panel: Locator) {
  const artifact = await download(page, panel.getByRole('button', { name: /^Download document/ }));
  const sidecar = await download(page, panel.getByRole('button', { name: 'Download verification JSON', exact: true }));
  const build = JSON.parse(sidecar.bytes.toString('utf8')) as OmiPublicationBuild;
  return { artifact, sidecar, build };
}

test('LCC-09k: browser UI progresses during a native digest and delivers the same manifest as the synchronous builder', async ({ page }) => {
  const { panel, renders, remotePosts, api } = await openLocalExportPanel(page);
  const artifactButton = panel.getByRole('button', { name: /^Download document/ });
  await holdArtifactDigest(page);
  try {
    await panel.getByRole('button', { name: 'Create PDF', exact: true }).click();
    await waitForDigest(page);
    await expect(artifactButton).toHaveCount(0);

    // Exercise real application event handlers and React updates while native
    // provenance is pending. This is a responsiveness contract, not a timing
    // benchmark or a claim that the remaining metadata work is asynchronous.
    await panel.locator('summary').filter({ hasText: 'Local processing queue' }).click();
    const allowQueue = panel.getByLabel('Allow local waiting queue', { exact: true });
    await allowQueue.check();
    await expect(allowQueue).toBeChecked();
    await panel.getByRole('button', { name: 'Pause new jobs', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Resume queue', exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Resume queue', exact: true }).click();
    await allowQueue.uncheck();
    await expect(allowQueue).not.toBeChecked();
    await expect(artifactButton).toHaveCount(0);
    expect(await page.evaluate(() => (window as GateWindow).__lcc09DigestGate?.outputCalls)).toBe(1);
    await releaseDigest(page);
    await expect(artifactButton).toBeVisible();
  } finally { await restoreDigest(page); }

  const result = await readPreparedExport(page, panel);
  expect(renders).toHaveLength(1);
  expect(result.artifact.bytes).toEqual(fullPdf);
  expect(result.build.output.digest.value).toBe(createHash('sha256').update(fullPdf).digest('hex'));
  expect(result.build.rendererInput?.digest.value).toBe(createHash('sha256').update(renders[0]!.html).digest('hex'));
  expect(result.build.generator).toMatchObject({ renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' });
  const expected = await page.evaluate(async ({ artifact, html, createdAt }) => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const { createPublicationBuildManifest, serializePublicationBuildManifest } = await import('/src/services/publicationBuildManifest.ts');
    const { pdfFileName } = await import('/src/services/exportPdf.ts');
    const { BUILD_INFO } = await import('/src/version.ts');
    const optional = (value: string, placeholder: string) => value.trim() && value.trim() !== placeholder ? value.trim() : undefined;
    const manuscript = useStudioStore.getState().manuscript;
    const fileName = pdfFileName(manuscript, 'print');
    const build = createPublicationBuildManifest({
      manuscript,
      profile: resolvePublicationProfile(manuscript),
      artifact: Uint8Array.from(artifact),
      rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' },
      output: { format: 'pdf-print', mediaType: 'application/pdf', fileName },
      generator: {
        applicationVersion: BUILD_INFO.version,
        applicationBuild: optional(BUILD_INFO.build, '0'),
        applicationCommit: optional(BUILD_INFO.commit, '-'),
        renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
      },
      createdAt,
    });
    return { fileName, build, serialized: serializePublicationBuildManifest(build) };
  }, { artifact: Array.from(fullPdf), html: renders[0]!.html, createdAt: result.build.createdAt });
  expect(result.artifact.fileName).toBe(expected.fileName);
  expect(result.sidecar.fileName).toBe(expected.fileName + '.omi-build.json');
  expect(result.build).toEqual(expected.build);
  expect(result.sidecar.bytes.toString('utf8')).toBe(expected.serialized);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

for (const change of ['edit', 'document-return', 'account'] as const) {
  test(`LCC-09k: ${change} during a native digest prevents stale delivery and permits another export`, async ({ page }) => {
    const { panel, renders, remotePosts, api } = await openLocalExportPanel(page);
    const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
    const artifactButton = panel.getByRole('button', { name: /^Download document/ });
    await createPdf.click();
    await expect(artifactButton).toBeVisible();
    expect(renders).toHaveLength(1);

    // Reused PDF bytes still need a new, current sidecar; asynchronous digest
    // completion must not revive an export invalidated in the meantime.
    await holdArtifactDigest(page);
    try {
      await createPdf.click();
      await waitForDigest(page);
      await expect(artifactButton).toHaveCount(0);
      await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
      expect(renders).toHaveLength(1);
      await page.evaluate(async change => {
        if (change === 'account') {
          const { useAuthStore } = await import('/src/store/authStore.ts');
          const session = useAuthStore.getState().session!;
          useAuthStore.setState({ session: { ...session, createdAt: new Date(Date.parse(session.createdAt) + 1_000).toISOString() } });
        } else {
          const { useStudioStore } = await import('/src/app/useStudioStore.ts');
          if (change === 'edit') useStudioStore.getState().setTitle('Edited during native PDF digest');
          else {
            const original = useStudioStore.getState().manuscript;
            useStudioStore.setState({ manuscript: { ...original, id: original.id + '-other-document' } });
            useStudioStore.setState({ manuscript: original });
          }
        }
      }, change);
      await releaseDigest(page);
      await expect(panel.locator('.publication-style-export-message')).toContainText('changed');
      await expect(createPdf).toBeEnabled();
      await expect(artifactButton).toHaveCount(0);
      await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
      await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
      expect(renders).toHaveLength(1);
    } finally { await restoreDigest(page); }

    await createPdf.click();
    await expect(artifactButton).toBeVisible();
    await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
    expect(renders).toHaveLength(2);
    const recovered = await readPreparedExport(page, panel);
    expect(recovered.artifact.bytes).toEqual(fullPdf);
    expect(recovered.build.output.digest.value).toBe(createHash('sha256').update(fullPdf).digest('hex'));
    expect(remotePosts).toEqual([]);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('LCC-09k: a rejected native digest offers no download or remote fallback and a later attempt can recover', async ({ page }) => {
  const { panel, renders, remotePosts, api } = await openLocalExportPanel(page);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  const artifactButton = panel.getByRole('button', { name: /^Download document/ });
  await holdArtifactDigest(page, true);
  try {
    await createPdf.click();
    await waitForDigest(page);
    await releaseDigest(page);
    await expect(panel.locator('.publication-style-export-message')).toContainText('Synthetic provenance digest failure');
    await expect(createPdf).toBeEnabled();
    await expect(artifactButton).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
    await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
    expect(renders).toHaveLength(1);
    expect(remotePosts).toEqual([]);
  } finally { await restoreDigest(page); }

  await createPdf.click();
  await expect(artifactButton).toBeVisible();
  const recovered = await readPreparedExport(page, panel);
  expect(recovered.artifact.bytes).toEqual(fullPdf);
  expect(recovered.build.output.digest.value).toBe(createHash('sha256').update(fullPdf).digest('hex'));
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});
