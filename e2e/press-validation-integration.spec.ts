import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';

const endpoint = 'http://127.0.0.1:43871';
const pairingCode = 'd'.repeat(64);
const profileDigest = 'a'.repeat(64);
const specimenDigest = 'b'.repeat(64);
const privateTitle = 'PRIVATE MANUSCRIPT: never part of a connection probe';
type Probe = { action: 'inspect' } | { action: 'test'; standard: 'pdfx-4' | 'pdfx-1a' };

// Controlled transport evidence only. No commercial validator, license or
// independently qualified PDF/X specimen is provided by this browser fixture.
function connectionReport(input: Probe) {
  return {
    protocol: 'omi-press-validation-connection/1',
    action: input.action,
    ...(input.action === 'test' ? { standard: input.standard } : {}),
    checkedAt: new Date().toISOString(),
    policy: 'required',
    status: input.action === 'inspect' ? 'available' : 'sample-passed',
    engine: { name: 'callas pdfToolbox CLI', version: 'synthetic-acceptance-1' },
    profiles: [
      { standard: 'pdfx-4', sha256: profileDigest, sampleConfigured: true },
      { standard: 'pdfx-1a', sha256: 'c'.repeat(64), sampleConfigured: false },
    ],
    ...(input.action === 'test' ? { sample: { standard: input.standard, sha256: specimenDigest, status: 'passed' } } : {}),
  };
}

async function openConnection(page: Page, options: {
  width?: number;
  local?: boolean;
  reply?: (route: Route, input: Probe, headers: Record<string, string>) => Promise<void>;
} = {}) {
  if (options.width) await page.setViewportSize({ width: options.width, height: 900 });
  const api = await installMockStudioApi(page);
  // The integration workspace also loads its existing read-only registry and
  // audit list. Keep these fixtures narrow so unexpected requests still fail.
  await page.route('**/api/v1/integrations/extensions', route => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: { extensions: [] } });
  });
  await page.route(/\/api\/integrations\/audit(?:\?.*)?$/, route => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: { events: [] } });
  });
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async title => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    useStudioStore.getState().setTitle(title);
  }, privateTitle);

  const requests: Probe[] = [], remotePosts: string[] = [];
  await page.route(publicationApiRoute, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    remotePosts.push(route.request().url());
    return route.abort();
  });
  const headers = {
    'Access-Control-Allow-Origin': new URL(page.url()).origin,
    'Access-Control-Allow-Headers': 'authorization,content-type,accept',
    'Access-Control-Allow-Methods': 'POST,GET,OPTIONS',
    'Access-Control-Allow-Private-Network': 'true',
  };
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(request.headers().authorization).toBe('Bearer ' + pairingCode);
    expect(request.headers().cookie).toBeUndefined();
    const path = new URL(request.url()).pathname;
    if (path === '/capability') {
      expect(request.method()).toBe('GET');
      expect(request.postData()).toBeNull();
      return route.fulfill({ headers, body: 'omi-workstation-pdf/1' });
    }
    expect(path).toBe('/validate/press-connection');
    expect(request.method()).toBe('POST');
    const input = request.postDataJSON() as Probe;
    if (input.action === 'inspect') expect(input).toEqual({ action: 'inspect' });
    else expect(input).toEqual({ action: 'test', standard: 'pdfx-4' });
    expect(request.postData()).not.toContain(privateTitle);
    requests.push(input);
    if (options.reply) return options.reply(route, input, headers);
    return route.fulfill({ headers, json: connectionReport(input) });
  });
  if (options.local !== false) await pairLocal(page);
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).last().click();
  await page.locator('[data-integrations-navigation="true"]').click();
  const card = page.locator('.omi-integration-card').filter({ has: page.getByRole('heading', { name: 'Print validation', exact: true }) });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Configure', exact: true }).click();
  const panel = page.getByTestId('press-validation-settings');
  await expect(panel).toBeVisible();
  return { panel, card, requests, remotePosts, api };
}

async function expectNoSpecimenAction(panel: Locator) {
  await expect(panel.locator('button:not(:disabled)').filter({ hasText: /^Check test specimen$/ })).toHaveCount(0);
}

async function pairLocal(page: Page) {
  await page.evaluate(async code => {
    const { connectWorkstation } = await import('/src/services/publicationProcessor.ts');
    await connectWorkstation(code, AbortSignal.timeout(10_000));
  }, pairingCode);
}

async function changeAndReturn(page: Page, change: 'account' | 'processor' | 'server') {
  await page.evaluate(async ({ change, code }) => {
    if (change === 'account') {
      const { useAuthStore } = await import('/src/store/authStore.ts');
      const session = useAuthStore.getState().session!;
      useAuthStore.setState({ session: { ...session, createdAt: new Date(Date.parse(session.createdAt) + 1000).toISOString() } });
      useAuthStore.setState({ session });
    } else if (change === 'processor') {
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
}

for (const width of [1440, 390]) {
  test(`print validation connection and specimen checks are explicit and content-free at ${width}px`, async ({ page }) => {
    const { panel, requests, remotePosts, api } = await openConnection(page, { width });
    await expect(panel.getByText('Connection not checked', { exact: true })).toBeVisible();
    const specimen = panel.getByRole('button', { name: 'Check test specimen', exact: true });
    await expectNoSpecimenAction(panel);
    expect(requests).toEqual([]);
    await panel.getByRole('button', { name: 'Check connection', exact: true }).click();
    await expect(panel.getByText('Available — specimen not checked', { exact: true })).toBeVisible();
    await expect(panel.getByText('callas pdfToolbox CLI · synthetic-acceptance-1', { exact: true })).toBeVisible();
    await expect(specimen).toBeEnabled();
    const profile = panel.getByRole('combobox', { name: 'Validation profile', exact: true });
    await profile.selectOption('pdfx-1a');
    await expect(specimen).toBeDisabled();
    await profile.selectOption('pdfx-4');
    await specimen.click();
    await expect(panel.getByText('Test specimen passed', { exact: true })).toBeVisible();
    await panel.getByText('Test specimen SHA-256', { exact: true }).click();
    await expect(panel.getByText(specimenDigest, { exact: true })).toBeVisible();
    await expect(panel).toContainText('current publication');
    await profile.selectOption('pdfx-1a');
    await expect(panel.getByText('Test specimen passed', { exact: true })).toHaveCount(0);
    await expect(panel.getByText('Available — specimen not checked', { exact: true })).toBeVisible();
    await expect(panel.getByText(specimenDigest, { exact: true })).toHaveCount(0);
    await expectNoSpecimenAction(panel);
    await profile.selectOption('pdfx-4');
    await expect(panel.getByText('Test specimen passed', { exact: true })).toBeVisible();
    expect(requests).toEqual([{ action: 'inspect' }, { action: 'test', standard: 'pdfx-4' }]);
    expect(remotePosts).toEqual([]);
    const state = await page.evaluate(async () => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      return { title: useStudioStore.getState().manuscript.title,
        persisted: Object.values(localStorage).concat(Object.values(sessionStorage)).join('\n') };
    });
    expect(state.title).toBe(privateTitle);
    expect(state.persisted).not.toContain(pairingCode);
    expect(state.persisted).not.toContain('synthetic-acceptance-1');
    expect(state.persisted).not.toContain(specimenDigest);
    expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('missing full validator stays unconfigured and cannot run a specimen', async ({ page }) => {
  const { panel, requests, remotePosts } = await openConnection(page, { reply: async (route, input, headers) => {
    expect(input.action).toBe('inspect');
    await route.fulfill({ headers, json: { protocol: 'omi-press-validation-connection/1', action: 'inspect',
      checkedAt: new Date().toISOString(), policy: 'required', status: 'not-configured', profiles: [] } });
  } });
  await panel.getByRole('button', { name: 'Check connection', exact: true }).click();
  await expect(panel.getByText('Not configured', { exact: true })).toBeVisible();
  await expectNoSpecimenAction(panel);
  await expect(panel.getByText('Test specimen passed', { exact: true })).toHaveCount(0);
  expect(requests).toEqual([{ action: 'inspect' }]);
  expect(remotePosts).toEqual([]);
});

test('invalid connection evidence and local failure are rejected without remote fallback', async ({ page }) => {
  let attempt = 0;
  const { panel, requests, remotePosts } = await openConnection(page, { reply: async (route, input, headers) => {
    attempt++;
    if (attempt === 1) return route.fulfill({ headers, json: { ...connectionReport(input),
      profiles: [{ standard: 'pdfx-4', sha256: 'not-a-digest', sampleConfigured: true }] } });
    if (attempt === 2) return route.fulfill({ headers, status: 503, body: 'Unavailable' });
    return route.fulfill({ headers, json: connectionReport(input) });
  } });
  const inspect = panel.getByRole('button', { name: 'Check connection', exact: true });
  await inspect.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expectNoSpecimenAction(panel);
  await inspect.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expectNoSpecimenAction(panel);
  await inspect.click();
  await expect(panel.getByText('Available — specimen not checked', { exact: true })).toBeVisible();
  expect(requests).toHaveLength(3);
  expect(remotePosts).toEqual([]);
});

for (const change of ['account', 'processor', 'server'] as const) {
  test(`pending connection evidence is revoked after ${change} change-and-return`, async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let delayed = true;
    const { panel, requests, remotePosts } = await openConnection(page, { reply: async (route, input, headers) => {
      if (delayed) {
        await gate;
        // The application aborts the obsolete request; no success may be
        // installed even if a transport manages to deliver a late reply.
        try { await route.fulfill({ headers, json: connectionReport(input) }); } catch { /* cancelled request */ }
      } else await route.fulfill({ headers, json: connectionReport(input) });
    } });
    const inspect = panel.getByRole('button', { name: 'Check connection', exact: true });
    await inspect.click();
    await expect.poll(() => requests.length).toBe(1);
    try { await changeAndReturn(page, change); } finally { delayed = false; release(); }
    await expect(inspect).toBeEnabled();
    await expect(panel.getByText('Available — specimen not checked', { exact: true })).toHaveCount(0);
    await expectNoSpecimenAction(panel);
    await inspect.click();
    await expect(panel.getByText('Available — specimen not checked', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(remotePosts).toEqual([]);
  });
}

test('prepared connection evidence survives activity updates and is revoked by identity changes', async ({ page }) => {
  const { panel, requests, remotePosts } = await openConnection(page);
  const inspect = panel.getByRole('button', { name: 'Check connection', exact: true });
  await inspect.click();
  const available = panel.getByText('Available — specimen not checked', { exact: true });
  await expect(available).toBeVisible();
  await page.evaluate(async () => {
    const { useAuthStore } = await import('/src/store/authStore.ts');
    const session = useAuthStore.getState().session!;
    useAuthStore.setState({ session: { ...session, lastActivityAt: new Date().toISOString() } });
  });
  await expect(available).toBeVisible();
  for (const change of ['processor', 'server', 'account'] as const) {
    await changeAndReturn(page, change);
    await expect(available).toHaveCount(0);
    await expectNoSpecimenAction(panel);
    await inspect.click();
    await expect(available).toBeVisible();
  }
  expect(requests).toHaveLength(4);
  expect(remotePosts).toEqual([]);
});

test('shared-server policy denial prevents a validation probe from being sent', async ({ page }) => {
  const { panel, requests, remotePosts } = await openConnection(page, { local: false });
  const policyCalls: string[] = [];
  await page.route('**/api/v1/publication/compute-policy', route => {
    policyCalls.push(route.request().method());
    return route.fulfill({ json: {
      protocol: 'omi-server-compute-policy/1', mode: 'coordination-only',
      operations: { renderPdf: false, pressPdf: false, pressProof: false,
        inspectPdf: false, slicePdf: false, importPdf: false, validateJats: false },
    } });
  });
  await page.evaluate(async () => {
    const { selectServerProcessor } = await import('/src/services/publicationProcessor.ts');
    selectServerProcessor();
  });
  await panel.getByRole('button', { name: 'Check connection', exact: true }).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expectNoSpecimenAction(panel);
  expect(policyCalls).toEqual(['GET']);
  expect(requests).toEqual([]);
  expect(remotePosts).toEqual([]);
});
