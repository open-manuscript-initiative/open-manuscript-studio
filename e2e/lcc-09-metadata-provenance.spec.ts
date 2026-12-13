import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { OmiPublicationBuild } from '../src/model/publicationBuild';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'a'.repeat(64);
// Transport specimen only, not PDF renderer/conformance evidence.
const fullPdf = Buffer.from('%PDF-1.7\nNative metadata provenance specimen\n%%EOF\n');
const reusedMessage = 'Previously rendered local PDF reused; no new rendering request was sent.';
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

interface MetadataGate {
  reached: boolean;
  calls: { state: number; profile: number; artifact: number };
  release(): void;
  restore(): void;
}
type GateWindow = typeof window & { __lcc09MetadataDigest?: MetadataGate };

async function openLocalExportPanel(page: Page) {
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
    useStudioStore.getState().setTitle('Metadata provenance specimen');
    useStudioStore.getState().checkpoint('manual');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
  }, pairingCode);
  const workspace = await openPublicationWorkspace(page);
  await workspace.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  const panel = workspace.locator('.publication-style-export-panel');
  await expect(panel).toBeVisible();
  await panel.getByLabel('Reuse the last unchanged local PDF', { exact: true }).check();
  return { panel, renders, remotePosts, downloads, api };
}

async function holdMetadataDigest(page: Page, target: 'state' | 'profile' = 'state', fail = false) {
  return page.evaluate(async ({ artifact, target, fail }) => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { canonicalizeManuscriptState } = await import('/src/model/stateDigest.ts');
    const { extractManuscriptState } = await import('/src/model/versioning.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const source = useStudioStore.getState().manuscript;
    // The fixture is already committed and has no embedded assets to convert.
    // Observe the state the UI export will use without touching store identity
    // or checkpoint scheduling, which could interfere with reuse assertions.
    const canonicalState = canonicalizeManuscriptState(extractManuscriptState(source));
    // The resolved fixture profile contains JSON objects/arrays. Sorting object
    // keys recursively gives an independent exact canonical-byte expectation.
    const canonicalProfile = JSON.stringify(resolvePublicationProfile(source), (_key, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
    const encoder = new TextEncoder();
    const expected = { state: encoder.encode(canonicalState), profile: encoder.encode(canonicalProfile), artifact: Uint8Array.from(artifact) };
    const original = crypto.subtle.digest;
    let settle!: (failure: boolean) => void;
    const pending = new Promise<boolean>(resolve => { settle = resolve; });
    const gate: MetadataGate = {
      reached: false, calls: { state: 0, profile: 0, artifact: 0 },
      release: () => settle(fail),
      restore: () => { crypto.subtle.digest = original; settle(false); },
    };
    (window as GateWindow).__lcc09MetadataDigest = gate;
    crypto.subtle.digest = function (algorithm, data) {
      // Start genuine WebCrypto first, so it snapshots and hashes the supplied
      // bytes. Only one result's delivery is deferred; hashing is not faked.
      const computation = original.call(this, algorithm, data);
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      const kind = (['state', 'profile', 'artifact'] as const).find(name =>
        bytes.length === expected[name].length && expected[name].every((value, index) => bytes[index] === value));
      if (kind) {
        gate.calls[kind]++;
        if (kind === target && !gate.reached) {
          gate.reached = true;
          return computation.then(async result => {
            if (await pending) throw new Error('Synthetic publication metadata digest failure');
            return result;
          });
        }
      }
      return computation;
    };
    return { canonicalState, canonicalProfile };
  }, { artifact: Array.from(fullPdf), target, fail });
}

async function waitForMetadata(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as GateWindow).__lcc09MetadataDigest?.reached)).toBe(true);
}
async function releaseMetadata(page: Page) {
  await page.evaluate(() => (window as GateWindow).__lcc09MetadataDigest?.release());
}
async function restoreMetadata(page: Page) {
  await page.evaluate(() => {
    (window as GateWindow).__lcc09MetadataDigest?.restore();
    delete (window as GateWindow).__lcc09MetadataDigest;
  });
}
async function assertSubmittedDigests(page: Page) {
  // Head and working state have the same canonical bytes in this committed
  // fixture. Both validations, profile and artifact hashing start before wait.
  expect(await page.evaluate(() => (window as GateWindow).__lcc09MetadataDigest?.calls))
    .toEqual({ state: 2, profile: 1, artifact: 1 });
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

test('LCC-09m: metadata digests yield to UI events and preserve complete synchronous manifest parity', async ({ page }) => {
  const { panel, renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
  const artifactButton = panel.getByRole('button', { name: /^Download document/ });
  const metadata = await holdMetadataDigest(page);
  try {
    await panel.getByRole('button', { name: 'Create PDF', exact: true }).click();
    await waitForMetadata(page);
    await assertSubmittedDigests(page);
    await expect(artifactButton).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
    expect(downloads).toEqual([]);

    // Exercise actual application handlers and React updates during the wait.
    // No elapsed-time threshold or device-performance claim is involved.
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
    expect(downloads).toEqual([]);
    await releaseMetadata(page);
    await expect(artifactButton).toBeVisible();
  } finally { await restoreMetadata(page); }

  const result = await readPreparedExport(page, panel);
  expect(renders).toHaveLength(1);
  expect(result.artifact.bytes).toEqual(fullPdf);
  expect(result.build.manuscript.stateDigest.value).toBe(digest(metadata.canonicalState));
  expect(result.build.profile.digest.value).toBe(digest(metadata.canonicalProfile));
  expect(result.build.output.digest.value).toBe(digest(fullPdf));
  expect(result.build.rendererInput?.digest.value).toBe(digest(renders[0]!.html));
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
      manuscript, profile: resolvePublicationProfile(manuscript), artifact: Uint8Array.from(artifact),
      rendererInput: { value: html, mediaType: 'text/html;charset=utf-8' },
      output: { format: 'pdf-print', mediaType: 'application/pdf', fileName },
      generator: {
        applicationVersion: BUILD_INFO.version,
        applicationBuild: optional(BUILD_INFO.build, '0'), applicationCommit: optional(BUILD_INFO.commit, '-'),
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
  expect(downloads).toEqual([result.artifact.fileName, result.sidecar.fileName]);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

for (const change of ['manuscript', 'account', 'processor'] as const) {
  test(`LCC-09m: ${change} changes during metadata hashing suppress stale downloads and permit a fresh export`, async ({ page }) => {
    const { panel, renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
    const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
    const artifactButton = panel.getByRole('button', { name: /^Download document/ });
    await createPdf.click();
    await expect(artifactButton).toBeVisible();
    expect(renders).toHaveLength(1);

    await holdMetadataDigest(page);
    try {
      await createPdf.click();
      await waitForMetadata(page);
      await assertSubmittedDigests(page);
      await expect(artifactButton).toHaveCount(0);
      await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
      expect(renders).toHaveLength(1);
      expect(downloads).toEqual([]);
      await page.evaluate(async ({ change, code }) => {
        if (change === 'manuscript') {
          const { useStudioStore } = await import('/src/app/useStudioStore.ts');
          useStudioStore.getState().setTitle('Changed during native metadata digest');
        } else if (change === 'account') {
          const { useAuthStore } = await import('/src/store/authStore.ts');
          const session = useAuthStore.getState().session!;
          useAuthStore.setState({ session: { ...session, createdAt: new Date(Date.parse(session.createdAt) + 1_000).toISOString() } });
        } else {
          const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
          await connectWorkstation(code, AbortSignal.timeout(10_000));
        }
      }, { change, code: pairingCode });
      await releaseMetadata(page);
      await expect(panel.locator('.publication-style-export-message')).toContainText('changed');
      await expect(createPdf).toBeEnabled();
      await expect(artifactButton).toHaveCount(0);
      await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
      await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
      expect(renders).toHaveLength(1);
      expect(downloads).toEqual([]);
    } finally { await restoreMetadata(page); }

    await createPdf.click();
    await expect(artifactButton).toBeVisible();
    await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
    expect(renders).toHaveLength(2);
    const recovered = await readPreparedExport(page, panel);
    expect(recovered.artifact.bytes).toEqual(fullPdf);
    expect(recovered.build.output.digest.value).toBe(digest(fullPdf));
    expect(downloads).toEqual([recovered.artifact.fileName, recovered.sidecar.fileName]);
    expect(remotePosts).toEqual([]);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('LCC-09m: a native profile digest failure permits no partial delivery or fallback and a later attempt recovers', async ({ page }) => {
  const { panel, renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  const artifactButton = panel.getByRole('button', { name: /^Download document/ });
  await holdMetadataDigest(page, 'profile', true);
  try {
    await createPdf.click();
    await waitForMetadata(page);
    await assertSubmittedDigests(page);
    await expect(artifactButton).toHaveCount(0);
    expect(downloads).toEqual([]);
    await releaseMetadata(page);
    await expect(panel.locator('.publication-style-export-message')).toContainText('Synthetic publication metadata digest failure');
    await expect(createPdf).toBeEnabled();
    await expect(artifactButton).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
    await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
    expect(renders).toHaveLength(1);
    expect(downloads).toEqual([]);
    expect(remotePosts).toEqual([]);
  } finally { await restoreMetadata(page); }

  await createPdf.click();
  await expect(artifactButton).toBeVisible();
  const recovered = await readPreparedExport(page, panel);
  expect(recovered.artifact.bytes).toEqual(fullPdf);
  expect(recovered.build.output.digest.value).toBe(digest(fullPdf));
  expect(downloads).toEqual([recovered.artifact.fileName, recovered.sidecar.fileName]);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

async function setVerificationMemory(page: Page, deviceMemory: number) {
  await page.addInitScript(memory => {
    Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: memory });
  }, deviceMemory);
}

async function prepareCompetingExport(page: Page) {
  return page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const { preparePublicationArtifactWithBuildSidecar } = await import('/src/services/publicationBuildSidecar.ts');
    const manuscript = useStudioStore.getState().manuscript;
    const artifact = new Blob(['<p>Independent HTML export</p>']);
    let reads = 0;
    const read = artifact.arrayBuffer.bind(artifact);
    artifact.arrayBuffer = () => { reads++; return read(); };
    try {
      const prepared = await preparePublicationArtifactWithBuildSidecar({
        manuscript, profile: resolvePublicationProfile(manuscript), artifact, format: 'html', fileName: 'other.html',
        mediaType: 'text/html', renderer: 'test-html', rendererVersion: '1',
      });
      return { reads, digest: JSON.parse(prepared.sidecarText).output.digest.value };
    } catch (error) {
      return { reads, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

const busyMessage = 'Another export is being verified in this tab. Try again when it finishes.';

test('LCC-09o: after transport drains a pending PDF hash still blocks a second Blob read on a small device', async ({ page }) => {
  await setVerificationMemory(page, 2);
  const { panel, renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
  await holdMetadataDigest(page);
  try {
    await panel.getByRole('button', { name: 'Create PDF', exact: true }).click();
    await waitForMetadata(page);
    expect(await page.evaluate(async () => {
      const { localWorkstationQueue } = await import('/src/services/localWorkstationQueue.ts');
      return localWorkstationQueue.getSnapshot().active;
    })).toBeNull();
    expect(await prepareCompetingExport(page)).toEqual({ reads: 0, error: expect.stringMatching(/another publication export is still being verified/i) });
    await assertSubmittedDigests(page);
    expect(downloads).toEqual([]);
    await releaseMetadata(page);
    await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  } finally { await restoreMetadata(page); }
  expect(await prepareCompetingExport(page)).toEqual({ reads: 1, digest: digest('<p>Independent HTML export</p>') });
  expect(renders).toHaveLength(1);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09o: contention is visible before PDF rendering, preview stays available and explicit retry recovers', async ({ page }) => {
  await setVerificationMemory(page, 2);
  const { panel, renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
  const create = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await holdMetadataDigest(page, 'profile');
  const pending = prepareCompetingExport(page);
  try {
    await waitForMetadata(page);
    await create.click();
    await expect(panel.locator('.publication-style-export-message')).toHaveText(busyMessage);
    await expect(panel.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
    await panel.getByRole('button', { name: 'print', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'print', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('iframe')).toBeVisible();
    await dialog.locator('header button').click();
    await expect(dialog).toHaveCount(0);
    expect(renders).toEqual([]);
    expect(downloads).toEqual([]);
  } finally { await restoreMetadata(page); }
  expect(await pending).toEqual({ reads: 1, digest: digest('<p>Independent HTML export</p>') });
  expect(renders).toEqual([]);
  await create.click();
  const result = await readPreparedExport(page, panel);
  expect(result.build.output.digest.value).toBe(digest(fullPdf));
  expect(renders).toHaveLength(1);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09o: a second small export fits alongside a pending digest on the higher tier', async ({ page }) => {
  await setVerificationMemory(page, 8);
  const { panel, renders, remotePosts, api } = await openLocalExportPanel(page);
  await holdMetadataDigest(page);
  try {
    await panel.getByRole('button', { name: 'Create PDF', exact: true }).click();
    await waitForMetadata(page);
    expect(await prepareCompetingExport(page)).toEqual({ reads: 1, digest: digest('<p>Independent HTML export</p>') });
    await expect(panel.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
    await releaseMetadata(page);
    await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  } finally { await restoreMetadata(page); }
  expect(renders).toHaveLength(1);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09o: an oversized verification fails without downloads and a fresh check can reuse the local render', async ({ page }) => {
  const { panel, renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
  // Shrink the real byte ceiling for this page only. No large allocation or
  // fabricated digest is needed to reproduce a single-export overflow.
  await page.evaluate(async () => {
    const { publicationProvenanceBudget, PublicationProvenanceBudget } = await import('/src/services/publicationProvenanceBudget.ts');
    const small = new PublicationProvenanceBudget({ maxActiveBuilds: 1, maxInputBytes: 32 });
    publicationProvenanceBudget.acquire = small.acquire.bind(small);
  });
  const create = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await create.click();
  await expect(panel.locator('.publication-style-export-message')).toHaveText(
    'This export exceeds the local verification limit. Reduce the file size and try again.',
  );
  expect(downloads).toEqual([]);
  await expect(panel.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
  await page.evaluate(async () => {
    const { publicationProvenanceBudget } = await import('/src/services/publicationProvenanceBudget.ts');
    Reflect.deleteProperty(publicationProvenanceBudget, 'acquire');
  });
  await create.click();
  await expect(panel.getByText(reusedMessage, { exact: true })).toBeVisible();
  expect((await readPreparedExport(page, panel)).build.output.digest.value).toBe(digest(fullPdf));
  expect(renders).toHaveLength(1);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09o: a Blob from another same-origin window retains its exact content and size', async ({ page }) => {
  const { renders, remotePosts, downloads, api } = await openLocalExportPanel(page);
  const result = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resolvePublicationProfile } = await import('/src/model/publicationProfile.ts');
    const { preparePublicationArtifactWithBuildSidecar } = await import('/src/services/publicationBuildSidecar.ts');
    const manuscript = useStudioStore.getState().manuscript;
    const frame = document.createElement('iframe');
    document.body.append(frame);
    try {
      const other = frame.contentWindow as Window & typeof globalThis;
      const artifact = new other.Blob(['<p>árvíz 😀</p>']);
      const prepared = await preparePublicationArtifactWithBuildSidecar({
        manuscript, profile: resolvePublicationProfile(manuscript), artifact, format: 'html', fileName: 'frame.html',
        mediaType: 'text/html', renderer: 'test-html', rendererVersion: '1',
      });
      return { sameRealm: artifact instanceof Blob, output: JSON.parse(prepared.sidecarText).output };
    } finally { frame.remove(); }
  });
  const expected = Buffer.from('<p>árvíz 😀</p>');
  expect(result.sameRealm).toBe(false);
  expect(result.output.byteLength).toBe(expected.length);
  expect(result.output.digest.value).toBe(digest(expected));
  expect(renders).toEqual([]);
  expect(remotePosts).toEqual([]);
  expect(downloads).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-09o: Hungarian verification errors distinguish waiting from downsizing and preserve unrelated failures', async ({ page }) => {
  await openLocalExportPanel(page);
  const messages = await page.evaluate(async () => {
    const { loadTranslationDictionary } = await import('/src/i18n/config.ts');
    const { publicationErrorMessage } = await import('/src/i18n/publicationVerification.ts');
    const { PublicationProvenanceBudgetError } = await import('/src/services/publicationProvenanceBudget.ts');
    await loadTranslationDictionary('hu');
    return [new PublicationProvenanceBudgetError('busy'), new PublicationProvenanceBudgetError('size'),
      new Error('Processor disconnected')].map(error => publicationErrorMessage('hu', error, 'fallback'));
  });
  expect(messages).toEqual([
    'Ezen a lapon egy másik export ellenőrzése folyik. Ha befejeződött, próbáld újra.',
    'Az export mérete meghaladja a helyi ellenőrzés keretét. Csökkentsd a fájl méretét, majd próbáld újra.',
    'Processor disconnected',
  ]);
});
