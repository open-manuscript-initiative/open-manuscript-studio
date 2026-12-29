import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const personal = ['GitHub', 'Apple', 'Facebook', 'LinkedIn', 'Discord', 'GitLab', 'X'];

async function providerFixture(page: Page) {
  await installMockStudioApi(page);
  const providers = Object.fromEntries([...personal, 'ORCID', 'Google', 'Microsoft', 'OMI', 'OIDC'].map(label =>
    [label.toLowerCase(), { enabled: personal.includes(label), label }]));
  await page.route('**/api/auth/providers', route => route.fulfill({ json: { providers, deployment: { mode: 'institutional', label: 'Institutional' } } }));
  const requests: string[] = [];
  await page.route('**/api/v1/auth/**/start', route => {
    const req = route.request();
    requests.push(new URL(req.url()).pathname + ':' + req.postDataJSON().mode);
    // An unexpected provider URL must stay inside Studio.
    return route.fulfill({ json: { authorizeUrl: 'https://other.example.test/invalid' } });
  });
  return { providers, requests };
}

test('personal sign-in buttons use their own start routes and stay out of administrator login', async ({ page }) => {
  test.setTimeout(90000);
  const { requests } = await providerFixture(page);
  await page.goto('/');
  for (const [i, label] of personal.entries()) {
    await page.getByRole('button', { name: 'Sign in with ' + label, exact: true }).click();
    const path = label === 'GitHub' ? 'github' : 'social/' + label.toLowerCase();
    await expect.poll(() => requests[i]).toBe('/api/v1/auth/' + path + '/start:login');
    await expect(page.getByText(label + ' sign-in could not be opened.', { exact: false })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Institution administrator' }).click();
  for (const label of personal) await expect(page.locator('.auth-provider-button--' + label.toLowerCase())).toHaveCount(0);
});

test('account settings distinguish disabled, available and already connected providers', async ({ page }) => {
  test.setTimeout(120000);
  const { providers, requests } = await providerFixture(page);
  const identities = [{ provider: 'SOCIAL', providerKey: 'discord', id: 'example', displayName: 'Writer',
    label: 'Discord', connectedAt: '2026-01-01T00:00:00Z', issuer: 'https://discord.com', canUnlink: true }];
  await page.route('**/api/auth/identities', route => route.fulfill({
    json: { localCredential: { enabled: true, email: 'editor@example.test' }, identities },
  }));
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Manuscript menu' }).getByRole('button', { name: 'Account', exact: true }).click();
  const panel = page.locator('.account-linked-identities');
  await expect(panel.getByText('Writer', { exact: true })).toBeVisible();
  await expect(panel.locator('.account-provider-connect')).toHaveCount(6);
  await panel.locator('.account-provider-row').filter({ hasText: 'LinkedIn' }).getByRole('button').click();
  await expect.poll(() => requests[0]).toBe('/api/v1/auth/social/linkedin/start:link');
  for (const provider of Object.values(providers)) provider.enabled = provider.label === 'Discord';
  const refresh = panel.locator('.account-linked-heading button');
  await refresh.click();
  await expect(panel.getByText('All available providers are already connected.')).toBeVisible();
  providers.discord!.enabled = false;
  await refresh.click();
  await expect(panel.getByText('No external sign-in providers are enabled on this server.')).toBeVisible();
  await panel.locator('summary').click();
  await expect(panel.locator('details p')).toContainText('GitHub');
  await expect(panel.locator('.account-provider-connect')).toHaveCount(0);
});

test('mobile sign-in launches the selected provider with the expected permissions', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 851 });
  await providerFixture(page);
  const target = 'https://discord.com/oauth2/authorize?scope=identify+email&response_type=code';
  await page.route('**/api/v1/auth/social/discord/start', route => route.fulfill({ json: { authorizeUrl: target } }));
  await page.route('https://discord.com/**', route => route.fulfill({ contentType: 'text/html', body: 'Local consent fixture' }));
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Sign in with Discord' });
  await expect(button).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await button.click();
  await expect(page).toHaveURL(target);
});
