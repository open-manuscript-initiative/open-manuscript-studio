import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const personal = ['GitHub', 'Apple', 'Facebook', 'LinkedIn', 'Discord', 'GitLab', 'X'];

const providerPicker = (page: Page) => page.getByRole('combobox', { name: 'Choose a sign-in provider', exact: true });

async function providerFixture(page: Page, enabled = personal) {
  await installMockStudioApi(page);
  const providers = Object.fromEntries([...personal, 'ORCID', 'Google', 'Microsoft', 'OMI', 'OIDC'].map(label =>
    [label.toLowerCase(), { enabled: enabled.includes(label), label }]));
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

test('personal providers share one picker and keep their own start routes', async ({ page }) => {
  test.setTimeout(90000);
  const { requests } = await providerFixture(page);
  await page.goto('/');
  const picker = providerPicker(page);
  await expect(picker).toHaveValue('');
  await expect(picker.locator('option')).toHaveText(['Choose a sign-in provider', ...personal]);
  await expect(page.locator('.auth-provider-button')).toHaveCount(0);
  await expect(page.getByLabel('Email address')).toBeEditable();
  for (const [i, label] of personal.entries()) {
    await picker.selectOption(label.toLowerCase());
    expect(requests).toHaveLength(i);
    await expect(page.locator('.auth-provider-button')).toHaveCount(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText('Connect first under Account', { exact: false }))
      .toHaveCount(['Facebook', 'X'].includes(label) ? 1 : 0);
    await page.getByRole('button', { name: 'Sign in with ' + label, exact: true }).click();
    const path = label === 'GitHub' ? 'github' : 'social/' + label.toLowerCase();
    await expect.poll(() => requests[i]).toBe('/api/v1/auth/' + path + '/start:login');
    await expect(page.getByText(label + ' sign-in could not be opened.', { exact: false })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Institution administrator' }).click();
  await expect(picker).toHaveCount(0);
  await expect(page.locator('.auth-login-federated')).toHaveCount(0);
  await expect(page.getByLabel('Email address')).toBeEditable();
  await page.getByRole('tab', { name: 'Personal', exact: true }).click();
  await expect(picker).toHaveValue('');
  await expect(page.getByRole('alert')).toHaveCount(0);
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
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu', exact: true }).getByRole('button', { name: 'Account', exact: true }).click();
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
  await providerPicker(page).selectOption('discord');
  const button = page.getByRole('button', { name: 'Sign in with Discord' });
  await expect(button).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await button.click();
  await expect(page).toHaveURL(target);
});

test('one enabled provider keeps its direct button and zero leaves only local sign-in', async ({ page }) => {
  const { requests } = await providerFixture(page, ['GitHub']);
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Sign in with GitHub', exact: true });
  await expect(button).toBeVisible();
  await expect(providerPicker(page)).toHaveCount(0);
  await button.click();
  await expect.poll(() => requests).toEqual(['/api/v1/auth/github/start:login']);
  await page.getByRole('tab', { name: 'Institution administrator' }).click();
  await expect(page.locator('.auth-login-federated, .auth-login-divider')).toHaveCount(0);
  await expect(page.getByLabel('Password', { exact: true })).toBeEditable();
});

test('the picker filters providers by mode and shows only the chosen sign-in details', async ({ page }) => {
  const { providers } = await providerFixture(page, [...personal, 'ORCID', 'Google', 'Microsoft', 'OMI', 'OIDC']);
  Object.assign(providers.orcid, { environment: 'sandbox' });
  providers.oidc.label = 'University SSO';
  await page.route('**/api/auth/oidc/**/start*', route => route.fulfill({ contentType: 'text/plain', body: 'Mock sign-in' }));
  await page.goto('/');
  const picker = providerPicker(page);
  await expect(picker.locator('option')).toHaveText([
    'Choose a sign-in provider', 'Central OMI account', 'University SSO', 'ORCID', ...personal, 'Google', 'Microsoft',
  ]);
  await picker.selectOption('omi');
  await expect(page.getByRole('button', { name: 'Sign in with OMI account' })).toBeVisible();
  await picker.selectOption('orcid');
  await expect(page.getByText(/ORCID (Sandbox|Production)/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign in with ORCID' })).toBeVisible();
  await page.getByRole('tab', { name: 'Institution administrator' }).click();
  await expect(picker).toHaveValue('');
  await expect(picker.locator('option')).toHaveText(['Choose a sign-in provider', 'University SSO', 'Google', 'Microsoft']);
  await picker.selectOption('oidc');
  await expect(page.getByRole('button', { name: 'Administrator sign in with University SSO' })).toBeVisible();
  await picker.selectOption('microsoft');
  await expect(page.getByRole('button', { name: 'Administrator sign in with University SSO' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('omi_institution_admin_login_pending'))).toBeNull();
  await page.getByRole('button', { name: 'Administrator sign in with Microsoft' }).click();
  await expect(page).toHaveURL(/\/api\/auth\/oidc\/microsoft\/start\?locale=en/);
  expect(await page.evaluate(() => localStorage.getItem('omi_institution_admin_login_pending'))).toBe('1');
});

test('Hungarian mobile sign-in keeps the selected provider and email separate', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const { requests } = await providerFixture(page, ['Apple', 'GitHub']);
  await page.goto('/');
  await page.getByLabel('Email address').fill('reader@example.test');
  await page.locator('.auth-language-switcher select').selectOption('hu');
  const picker = page.getByRole('combobox', { name: 'Válasszon bejelentkezési szolgáltatót' });
  await expect(picker).toHaveValue('');
  await picker.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Bejelentkezés – GitHub' })).toBeVisible();
  await expect(page.locator('#login-email')).toHaveValue('reader@example.test');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(requests).toEqual([]);
});

test('ORCID alone signs in directly without an environment badge', async ({ page }) => {
  const { providers } = await providerFixture(page, ['ORCID']);
  Object.assign(providers.orcid, { environment: 'production' });
  await page.route('**/api/auth/orcid/start*', route => route.fulfill({ contentType: 'text/plain', body: 'Mock ORCID' }));
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Sign in with ORCID', exact: true });
  await expect(button).toBeVisible();
  await expect(providerPicker(page)).toHaveCount(0);
  await expect(page.locator('.orcid-environment-badge, .auth-login-orcid-meta')).toHaveCount(0);
  await expect(page.getByText(/ORCID (Sandbox|Production)/)).toHaveCount(0);
  await button.click();
  await expect(page).toHaveURL(/\/api\/auth\/orcid\/start/);
});
