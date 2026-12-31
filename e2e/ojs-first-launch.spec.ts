import { expect, test } from '@playwright/test';
import { mockSessionStorage, installMockStudioApi } from './support/mockStudioApi';

test('first OJS launch survives effect replay and a late saved-session restore', async ({ page }) => {
  await installMockStudioApi(page, { authenticated: true });
  await page.goto('/');
  await page.getByRole('button', { name: /^New OMI study/ }).click();
  await expect(page.locator('section.editor')).toBeVisible();
  // Seed the real session database with the blank document from this visit.
  await page.evaluate(async dbName => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('session', 'readwrite');
      transaction.objectStore('session').put({
        version: 1,
        manuscript: useStudioStore.getState().manuscript,
        selectedSectionId: null,
        savedAt: new Date().toISOString(),
      }, 'last-session');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, mockSessionStorage(page).database);

  await page.addInitScript(() => {
    const originalGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = originalGet.call(this, key);
      if (this.name === 'session' && key === 'last-session') {
        Object.defineProperty(request, 'onsuccess', {
          set(handler: (event: Event) => void) {
            request.addEventListener('success', () => {
              setTimeout(() => {
                handler.call(request, new Event('success'));
                document.documentElement.dataset.sessionRestoreFinished = 'true';
              }, 3500);
            });
          },
        });
      }
      return request;
    };
  });

  let requests = 0;
  await page.route('**/integrations/ojs/handoff/first-launch-token', async (route) => {
    requests += 1;
    await route.fulfill({
      status: requests === 1 ? 200 : 410,
      contentType: 'application/json',
      body: JSON.stringify(requests === 1 ? {
        protocol: 'omi-integration/1',
        profile: 'omi-integration/1/ojs',
        submission: { externalId: '42', primaryLocale: 'en', title: { en: 'Imported article' } },
        sourceDocument: { kind: 'docx', paragraphs: [{ text: 'First launch imported body.' }] },
      } : { error: { message: 'Token already consumed.' } }),
    });
  });

  await page.goto('/?omiOjsLaunch=first-launch-token');
  const body = page.locator('section.editor').getByText('First launch imported body.', { exact: true });
  await expect(body).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-session-restore-finished', 'true');
  await expect(body).toBeVisible();
  expect(requests).toBe(1);
  await expect(page).not.toHaveURL(/omiOjsLaunch/);
});

test('OJS keeps an uncertain comment off the manuscript until the editor assigns a selection', async ({ page }) => {
  await installMockStudioApi(page, { authenticated: true });
  await page.route('**/integrations/ojs/handoff/review-anchor-token', route => route.fulfill({ json: {
    protocol: 'omi-integration/1', profile: 'omi-integration/1/ojs',
    contributors: [{ name: { given: 'Sample', family: 'Author' } }],
    submission: { externalId: '44', primaryLocale: 'en', title: { en: 'Review anchors' } },
    sourceDocument: { kind: 'docx', paragraphs: [{ text: 'First paragraph.' }, { text: 'Rewritten paragraph.' }],
      reviewSnapshot: { title: 'Review anchors', authorIdentity: 'hidden', documentKind: 'article', keywords: [],
        blocks: [{ type: 'paragraph', text: 'First paragraph.', id: 'one' }, { type: 'paragraph', text: 'Old paragraph.', id: 'two' }],
        annotations: [{ id: 'private', type: 'comment', targetBlockId: 'two', targetText: 'Old', body: 'Check the wording',
          visibility: 'editor_only', status: 'open' }] } },
  } }));
  await page.goto('/?omiOjsLaunch=review-anchor-token');
  const second = page.locator('section.editor').getByText('Rewritten paragraph.', { exact: true });
  await expect(second).toBeVisible();
  const panel = page.locator('#omi-proofing-panel');
  await expect(panel.getByRole('status')).toContainText('The original location is uncertain');
  const attach = panel.getByRole('button', { name: 'Attach to selection' });
  await expect(attach).toBeDisabled();
  await expect(panel.getByText('Check the wording')).toHaveCount(1);
  await expect(panel.locator('.proofing-panel__comment-target')).toHaveCount(0);

  const saved = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const current = useStudioStore.getState();
    current.checkpoint('export');
    const pkg = await buildOmiContainer(useStudioStore.getState().manuscript);
    const reopened = await inspectOmiContainer(pkg.bytes);
    return { valid: [pkg.validForExport, reopened.validForImport], note: reopened.manuscript?.proofing?.pendingComments?.[0]?.body,
      errors: [...pkg.diagnostics, ...reopened.diagnostics].filter(item => item.severity === 'error') };
  });
  expect(saved).toEqual({ valid: [true, true], note: 'Check the wording', errors: [] });

  await second.click();
  await page.keyboard.press('Home');
  // The attach button is enabled as soon as the first letter is selected.
  // Wait for each selection transaction before extending the range again.
  const word = 'Rewritten';
  const preview = panel.locator('.proofing-panel__selection');
  for (let end = 1; end <= word.length; end++) {
    await page.keyboard.press('Shift+ArrowRight');
    await expect(preview).toHaveText(`“${word.slice(0, end)}”`);
  }
  await expect(attach).toBeEnabled();
  await attach.click();
  await expect(attach).toHaveCount(0);
  await expect(panel.locator('.proofing-panel__comment-target')).toHaveText('“Rewritten”');
  const assigned = await page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { buildOmiContainer } = await import('/src/services/omiContainer.ts');
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    useStudioStore.getState().checkpoint('export');
    const pkg = await buildOmiContainer(useStudioStore.getState().manuscript);
    const reopened = await inspectOmiContainer(pkg.bytes);
    if (!pkg.validForExport || !reopened.validForImport || !reopened.manuscript) throw new Error('Assigned comment did not round-trip');
    const manuscript = reopened.manuscript;
    const target = manuscript.sections.flatMap(section => section.blocks).find(block => block.content.includes('Rewritten'));
    const note = manuscript.annotations.find(item => item.id === 'ojs-review-private');
    return [note?.targetBlockId === target?.id, note?.visibility, note?.targetRange, manuscript.proofing?.pendingComments?.length ?? 0];
  });
  expect(assigned).toEqual([true, 'editor_only', { from: 0, to: 9 }, 0]);
});
