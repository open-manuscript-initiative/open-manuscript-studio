import { createHash, createHmac } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { checkPdfDownloads, download } from './support/pdfEnvironmentReceipt';
import {
  PERSONAL_FILE, PERSONAL_LIMITS, PERSONAL_PATH, PERSONAL_PROTOCOL, personalCapabilities, personalProofMessage,
} from '../src/services/personalPdfProtocol';
import { installMockStudioApi, publicationApiRoute, signInToStudio } from './support/mockStudioApi';
import { openPublicationWorkspace } from './support/publicationWorkspace';

const provider = 'https://provider.example.test:8443';
const policyPath = '/api/v1/publication/personal-pdf';
const title = 'Személyes PDF – árvíztűrő tükörfúrógép';
const secret = Buffer.alloc(32, 23);
const key = 'omipdf3_' + secret.toString('hex');
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const pdf = Buffer.from('%PDF-1.7\nSynthetic personal export\n%%EOF\n');
const output = digest(pdf);
const prepared = ['policy', 'discover'];
const rechecked = [...prepared, ...prepared];
const environmentHeader = 'X-OMI-Compute-Environment';
const manifest = JSON.stringify({
  protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
  fonts: [{ family: 'Georgia', versions: [65536] }],
  iccProfiles: [{ condition: 'fogra52', version: '4.3.0', sha256: 'a'.repeat(64) }],
}) + '\n';
const failures = {
  denied: { reason: 'institutional policy', calls: ['policy'] },
  overBudget: { reason: 'a paid offer under the default free-only cap', calls: prepared },
  revoked: { reason: 'loss of permission after consent', calls: [...prepared, 'policy'] },
  requoted: { reason: 'a lower price after consent', calls: rechecked },
  reflected: { reason: 'a provider echoing the job proof', calls: [...rechecked, 'HEAD'] },
  cancelled: { reason: 'cancellation during rendering', calls: [...rechecked, 'HEAD', 'PUT', 'DELETE'] },
  tampered: { reason: 'an altered artifact', calls: [...rechecked, 'HEAD', 'PUT', 'artifact', 'DELETE'] },
};

async function openPersonal(page: Page, mode: 'recover' | 'inspect' | 'paid' | 'edit' | 'missingFont' | 'editorial' | 'changedEnvironment' | keyof typeof failures) {
  const api = await installMockStudioApi(page);
  await signInToStudio(page);
  const studio = new URL(page.url()).origin;
  const userId = await page.evaluate(async () => (await import('/src/store/authStore.ts')).useAuthStore.getState().session!.userId);
  await page.context().addCookies([
    { url: studio, name: 'omi_session', value: 'studio-only', httpOnly: true },
    { url: provider, name: 'omi_session', value: 'private', secure: true, sameSite: 'None' },
  ]);
  const paid = mode === 'recover' || mode === 'paid' || mode === 'requoted' || mode === 'overBudget';
  const quote = personalCapabilities({ ...PERSONAL_LIMITS, region: 'HU', costMicros: paid ? 250_000 : 0 });
  const environment = ['inspect', 'missingFont', 'editorial', 'changedEnvironment'].includes(mode) ? digest(manifest) : undefined;
  const advertised: Record<string, string> = environment ? { [environmentHeader]: environment } : {};
  const calls: string[] = [];
  const transfer = { input: '', authorization: '', job: '', html: '' };
  await page.route(url => publicationApiRoute(url) || url.pathname.startsWith('/api/import/pdf') ||
    url.origin === 'http://127.0.0.1:43871', async route => {
    const request = route.request();
    expect(request.url()).toBe(studio + policyPath);
    expect(request.method()).toBe('GET');
    expect(request.postDataBuffer()).toBeNull();
    const headers = await request.allHeaders();
    expect(headers.cookie).toContain('omi_session=studio-only');
    expect(headers.authorization).toBeUndefined();
    expect(headers['x-omi-compute-input']).toBeUndefined();
    expect(headers['x-omi-compute-environment']).toBeUndefined();
    expect(JSON.stringify(headers)).not.toContain(key);
    const denied = mode === 'denied' || (mode === 'revoked' && calls.includes('policy'));
    calls.push('policy');
    if (denied) return route.fulfill({ status: 403, json: { error: { code: 'DENIED' } } });
    return route.fulfill({ json: { protocol: PERSONAL_PROTOCOL, mode: 'personal', userId } });
  });
  const cors = {
    'Access-Control-Allow-Origin': studio,
    'Access-Control-Allow-Methods': 'OPTIONS, HEAD, GET, PUT, DELETE',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-OMI-Compute-Input, X-OMI-Compute-Environment',
    'Access-Control-Expose-Headers': 'X-OMI-Compute-Environment, X-OMI-Compute-Admission, X-OMI-Compute-Profile, X-OMI-Compute-Job, X-OMI-Compute-Input, X-OMI-Compute-Output, X-OMI-PDF-Renderer, X-OMI-PDF-Renderer-Version, Content-Length',
  };
  await page.route(provider + '/**', async route => {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const headers = await request.allHeaders();
    expect(headers.origin).toBe(studio);
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers['x-omi-native-client']).toBeUndefined();
    expect(JSON.stringify(headers)).not.toContain(key);
    const path = request.url().slice(provider.length);
    if (method !== 'PUT') expect(request.postDataBuffer()).toBeNull();
    expect(headers['x-omi-compute-environment']).toBe(method === 'HEAD' || method === 'PUT' ? environment : undefined);
    if (method === 'GET' && [PERSONAL_PATH + '/capabilities', PERSONAL_PATH + '/environment'].includes(path)) {
      expect(headers.authorization).toBeUndefined();
      expect(headers['x-omi-compute-input']).toBeUndefined();
      if (path.endsWith('/environment')) {
        calls.push('environment');
        return route.fulfill({ headers: { ...cors, ...advertised }, body: manifest, contentType: 'application/json' });
      }
      // Even a cheaper quote requires new consent.
      const changed = mode === 'requoted' && calls.includes('discover');
      const current = mode === 'changedEnvironment' && calls.includes('discover') ? { [environmentHeader]: 'b'.repeat(64) } : advertised;
      calls.push('discover');
      return route.fulfill({ headers: { ...cors, ...current }, json: changed ? personalCapabilities({ ...quote, costMicros: 240_000 }) : quote });
    }
    const { input } = transfer;
    expect(headers['x-omi-compute-input']).toBe(input);
    if (method === 'HEAD') {
      calls.push(method);
      const job = path.split('/').at(-1)!;
      expect(job).toMatch(/^[a-f0-9]{32}$/);
      expect(path).toBe(PERSONAL_PATH + '/jobs/' + job);
      transfer.job = job;
      transfer.authorization = headers.authorization;
      const token = /^Bearer omipdf3_([1-9]\d{9})\.([a-f0-9]{64})$/.exec(headers.authorization);
      if (!token) throw new Error('Expected a personal PDF job proof');
      const sign = (direction: 'job' | 'admit') => createHmac('sha256', secret)
        .update(personalProofMessage(direction, studio, provider, quote, job, input, Number(token[1]))).digest('hex');
      expect(token[2]).toBe(sign('job'));
      return route.fulfill({ status: 204, headers: {
        ...cors, ...advertised, 'X-OMI-Compute-Admission': mode === 'reflected' ? token[2] : sign('admit'),
      } });
    }
    const { job } = transfer;
    const target = PERSONAL_PATH + '/jobs/' + job;
    expect(headers.authorization).toBe(transfer.authorization);
    if (method === 'GET' && path === target + '/artifact') {
      calls.push('artifact');
      const body = mode === 'tampered' ? Buffer.from(pdf.toString().replace('export', 'forged')) : pdf;
      return route.fulfill({ body, contentType: 'application/pdf', headers: {
        ...cors, 'Content-Length': String(body.length),
        'X-OMI-Compute-Profile': quote.profile, 'X-OMI-Compute-Job': job,
        'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': output,
        'X-OMI-PDF-Renderer': quote.renderer, 'X-OMI-PDF-Renderer-Version': quote.rendererVersion,
      } });
    }
    expect(path).toBe(target);
    calls.push(method);
    if (mode === 'recover' && method === 'GET' && calls.filter(call => call === 'GET').length === 1) {
      return route.fulfill({ status: 502, headers: cors, body: 'Temporary gateway error' });
    }
    if (method === 'DELETE') return route.fulfill({ status: 204, headers: cors });
    if (method === 'PUT') {
      const body = request.postDataBuffer()!;
      expect(digest(body)).toBe(input);
      transfer.html = request.postDataJSON().html;
      expect(transfer.html).toContain(title);
      expect(transfer.html).not.toContain(key);
      expect(body.toString()).toBe(JSON.stringify({ html: transfer.html, fileName: PERSONAL_FILE }));
    } else expect(method).toBe('GET');
    const status = method === 'PUT' ? 'queued' : mode === 'cancelled' ? 'running' : 'completed';
    return route.fulfill({ status: method === 'PUT' ? 202 : 200, headers: cors, json: {
      protocol: PERSONAL_PROTOCOL, job, input, status, progress: status === 'queued' ? 0 : status === 'running' ? 50 : 100,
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
  if (mode === 'editorial') await workspace.getByLabel('Print view').selectOption('editorial');
  const panel = workspace.getByTestId('personal-pdf');
  const field = (name: string) => panel.getByTestId('personal-pdf-' + name);
  await panel.locator(':scope > summary').click();
  await field('origin').fill(provider);
  await field('region').selectOption('HU');
  await expect(field('price')).toHaveValue('0');
  if (paid && mode !== 'overBudget') await field('price').fill('0.25');
  expect(calls).toEqual([]);

  async function approve() {
    await expect(field('input')).toContainText(/[a-f0-9]{64}/);
    transfer.input = (await field('input').innerText()).match(/[a-f0-9]{64}/)![0];
    const fee = paid ? '0.25 EUR' : '0.00 EUR';
    await expect(panel.locator('dl').filter({ hasText: provider })).toContainText(fee);
    await expect(panel.locator('label').getByText(`${provider} · HU · ${fee}`, { exact: true })).toBeVisible();
    await expect(field('key')).toHaveAttribute('type', 'password');
    await expect(field('key')).toHaveValue('');
    await expect(field('consent')).not.toBeChecked();
    if (mode === 'paid') {
      const local = await download(page, field('review'));
      expect(local.fileName).toBe('personal-pdf-input.json');
      expect(digest(local.bytes)).toBe(transfer.input);
      await field('consent').check();
      await expect(field('start')).toBeDisabled();
    }
    await field('key').fill(key);
    await expect(field('consent')).not.toBeChecked();
    await expect(field('start')).toBeDisabled();
    await field('consent').check();
    await expect(field('environment')).toBeVisible();
    if (environment) {
      await expect(field('environment')).toContainText(mode === 'editorial' ? /Georgia/i : /EB Garamond/i);
      await expect(field('environment')).toContainText(/FOGRA\s?51/i);
      await expect(field('environment')).toContainText('No ICC profile listed for this condition.');
    } else await expect(field('environment')).toContainText('no font or ICC inventory');
    if (mode === 'editorial') await expect(field('environment-consent')).toHaveCount(0);
    else {
      await expect(field('start')).toBeDisabled();
      await expect(field('environment-consent')).not.toBeChecked();
      await field('environment-consent').check();
    }
    await expect(field('start')).toBeEnabled();
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(key);
  }
  if (mode === 'inspect') return { api, calls, panel, field, approve, transfer };
  await field('prepare').click();
  if (mode !== 'denied' && mode !== 'overBudget') {
    await approve();
    expect(calls).toEqual(environment ? [...prepared, 'environment'] : prepared);
    if (mode !== 'edit') await field('start').click();
  }
  return { api, calls, panel, field, approve, transfer };
}

test('LCC-13d: an approved EUR 0.25 job goes directly to the chosen provider and yields a verified PDF and build record', async ({ page }) => {
  const { api, calls, field, panel, transfer } = await openPersonal(page, 'paid');
  await expect(field('success')).toBeVisible();
  const { artifact, sidecar, receipt, build, storage } = await checkPdfDownloads(page, panel, 'personal', transfer, 'publication');
  expect(artifact.bytes).toEqual(pdf);
  expect(build.output).toMatchObject({ format: 'pdf-print', mediaType: 'application/pdf', fileName: artifact.fileName,
    byteLength: pdf.length, digest: { algorithm: 'sha256', value: output } });
  for (const value of [sidecar.bytes.toString(), receipt.bytes.toString(), storage]) {
    expect(value).not.toContain(key);
    expect(value).not.toContain(transfer.authorization.split('.').at(-1)!);
  }
  expect(calls).toEqual([...rechecked, 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-13n: the native panel exposes inspection only and refuses an untrusted WebView origin', async ({ page }) => {
  await installMockStudioApi(page);
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const workspace = await openPublicationWorkspace(page);
  const requests: string[] = [];
  await page.route(provider + '/**', route => {
    requests.push(route.request().url());
    return route.abort();
  });
  // Switch only the export panel to native presentation. The development
  // page is intentionally outside the supported packaged WebView origins.
  await page.evaluate(() => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {
      invoke: async () => { throw Error('Unexpected native call'); },
    } });
  });
  await workspace.locator('button[aria-controls="publication-style-ribbon-panel-export"]').click();
  const panel = workspace.getByTestId('native-pdf-inspection');
  await panel.locator('summary').click();
  await panel.getByTestId('personal-pdf-origin').fill(provider);
  await panel.getByTestId('personal-pdf-region').selectOption('HU');
  await panel.getByRole('button', { name: 'Check provider without a manuscript' }).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(workspace.getByTestId('personal-pdf')).toHaveCount(0);
  await expect(workspace.getByTestId('inst-pdf')).toHaveCount(0);
  await expect(panel.locator('input[type=password],input[type=file]')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('LCC-13d: changing the budget or editing the manuscript discards consent and the key', async ({ page }) => {
  const { calls, field, approve } = await openPersonal(page, 'edit');
  await field('price').fill('0.25');
  await expect(field('start')).toHaveCount(0);
  await field('prepare').click();
  await approve();
  await page.evaluate(async () => (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().setTitle('Changed'));
  await expect(field('start')).toHaveCount(0);
  await field('prepare').click();
  await expect(field('key')).toHaveValue('');
  await expect(field('consent')).not.toBeChecked();
  await expect(field('environment-consent')).not.toBeChecked();
  expect(calls).toEqual([...prepared, ...prepared, ...prepared]);
});

for (const mode of ['missingFont', 'editorial'] as const) {
  const reason = mode === 'editorial' ? 'Georgia matches the editorial view' : 'missing EB Garamond requires acknowledgement';
  test(`LCC-13e: ${reason} for the same personal provider`, async ({ page }) => {
    const { api, calls, field, panel, transfer } = await openPersonal(page, mode);
    await expect(field('success')).toBeVisible();
    const editorial = mode === 'editorial';
    await checkPdfDownloads(page, panel, 'personal', transfer, editorial ? 'editorial' : 'publication', {
      sha256: digest(manifest), fonts: editorial ? [{ family: 'Georgia', versions: [65536] }] : [],
      missingFamilies: editorial ? 0 : 1, icc: null, reference: 'none',
    });
    const declaration = await download(page, field('declaration-download'));
    expect(declaration.bytes).toEqual(Buffer.from(manifest));
    await field('price').fill('0.25');
    await expect(field('declaration-download')).toHaveCount(0);
    await expect(field('environment-download')).toHaveCount(0);
    await expect(field('success')).toHaveCount(0);
    expect(calls).toEqual([...prepared, 'environment', ...prepared, 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('LCC-13e: a changed environment digest stops a personal export before authentication', async ({ page }) => {
  const { api, calls, field } = await openPersonal(page, 'changedEnvironment');
  await expect(field('error')).toBeVisible();
  await expect(field('environment-download')).toHaveCount(0);
  expect(calls).toEqual([...prepared, 'environment', ...prepared]);
  expect(api.unhandledRequests).toEqual([]);
});

for (const mode of Object.keys(failures) as Array<keyof typeof failures>) {
  test(`LCC-13d: ${failures[mode].reason} stops delivery without fallback`, async ({ page }) => {
    const { api, calls, field, panel } = await openPersonal(page, mode);
    if (mode === 'cancelled') {
      await expect.poll(() => calls).toContain('GET');
      await field('cancel').click();
    }
    await expect(field('error')).toBeVisible();
    if (mode === 'overBudget') {
      await expect(field('error')).toContainText('0.25 EUR');
      await expect(field('key')).toHaveCount(0);
    }
    expect(calls.filter(call => call !== 'GET')).toEqual(failures[mode].calls);
    await expect(field('success')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /^Download/ })).toHaveCount(0);
    expect(api.unhandledRequests).toEqual([]);
  });
}

test('LCC-13h: inspect a provider without preparing or approving a manuscript', async ({ page }) => {
  const { calls, field, api } = await openPersonal(page, 'inspect');
  await field('inspect').click();
  const offer = field('offer');
  await expect(offer).toContainText(provider);
  await expect(offer).toContainText('0.00 EUR');
  await expect(offer).toContainText('vivliostyle-cli 11.0.4');
  await offer.locator('summary').click();
  await expect(offer).toContainText('Georgia');
  await expect(offer).toContainText('FOGRA52');
  await expect(offer).toContainText(digest(manifest));
  for (const name of ['input', 'key', 'consent', 'review', 'start']) await expect(field(name)).toHaveCount(0);
  expect(calls).toEqual(['policy', 'discover', 'environment']);
  await field('price').fill('0.25');
  await expect(offer).toHaveCount(0);
  await field('inspect').click();
  await expect(offer).toBeVisible();
  await field('prepare').click();
  await expect(field('input')).toBeVisible();
  await expect(offer).toHaveCount(0);
  await expect(field('consent')).not.toBeChecked();
  await expect(field('start')).toBeDisabled();
  expect(calls).toEqual(Array(3).fill(['policy', 'discover', 'environment']).flat());
  expect(api.unhandledRequests).toEqual([]);
});

test('LCC-13k: a paid job recovers a transient status failure with one upload and one authorization', async ({ page }) => {
  const { api, calls, field } = await openPersonal(page, 'recover');
  await expect(field('success')).toBeVisible();
  expect(calls).toEqual([...rechecked, 'HEAD', 'PUT', 'GET', 'GET', 'artifact', 'DELETE']);
  expect(api.unhandledRequests).toEqual([]);
});
