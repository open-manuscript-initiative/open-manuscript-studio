import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { OmiPublicationBuild } from '../src/model/publicationBuild';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'a'.repeat(64);
// Transport specimen only: real renderer/PDF conformance belongs to the worker suites.
const fullPdf = Buffer.from('%PDF-1.7\nLocal export delivery specimen\n%%EOF\n');
const reusedMessage = 'Previously rendered local PDF reused; no new rendering request was sent.';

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
    if (path === '/capability') {
      return route.fulfill({ headers, body: 'omi-workstation-pdf/1' });
    }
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
    useStudioStore.getState().setTitle('Local PDF delivery specimen');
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

test('LCC-09i: repeated exports from the actual panel reuse one render and deliver matching PDF provenance', async ({ page }) => {
  const { panel, renders, remotePosts, api } = await openLocalExportPanel(page);
  const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
  await createPdf.click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
  const first = await readPreparedExport(page, panel);

  await createPdf.click();
  await expect(panel.getByRole('button', { name: /^Download document/ })).toBeVisible();
  await expect(panel.getByText(reusedMessage, { exact: true })).toBeVisible();
  const second = await readPreparedExport(page, panel);

  expect(renders).toHaveLength(1);
  expect(renders[0]!.html).toContain('Local PDF delivery specimen');
  expect(first.artifact.bytes).toEqual(fullPdf);
  expect(second.artifact).toEqual(first.artifact);
  const current = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const source = useStudioStore.getState().manuscript;
    return { id: source.id, revisionId: source.headRevisionId };
  });
  for (const result of [first, second]) {
    expect(result.build.manuscript).toMatchObject(current);
    expect(result.build.output).toMatchObject({
      format: 'pdf-print', mediaType: 'application/pdf', fileName: result.artifact.fileName,
      byteLength: fullPdf.length,
      digest: { algorithm: 'sha256', value: createHash('sha256').update(fullPdf).digest('hex') },
    });
    expect(result.build.rendererInput?.digest.value).toBe(createHash('sha256').update(renders[0]!.html).digest('hex'));
    expect(result.build.generator).toMatchObject({ renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' });
  }
  expect(second.build.id).toBe(first.build.id);
  expect(second.sidecar.fileName).toBe(first.sidecar.fileName);
  expect(remotePosts).toEqual([]);
  expect(api.unhandledRequests).toEqual([]);
});

async function holdArtifactRead(page: Page) {
  // Hold the full artifact read used by sidecar preparation, after the renderer
  // and cache signature checks. Sliced PDF signature reads are not intercepted.
  await page.evaluate(byteLength => {
    const original = Blob.prototype.arrayBuffer;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const gate = {
      reached: false,
      release,
      restore: () => { Blob.prototype.arrayBuffer = original; release(); },
    };
    (window as typeof window & { __lcc09SidecarGate?: typeof gate }).__lcc09SidecarGate = gate;
    Blob.prototype.arrayBuffer = async function () {
      if (this.type === 'application/pdf' && this.size === byteLength && !gate.reached) {
        gate.reached = true;
        await pending;
      }
      return original.call(this);
    };
  }, fullPdf.length);
}

for (const change of ['manuscript', 'manuscript-return', 'account', 'account-return', 'processor'] as const) {
  test(`LCC-09i: ${change} changes during reused PDF sidecar preparation suppress stale delivery and permit a fresh export`, async ({ page }) => {
    const { panel, renders, remotePosts } = await openLocalExportPanel(page);
    const createPdf = panel.getByRole('button', { name: 'Create PDF', exact: true });
    const artifactButton = panel.getByRole('button', { name: /^Download document/ });
    await createPdf.click();
    await expect(artifactButton).toBeVisible();
    expect(renders).toHaveLength(1);

    await holdArtifactRead(page);
    try {
      await createPdf.click();
      await expect.poll(() => page.evaluate(() =>
        (window as typeof window & { __lcc09SidecarGate?: { reached: boolean } }).__lcc09SidecarGate?.reached,
      )).toBe(true);
      // Reusing the bytes alone is not a successful export: provenance and
      // delivery must still finish under the same manuscript/account/processor.
      await expect(artifactButton).toHaveCount(0);
      await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
      expect(renders).toHaveLength(1);
      await page.evaluate(async ({ change, code }) => {
        if (change === 'manuscript') {
          const { useStudioStore } = await import('/src/app/useStudioStore.ts');
          useStudioStore.getState().setTitle('Changed during PDF sidecar preparation');
        } else if (change === 'manuscript-return') {
          const { useStudioStore } = await import('/src/app/useStudioStore.ts');
          const original = useStudioStore.getState().manuscript;
          // Simulate switching preserved document snapshots A -> B -> A. The
          // final identity is the exact original object, so a final-value-only
          // check would incorrectly revive the obsolete pending export.
          useStudioStore.setState({ manuscript: { ...original, id: original.id + '-other-document' } });
          useStudioStore.setState({ manuscript: original });
        } else if (change === 'account' || change === 'account-return') {
          const { useAuthStore } = await import('/src/store/authStore.ts');
          const session = useAuthStore.getState().session!;
          useAuthStore.setState({ session: { ...session, createdAt: new Date(Date.parse(session.createdAt) + 1_000).toISOString() } });
          // Returning to the original session must not revive work which
          // crossed another account-session boundary while it was awaiting IO.
          if (change === 'account-return') useAuthStore.setState({ session });
        } else {
          const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
          await connectWorkstation(code, AbortSignal.timeout(10_000));
        }
        (window as typeof window & { __lcc09SidecarGate?: { release(): void } }).__lcc09SidecarGate?.release();
      }, { change, code: pairingCode });
      await expect(panel.locator('.publication-style-export-message')).toContainText('changed');
      await expect(createPdf).toBeEnabled();
      await expect(artifactButton).toHaveCount(0);
      await expect(panel.getByRole('button', { name: 'Download verification JSON', exact: true })).toHaveCount(0);
      await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
      expect(renders).toHaveLength(1);
    } finally {
      await page.evaluate(() => {
        const state = window as typeof window & { __lcc09SidecarGate?: { restore(): void } };
        state.__lcc09SidecarGate?.restore();
        delete state.__lcc09SidecarGate;
      });
    }

    await createPdf.click();
    await expect(artifactButton).toBeVisible();
    await expect(panel.getByText(reusedMessage, { exact: true })).toHaveCount(0);
    expect(renders).toHaveLength(2);
    expect(remotePosts).toEqual([]);
  });
}
