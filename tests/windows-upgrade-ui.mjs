// Real installed WebView2, not a simulated Tauri bridge or an Edge test profile.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, expect } from '@playwright/test';
import { reattachSeedBrowser, waitForStudioPage } from './windows-studio-page.mjs';
import { researchUpgrade } from './research-upgrade.mjs';
import { parseOmiJson } from '../src/services/omiPortableFormat.ts';

const [, , port, phase, started, fixture, checkpoint, ...documents] = process.argv;
assert.ok(['seed', 'old-restart', 'upgrade', 'new-restart'].includes(phase));
assert.ok(Number.isSafeInteger(Number(started)));
const origin = 'http://tauri.localhost';
const endpoint = `http://127.0.0.1:${port}`;
const legacy = {
  'omi-studio-ui-locale-registry-version': '4',
  'omi-studio-ui-enabled-locales': '["de","hu"]',
  'omi-studio-ui-locale': 'de',
};
// All three are real keys present in the pinned release and in the candidate.
const preferences = {
  'omi-studio-enabled-manuscript-languages': '["it"]',
  'omi-studio-enabled-metadata-languages': '["nl"]',
  'omi.device-storage-mode.v1:upgrade-regression': 'own-device',
};
const profileKey = 'omi-studio-ui-installation-v1';
const source = await readFile(fixture, 'utf8');
const manuscript = JSON.parse(source);
// Reproduce the pinned release's wire-to-session representation. Its parser
// removed tombstone wire IDs and restored revision actors from change sets.
// Do not use the candidate's migration code to prepare the old persisted state.
function oldSessionManuscript(doc) {
  const { publicationSignatures: _signatures, ...value } = doc;
  return {
    ...value,
    tombstones: value.tombstones.map(({ id: _wireId, ...tombstone }) => tombstone),
    revisionHistory: {
      ...value.revisionHistory,
      revisions: value.revisionHistory.revisions.map(revision => (
        revision.actorAgentId === undefined && typeof revision.changeSet?.actorAgentId === 'string'
          ? { ...revision, actorAgentId: revision.changeSet.actorAgentId } : revision
      )),
    },
  };
}
const picker = page => page.locator('.auth-language-switcher select');
const dialog = page => page.locator('.ui-setup');
const heading = page => page.locator('.auth-login-header h1');

async function getValues(page, keys) {
  return page.evaluate(names => Object.fromEntries(names.map(key =>
    [key, globalThis.localStorage.getItem(key)])), keys);
}

async function checkPreferences(page, expected) {
  assert.deepEqual(await getValues(page, Object.keys(expected)), expected);
}

async function checkLocale(page, locale, restricted) {
  await expect(picker(page)).toHaveValue(locale, { timeout: 20000 });
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(heading(page)).toContainText(locale === 'de' ? 'Willkommen' : 'Üdvözöljük');
  if (restricted) {
    await expect(dialog(page)).toHaveCount(0);
    const codes = await picker(page).locator('option:not([value=manage])')
      .evaluateAll(rows => rows.map(row => row.value).sort());
    assert.deepEqual(codes, ['de', 'hu']);
    const saved = await page.evaluate(key => JSON.parse(globalThis.localStorage.getItem(key)), profileKey);
    assert.deepEqual(saved, { locales: ['de', 'hu'], active: locale });
  }
}

// Read/write the old application's own session object store. Do not silently
// create a replacement store if the installed application's profile was lost.
async function session(page, seed = null) {
  return page.evaluate(value => new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open('omi-studio-session');
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('Session database blocked'));
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction('session', value ? 'readwrite' : 'readonly');
        const store = tx.objectStore('session');
        const operation = value ? store.put(value, 'last-session') : store.get('last-session');
        tx.oncomplete = () => { db.close(); resolve(operation.result); };
        tx.onabort = () => { db.close(); reject(tx.error ?? Error('Session transaction aborted')); };
      } catch (error) { db.close(); reject(error); }
    };
  }), seed);
}

// Compare substantive contents, not mutable autosave timestamps, optional new
// fields, or internal storage implementation details introduced in the upgrade.
function projection(doc) {
  return {
    id: doc.id, title: doc.title, locale: doc.locale, head: doc.headRevisionId,
    sections: doc.sections.map(section => ({ id: section.id, title: section.title,
      blocks: section.blocks.map(block => ({ id: block.id, type: block.type, content: block.content })) })),
    revisions: doc.revisionHistory.revisions.map(revision => revision.id),
    notes: doc.annotations?.map(note => ({ id: note.id, body: note.body })) ?? [],
  };
}

async function restoredSession(page) {
  // The actual application must have restored and autosaved the old session in
  // this process. Merely finding our seed unchanged in IndexedDB is not enough.
  await expect.poll(async () => {
    const value = await session(page);
    return value?.manuscript?.id === manuscript.id && Date.parse(value.savedAt) >= Number(started);
  }, { timeout: 20000 }).toBe(true);
  const saved = await session(page);
  assert.equal(saved.version, 2);
  assert.equal(saved.selectedSectionId, manuscript.sections[0].id);
  return projection(saved.manuscript);
}

async function connect() {
  const deadline = Date.now() + 45000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(endpoint + '/json/version', { signal: AbortSignal.timeout(1500) });
      if (!response.ok) throw Error(`CDP HTTP ${response.status}`);
      const info = await response.json();
      assert.ok(info.webSocketDebuggerUrl, 'CDP version response has no WebSocket endpoint');
      const browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
      console.log(`${phase}: attached to installed WebView2 (${info.Browser ?? 'unknown runtime'})`);
      return { browser, socket: info.webSocketDebuggerUrl };
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw Error(`Installed WebView2 CDP endpoint unavailable in ${phase} on ${endpoint}`, { cause: lastError });
}

const connection = await connect();
try {
  const page = await waitForStudioPage(connection.browser, origin,
    phase === 'seed' ? () => reattachSeedBrowser(connection, port, chromium) : undefined);
  const context = page.context();

  page.on('console', message => {
    if (message.text().startsWith('UI pack installation')) console.log(phase, message.text().slice(0, 300));
  });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    if (url.origin === origin) console.error(phase, url.pathname, request.failure()?.errorText);
  });

  // Do not exercise live endpoints, submit credentials, or write to any server.
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return (['data:', 'blob:'].includes(url.protocol) ||
      [origin, 'http://ipc.localhost', 'http://asset.localhost'].includes(url.origin))
      ? route.continue() : route.abort();
  });

  if (phase === 'seed') {
    await expect(picker(page)).toBeVisible({ timeout: 20000 });
    assert.equal(await page.evaluate(key => globalThis.localStorage.getItem(key), profileKey), null);
    await researchUpgrade(page, true);
    // Set the historical storage format once on the historical installed app.
    // This models customized settings without needing a live account.
    await page.evaluate(values => {
      for (const [key, value] of Object.entries(values)) globalThis.localStorage.setItem(key, value);
      globalThis.localStorage.removeItem('omi:document-closed');
    }, { ...legacy, ...preferences, 'omi-studio-ui-locale': 'hu' });
    await page.reload();
    await checkLocale(page, 'hu', false);
    await picker(page).selectOption('de');
    await checkLocale(page, 'de', false);
    await checkPreferences(page, { ...legacy, ...preferences });
    await session(page, {
      version: 2, manuscript: oldSessionManuscript(manuscript), selectedSectionId: manuscript.sections[0].id,
      desktopSession: null, savedAt: '2000-01-01T00:00:00.000Z',
    });
  } else if (phase === 'old-restart') {
    await checkLocale(page, 'de', false);
    await checkPreferences(page, { ...legacy, ...preferences });
    assert.equal(await page.evaluate(key => globalThis.localStorage.getItem(key), profileKey), null);
    const actual = await restoredSession(page);
    assert.equal(actual.id, manuscript.id);
    assert.equal(actual.title, manuscript.title);
    assert.equal(actual.head, manuscript.headRevisionId);
    assert.ok(actual.sections.some(section => section.blocks.length));
    await writeFile(checkpoint, JSON.stringify(actual), 'utf8');
  } else {
    // Never seed data after installing the candidate. Verify pre-existing state.
    await checkPreferences(page, preferences);
    if (phase === 'upgrade') {
      await expect(dialog(page)).toBeVisible({ timeout: 20000 });
      const selected = await dialog(page).locator('input[type=checkbox]:checked')
        .evaluateAll(rows => rows.map(row => row.value).sort());
      assert.deepEqual(selected, ['de', 'hu']);
      await expect(dialog(page).locator('select')).toHaveValue('de');
      assert.equal(await page.evaluate(key => globalThis.localStorage.getItem(key), profileKey), null);
      // Accept without changing the existing choices; migration must preselect them.
      await dialog(page).locator('.ui-setup-actions button:last-child').click();
      const error = dialog(page).getByRole('alert');
      await expect(picker(page).or(error)).toBeVisible({ timeout: 20000 });
      if (await error.isVisible()) throw Error('Language migration failed: ' + await error.innerText());
      await checkLocale(page, 'de', true);
      await picker(page).selectOption('hu');
    }
    await checkLocale(page, 'hu', true);
    await checkPreferences(page, preferences);
    // An upgrade must retain the old owner's data without replaying or
    // rewriting an unowned recovery record on the logged-out screen.
    const retained = await session(page);
    assert.deepEqual(projection(retained.manuscript), JSON.parse(await readFile(checkpoint, 'utf8')));
    assert.ok(Date.parse(retained.savedAt) < Number(started));
    await expect(page.locator('section.editor')).toHaveCount(0);
    // Reopen both surviving files with the candidate's real portable OMI parser.
    assert.equal(documents.length, 2);
    for (const file of documents) {
      const reopened = parseOmiJson(await readFile(file, 'utf8'));
      assert.deepEqual(projection(reopened), projection(parseOmiJson(source)));
    }
  }
  await researchUpgrade(page);
  console.log('Verified research projects, archive preferences and native version-upgrade phase:', phase);
} finally {
  await connection.browser.close();
}
