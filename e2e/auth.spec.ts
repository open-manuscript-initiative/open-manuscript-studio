import { expect, test } from '@playwright/test';
import { fillStudioField } from './support/fillStudioField';

import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

test('hosted sign-in is visible but cannot take input before session initialization', async ({ page }) => {
  const api = await installMockStudioApi(page);
  const session = Promise.withResolvers<void>();
  await page.route('**/api/auth/me', async route => {
    await session.promise;
    await route.fallback();
  });
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const email = document.querySelector<HTMLInputElement>('#login-email');
      if (!email) return;
      observer.disconnect();
      email.dataset.initiallyDisabled = String(email.disabled);
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  const email = page.getByLabel('Email address', { exact: true });
  const password = page.getByLabel('Password', { exact: true });
  try {
    await page.goto('/');
    await expect(email).toBeVisible();
    await expect(email).toHaveAttribute('data-initially-disabled', 'true');
    await expect(email).toBeDisabled();
    await expect(password).toBeDisabled();
    await expect(page.locator('.auth-login-email-form button[type=submit]')).toBeDisabled();
  } finally { session.resolve(); }
  await fillStudioField(email, 'editor@example.test');
  await fillStudioField(password, 'correct-horse-battery-staple');
  await expect(email).toHaveValue('editor@example.test');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No document is open' })).toBeVisible();
  expect(api.loginRequests).toHaveLength(1);
});

test('a user can sign in to and sign out of Studio', async ({ page }) => {
  const api = await installMockStudioApi(page);

  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();

  await expect(page.locator('section.editor[aria-label="Manuscript editor"]')).toBeVisible();
  expect(api.loginRequests).toEqual([{
    email: 'editor@example.test',
    password: 'correct-horse-battery-staple',
  }]);
  expect(api.unhandledRequests).toEqual([]);

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
  const navigation = menu.getByRole('navigation', { name: 'Menu', exact: true });
  const signOut = navigation.getByRole('button', { name: 'Sign out', exact: true });
  await expect(navigation.getByRole('button').last()).toHaveAccessibleName('Sign out');
  await expect(signOut).toBeInViewport({ ratio: 1 });
  const pending = Promise.withResolvers<void>();
  let requests = 0;
  await page.route('**/api/auth/logout', async route => {
    requests++;
    await pending.promise;
    await route.fallback();
  });
  try {
    await signOut.click();
    await expect(signOut).toBeDisabled();
    await expect(navigation).toBeVisible();
  } finally {
    pending.resolve();
  }
  await expect(page.getByRole('heading', { name: 'Welcome to OMI Studio!' })).toBeVisible();
  expect(requests).toBe(1);
});

test('an OJS manuscript waits for sign-in and opens automatically afterwards', async ({ page }) => {
  const api = await installMockStudioApi(page);
  let handoffRequests = 0;

  await page.route('**/integrations/ojs/handoff/pending-login-token', async (route) => {
    handoffRequests += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        protocol: 'omi-integration/1',
        profile: 'omi-integration/1/ojs',
        submission: {
          externalId: '115',
          primaryLocale: 'en',
          title: { en: 'Pending OJS article' },
        },
        sourceDocument: {
          kind: 'docx',
          paragraphs: [{ text: 'Opened after Studio sign-in.' }],
        },
      }),
    });
  });

  await page.goto('/?omiOjsLaunch=pending-login-token');
  await expect(page.getByText('OJS manuscript waiting to open', { exact: true })).toBeVisible();
  expect(handoffRequests).toBe(0);

  await fillStudioField(page.getByLabel('Email address'), 'editor@example.test');
  await fillStudioField(page.getByLabel('Password'), 'correct-horse-battery-staple');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  await expect(page.getByText('Opened after Studio sign-in.', { exact: true })).toBeVisible();
  expect(handoffRequests).toBe(1);
  await expect(page).not.toHaveURL(/omiOjsLaunch/);
  expect(api.unhandledRequests).toEqual([]);
});

test('a pending OJS launch survives an external authentication round trip', async ({ page }) => {
  await installMockStudioApi(page);

  await page.goto('/?omiOjsLaunch=pending-federated-token');
  await expect(page.getByText('OJS manuscript waiting to open', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() =>
    sessionStorage.getItem('omi:pending-external-launch'),
  )).not.toBeNull();

  // Simulate a federated provider returning to the Studio origin without the
  // original OJS query string. Bootstrap must restore the pending launch before
  // AuthGate and StudioApplication inspect the URL.
  await page.goto('/');

  await expect(page).toHaveURL(/omiOjsLaunch=pending-federated-token/);
  await expect(page.getByText('OJS manuscript waiting to open', { exact: true })).toBeVisible();
});

test('signing out isolates all open tabs and restores only the returning account on this device', async ({ page }) => {
  test.setTimeout(120_000);
  await installMockStudioApi(page);
  await signInToStudio(page);
  const openStudy = async (title: string) => page.evaluate(async title => {
    const { createAndOpenBlankOmiDocument } = await import('/src/app/newDocumentActions.ts');
    return createAndOpenBlankOmiDocument({ kind: 'study', locale: 'en', title }).id;
  }, title);
  const signOut = async () => {
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    const menu = page.getByRole('dialog', { name: 'Menu', exact: true });
    await menu.getByRole('navigation', { name: 'Menu', exact: true })
      .getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByLabel('Email address', { exact: true })).toBeEditable();
  };
  const signIn = async (id: string) => {
    await installMockStudioApi(page, { identity: { id, fullName: 'Test Reader' } });
    await fillStudioField(page.getByLabel('Email address', { exact: true }), 'editor@example.test');
    await fillStudioField(page.getByLabel('Password', { exact: true }), 'correct-horse-battery-staple');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  };
  const workspace = async () => page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { getRestoredDesktopSession } = await import('/src/app/lastSessionPersistence.ts');
    const state = useStudioStore.getState();
    return { open: state.hasOpenDocument, id: state.manuscript.id, pending: !!state.pendingChangeSet,
      tabs: getRestoredDesktopSession()?.tabs.map(tab => tab.manuscriptId) ?? [] };
  });
  const assets = (write?: number) => page.evaluate(async write => {
    const { putAssetPayload, getAssetPayload } = await import('/src/services/assetRepository.ts');
    if (write) await putAssetPayload('shared-id', 'image', new Uint8Array([write]));
    return (await getAssetPayload('shared-id', 'image'))?.[0];
  }, write);
  expect(await assets(1)).toBe(1);
  const first = await openStudy('Account A first study');
  const second = await openStudy('Account A second study');
  await signOut();
  const empty = { open: false, id: expect.any(String), pending: false, tabs: [] };
  expect(await workspace()).toEqual(empty);
  expect([first, second]).not.toContain((await workspace()).id);
  await signIn('user:another-editor');
  const closed = page.getByRole('heading', { name: 'No document is open' });
  await expect(closed).toBeVisible();
  expect(await workspace()).toEqual(empty);
  await page.reload();
  await expect(closed).toBeVisible();
  expect(await assets()).toBeUndefined();
  expect(await assets(2)).toBe(2);
  const third = await openStudy('Account B study');
  await signOut();
  await signIn('user:e2e-editor');
  await expect(page.locator('section.editor')).toBeVisible();
  expect(await assets()).toBe(1);
  expect(await workspace()).toEqual({ open: true, id: second, pending: false, tabs: [first, second] });
  await signOut();
  await signIn('user:another-editor');
  await expect(page.locator('section.editor')).toBeVisible();
  expect(await assets()).toBe(2);
  expect(await workspace()).toEqual({ open: true, id: third, pending: false, tabs: [third] });
});

test('a late restore and a failed logout request cannot expose the previous account', async ({ page }) => {
  test.setTimeout(120_000);
  await installMockStudioApi(page, { authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resumeLastSessionPersistence } = await import('/src/app/lastSessionPersistence.ts');
    useStudioStore.getState().setTitle('Private recovery fixture');
    await resumeLastSessionPersistence();
  });
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    let delayed = false;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === 'session' && key === 'last-session' && !delayed) {
        delayed = true;
        Object.defineProperty(request, 'onsuccess', { set(handler: () => void) {
          request.addEventListener('success', () => {
            window.addEventListener('finish-old-read', () => handler.call(request), { once: true });
          });
        } });
      }
      return request;
    };
  });
  await page.reload();
  await page.route('**/api/auth/logout', route => route.fulfill({ status: 503, json: {} }));
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByLabel('Email address', { exact: true })).toBeEditable();
  await installMockStudioApi(page, { identity: { id: 'user:second', fullName: 'Second user' } });
  await fillStudioField(page.getByLabel('Email address', { exact: true }), 'second@example.test');
  await fillStudioField(page.getByLabel('Password', { exact: true }), 'correct-horse-battery-staple');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  const result = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resumeLastSessionPersistence } = await import('/src/app/lastSessionPersistence.ts');
    const id = useStudioStore.getState().manuscript.id;
    window.dispatchEvent(new Event('finish-old-read'));
    await resumeLastSessionPersistence();
    return { sameDocument: useStudioStore.getState().manuscript.id === id, title: useStudioStore.getState().manuscript.title };
  });
  expect(result.sameDocument).toBe(true);
  expect(result.title).not.toBe('Private recovery fixture');
  await expect(page.locator('.desktop-document-tabs').getByRole('tab')).toHaveCount(1);
});

test('unowned recovery is retained privately and a sign-out locks the other Studio window', async ({ context, page }) => {
  test.setTimeout(120_000);
  await installMockStudioApi(page, { authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { resumeLastSessionPersistence } = await import('/src/app/lastSessionPersistence.ts');
    const { createBlankManuscript } = await import('/src/document/createBlankManuscript.ts');
    useStudioStore.getState().setTitle('Owned study');
    await resumeLastSessionPersistence();
    const manuscript = createBlankManuscript({ kind: 'study', locale: 'en', title: 'Unowned legacy study' });
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('omi-studio-session', 1);
      open.onupgradeneeded = () => { open.result.createObjectStore('session'); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('session', 'readwrite');
        tx.objectStore('session').put({ version: 1, manuscript, savedAt: '2026-01-01T00:00:00Z' }, 'last-session');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  const other = await context.newPage();
  await installMockStudioApi(other, { authenticated: true });
  await other.goto('/');
  await expect(other.getByRole('tab', { name: 'Owned study' })).toBeVisible();
  await page.evaluate(async () => {
    const { useAuthStore } = await import('/src/store/authStore.ts');
    await useAuthStore.getState().logout();
  });
  await expect(other.getByLabel('Email address', { exact: true })).toBeEditable();
  await expect(other.locator('section.editor')).toHaveCount(0);
  await installMockStudioApi(other, { authenticated: true, identity: { id: 'user:third', fullName: 'New user' } });
  await other.reload();
  await expect(other.getByRole('heading', { name: 'No document is open' })).toBeVisible();
  expect(await other.evaluate(() => new Promise<string>((resolve, reject) => {
    const open = indexedDB.open('omi-studio-session', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction('session').objectStore('session').get('last-session');
      read.onsuccess = () => { open.result.close(); resolve(read.result.manuscript.title); };
      read.onerror = () => reject(read.error);
    };
  }))).toBe('Unowned legacy study');
});
