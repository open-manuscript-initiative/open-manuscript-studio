import { expect, test, type Page } from '@playwright/test';
import { installMockStudioApi } from './support/mockStudioApi';

const FIXTURE_ROUTE = '/__office-recovery-test';
const DB_NAME = 'omi-studio-session';
const SESSION_KEY = 'last-session';
const JOURNAL_KEY = 'office-import-recovery-v1';

// Same origin, real IndexedDB, no app-level autosave while arranging the
// interruption. No production test hook and no mocked database methods.
async function openFixturePage(page: Page) {
  await page.route('**' + FIXTURE_ROUTE, route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Office recovery fixture</title>',
  }));
  await page.goto(FIXTURE_ROUTE);
}

async function seedRecovery(page: Page, mode: 'prepared' | 'committed-first-open' | 'damaged') {
  return page.evaluate(async mode => {
    const { createBlankManuscript } = await import('/src/document/createBlankManuscript.ts');
    const { createOfficeRecoveryRecord, sessionStorageGeneration, recoverySessionDigest } = await import('/src/services/officeImportRecovery.ts');
    const { validateStudioManuscript } = await import('/src/services/manuscriptValidation.ts');
    const { executeOfficeRecoveryTransaction } = await import('/src/app/lastSessionPersistence.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('omi-studio-session', 1);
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
        localStorage.setItem('omi:document-closed', closedToken);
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
  }, mode);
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
  }, { dbName: DB_NAME, sessionKey: SESSION_KEY, journalKey: JOURNAL_KEY });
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
  const write = (target: Page, title: string) => target.evaluate(async title => {
    const { createBlankManuscript } = await import('/src/document/createBlankManuscript.ts');
    const { sessionStorageGeneration } = await import('/src/services/officeImportRecovery.ts');
    const { executeOfficeRecoveryTransaction } = await import('/src/app/lastSessionPersistence.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('omi-studio-session', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const expected = await new Promise<ReturnType<typeof sessionStorageGeneration>>((resolve, reject) => {
        const transaction = db.transaction('session', 'readonly');
        const store = transaction.objectStore('session');
        const session = store.get('last-session'), journal = store.get('office-import-recovery-v1');
        transaction.oncomplete = () => resolve(sessionStorageGeneration(session.result, journal.result));
        transaction.onabort = () => reject(transaction.error);
      });
      // Hold the observed generation until both distinct pages have read it.
      const manuscript = createBlankManuscript({ kind: 'study', locale: 'en', title });
      const channel = new BroadcastChannel('office-recovery-race');
      try {
        await new Promise<void>((resolve, reject) => {
          const interval = setInterval(() => channel.postMessage('ready'), 25);
          const timeout = setTimeout(() => { clearInterval(interval); reject(new Error('Peer did not reach the race barrier')); }, 10_000);
          channel.onmessage = event => {
            if (event.data !== 'ready' && event.data !== 'ack') return;
            channel.postMessage('ack');
            clearInterval(interval); clearTimeout(timeout); resolve();
          };
          channel.postMessage('ready');
        });
        await executeOfficeRecoveryTransaction(db, {
          kind: 'save-session', expected,
          session: { version: 2, manuscript, desktopSession: null,
            selectedSectionId: manuscript.sections[0]?.id ?? null, savedAt: new Date().toISOString() },
        });
        return { status: 'committed', id: manuscript.id };
      } finally { channel.close(); }
    } catch (error) {
      return { status: error instanceof Error ? error.message : String(error), id: null };
    } finally { db.close(); }
  }, title);
  const outcomes = await Promise.all([write(page, 'Tab A'), write(other, 'Tab B')]);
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
  expect(await page.evaluate(() => localStorage.getItem('omi:document-closed'))).toMatch(/^1:browser-test-/);
  await page.close();
  const restored = await context.newPage();
  await installMockStudioApi(restored, { authenticated: true });
  await restored.goto('/');
  await expect.poll(() => activeManuscriptId(restored)).toBe(fixture.candidateId);
  await expect.poll(() => restored.evaluate(() => localStorage.getItem('omi:document-closed'))).toBeNull();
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
