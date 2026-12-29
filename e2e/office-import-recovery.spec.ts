import { expect, test, type Page } from '@playwright/test';
import { mockSessionStorage, installMockStudioApi } from './support/mockStudioApi';
import { createCrashBrowser } from './support/crashBrowser';

const FIXTURE_ROUTE = '/__office-recovery-test';
const SESSION_KEY = 'last-session';
const JOURNAL_KEY = 'office-import-recovery-v1';

// A transaction regression must fail on its first attempt, not be hidden by retries.
test.describe.configure({ retries: 0 });

// Same origin, real IndexedDB, no app-level autosave while arranging the
// interruption. No production test hook and no mocked database methods.
async function openFixturePage(page: Page, baseURL?: string) {
  await page.route('**' + FIXTURE_ROUTE, route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Office recovery fixture</title>',
  }));
  await page.goto(baseURL ? new URL(FIXTURE_ROUTE, baseURL).href : FIXTURE_ROUTE);
}

async function seedRecovery(page: Page, mode: 'prepared' | 'committed-first-open' | 'damaged') {
  return page.evaluate(async ({ mode, database: dbName, closed }) => {
    const { createBlankManuscript } = await import('/src/document/createBlankManuscript.ts');
    const { createOfficeRecoveryRecord, sessionStorageGeneration, recoverySessionDigest } = await import('/src/services/officeImportRecovery.ts');
    const { validateStudioManuscript } = await import('/src/services/manuscriptValidation.ts');
    const { executeOfficeRecoveryTransaction } = await import('/src/app/lastSessionPersistence.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => { request.result.createObjectStore('session'); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const prior = createBlankManuscript({ kind: 'study', locale: 'en', title: 'Prior browser work' });
      const candidate = createBlankManuscript({ kind: 'study', locale: 'en', title: 'Recovered browser import' });
      const snapshot = (manuscript: typeof prior) => ({
        version: 2 as const, manuscript, selectedSectionId: manuscript.sections[0]?.id ?? null,
        desktopSession: null, savedAt: new Date().toISOString(),
      });
      const before = mode === 'committed-first-open' ? null : snapshot(prior);
      if (before) await executeOfficeRecoveryTransaction(db, {
        kind: 'save-session', expected: sessionStorageGeneration(null, null), session: before,
      });
      const after = snapshot(candidate);
      const record = createOfficeRecoveryRecord(recoverySessionDigest(before), 'sha256:' + 'c'.repeat(64),
        await validateStudioManuscript(candidate), after);
      await executeOfficeRecoveryTransaction(db, { kind: 'prepare', record });
      if (mode === 'committed-first-open') {
        const closedToken = '1:browser-test-' + crypto.randomUUID();
        localStorage.setItem(closed, closedToken);
        await executeOfficeRecoveryTransaction(db, {
          kind: 'commit', id: record.id, recordDigest: record.recordDigest, closedToken,
        });
      }
      if (mode === 'damaged') {
        // Deliberate fault injection at the persistence boundary.
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction('session', 'readwrite');
          transaction.objectStore('session').put({ ...record, recordDigest: 'damaged' }, 'office-import-recovery-v1');
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(transaction.error);
        });
      }
      return { priorId: prior.id, candidateId: candidate.id, transactionId: record.id };
    } finally { db.close(); }
  }, { mode, ...mockSessionStorage(page) });
}

async function readPersisted(page: Page) {
  return page.evaluate(async ({ dbName, sessionKey, journalKey }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ manuscriptId: string | null; journalPresent: boolean }>((resolve, reject) => {
        const transaction = db.transaction('session', 'readonly');
        const store = transaction.objectStore('session');
        const session = store.get(sessionKey), journal = store.get(journalKey);
        transaction.oncomplete = () => resolve({
          manuscriptId: session.result?.manuscript?.id ?? null, journalPresent: journal.result != null,
        });
        transaction.onabort = () => reject(transaction.error);
      });
    } finally { db.close(); }
  }, { dbName: mockSessionStorage(page).database, sessionKey: SESSION_KEY, journalKey: JOURNAL_KEY });
}

async function activeManuscriptId(page: Page) {
  return page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const state = useStudioStore.getState();
    return state.hasOpenDocument ? state.manuscript.id : null;
  });
}

test('real IndexedDB serializes competing session writes in two browser tabs', async ({ context, page }) => {
  await openFixturePage(page);
  await seedRecovery(page, 'prepared');
  const other = await context.newPage();
  await openFixturePage(other);
  const capture = (target: Page) => target.evaluate(async dbName => {
    const { sessionStorageGeneration } = await import('/src/services/officeImportRecovery.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<ReturnType<typeof sessionStorageGeneration>>((resolve, reject) => {
        const transaction = db.transaction('session', 'readonly');
        const store = transaction.objectStore('session');
        const session = store.get('last-session'), journal = store.get('office-import-recovery-v1');
        transaction.oncomplete = () => resolve(sessionStorageGeneration(session.result, journal.result));
        transaction.onabort = () => reject(transaction.error);
      });
    } finally { db.close(); }
  }, mockSessionStorage(target).database);
  const [generationA, generationB] = await Promise.all([capture(page), capture(other)]);
  expect(generationA).toEqual(generationB);
  const write = (target: Page, title: string, expected: typeof generationA) => target.evaluate(async ({ title, expected, dbName }) => {
    const { createBlankManuscript } = await import('/src/document/createBlankManuscript.ts');
    const { executeOfficeRecoveryTransaction } = await import('/src/app/lastSessionPersistence.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const manuscript = createBlankManuscript({ kind: 'study', locale: 'en', title });
      await executeOfficeRecoveryTransaction(db, {
        kind: 'save-session', expected,
        session: { version: 2, manuscript, desktopSession: null,
          selectedSectionId: manuscript.sections[0]?.id ?? null, savedAt: new Date().toISOString() },
      });
      return { status: 'committed', id: manuscript.id };
    } catch (error) {
      return { status: error instanceof Error ? error.message : String(error), id: null };
    } finally { db.close(); }
  }, { title, expected, dbName: mockSessionStorage(target).database });
  const outcomes = await Promise.all([write(page, 'Tab A', generationA), write(other, 'Tab B', generationB)]);
  expect(outcomes.map(result => result.status).sort()).toEqual(['SESSION_STORAGE_CONFLICT', 'committed']);
  const winner = outcomes.find(result => result.status === 'committed')!;
  expect(await readPersisted(page)).toEqual({ manuscriptId: winner.id, journalPresent: true });
});

test('prepared Office journal survives closing the originating page and resumes via startup review', async ({ context, page }) => {
  await openFixturePage(page);
  const fixture = await seedRecovery(page, 'prepared');
  expect(await readPersisted(page)).toEqual({ manuscriptId: fixture.priorId, journalPresent: true });
  await page.close();
  const restored = await context.newPage();
  await installMockStudioApi(restored, { authenticated: true });
  await restored.goto('/');
  const review = restored.locator('[data-office-recovery="pending"]');
  await expect(review).toBeVisible();
  expect(await activeManuscriptId(restored)).toBe(fixture.priorId);
  await review.getByRole('button', { name: 'Recover import', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect.poll(() => activeManuscriptId(restored)).toBe(fixture.candidateId);
  expect(await readPersisted(restored)).toEqual({ manuscriptId: fixture.candidateId, journalPresent: false });
  await restored.reload({ waitUntil: 'domcontentloaded' });
  await expect.poll(() => activeManuscriptId(restored)).toBe(fixture.candidateId);
});

test('committed first-open import survives an interrupted installation with a retained close token', async ({ context, page }) => {
  await openFixturePage(page);
  const fixture = await seedRecovery(page, 'committed-first-open');
  expect(await readPersisted(page)).toEqual({ manuscriptId: fixture.candidateId, journalPresent: false });
  expect(await page.evaluate(key => localStorage.getItem(key), mockSessionStorage(page).closed)).toMatch(/^1:browser-test-/);
  await page.close();
  const restored = await context.newPage();
  await installMockStudioApi(restored, { authenticated: true });
  await restored.goto('/');
  await expect.poll(() => activeManuscriptId(restored)).toBe(fixture.candidateId);
  await expect.poll(() => restored.evaluate(key => localStorage.getItem(key), mockSessionStorage(restored).closed)).toBeNull();
  await expect(restored.locator('[data-office-recovery]')).toHaveCount(0);
});

test('damaged Office journal requires confirmation and leaves the previous saved manuscript intact', async ({ context, page }) => {
  await openFixturePage(page);
  const fixture = await seedRecovery(page, 'damaged');
  await page.close();
  const restored = await context.newPage();
  await installMockStudioApi(restored, { authenticated: true });
  await restored.goto('/');
  const review = restored.locator('[data-office-recovery="corrupt"]');
  await expect(review).toBeVisible();
  const discard = review.getByRole('button', { name: 'Delete damaged import journal', exact: true });
  await expect(discard).toBeDisabled();
  await expect(review.getByRole('button', { name: 'Recover import', exact: true })).toHaveCount(0);
  expect(await readPersisted(restored)).toEqual({ manuscriptId: fixture.priorId, journalPresent: true });
  await review.getByRole('checkbox').check();
  await discard.click();
  await expect(review).toHaveCount(0);
  expect(await readPersisted(restored)).toEqual({ manuscriptId: fixture.priorId, journalPresent: false });
  expect(await activeManuscriptId(restored)).toBe(fixture.priorId);
});

// Unlike Page.crash on the shared Playwright connection, this kills the
// independent browser process and reconnects to a fresh process using the
// same real profile. No storage state export, graceful shutdown, or replay.
for (const mode of ['prepared', 'committed-first-open'] as const) {
  test(`browser process crash after ${mode} storage boundary preserves Office recovery`, async ({ baseURL }) => {
    if (!baseURL) throw new Error('Missing Studio baseURL');
    const crashBrowser = await createCrashBrowser();
    try {
      const page = await crashBrowser.start();
      await openFixturePage(page, baseURL);
      const fixture = await seedRecovery(page, mode);
      const expectedBefore = mode === 'prepared'
        ? { manuscriptId: fixture.priorId, journalPresent: true }
        : { manuscriptId: fixture.candidateId, journalPresent: false };
      expect(await readPersisted(page)).toEqual(expectedBefore);
      await crashBrowser.crash();
      const restored = await crashBrowser.start();
      // Verify the exact on-disk boundary before starting application autosave.
      await openFixturePage(restored, baseURL);
      expect(await readPersisted(restored)).toEqual(expectedBefore);
      await installMockStudioApi(restored, { authenticated: true });
      await restored.goto(new URL('/', baseURL).href);
      if (mode === 'prepared') {
        const review = restored.locator('[data-office-recovery="pending"]');
        await expect(review).toBeVisible();
        expect(await activeManuscriptId(restored)).toBe(fixture.priorId);
        expect(await readPersisted(restored)).toEqual(expectedBefore);
        await review.getByRole('button', { name: 'Recover import', exact: true }).click();
        await expect(review).toHaveCount(0);
      }
      await expect.poll(() => activeManuscriptId(restored)).toBe(fixture.candidateId);
      expect(await readPersisted(restored)).toEqual({ manuscriptId: fixture.candidateId, journalPresent: false });
      await expect.poll(() => restored.evaluate(key => localStorage.getItem(key), mockSessionStorage(restored).closed)).toBeNull();
      await expect(restored.locator('[data-office-recovery]')).toHaveCount(0);
    } finally { await crashBrowser.dispose(); }
  });
}

test('real IndexedDB abort after both commit requests succeed leaves both recovery keys unchanged', async ({ context, page }) => {
  await openFixturePage(page);
  const fixture = await seedRecovery(page, 'prepared');
  const result = await page.evaluate(async dbName => {
    const { decideOfficeRecovery } = await import('/src/services/officeImportRecovery.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ successfulWrites: number; outcome: string }>((resolve, reject) => {
        const transaction = db.transaction('session', 'readwrite');
        const store = transaction.objectStore('session');
        const session = store.get('last-session'), journal = store.get('office-import-recovery-v1');
        let successfulWrites = 0;
        journal.onsuccess = () => {
          try {
            const record = journal.result;
            const decision = decideOfficeRecovery(session.result, record, {
              kind: 'commit', id: record.id, recordDigest: record.recordDigest, closedToken: null,
            });
            if (decision.kind !== 'commit') throw new Error('Expected commit decision');
            const put = store.put(decision.session, 'last-session');
            const remove = store.delete('office-import-recovery-v1');
            const observe = () => {
              successfulWrites++;
              // Both requests have succeeded but the transaction itself
              // has not committed. Abort inside the last request callback.
              if (successfulWrites === 2) transaction.abort();
            };
            put.onsuccess = observe;
            remove.onsuccess = observe;
          } catch (error) { reject(error); transaction.abort(); }
        };
        transaction.oncomplete = () => reject(new Error('Fault-injected transaction unexpectedly committed'));
        transaction.onabort = () => resolve({ successfulWrites, outcome: 'aborted' });
      });
    } finally { db.close(); }
  }, mockSessionStorage(page).database);
  expect(result).toEqual({ successfulWrites: 2, outcome: 'aborted' });
  // Read through another tab, not through the aborted transaction or cache.
  const observer = await context.newPage();
  await openFixturePage(observer);
  expect(await readPersisted(observer)).toEqual({ manuscriptId: fixture.priorId, journalPresent: true });
  await page.close();
  await installMockStudioApi(observer, { authenticated: true });
  await observer.goto('/');
  const review = observer.locator('[data-office-recovery="pending"]');
  await expect(review).toBeVisible();
  await review.getByRole('button', { name: 'Recover import', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect.poll(() => activeManuscriptId(observer)).toBe(fixture.candidateId);
  expect(await readPersisted(observer)).toEqual({ manuscriptId: fixture.candidateId, journalPresent: false });
});

test('live Studio editor restores an acknowledged autosave after browser process termination', async ({ baseURL }) => {
  if (!baseURL) throw new Error('Missing Studio baseURL');
  const crashBrowser = await createCrashBrowser();
  try {
    const page = await crashBrowser.start();
    await installMockStudioApi(page, { authenticated: true });
    await page.goto(new URL('/', baseURL).href);
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    const editor = page.locator('.omi-tiptap-editor[contenteditable="true"]').first();
    await expect(editor).toBeVisible();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    const sentinel = 'RendererCrashRecoverySentinel';
    await page.keyboard.insertText(sentinel);
    await expect(editor).toContainText(sentinel);
    const manuscriptId = await activeManuscriptId(page);
    expect(manuscriptId).not.toBeNull();
    // Observe a completed real readonly transaction rather than sleeping
    // for the debounce interval or relying on a pagehide save.
    await expect.poll(() => page.evaluate(async ({ manuscriptId, sentinel, dbName }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<boolean>((resolve, reject) => {
          const transaction = db.transaction('session', 'readonly');
          const request = transaction.objectStore('session').get('last-session');
          transaction.oncomplete = () => resolve(request.result?.manuscript?.id === manuscriptId
            && JSON.stringify(request.result.manuscript).includes(sentinel));
          transaction.onabort = () => reject(transaction.error);
        });
      } finally { db.close(); }
    }, { manuscriptId, sentinel, dbName: mockSessionStorage(page).database })).toBe(true);
    await crashBrowser.crash();
    const restored = await crashBrowser.start();
    await installMockStudioApi(restored, { authenticated: true });
    await restored.goto(new URL('/', baseURL).href);
    const restoredEditor = restored.locator('.omi-tiptap-editor[contenteditable="true"]').first();
    await expect(restoredEditor).toBeVisible();
    await expect(restoredEditor).toContainText(sentinel);
    expect(await activeManuscriptId(restored)).toBe(manuscriptId);
  } finally { await crashBrowser.dispose(); }
});

test('explicit native-save recovery checkpoint commits current manuscript before acknowledgement', async ({ page }) => {
  await openFixturePage(page);
  const expected = await page.evaluate(async ({ owner, database: dbName }) => {
    const { initializeLastSessionPersistence, flushNativeSaveRecoveryCheckpoint } = await import('/src/app/lastSessionPersistence.ts');
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createBlankManuscript } = await import('/src/document/createBlankManuscript.ts');
    await initializeLastSessionPersistence(owner);
    useStudioStore.getState().loadManuscript(createBlankManuscript({ kind: 'study', locale: 'en', title: 'Before native save' }));
    useStudioStore.getState().setTitle('Checkpoint before native write');
    const manuscript = useStudioStore.getState().manuscript;
    await flushNativeSaveRecoveryCheckpoint(manuscript);
    // Independent read of the actual IndexedDB record immediately after
    // acknowledgement, not polling the debounce or mocking storage.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const persisted = await new Promise<{ id: string; title: string }>((resolve, reject) => {
        const transaction = db.transaction('session', 'readonly');
        const request = transaction.objectStore('session').get('last-session');
        transaction.oncomplete = () => resolve({ id: request.result.manuscript.id, title: request.result.manuscript.title });
        transaction.onabort = () => reject(transaction.error);
      });
      useStudioStore.getState().setTitle('Newer edit');
      let staleRejected = false;
      try { await flushNativeSaveRecoveryCheckpoint(manuscript); }
      catch { staleRejected = true; }
      return { id: manuscript.id, persisted, staleRejected };
    } finally { db.close(); }
  }, mockSessionStorage(page));
  expect(expected.persisted).toEqual({ id: expected.id, title: 'Checkpoint before native write' });
  expect(expected.staleRejected).toBe(true);
});

test('native-save recovery checkpoint refuses to consume an unresolved Office journal', async ({ page }) => {
  await openFixturePage(page);
  const fixture = await seedRecovery(page, 'prepared');
  const rejected = await page.evaluate(async ({ owner }) => {
    const { initializeLastSessionPersistence, flushNativeSaveRecoveryCheckpoint, startupOfficeRecovery } = await import('/src/app/lastSessionPersistence.ts');
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    await initializeLastSessionPersistence(owner);
    if (startupOfficeRecovery.getSnapshot().status !== 'pending') throw new Error('Expected pending Office journal');
    try { await flushNativeSaveRecoveryCheckpoint(useStudioStore.getState().manuscript); }
    catch { return true; }
    return false;
  }, mockSessionStorage(page));
  expect(rejected).toBe(true);
  expect(await readPersisted(page)).toEqual({ manuscriptId: fixture.priorId, journalPresent: true });
});
