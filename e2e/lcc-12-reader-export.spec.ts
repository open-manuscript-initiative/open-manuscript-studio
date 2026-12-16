import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { devices, expect, test, type Locator, type Page } from '@playwright/test';

import type { OmiPublicationBuild } from '../src/model/publicationBuild';
import { installMockAndroidRuntime } from './support/mockAndroidRuntime';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace, switchEditorWorkspace } from './support/publicationWorkspace';

test.use({ userAgent: devices['Pixel 7'].userAgent, hasTouch: true,
  viewport: { width: 851, height: 900 } });

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'b'.repeat(64);
// Transport-only fixture. The separate PostgreSQL/browser gate verifies real
// renderer output and content with qpdf/Poppler.
const pdf = Buffer.from('%PDF-1.7\nCaptured reader revision\n%%EOF\n');
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

interface ReaderGate { reached: boolean; release(): void; restore(): void }

async function openReader(page: Page, verified = false) {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const remotePosts: string[] = [], renders: Array<{ html: string; fileName: string }> = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() === 'POST') remotePosts.push(route.request().url());
    return route.abort();
  });
  const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type,x-omi-compute-profile,x-omi-compute-job,x-omi-compute-input',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS', 'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Expose-Headers': 'X-OMI-PDF-Renderer,X-OMI-PDF-Renderer-Version,X-OMI-Compute-Profile,X-OMI-Compute-Job,X-OMI-Compute-Input,X-OMI-Compute-Output,Content-Length' };
  await page.route(endpoint + '/**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe('Bearer ' + pairingCode);
    expect(request.headers().cookie).toBeUndefined();
    if (new URL(request.url()).pathname === '/capability') {
      return route.fulfill({ headers: { ...headers, ...(verified ? { 'X-OMI-Compute-Profile': 'render-pdf/1' } : {}) }, body: 'omi-workstation-pdf/1' });
    }
    expect(new URL(request.url()).pathname).toBe('/render/pdf');
    renders.push(request.postDataJSON());
    const binding: Record<string, string> = {};
    if (verified) {
      const sent = request.headers();
      expect(sent['x-omi-compute-profile']).toBe('render-pdf/1');
      expect(sent['x-omi-compute-job']).toMatch(/^[a-f0-9]{32}$/);
      expect(sent['x-omi-compute-input']).toBe(hash(request.postDataBuffer()!));
      Object.assign(binding, { 'X-OMI-Compute-Profile': 'render-pdf/1',
        'X-OMI-Compute-Job': sent['x-omi-compute-job'], 'X-OMI-Compute-Input': sent['x-omi-compute-input'],
        'X-OMI-Compute-Output': hash(pdf), 'Content-Length': String(pdf.length) });
    }
    return route.fulfill({ contentType: 'application/pdf', body: pdf,
      headers: { ...headers, ...binding, 'X-OMI-PDF-Renderer': 'vivliostyle-cli', 'X-OMI-PDF-Renderer-Version': '11.0.4' } });
  });
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async code => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
    useStudioStore.getState().setTitle('Reader export source');
    const working = useStudioStore.getState();
    // Seed a valid pending working state without a scheduled idle checkpoint.
    // Opening/refreshing must preserve it; only Save print PDF may commit it.
    working.checkpoint('manual');
    useStudioStore.setState({ manuscript: working.manuscript, pendingChangeSet: working.pendingChangeSet });
    await connectWorkstation(code, AbortSignal.timeout(10_000));
  }, pairingCode);
  const before = await snapshot(page);
  const workspace = await openPublicationWorkspace(page);
  const reader = workspace.locator('.mobile-publication-presentation');
  await expect(reader).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Save print PDF', exact: true })).toBeEnabled();
  return { reader, renders, remotePosts, before, api };
}

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { canonicalizeManuscriptState } = await import('/src/model/stateDigest.ts');
    const state = useStudioStore.getState();
    const manuscript = state.manuscript;
    const head = manuscript.revisionHistory.revisions.find(revision => revision.id === manuscript.headRevisionId)!;
    return { manuscriptId: manuscript.id, revisionId: manuscript.headRevisionId,
      revisions: manuscript.revisionHistory.revisions.length, pending: Boolean(state.pendingChangeSet),
      canonical: canonicalizeManuscriptState(head.snapshot.state) };
  });
}

async function download(page: Page, button: Locator) {
  const pending = page.waitForEvent('download');
  await button.click();
  const item = await pending, path = await item.path();
  if (!path) throw new Error('Reader did not expose a downloadable file.');
  return { name: item.suggestedFilename(), bytes: await readFile(path) };
}

async function holdSidecar(page: Page) {
  await page.evaluate(byteLength => {
    const original = Blob.prototype.arrayBuffer;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const gate: ReaderGate = { reached: false, release,
      restore: () => { Blob.prototype.arrayBuffer = original; release(); } };
    (window as typeof window & { __lccReaderGate?: ReaderGate }).__lccReaderGate = gate;
    Blob.prototype.arrayBuffer = async function () {
      if (this.type === 'application/pdf' && this.size === byteLength && !gate.reached) {
        gate.reached = true;
        await pending;
      }
      return original.call(this);
    };
  }, pdf.length);
}

async function releaseSidecar(page: Page) {
  await page.evaluate(() => {
    const state = window as typeof window & { __lccReaderGate?: ReaderGate };
    state.__lccReaderGate?.restore(); delete state.__lccReaderGate;
  });
}

test('reader preview stays read-only; explicit PDF export checkpoints and delivers exact provenance through two clicks', async ({ page }) => {
  const { reader, renders, remotePosts, before, api } = await openReader(page, true);
  expect(before.pending).toBe(true);
  expect(await snapshot(page)).toEqual(before);
  await reader.getByRole('button', { name: 'Refresh preview', exact: true }).click();
  await expect(reader.getByRole('button', { name: 'Save print PDF', exact: true })).toBeEnabled();
  expect(await snapshot(page)).toEqual(before);
  const downloads: string[] = [];
  page.on('download', item => downloads.push(item.suggestedFilename()));
  await holdSidecar(page);
  await reader.getByRole('button', { name: 'Save print PDF', exact: true }).click();
  try {
    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & { __lccReaderGate?: ReaderGate }).__lccReaderGate?.reached)).toBe(true);
    // Checkpoint-driven preview refresh cannot clear the independent PDF busy state.
    await expect(reader.getByRole('button', { name: 'Save print PDF', exact: true })).toBeDisabled();
    await expect(reader.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
    expect(downloads).toEqual([]);
  } finally { await releaseSidecar(page); }
  const artifactButton = reader.getByRole('button', { name: /^Download document/ });
  await expect(artifactButton).toBeVisible();
  expect(downloads).toEqual([]);
  const artifact = await download(page, artifactButton);
  const sidecar = await download(page, reader.getByRole('button', { name: 'Download verification JSON', exact: true }));
  const build = JSON.parse(sidecar.bytes.toString('utf8')) as OmiPublicationBuild;
  const committed = await snapshot(page);
  expect(committed.pending).toBe(false);
  expect(committed.revisions).toBe(before.revisions + 1);
  expect(committed.revisionId).not.toBe(before.revisionId);
  expect(artifact.bytes).toEqual(pdf);
  expect(build.manuscript).toMatchObject({ id: committed.manuscriptId, revisionId: committed.revisionId,
    stateDigest: { value: hash(committed.canonical) } });
  expect(build.output).toMatchObject({ fileName: artifact.name, format: 'pdf-print', mediaType: 'application/pdf',
    byteLength: pdf.length, digest: { value: hash(pdf) } });
  expect(build.rendererInput).toMatchObject({ byteLength: Buffer.byteLength(renders[0]!.html),
    digest: { value: hash(renders[0]!.html) } });
  expect(build.generator).toMatchObject({ renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' });
  expect(sidecar.name).toBe(artifact.name + '.omi-build.json');
  expect(renders).toHaveLength(1);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

for (const change of ['source-return', 'account-return', 'processor-return', 'server-return'] as const) {
  test(`reader rejects ${change} while provenance is pending and an explicit retry recovers`, async ({ page }) => {
    const { reader, renders, remotePosts } = await openReader(page);
    const save = reader.getByRole('button', { name: 'Save print PDF', exact: true });
    await holdSidecar(page);
    await save.click();
    try {
      await expect.poll(() => page.evaluate(() =>
        (window as typeof window & { __lccReaderGate?: ReaderGate }).__lccReaderGate?.reached)).toBe(true);
      await page.evaluate(async ({ change, code }) => {
        if (change === 'source-return') {
          const { useStudioStore } = await import('/src/app/useStudioStore.ts');
          const manuscript = useStudioStore.getState().manuscript;
          useStudioStore.setState({ manuscript: { ...manuscript, title: 'Intervening source' } });
          useStudioStore.setState({ manuscript });
        } else if (change === 'account-return') {
          const { useAuthStore } = await import('/src/store/authStore.ts');
          const session = useAuthStore.getState().session!;
          useAuthStore.setState({ session: { ...session, createdAt: new Date(Date.parse(session.createdAt) + 1000).toISOString() } });
          useAuthStore.setState({ session });
        } else if (change === 'processor-return') {
          const { connectWorkstation, selectServerProcessor } = await import('/src/services/publicationProcessor.ts');
          selectServerProcessor();
          await connectWorkstation(code, AbortSignal.timeout(10_000));
        } else {
          const { saveNativeStudioServerOrigin, getStudioApiBaseUrl } = await import('/src/services/studioServer.ts');
          const { clearNativeServerOverride } = await import('/src/platform/nativeServerSelection.ts');
          const runtime = window as typeof window & { isTauri?: boolean };
          const native = runtime.isTauri;
          const origin = getStudioApiBaseUrl();
          runtime.isTauri = true;
          try {
            saveNativeStudioServerOrigin('http://127.0.0.1:5318');
            clearNativeServerOverride();
          } finally { runtime.isTauri = native; }
          if (getStudioApiBaseUrl() !== origin) throw new Error('Server fixture did not restore its origin.');
        }
      }, { change, code: pairingCode });
    } finally { await releaseSidecar(page); }
    await expect(reader.getByRole('alert')).toContainText('changed');
    await expect(reader.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
    await expect(reader.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
    await expect(save).toBeEnabled();
    await save.click();
    await expect(reader.getByRole('button', { name: /^Download document/ })).toBeVisible();
    expect(renders).toHaveLength(2);
    expect(remotePosts).toEqual([]);
  });
}

test('ready reader files are revoked by source and processor changes but ordinary account activity is allowed', async ({ page }) => {
  const { reader } = await openReader(page);
  const save = reader.getByRole('button', { name: 'Save print PDF', exact: true });
  const artifact = reader.getByRole('button', { name: /^Download document/ });
  await save.click(); await expect(artifact).toBeVisible();
  await page.evaluate(async () => {
    const { useAuthStore } = await import('/src/store/authStore.ts');
    const session = useAuthStore.getState().session!;
    useAuthStore.setState({ session: { ...session, lastActivityAt: new Date().toISOString() } });
  });
  await expect(artifact).toBeVisible();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle('A newer source');
  });
  await expect(artifact).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
  await reader.getByRole('button', { name: 'Refresh preview', exact: true }).click();
  await expect(save).toBeEnabled(); await save.click(); await expect(artifact).toBeVisible();
  await page.evaluate(async code => {
    const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
  }, pairingCode);
  await expect(artifact).toHaveCount(0);
  await expect(reader.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
});

test('reader verification admission fails before rendering or checkpointing and recovers after drain', async ({ page }) => {
  const { reader, renders, before } = await openReader(page);
  const reservation = await page.evaluateHandle(async () => {
    const { publicationProvenanceBudget } = await import('/src/services/publicationProvenanceBudget.ts');
    const held = Array.from({ length: publicationProvenanceBudget.limits.maxActiveBuilds }, () => publicationProvenanceBudget.acquire());
    return () => held.forEach(item => item.release());
  });
  try {
    await reader.getByRole('button', { name: 'Save print PDF', exact: true }).click();
    await expect(reader.getByRole('alert')).toHaveText('Another export is being verified in this tab. Try again when it finishes.');
    expect(renders).toEqual([]);
    expect(await snapshot(page)).toEqual(before);
  } finally { await reservation.evaluate(release => release()); await reservation.dispose(); }
  await reader.getByRole('button', { name: 'Save print PDF', exact: true }).click();
  await expect(reader.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(1);
});

test('leaving the reader during provenance preparation suppresses late delivery and releases verification', async ({ page }) => {
  const { reader, renders } = await openReader(page);
  const downloads: string[] = [];
  page.on('download', item => downloads.push(item.suggestedFilename()));
  await holdSidecar(page);
  await reader.getByRole('button', { name: 'Save print PDF', exact: true }).click();
  try {
    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & { __lccReaderGate?: ReaderGate }).__lccReaderGate?.reached)).toBe(true);
    await switchEditorWorkspace(page, 'manuscript');
    await expect(reader).toHaveCount(0);
  } finally { await releaseSidecar(page); }
  await expect.poll(() => page.evaluate(async () =>
    (await import('/src/services/publicationProvenanceBudget.ts')).publicationProvenanceBudget.activeBuilds)).toBe(0);
  expect(downloads).toEqual([]);
  const reopened = (await openPublicationWorkspace(page)).locator('.mobile-publication-presentation');
  await expect(reopened.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
  await expect(reopened.getByRole('button', { name: 'Save print PDF', exact: true })).toBeEnabled();
  await reopened.getByRole('button', { name: 'Save print PDF', exact: true }).click();
  await expect(reopened.getByRole('button', { name: /^Download document/ })).toBeVisible();
  expect(renders).toHaveLength(2);
});

test('native reader completes the captured PDF and matching sidecar after the first write despite a later edit', async ({ page }) => {
  await installMockAndroidRuntime(page);
  await page.addInitScript(() => {
    if (window !== window.top) return;
    // Install after all startup scripts, independent of their evaluation order.
    window.addEventListener('DOMContentLoaded', () => {
      const runtime = window as typeof window & {
        __TAURI_INTERNALS__: { invoke(command: string, args: unknown, options?: { headers?: Record<string, string> }): Promise<unknown> };
        __lccNativeReader?: { writes: Array<{ path: string; bytes: number[] }>; pickers: string[] };
      };
      const original = runtime.__TAURI_INTERNALS__.invoke;
      const writes: Array<{ path: string; bytes: number[] }> = [], pickers: string[] = [];
      runtime.__lccNativeReader = { writes, pickers };
      runtime.__TAURI_INTERNALS__.invoke = async (command, args, options) => {
        if (command === 'plugin:dialog|save') {
          const path = 'content://reader/' + (pickers.length + 1);
          pickers.push(path); return path;
        }
        if (command === 'plugin:fs|write_file') {
          const path = decodeURIComponent(options?.headers?.path ?? '');
          writes.push({ path, bytes: Array.from(args as Uint8Array) });
          if (writes.length === 1) {
            const { useStudioStore } = await import('/src/app/useStudioStore.ts');
            useStudioStore.getState().setTitle('Changed after the accepted native write');
          }
          return;
        }
        if (command === 'plugin:fs|read_file') {
          const path = (args as { path: string }).path;
          const saved = writes.find(item => item.path === path);
          if (saved) return saved.bytes;
        }
        return original(command, args, options);
      };
    }, { once: true });
  });
  const { reader, renders, remotePosts } = await openReader(page);
  await reader.getByRole('button', { name: 'Save print PDF', exact: true }).click();
  await expect.poll(() => page.evaluate(() =>
    (window as typeof window & { __lccNativeReader?: { writes: unknown[] } }).__lccNativeReader?.writes.length)).toBe(2);
  const saved = await page.evaluate(() =>
    (window as typeof window & { __lccNativeReader?: { writes: Array<{ path: string; bytes: number[] }>; pickers: string[] } }).__lccNativeReader!);
  const build = JSON.parse(Buffer.from(saved.writes[1]!.bytes).toString('utf8')) as OmiPublicationBuild;
  expect(Buffer.from(saved.writes[0]!.bytes)).toEqual(pdf);
  expect(build.output.digest.value).toBe(hash(pdf));
  expect(build.rendererInput?.digest.value).toBe(hash(renders[0]!.html));
  expect(renders[0]!.html).not.toContain('Changed after the accepted native write');
  expect(saved.pickers).toHaveLength(2);
  await expect(reader.getByText('Preparing…', { exact: true })).toHaveCount(0);
  await expect(reader.getByText('Export completed.', { exact: true })).toHaveCount(0);
  await expect(reader.getByRole('button', { name: /^Download document/ })).toHaveCount(0);
  expect(remotePosts).toEqual([]);
});
