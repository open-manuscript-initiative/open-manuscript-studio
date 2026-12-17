import { expect, test, type Page, type Locator } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { loadVisualFixtureModules } from './support/visualFixture';
import { installMockStudioApi, signInToStudio } from './support/mockStudioApi';

const id = 'org.omi.palaeography';
test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.context().route(url => /^https?:$/.test(url.protocol) && url.origin !== origin,
    route => route.abort('blockedbyclient'));
  await installMockStudioApi(page);
  await page.route('**/api/v1/modules/policy?*', route => route.fulfill({ json: {
    workspaceId: 'default', revision: 1, enabledModuleIds: [id], activeModuleIds: [id],
  } }));
  await signInToStudio(page);
  await page.getByRole('button', { name: /^New OMI study/ }).click();
});

async function start(page: Page) {
  await page.locator('.focus-research-button').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  return page.getByRole('dialog', { name: 'Palaeography' });
}
async function scan(page: Page, leaf = 1) {
  const image = await page.evaluate(leaf => {
    const canvas = document.createElement('canvas');
    canvas.width = 820; canvas.height = 540;
    const c = canvas.getContext('2d')!;
    const shade = c.createLinearGradient(0, 0, 820, 540);
    shade.addColorStop(0, '#d6be97'); shade.addColorStop(1, '#fff3d4');
    c.fillStyle = shade; c.fillRect(0, 0, 820, 540);
    c.font = 'italic 36px serif'; c.fillStyle = '#64462f';
    c.fillText('Anno Domini', 64, 69);
    c.fillText(String(leaf), 738, 69);
    c.font = 'italic 30px serif';
    for (let i = 0; i < 4; i++) {
      const x = 70 + 115 * (i % 3), y = 132 + i * 95;
      c.strokeStyle = i === 1 ? '#937252' : '#4c362c';
      c.lineWidth = 3;
      c.beginPath(); c.moveTo(x, y + 22);
      for (let k = 0; k < 4; k++) {
        const a = x + k * 26;
        c.bezierCurveTo(a + 36, y - 10, a + 14, y - 15, a + 9, y + 20);
        c.quadraticCurveTo(a + 11, y + 35, a + 26, y + 22);
      }
      c.stroke(); c.fillStyle = '#593927';
      c.fillText('litterae', x + 152, y + 23);
    }
    return canvas.toDataURL('image/png').split(',')[1]!;
  }, leaf);
  return { name: 'folio-' + leaf + '.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') };
}
const btn = (d: Locator, name: string) => d.getByRole('button', { name, exact: true });
async function select(page: Page, d: Locator, left = 63, right = 183, dy = 0) {
  const area = d.locator('.paleo-sheet canvas');
  await expect(area).toBeVisible();
  const box = (await area.boundingBox())!;
  await page.mouse.move(box.x + box.width * left / 820, box.y + box.height * (119 + dy) / 540);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * right / 820, box.y + box.height * (168 + dy) / 540, { steps: 4 });
  await page.mouse.up();
}
async function download(page: Page, button: Locator) {
  const pending = page.waitForEvent('download');
  await button.click();
  const result = await pending;
  return readFile(await result.path(), 'utf8');
}
test('researcher supplies a key, corrects and rejects matches, reopens a scan and exports only checked readings', async ({ page }, testInfo) => {
  const d = await start(page);
  const files = await scan(page);
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && /modules|transkribus/.test(r.url())) posts.push(r.url()); });
  await d.getByLabel('Keep new scans on this device').check();
  await d.locator('input[type=file][accept*=png]').setInputFiles(files);
  await select(page, d);
  await d.getByLabel('Shelfmark and folio').fill('MS 40, f. 1r');
  await d.getByLabel('Scribal hand').fill('A');
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await d.getByLabel('Expanded form').fill('Kegyelmed');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Find similar shapes').click();
  const hits = d.locator('button[aria-label^="Matches "]');
  await expect(hits).toHaveCount(3);
  await d.screenshot({ path: testInfo.outputPath('matches.png') });
  await hits.first().click();
  await expect(d.getByLabel('Scribal hand')).toBeDisabled();
  await expect(d.getByLabel('Reading key')).toBeDisabled();
  await d.getByLabel('Diplomatic reading').fill('Kglmes');
  await btn(d, 'Correct and verify').click();
  await expect(hits).toHaveCount(2);
  await d.locator('.paleo-list button').filter({ hasText: 'Kglmes' }).click();
  await expect(hits).toHaveCount(0);
  await btn(d, 'Cancel').click();
  await d.getByLabel('Reading key').selectOption({ index: 0 });
  await btn(d, 'Find similar shapes').click();
  await expect(hits).toHaveCount(2);
  await hits.first().click();
  await btn(d, 'Reject match').click();
  await hits.first().click();
  await btn(d, 'Mark uncertain').click();
  await btn(d, 'Find similar shapes').click();
  await expect(d.getByText('No similar shapes found.')).toBeVisible();
  const json = await download(page, btn(d, 'Export project'));
  const project = JSON.parse(json);
  expect(project.readings.map((r: {status: string}) => r.status)).toEqual(['verified', 'verified', 'rejected', 'uncertain']);
  expect(project.readings[1]).toMatchObject({ literal: 'Kglmes', proposal: { text: 'Kglmed' } });
  expect(json).not.toContain('data:image');
  const text = await download(page, btn(d, 'Verified readings · TXT'));
  expect(text).toContain('MS 40, f. 1r'); expect(text).toContain('Kglmes');
  expect(text.match(/Kglmed/g)).toHaveLength(1);
  expect(text).not.toContain('Kegyelmed');
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await expect(d.locator('.paleo-sheet canvas')).toBeVisible();
  await expect(d.getByLabel('Reading key')).toContainText('Kglmes');
  await btn(d, 'Forget local copy').click();
  await expect(btn(d, 'Forget local copy')).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('same hand searches another page, portable keys survive relinking and wrong originals are refused', async ({ page }) => {
  const d = await start(page);
  const file = await scan(page), next = await scan(page, 2);
  const input = d.locator('input[type=file][accept*=png]').first();
  await input.setInputFiles(file);
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('Exemplum');
  await btn(d, 'Verify reading').click();
  const backup = await download(page, btn(d, 'Export project'));
  const removal = page.waitForEvent('dialog').then(async dialog => {
    const message = dialog.message();
    await dialog.accept();
    return message;
  });
  await btn(d, 'Remove page').click();
  expect(await removal).toContain('Trained HTR models are not changed');
  await expect(d.getByLabel('Source page')).toHaveCount(0);
  await d.locator('input[type=file][accept*=json]').setInputFiles({ name: 'keys.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await expect(btn(d, 'Relink original')).toBeEnabled();
  await d.locator('input[aria-label="Relink original"]').setInputFiles(next);
  await expect(d.getByRole('alert')).toContainText('does not match');
  await d.locator('input[aria-label="Relink original"]').setInputFiles(file);
  await expect(d.locator('.paleo-sheet canvas')).toBeVisible();
  await input.setInputFiles(next);
  await expect(d.getByLabel('Shelfmark and folio')).toHaveValue(next.name);
  await d.getByLabel('Scribal hand').fill('Another hand');
  await expect(btn(d, 'Find similar shapes')).toHaveCount(0);
  await d.getByLabel('Scribal hand').fill('Hand 1');
  await btn(d, 'Find similar shapes').click();
  await expect(d.locator('button[aria-label^="Matches "]')).toHaveCount(4);
});

test('trace a manually corrected excerpt from an OMI figure without changing the manuscript', async ({ page }) => {
  const modules = await loadVisualFixtureModules(page);
  const file = await scan(page);
  const asset = await page.evaluate(async data => {
    const [{ useStudioStore }, { createAssetMetadata }, { putAssetPayload }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/assets.ts'), import('/src/services/assetRepository.ts'),
    ]);
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    const asset = await createAssetMetadata(bytes, { id: 'folio', mediaType: 'image/png', fileName: 'folio.png', role: 'figure' });
    await putAssetPayload(useStudioStore.getState().manuscript.id, asset.id, bytes);
    return asset;
  }, file.buffer.toString('base64'));
  await modules.evaluate(({ store: { useStudioStore }, blocks: { createImageBlock } }, asset) => {
    const manuscript = useStudioStore.getState().manuscript;
    useStudioStore.getState().loadManuscript({ ...manuscript, title: 'Source', assets: [asset],
      sections: [{ id: 'figures', title: 'Images', blocks: [createImageBlock({
        src: '', assetId: asset.id, mediaType: 'image/png', fileName: asset.fileName, alt: 'Manuscript', width: 820, height: 540,
      }, 'folio-figure')] }] });
  }, asset);
  const snapshot = () => modules.evaluate(({ store: { useStudioStore } }) => {
    const m = useStudioStore.getState().manuscript;
    return JSON.stringify([m.sections, m.assets]);
  });
  const d = await start(page);
  const before = await snapshot();
  await d.getByLabel('Image from the open manuscript').selectOption('folio-figure');
  await btn(d, 'Use original').click();
  await select(page, d);
  await d.getByLabel('Width', { exact: true }).fill('120');
  await d.getByLabel('Height', { exact: true }).fill('49');
  await btn(d, 'Inspect and trace selection').click();
  const ink = page.getByRole('dialog', { name: 'Trace handwriting' });
  await expect(btn(ink, 'Export ink sample as SVG')).toBeEnabled();
  await ink.locator('.ink-sheet canvas').press('Space');
  await expect(btn(ink, 'Clear corrections')).toBeEnabled();
  const svg = await download(page, btn(ink, 'Export ink sample as SVG'));
  expect(svg).toContain('<path');
  expect(svg).toContain('viewBox="0 0 120 49"');
  expect(svg).not.toMatch(/<image|data:image/);
  await expect(ink).toHaveCount(0);
  await d.getByLabel('Diplomatic reading').fill('Anno');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Close').click();
  expect(await snapshot()).toEqual(before);
  await modules.dispose();
});

test('compare original specimens across pages and hands, search the current page and return to the exact source', async ({ page }, testInfo) => {
  const d = await start(page);
  const input = d.locator('input[type=file][accept*=png]').first();
  const book = page.getByRole('dialog', { name: 'Specimen library', exact: true });
  const cards = book.getByRole('article');
  await d.getByLabel('Keep new scans on this device').check();
  await input.setInputFiles(await scan(page));
  await select(page, d);
  await d.getByLabel('Scribal hand').fill('A');
  await d.getByLabel('Specimen type').selectOption('abbreviation');
  await d.getByLabel('Form variant').fill('Overbar');
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await d.getByLabel('Expanded form').fill('Kegyelmed');
  await btn(d, 'Verify reading').click();

  // Select a nested letter without the existing region intercepting the pointer.
  await d.getByLabel('Show frames').uncheck();
  await expect(d.locator('.paleo-mark.verified')).toHaveCount(0);
  await select(page, d);
  await d.getByLabel('Width', { exact: true }).fill('34');
  await d.getByLabel('Specimen type').selectOption('letter');
  await d.getByLabel('Form variant').fill('Initial');
  await d.getByLabel('Diplomatic reading').fill('K');
  await btn(d, 'Verify reading').click();
  await d.getByLabel('Show frames').check();
  await expect(d.locator('.paleo-mark.verified')).toHaveCount(2);

  await input.setInputFiles(await scan(page, 2));
  await expect(d.getByLabel('Shelfmark and folio')).toHaveValue('folio-2.png');
  await select(page, d);
  await d.getByLabel('Width', { exact: true }).fill('37');
  await d.getByLabel('Specimen type').selectOption('letter');
  await d.getByLabel('Form variant').fill('Looped');
  await d.getByLabel('Diplomatic reading').fill('K');
  await btn(d, 'Verify reading').click();

  await btn(d, 'Specimen library').click();
  await expect(cards).toHaveCount(2);
  await expect(book.getByRole('img')).toHaveCount(2);
  await expect(cards.first().getByRole('img')).toHaveJSProperty('naturalWidth', 34);
  await expect(cards.last().getByRole('img')).toHaveJSProperty('naturalWidth', 37);
  await btn(cards.first(), 'Pin for comparison').click();
  await book.getByLabel('Filter specimens').fill('Kegyelmed');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Reference');
  await expect(cards.last()).toContainText('Overbar');
  await expect(book.getByRole('img')).toHaveCount(2);
  await book.screenshot({ path: testInfo.outputPath('comparison.png') });
  await btn(cards.last(), 'Search this page').click();
  await expect(book).toHaveCount(0);
  await expect(d.getByLabel('Shelfmark and folio')).toHaveValue('folio-2.png');
  const hits = d.locator('button[aria-label^="Matches "]');
  await expect(hits).toHaveCount(4);
  await hits.first().click();
  await expect(d.getByLabel('Specimen type')).toHaveValue('abbreviation');
  await expect(d.getByLabel('Form variant')).toHaveValue('Overbar');
  await expect(d.getByLabel('Expanded form')).toHaveValue('');
  await btn(d, 'Verify reading').click();

  await d.getByLabel('Scribal hand').fill('B');
  await d.getByLabel('Show frames').uncheck();
  await select(page, d);
  await d.getByLabel('Specimen type').selectOption('ligature');
  await d.getByLabel('Diplomatic reading').fill('ff');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Specimen library').click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Ligature');
  await btn(cards.first(), 'Pin for comparison').click();
  await book.getByLabel('Scribal hand').selectOption('A');
  await book.getByLabel('Specimen type').selectOption('letter');
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText('ff');
  await btn(cards.filter({ hasText: 'Initial' }), 'Open source').click();
  await expect(d.getByLabel('Shelfmark and folio')).toHaveValue('folio-1.png');
  await expect(d.getByLabel('Scribal hand')).toHaveValue('A');
  await expect(d.getByLabel('Form variant')).toHaveValue('Initial');
  await expect(d.getByLabel('Width', { exact: true })).toHaveValue('34');
  await expect(d.locator('.paleo-mark.active')).toBeVisible();

  const json = await download(page, btn(d, 'Export project'));
  expect(json).not.toContain('data:image');
  const project = JSON.parse(json);
  expect(project.version).toBe(2);
  expect(project.readings[3]).toMatchObject({ kind: 'abbreviation', variant: 'Overbar', expanded: '',
    proposal: { text: 'Kglmed', kind: 'abbreviation', variant: 'Overbar' } });
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await btn(d, 'Specimen library').click();
  await book.getByLabel('Scribal hand').selectOption('A');
  await book.getByLabel('Specimen type').selectOption('letter');
  await expect(book.getByRole('img')).toHaveCount(2);
});

test('preview the open scan after forgetting its local copy and refuse a different file under a saved hash', async ({ page }) => {
  const d = await start(page);
  await d.getByLabel('Keep new scans on this device').check();
  for (const leaf of [1, 2]) {
    await d.locator('input[type=file][accept*=png]').first().setInputFiles(await scan(page, leaf));
    await expect(d.getByLabel('Shelfmark and folio')).toHaveValue('folio-' + leaf + '.png');
    await select(page, d);
    await d.getByLabel('Diplomatic reading').fill('s');
    await btn(d, 'Verify reading').click();
  }
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await btn(d, 'Forget local copy').click();
  const book = page.getByRole('dialog', { name: 'Specimen library', exact: true });
  const cards = book.getByRole('article');
  await btn(d, 'Specimen library').click();
  await expect(book.getByRole('img')).toHaveCount(2);
  await btn(book, 'Close').click();

  // A stale local copy must never supply a crop under another scan's identity.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('omi-palaeography');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('scans', 'readwrite');
      const cursor = tx.objectStore('scans').openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        if (row.value.name === 'folio-2.png') row.update(new File(['changed'], row.value.name, { type: 'image/png' }));
        row.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }));
  await btn(d, 'Specimen library').click();
  await expect(cards.first().getByRole('img')).toHaveCount(1);
  await expect(cards.last()).toContainText('does not match');
  await expect(cards.last().getByRole('img')).toHaveCount(0);
});

test('legacy images can be relinked and classified without losing the source or a draft', async ({ page }) => {
  const d = await start(page);
  const file = await scan(page);
  await d.locator('input[type=file][accept*=png]').first().setInputFiles(file);
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('ff');
  await btn(d, 'Verify reading').click();
  const old = JSON.parse(await download(page, btn(d, 'Export project')));
  old.version = 1;
  delete old.readings[0].kind;
  page.once('dialog', dialog => dialog.accept());
  await btn(d, 'Remove page').click();
  await d.locator('input[type=file][accept*=json]').setInputFiles({ name: 'v1.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(old)) });
  await btn(d, 'Specimen library').click();
  const book = page.getByRole('dialog', { name: 'Specimen library', exact: true });
  await expect(book.getByRole('article')).toContainText('Unclassified');
  await expect(book.getByText('Original not linked')).toBeVisible();
  await expect(btn(book, 'Search this page')).toBeDisabled();
  await btn(book, 'Open source').click();
  await d.locator('input[aria-label="Relink original"]').setInputFiles(file);
  await expect(d.locator('.paleo-sheet canvas')).toBeVisible();
  await expect(d.getByLabel('Diplomatic reading')).toHaveValue('ff');
  await expect(d.locator('.paleo-mark.active')).toBeVisible();
  await d.getByLabel('Specimen type').selectOption('ligature');
  await d.getByLabel('Form variant').fill('Joined');
  await btn(d, 'Specimen library').click();
  await expect(book.getByRole('img')).toHaveCount(1);
  page.once('dialog', dialog => dialog.dismiss());
  await btn(book, 'Search this page').click();
  await expect(book).toBeVisible();
  await btn(book, 'Close').click();
  await expect(d.getByLabel('Form variant')).toHaveValue('Joined');
  await btn(d, 'Verify reading').click();
  const updated = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(updated.readings[0]).toMatchObject({ kind: 'ligature', variant: 'Joined', literal: 'ff',
    id: old.readings[0].id, box: old.readings[0].box, page: old.readings[0].page });
});

test('large groups open at the active key and keep a reference across pagination', async ({ page }) => {
  const d = await start(page);
  await d.locator('input[type=file][accept*=png]').first().setInputFiles(await scan(page));
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('s');
  await d.getByLabel('Specimen type').selectOption('letter');
  await btn(d, 'Verify reading').click();
  const project = JSON.parse(await download(page, btn(d, 'Export project')));
  const first = project.readings[0];
  project.readings = Array.from({ length: 12 }, (_, i) => ({
    ...first, id: 'example_' + i, variant: 'Form ' + (i + 2), box: { ...first.box, x: first.box.x + i + 1 },
  }));
  await d.locator('input[type=file][accept*=json]').setInputFiles({ name: 'more.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)) });
  await d.getByLabel('Reading key').selectOption('example_11');
  await btn(d, 'Specimen library').click();
  const book = page.getByRole('dialog', { name: 'Specimen library', exact: true });
  const cards = book.getByRole('article');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Form 13');
  await btn(book, 'Pin for comparison').click();
  await btn(book, 'Previous specimens').click();
  await expect(cards).toHaveCount(13);
  await expect(book.getByRole('img')).toHaveCount(13);
  await expect(cards.first()).toContainText('Form 13');
  await btn(book, 'Next specimens').click();
  await expect(cards).toHaveCount(1);
  await btn(book, 'Unpin').click();
  await book.getByLabel('Filter specimens').fill('absent');
  await expect(cards).toHaveCount(0);
  await expect(book.getByRole('status')).toContainText('No verified specimens');
  // Escape in a non-empty search field clears the filter before dismissing the dialog.
  await btn(book, 'Close').press('Escape');
  await expect(book).toHaveCount(0);
  await expect(d.getByLabel('Reading key')).toHaveValue('example_11');
});

test('line transcription detects rows, looks up a reading key and exports only reviewed text in reading order', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.getByLabel('Keep new scans on this device').check();
  await d.locator('input[type=file][accept*=png]').first().setInputFiles(await scan(page));
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await d.getByLabel('Expanded form').fill('Kegyelmed');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const rows = view.locator('.paleo-order button');
  const text = view.getByLabel('Line transcription text');
  await btn(view, 'Detect lines').click();
  await expect(rows).toHaveCount(5);
  await expect(view.locator('.paleo-line-mark')).toHaveCount(5);
  await text.fill('Anno Domini');
  await text.press('Control+Enter');
  await expect(rows.first()).toContainText('Verified');
  await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await btn(view, 'Kglmed').click();
  await expect(text).toHaveValue('Kglmed');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Find in line').click();
  const proposal = view.locator('.paleo-insert-key').first();
  await expect(proposal).toContainText('Kglmed');
  await expect(text).toHaveValue('');
  await proposal.click();
  await expect(text).toHaveValue('Kglmed');
  await expect(rows.nth(2)).toContainText('Draft');
  await text.fill('privát vázlat');
  await btn(view, 'Next line').click();
  await text.fill('ſzolgája');
  await btn(view, 'Verify and advance').click();
  await view.screenshot({ path: testInfo.outputPath('transcription.png') });
  await btn(view, 'Detect lines').click();
  await expect(view.getByRole('status')).toContainText('No new lines');
  await expect(rows).toHaveCount(5);
  await btn(view, 'Save lines').click();
  await expect(btn(view, 'Save lines')).toBeDisabled();
  await btn(view, 'Close').click();
  const transcript = await download(page, btn(d, 'Verified lines · TXT'));
  expect(transcript).toBe('folio-1.png\nAnno Domini\nKglmed\n\nſzolgája\n');
  expect(transcript).not.toContain('Kegyelmed');
  const json = await download(page, btn(d, 'Export project'));
  const project = JSON.parse(json);
  expect(project.version).toBe(3);
  expect(project.readings).toHaveLength(1);
  const positions = project.pages[0].lines.map((row: { box: { y: number } }) => row.box.y);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
  expect(project.pages[0].lines[2]).toMatchObject({ verified: false, text: 'privát vázlat' });
  expect(json).not.toContain('data:image');
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await expect(d.locator('.paleo-sheet canvas')).toBeVisible();
  await btn(d, 'Line transcription').click();
  await expect(rows).toHaveCount(5);
  await rows.nth(2).click();
  await expect(text).toHaveValue('privát vázlat');
  await btn(view, 'Previous line').click();
  await text.fill('corrected');
  await expect(rows.nth(1)).toContainText('Draft');
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const revised = await download(page, btn(d, 'Verified lines · TXT'));
  expect(revised).toBe('folio-1.png\nAnno Domini\n\n\nſzolgája\n');
});

test('line transcription allows hand-drawn frames, split, merge, reorder, discard and region detection', async ({ page }) => {
  const d = await start(page);
  await d.locator('input[type=file][accept*=png]').first().setInputFiles(await scan(page));
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const rows = view.locator('.paleo-order button');
  const text = view.getByLabel('Line transcription text');
  await select(page, view);
  await btn(view, 'Detect in selection').click();
  await expect(rows).toHaveCount(1);
  await text.fill('prima');
  await btn(view, 'Verify and advance').click();
  await view.getByLabel('Width', { exact: true }).fill('118');
  await expect(rows.first()).toContainText('Draft');
  await btn(view, 'Split in two').click();
  await expect(rows).toHaveCount(2);
  await expect(text).toHaveValue('prima');
  await btn(view, 'Next line').click();
  await expect(text).toHaveValue('');
  await text.fill('altera');
  await btn(view, 'Move line up').click();
  await expect(rows.first()).toContainText('altera');
  await btn(view, 'Merge with next').click();
  await expect(rows).toHaveCount(1);
  await expect(text).toHaveValue('altera prima');
  await view.getByLabel('Show frames').uncheck();
  await select(page, view);
  await btn(view, 'Use for current line').click();
  await expect(text).toHaveValue('altera prima');
  await btn(view, 'Inspect and trace selection').click();
  const ink = page.getByRole('dialog', { name: 'Trace handwriting' });
  await expect(btn(ink, 'Export ink sample as SVG')).toBeEnabled();
  await ink.locator('.ink-sheet canvas').press('Space');
  await expect(btn(ink, 'Clear corrections')).toBeEnabled();
  const svg = await download(page, btn(ink, 'Export ink sample as SVG'));
  expect(svg).toContain('<path');
  expect(svg).not.toContain('altera prima');
  await expect(text).toHaveValue('altera prima');
  await select(page, view);
  await btn(view, 'Add as line').click();
  await expect(rows).toHaveCount(2);
  await btn(view, 'Remove line').click();
  await expect(rows).toHaveCount(1);
  await btn(view, 'Save lines').click();
  await text.fill('discarded');
  page.once('dialog', dialog => dialog.dismiss());
  await btn(view, 'Close').click();
  await expect(text).toHaveValue('discarded');
  page.once('dialog', dialog => dialog.accept());
  await btn(view, 'Close').click();
  await expect(btn(d, 'Verified lines · TXT')).toBeDisabled();
  await btn(d, 'Line transcription').click();
  await expect(text).toHaveValue('altera prima');
});

// An image-only archival PDF. The first two leaves intentionally contain
// identical scans and the last uses the PDF rotation flag.
async function archivePdf(page: Page, count = 3, a4 = false) {
  const file = await scan(page);
  const jpeg = Buffer.from(await page.evaluate(async png => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    return canvas.toDataURL('image/jpeg', .98).split(',')[1];
  }, file.buffer.toString('base64')), 'base64');
  return makeScanPdf(jpeg, '/Width 820 /Height 540 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', count, a4);
}

function makeScanPdf(bytes: Buffer, image: string, count = 3, a4 = false) {
  const [width, height] = a4 ? [841.89, 595.28] : [196.8, 129.6];
  const paint = 'q ' + width + ' 0 0 ' + height + ' 0 0 cm /Leaf Do Q';
  const pageObject = (rotation: number) => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + width + ' ' + height + '] /Rotate ' + rotation +
    ' /Resources << /XObject << /Leaf ' + (count + 3) + ' 0 R >> >> /Contents ' + (count + 4) + ' 0 R >>';
  const kids = Array.from({ length: count }, (_, i) => (i + 3) + ' 0 R');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count ' + count + ' /Kids [' + kids.join(' ') + '] >>',
    ...kids.map((_, i) => pageObject(i === count - 1 ? 90 : 0)),
    '<< /Type /XObject /Subtype /Image ' + image + ' /Length ' + bytes.length +
      ' >>\nstream\n' + bytes.toString('latin1') + '\nendstream',
    '<< /Length ' + paint.length + ' >>\nstream\n' + paint + '\nendstream',
  ];
  let pdf = '%PDF-1.6\n';
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
    return offset.toString().padStart(10, '0') + ' 00000 n \n';
  });
  const start = pdf.length;
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' + offsets.join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return { name: 'MS-1623.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'latin1') };
}

test('PDF source supports page selection, distinct identical leaves, transcription and relinking the whole volume', async ({ page }, testInfo) => {
  const d = await start(page);
  const pdf = await archivePdf(page);
  const open = d.locator('input[aria-label="Open scan"]');
  const chooser = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && /modules|transkribus|pdf/.test(r.url())) posts.push(r.url()); });
  await expect(open).toHaveAttribute('accept', /application\/pdf/);
  await open.setInputFiles(pdf);
  await expect(chooser).toBeVisible();
  await expect(btn(chooser, 'Previous PDF page')).toBeDisabled();
  await btn(chooser, 'Next PDF page').click();
  await expect(chooser.getByRole('img', { name: 'PDF page 2' })).toBeVisible();
  await chooser.screenshot({ path: testInfo.outputPath('pdf-preview.png') });
  await btn(chooser, 'Open selected page').click();
  await expect(d.getByLabel('Source page')).toContainText('MS-1623.pdf · PDF 2/3');
  await select(page, d);
  await d.getByLabel('Shelfmark and folio').fill('MS 12 · f. 7r');
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Detect lines').click();
  await expect(view.locator('.paleo-order button')).toHaveCount(5);
  await view.getByLabel('Line transcription text').fill('Anno Domini');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  expect(await download(page, btn(d, 'Verified lines · TXT'))).toContain('MS 12 · f. 7r · PDF 2/3\nAnno Domini');
  await btn(d, 'Browse PDF').click();
  await expect(chooser.getByLabel('PDF page', { exact: true })).toHaveValue('2');
  await btn(chooser, 'Previous PDF page').click();
  await btn(chooser, 'Open selected page').click();
  await expect(d.getByLabel('Shelfmark and folio')).toHaveValue(pdf.name);
  await expect(d.locator('.paleo-mark.verified')).toHaveCount(0);
  await btn(d, 'Find similar shapes').click();
  await expect(d.locator('button[aria-label^="Matches "]')).toHaveCount(4);
  const json = await download(page, btn(d, 'Export project'));
  const project = JSON.parse(json);
  expect(project.version).toBe(4);
  expect(project.pages.map((p: {pdf: { number: number }}) => p.pdf.number)).toEqual([2, 1]);
  expect(project.pages[0].sha256).not.toBe(project.pages[1].sha256);
  expect(project.pages[0].pdf.sha256).toBe(project.pages[1].pdf.sha256);
  expect(json).not.toMatch(/data:image|%PDF-|base64/);
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await expect(btn(d, 'Relink original PDF')).toBeEnabled();
  const relink = d.locator('input[aria-label="Relink original PDF"]');
  await expect(relink).toBeEnabled();
  await relink.setInputFiles({ ...pdf, buffer: Buffer.concat([pdf.buffer, Buffer.from('\n')]) });
  await expect(d.getByRole('alert')).toContainText('does not match');
  await expect(d.locator('.paleo-sheet canvas')).toHaveCount(0);
  await expect(relink).toBeEnabled();
  await relink.setInputFiles({ ...pdf, name: 'renamed.pdf' });
  await expect(d.locator('.paleo-mark.verified')).toHaveCount(1);
  await d.getByLabel('Source page').selectOption({ index: 1 });
  await expect(d.locator('.paleo-mark.verified')).toHaveCount(0);
  await expect(d.locator('.paleo-sheet canvas')).toBeVisible();
  await btn(d, 'Specimen library').click();
  const book = page.getByRole('dialog', { name: 'Specimen library', exact: true });
  await expect(book.getByRole('img')).toHaveCount(1);
  await expect(book.getByRole('article')).toContainText('MS 12 · f. 7r · PDF 2/3');
  await btn(book, 'Open source').click();
  await expect(d.getByLabel('Diplomatic reading')).toHaveValue('Kglmed');
  expect(posts).toEqual([]);
});

test('PDF source rejects invalid input, cancels cleanly and remembers only a selected rotated page', async ({ page }) => {
  const d = await start(page);
  const open = d.locator('input[aria-label="Open scan"]');
  await open.setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  await expect(d.getByRole('alert')).toContainText('Could not open this PDF');
  const pdf = { ...await archivePdf(page), name: 'archívum.PDF', mimeType: 'application/octet-stream' };
  const chooser = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
  await open.setInputFiles(pdf);
  await chooser.getByLabel('PDF page', { exact: true }).fill('4');
  await expect(btn(chooser, 'Open selected page')).toBeDisabled();
  await expect(chooser.getByRole('alert')).toBeVisible();
  await btn(chooser, 'Close').click();
  await expect(d.getByLabel('Source page')).toHaveCount(0);
  await d.getByLabel('Keep new scans on this device').check();
  await open.setInputFiles(pdf);
  await chooser.getByLabel('PDF page', { exact: true }).fill('3');
  await expect(btn(chooser, 'Next PDF page')).toBeDisabled();
  await btn(chooser, 'Open selected page').click();
  await expect(d.getByLabel('Source page')).toContainText('PDF 3/3');
  const canvas = d.locator('.paleo-sheet canvas');
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((el: HTMLCanvasElement) => el.width < el.height)).toBe(true);
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await expect(canvas).toBeVisible();
  await expect(btn(d, 'Browse PDF')).toHaveCount(0);
  await btn(d, 'Forget local copy').click();
  await expect(btn(d, 'Forget local copy')).toHaveCount(0);
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await expect(btn(d, 'Relink original PDF')).toBeEnabled();
});

test('PDF source renders CCITT Group 4 and JPEG 2000 scans with the bundled codecs', async ({ page }) => {
  const d = await start(page);
  // Two losslessly encoded 16 by 16 test patterns, white on the left and black on the right.
  const images = [
    makeScanPdf(Buffer.from('JqL///////4AIAI=', 'base64'), '/Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 1 ' +
      '/Filter /CCITTFaxDecode /DecodeParms << /Columns 16 /Rows 16 /K -1 /BlackIs1 true >>'),
    makeScanPdf(Buffer.from('/0//UQAsAAAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAAAACBwEBBwEB/1IADAAAAAEABAQEAAH/XAAQQEBISFBISFBISFBISFD/ZAAlAAFDcmVhdGVkIGJ5IE9wZW5KUEVHIHZlcnNpb24gMi41LjP/kAAKAAAAAAA6AAH/k8+0CARfz7QEAM/ACAmngM/AFAI5NrFvgM/AHBfYqogoRD+Az8AUIhoPKD+A/9k=', 'base64'),
      '/Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /JPXDecode'),
  ];
  for (const [i, image] of images.entries()) {
    image.name = 'compressed-' + i + '.pdf';
    await d.locator('input[aria-label="Open scan"]').setInputFiles(image);
    const chooser = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
    await expect(chooser.getByRole('img')).toBeVisible();
    await btn(chooser, 'Open selected page').click();
    await expect(d.getByLabel('Shelfmark and folio')).toHaveValue(image.name);
    const tones = await d.locator('.paleo-sheet canvas').evaluate((el: HTMLCanvasElement) => {
      const context = el.getContext('2d')!;
      return [.25, .75].map(x => context.getImageData(el.width * x, el.height / 2, 1, 1).data[0]);
    });
    expect(tones[0]).toBeGreaterThan(240);
    expect(tones[1]).toBeLessThan(15);
  }
});

test('PDF range search reviews one result at a time and leaves unvisited pages out of the project', async ({ page }, testInfo) => {
  const d = await start(page);
  const pdf = await archivePdf(page, 3, true);
  await d.locator('input[aria-label="Open scan"]').setInputFiles(pdf);
  const chooser = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
  await btn(chooser, 'Open selected page').click();
  await select(page, d);
  await expect(btn(d, 'Search PDF pages')).toHaveCount(0);
  await d.getByLabel('Shelfmark and folio').fill('MS 12 · f. 7r');
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Search PDF pages').click();
  const view = page.getByRole('dialog', { name: 'Search PDF pages', exact: true });
  const first = view.getByLabel('First page'), last = view.getByLabel('Last page');
  await expect(first).toHaveValue('1');
  await expect(last).toHaveValue('3');
  await first.fill('3');
  await last.fill('2');
  await expect(btn(view, 'Search range')).toBeDisabled();
  await first.fill('1');
  await btn(view, 'Search range').click();
  await expect(view.getByRole('status')).toContainText('Complete');
  const cards = view.locator('.paleo-range-list button');
  const second = view.getByRole('button', { name: /Review match · PDF 2\/3/ });
  await expect(cards).toHaveCount(7);
  await expect(second).toHaveCount(4);
  await expect(view.getByRole('img', { name: 'Reference' })).toBeVisible();
  await expect(cards.getByText('MS 12 · f. 7r')).toHaveCount(3);
  await view.getByLabel('Sort by').selectOption('page');
  await expect(cards.first()).toContainText('PDF 1/3');
  await expect(cards.last()).toContainText('PDF 2/3');
  await view.getByRole('slider').press('End');
  await expect(view.getByRole('slider')).toHaveValue('100');
  await view.getByRole('slider').press('Home');
  await expect(cards).toHaveCount(7);
  await expect.poll(() => cards.locator('img').evaluateAll(images => images.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await view.screenshot({ path: testInfo.outputPath('pdf-range.png') });
  await btn(view, 'Close').click();
  const untouched = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(untouched.pages).toHaveLength(1);
  expect(untouched.pages[0].width * untouched.pages[0].height).toBeGreaterThan(7_900_000);
  expect(untouched.readings).toHaveLength(1);
  await btn(d, 'PDF matches').click();
  await expect(view.getByLabel('Sort by')).toHaveValue('page');
  await second.first().click();
  await expect(d.getByLabel('Source page')).toHaveValue(/^[0-9a-f]{64}$/);
  await expect(d.getByLabel('Diplomatic reading')).toHaveValue('Kglmed');
  await expect(d.getByLabel('Shelfmark and folio')).toHaveValue(pdf.name);
  await expect(d.locator('.paleo-mark.active')).toHaveCount(1);
  // Map the review frame back to the original 820 × 540 drawing. The
  // matcher saw only the 1600 px preview of this ~8 MP PDF page.
  const coords = await Promise.all(['X', 'Y', 'Width', 'Height'].map(name => d.getByLabel(name, { exact: true }).inputValue()));
  const leaf = untouched.pages[0];
  const [x, y, w, h] = coords.map((value, i) => Number(value) * (i % 2 ? 540 / leaf.height : 820 / leaf.width));
  expect(Math.abs(x - 69)).toBeLessThan(3);
  expect(Math.abs(y - 126)).toBeLessThan(4);
  expect(Math.abs(w - 107)).toBeLessThan(4);
  expect(Math.abs(h - 36)).toBeLessThan(4);
  await d.getByLabel('Diplomatic reading').fill('Kglmes');
  await btn(d, 'Correct and verify').click();
  await expect(d.locator('.paleo-mark.verified')).toHaveCount(1);
  await btn(d, 'PDF matches').click();
  await expect(second).toHaveCount(3);
  await second.first().click();
  await btn(d, 'Reject match').click();
  await btn(d, 'PDF matches').click();
  await expect(second).toHaveCount(2);
  await btn(view, 'Search range').click();
  await expect(view.getByRole('status')).toContainText('Complete');
  await expect(second).toHaveCount(2);
  await btn(view, 'Close').click();
  const json = await download(page, btn(d, 'Export project'));
  expect(json).not.toMatch(/data:image|%PDF-|base64|preview/);
  const project = JSON.parse(json);
  expect(project.pages.map((p: { pdf: { number: number } }) => p.pdf.number)).toEqual([1, 2]);
  expect(project.readings).toHaveLength(3);
  expect(project.readings[1]).toMatchObject({ literal: 'Kglmes', status: 'verified', page: project.pages[1].sha256,
    proposal: { key: project.readings[0].id, text: 'Kglmed' } });
  expect(project.readings[2].status).toBe('rejected');
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await expect(btn(d, 'Relink original PDF')).toBeEnabled();
  await expect(btn(d, 'PDF matches')).toHaveCount(0);
});

test('PDF range search pauses, resumes and pages through matches without importing a whole volume', async ({ page }) => {
  const d = await start(page);
  const open = d.locator('input[aria-label="Open scan"]');
  await open.setInputFiles(await scan(page));
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await btn(d, 'Verify reading').click();
  await open.setInputFiles(await archivePdf(page, 26));
  await btn(page.getByRole('dialog', { name: 'Choose PDF page', exact: true }), 'Open selected page').click();
  await btn(d, 'Search PDF pages').click();
  const view = page.getByRole('dialog', { name: 'Search PDF pages', exact: true });
  const first = view.getByLabel('First page'), last = view.getByLabel('Last page');
  await expect(last).toHaveValue('25');
  await last.fill('26');
  await expect(btn(view, 'Search range')).toBeDisabled();
  await last.fill('25');
  await btn(view, 'Next page range').click();
  await expect(first).toHaveValue('26');
  await expect(last).toHaveValue('26');
  await first.fill('1');
  await last.fill('8');
  await btn(view, 'Search range').click();
  await btn(view, 'Pause').click();
  await expect(view.getByRole('status')).toContainText('Paused');
  await btn(view, 'Close').click();
  await btn(d, 'PDF matches').click();
  await btn(view, 'Resume search').click();
  await expect(view.getByRole('status')).toContainText('Complete', { timeout: 15_000 });
  await expect(view.getByRole('status')).toContainText('8/8');
  await view.getByLabel('Sort by').selectOption('page');
  const cards = view.locator('.paleo-range-list button');
  await expect(cards).toHaveCount(12);
  await btn(view, 'Next matches').click();
  await expect(cards.first()).toContainText('PDF 4/26');
  await btn(view, 'Next matches').click();
  await expect(cards).toHaveCount(8);
  await expect(cards.last()).toContainText('PDF 8/26');
  await expect(btn(view, 'Next matches')).toBeDisabled();
  await btn(view, 'Previous matches').click();
  await btn(view, 'Close').click();
  await expect(d.getByLabel('Source page').locator('option')).toHaveCount(2);
  await btn(d, 'Close').click();
});

test('draft from specimens reviews two keys, preserves selected text and reopens the line for verification', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await scan(page));
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await d.getByLabel('Expanded form').fill('Kegyelmed');
  await btn(d, 'Verify reading').click();
  await select(page, d, 214, 322);
  await d.getByLabel('Diplomatic reading').fill('litterae');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const rows = view.locator('.paleo-order button');
  const text = view.getByLabel('Line transcription text');
  await btn(view, 'Detect lines').click();
  await expect(rows).toHaveCount(5);
  await rows.nth(2).click();
  await text.fill('ante  post');
  await btn(view, 'Verify and advance').click();
  await rows.nth(2).click();
  const open = btn(view, 'Draft from specimens');
  const draft = page.getByRole('dialog', { name: 'Draft from specimens' });
  await open.click();
  await draft.screenshot({ path: testInfo.outputPath('draft-choose.png') });
  await btn(draft, 'Clear all').click();
  await expect(btn(draft, 'Find readings')).toBeDisabled();
  await draft.getByLabel('Filter specimens').fill('Kegyelmed');
  await expect(draft.locator('.paleo-draft-keys label')).toHaveCount(1);
  await draft.getByRole('checkbox', { name: /Kglmed/ }).check();
  await btn(draft, 'Find readings').click();
  await btn(draft, 'Skip').click();
  await expect(btn(draft, 'Insert draft')).toBeDisabled();
  page.once('dialog', prompt => prompt.accept());
  await btn(draft, 'Close').click();
  await expect(rows.nth(2)).toContainText('Verified');
  await text.focus();
  await text.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(0, 5));
  await open.click();
  await btn(draft, 'Find readings').click();
  await expect(draft.locator('.paleo-draft-pair canvas')).toHaveCount(2);
  await expect(btn(draft, 'Insert draft')).toBeDisabled();
  await expect(draft.getByLabel('Diplomatic reading')).toHaveValue('Kglmed');
  await btn(draft, 'Use reading').click();
  await expect(draft.getByLabel('Diplomatic reading')).toHaveValue('litterae');
  await draft.getByLabel('Diplomatic reading').fill('litteræ');
  await draft.getByLabel('Before this reading').selectOption('gap');
  await btn(draft, 'Use reading').click();
  await expect(draft.getByLabel('Draft preview')).toHaveText('Kglmed […] litteræ');
  await draft.screenshot({ path: testInfo.outputPath('draft.png') });
  await btn(draft, 'Insert draft').click();
  await expect(text).toHaveValue('ante Kglmed […] litteræ post');
  await expect(text).toBeFocused();
  await expect(rows.nth(2)).toContainText('Draft');
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  await expect(btn(d, 'Verified lines · TXT')).toBeDisabled();
  const project = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(project.readings.map((item: { literal: string }) => item.literal)).toEqual(['Kglmed', 'litterae']);
  expect(project.pages[0].lines[2]).toMatchObject({ verified: false, text: 'ante Kglmed […] litteræ post' });
});

test('PDF line draft compares competing readings with another leaf and keeps the researcher in control', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.locator('input[aria-label="Open scan"]').setInputFiles(await archivePdf(page));
  const chooser = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
  await btn(chooser, 'Open selected page').click();
  for (const [dy, literal] of [[0, 'Kglmed'], [285, 'Kglmd']] as const) {
    await select(page, d, 63, 183, dy);
    await d.getByLabel('Diplomatic reading').fill(literal);
    await btn(d, 'Verify reading').click();
  }
  await btn(d, 'Browse PDF').click();
  await btn(chooser, 'Next PDF page').click();
  await btn(chooser, 'Open selected page').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Detect lines').click();
  await view.locator('.paleo-order button').nth(1).click();
  const text = view.getByLabel('Line transcription text');
  await text.fill('a'.repeat(3996));
  await btn(view, 'Draft from specimens').click();
  const draft = page.getByRole('dialog', { name: 'Draft from specimens' });
  await expect(draft.locator('header')).toContainText('PDF 2/3');
  await btn(draft, 'Find readings').click();
  await expect(draft.locator('.paleo-positions button')).toHaveCount(1);
  await expect(draft.locator('.paleo-alternatives button')).toHaveCount(2);
  await expect(draft.locator('.paleo-draft-pair')).toContainText('PDF 1/3');
  await expect(draft.getByRole('img', { name: 'Reference' })).toBeVisible();
  await draft.getByRole('button', { name: /Kglmed/ }).click();
  await btn(draft, 'Use reading').click();
  await expect(draft.getByRole('alert')).toContainText('length limit');
  await expect(btn(draft, 'Insert draft')).toBeDisabled();
  await draft.getByRole('button', { name: /Kglmd/ }).click();
  await expect(draft.getByLabel('Diplomatic reading')).toHaveValue('Kglmd');
  await expect(draft.getByLabel('Draft preview')).toBeEmpty();
  await draft.getByLabel('Diplomatic reading').fill('Kglm');
  await btn(draft, 'Use reading').click();
  await expect(draft.getByRole('img', { name: 'Reference' })).toBeVisible();
  await draft.screenshot({ path: testInfo.outputPath('pdf-draft.png') });
  await btn(draft, 'Insert draft').click();
  await expect(text).toHaveValue('a'.repeat(3996) + 'Kglm');
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  await expect(btn(d, 'Verified lines · TXT')).toBeDisabled();
});

async function sidewaysScan(page: Page) {
  const file = await scan(page);
  const bytes = await page.evaluate(async data => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.height; canvas.height = image.width;
    const context = canvas.getContext('2d')!;
    context.setTransform(0, 1, -1, 0, canvas.width, 0);
    context.drawImage(image, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }, file.buffer.toString('base64'));
  return { ...file, name: 'sideways.png', buffer: Buffer.from(bytes, 'base64') };
}

test('rotation corrects a sideways scan before detecting rows and preserves original anchors and text', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.getByLabel('Keep new scans on this device').check();
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await sidewaysScan(page));
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const canvas = view.locator('.paleo-sheet canvas');
  const rows = view.locator('.paleo-order button');
  const text = view.getByLabel('Line transcription text');
  await btn(d, 'Line transcription').click();
  await expect(canvas).toHaveAttribute('width', '540');
  // Simulate a bad, empty frame covering most of the sideways photograph.
  await canvas.press('Enter');
  await view.getByLabel('X', { exact: true }).fill('0');
  await view.getByLabel('Y', { exact: true }).fill('0');
  await view.getByLabel('Width', { exact: true }).fill('540');
  await view.getByLabel('Height', { exact: true }).fill('820');
  await btn(view, 'Add as line').click();
  await btn(view, 'Rotate left 90°').click();
  await expect(canvas).toHaveAttribute('width', '820');
  await expect(view.getByLabel('Width', { exact: true })).toHaveValue('820');
  const clear = view.getByRole('button', { name: /Remove empty line frames/ });
  page.once('dialog', prompt => prompt.dismiss());
  await clear.click();
  await expect(rows).toHaveCount(1);
  page.once('dialog', prompt => prompt.accept());
  await clear.click();
  await expect(rows).toHaveCount(0);
  await btn(view, 'Detect lines').click();
  await expect(rows).toHaveCount(5);
  await text.fill('Anno Domini');
  await btn(view, 'Verify and advance').click();
  await text.fill('Kglmed');
  await btn(view, 'Save lines').click();
  await expect(btn(view, 'Save lines')).toBeDisabled();
  await btn(view, 'Close').click();
  const original = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(original.version).toBe(5);
  expect(original.pages[0]).toMatchObject({ rotation: 270, width: 540, height: 820 });
  const first = original.pages[0].lines[0];
  expect(first.verified).toBe(true);
  expect(first.box.height).toBeGreaterThan(first.box.width);
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await btn(d, 'Line transcription').click();
  await expect(canvas).toHaveAttribute('width', '820');
  await expect(text).toHaveValue('Anno Domini');
  await expect(rows.first()).toContainText('Verified');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(btn(view, 'Rotate right 90°')).toBeVisible();
  expect(await view.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('rotation-mobile.png') });
  page.once('dialog', prompt => prompt.accept());
  await clear.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('Kglmed');
  await btn(view, 'Reset rotation').click();
  await expect(canvas).toHaveAttribute('height', '820');
  await expect(view.getByLabel('Width', { exact: true })).toHaveValue(String(first.box.width));
  await btn(view, 'Rotate right 90°').click();
  await btn(view, 'Rotate right 90°').click();
  await btn(view, 'Rotate right 90°').click();
  await expect(canvas).toHaveAttribute('width', '820');
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.pages[0].lines).toEqual(original.pages[0].lines.slice(0, 2));
  expect(saved.pages[0].sha256).toEqual(original.pages[0].sha256);
});

test('PDF rotation respects the file orientation and aligns tracing, specimen search and line drafts', async ({ page }) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await archivePdf(page));
  const picker = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
  await picker.getByLabel('PDF page', { exact: true }).fill('3');
  await btn(picker, 'Open selected page').click();
  const canvas = d.locator('.paleo-sheet canvas');
  await expect(canvas).toHaveAttribute('width', '540');
  // Fractional PDF points can round up at rasterization. Use the actual pixel height.
  const sourceHeight = (await canvas.getAttribute('height'))!;
  expect(Number(sourceHeight)).toBeGreaterThan(800);
  await btn(d, 'Rotate left 90°').click();
  await expect(canvas).toHaveAttribute('width', sourceHeight);
  await expect(canvas).toHaveAttribute('height', '540');
  await select(page, d);
  await d.getByLabel('Width', { exact: true }).fill('120');
  await d.getByLabel('Height', { exact: true }).fill('49');
  await d.getByLabel('Diplomatic reading').fill('Kglmed');
  await btn(d, 'Reset rotation').click();
  await expect(d.getByLabel('Width', { exact: true })).toHaveValue('49');
  await expect(d.getByLabel('Diplomatic reading')).toHaveValue('Kglmed');
  await btn(d, 'Rotate left 90°').click();
  await btn(d, 'Inspect and trace selection').click();
  const ink = page.getByRole('dialog', { name: 'Trace handwriting' });
  await expect(btn(ink, 'Export ink sample as SVG')).toBeEnabled();
  const svg = await download(page, btn(ink, 'Export ink sample as SVG'));
  expect(svg).toContain('viewBox="0 0 120 49"');
  expect(svg).toContain('<path');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Find similar shapes').click();
  await expect(d.locator('.paleo-mark.hit')).toHaveCount(3);
  await btn(d, 'Specimen library').click();
  const book = page.getByRole('dialog', { name: 'Specimen library', exact: true });
  await expect.poll(() => book.getByRole('img').first().evaluate((img: HTMLImageElement) =>
    [img.naturalWidth, img.naturalHeight])).toEqual([120, 49]);
  await btn(book, 'Close').click();
  await btn(d, 'Line transcription').click();
  const desk = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(desk, 'Detect lines').click();
  await expect(desk.locator('.paleo-order button')).toHaveCount(5);
  await desk.locator('.paleo-order button').nth(1).click();
  await expect(btn(desk, 'Kglmed')).toBeVisible();
  await desk.locator('.paleo-order button').nth(2).click();
  await btn(desk, 'Draft from specimens').click();
  const draft = page.getByRole('dialog', { name: 'Draft from specimens' });
  await btn(draft, 'Find readings').click();
  await btn(draft, 'Use reading').click();
  await btn(draft, 'Insert draft').click();
  await expect(desk.getByLabel('Line transcription text')).toHaveValue('Kglmed');
  await btn(desk, 'Save lines').click();
  await btn(desk, 'Close').click();
  await btn(d, 'Browse PDF').click();
  await btn(picker, 'Previous PDF page').click();
  await btn(picker, 'Open selected page').click();
  await expect(btn(d, 'Reset rotation')).toBeDisabled();
  await btn(d, 'Search PDF pages').click();
  const results = page.getByRole('dialog', { name: 'Search PDF pages', exact: true });
  await results.getByLabel('First page').fill('2');
  await results.getByLabel('Last page').fill('3');
  await btn(results, 'Search range').click();
  await expect(results.getByRole('status')).toContainText('Complete');
  const matches = results.getByRole('button', { name: /Review match · PDF 3\/3/ });
  await expect(matches).toHaveCount(3);
  await matches.first().click();
  await expect(d.getByLabel('Diplomatic reading')).toHaveValue('Kglmed');
  await expect(canvas).toHaveAttribute('width', sourceHeight);
  expect(Number(await d.getByLabel('Width', { exact: true }).inputValue())).toBeGreaterThan(90);
  await btn(d, 'Reject match').click();
  const project = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(project.version).toBe(5);
  expect(project.pages[0]).toMatchObject({ rotation: 270, pdf: { number: 3 } });
  expect(project.pages[1].rotation).toBeUndefined();
  expect(project.readings[0].box).toMatchObject({ width: 49, height: 120 });
  expect(project.readings[1].box.height).toBeGreaterThan(90);
});

test('word and letter group dividers on a rotated scan teach only reviewed specimens to the current hand', async ({ page }, testInfo) => {
  const d = await start(page);
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 100; canvas.height = 480;
    const c = canvas.getContext('2d')!;
    c.setTransform(0, 1, -1, 0, 100, 0);
    c.fillStyle = '#fff6db'; c.fillRect(0, 0, 480, 100);
    c.fillStyle = '#493221';
    for (const x of [25, 185, 345]) for (const dx of [0, 42]) {
      c.fillRect(x + dx, 25, 6, 48); c.fillRect(x + dx, 58, 36, 5);
      c.fillRect(x + dx + 30, 43, 6, 20);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await d.getByLabel('Open scan', { exact: true }).setInputFiles({
    name: 'repeated.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64'),
  });
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Rotate left 90°').click();
  await expect(btn(view, 'Detect lines')).toBeEnabled();
  await view.locator('.paleo-sheet canvas').press('Enter');
  for (const [field, value] of [['X', '0'], ['Y', '0'], ['Width', '480'], ['Height', '100']])
    await view.getByLabel(field, { exact: true }).fill(value);
  await btn(view, 'Add as line').click();
  await view.getByLabel('Scribal hand').fill('A');
  await page.setViewportSize({ width: 390, height: 844 });
  await btn(view, 'Words and letter groups').click();
  const dialog = page.getByRole('dialog', { name: 'Words and letter groups' });
  const parts = dialog.locator('.paleo-part');
  const boundaries = dialog.getByRole('slider', { name: /Part boundary/ });
  await expect(parts).toHaveCount(3);
  await dialog.getByLabel('Divide into').selectOption('group');
  await expect(parts).toHaveCount(6);
  await btn(dialog, 'Merge with next').click();
  await expect(parts).toHaveCount(5);
  await btn(dialog, 'Undo division change').click();
  await expect(parts).toHaveCount(6);
  await btn(dialog, 'Split part').click();
  await parts.first().press('Enter');
  await expect(parts).toHaveCount(7);
  await btn(dialog, 'Undo division change').click();
  await expect(boundaries.first()).toHaveAttribute('aria-valuenow', '64');
  await boundaries.first().press('ArrowRight');
  await expect(boundaries.first()).toHaveAttribute('aria-valuenow', '65');
  await dialog.getByLabel('Diplomatic reading').fill('ſt');
  await dialog.getByLabel('Form variant').fill('Long');
  await expect(btn(dialog, 'Apply to line')).toBeDisabled();
  await btn(dialog, 'Verify specimen').click();
  const choice = dialog.getByRole('button', { name: /ſt Long · 100\/100/ });
  await expect(choice).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await dialog.screenshot({ path: testInfo.outputPath('parts-mobile.png') });
  await choice.click();
  await expect(dialog.getByLabel('Diplomatic reading')).toHaveValue('ſt');
  await dialog.getByLabel('Diplomatic reading').fill('st');
  await btn(dialog, 'Verify specimen').click();
  await dialog.getByLabel('Use reviewed parts for the empty line draft').check();
  await btn(dialog, 'Apply to line').click();
  await expect(view.getByLabel('Line transcription text')).toHaveValue('ſtst[…][…][…][…]');
  await btn(view, 'Save lines').click();
  await expect(btn(view, 'Save lines')).toBeDisabled();
  await btn(view, 'Close').click();
  await expect(btn(d, 'Verified lines · TXT')).toBeDisabled();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.version).toBe(7);
  expect(saved.readings).toHaveLength(2);
  expect(saved.readings[0]).toMatchObject({ literal: 'ſt', kind: 'group', hand: 'A', variant: 'Long',
    box: { x: 27, y: 25, width: 48, height: 36 } });
  expect(saved.readings[1]).toMatchObject({ literal: 'st', proposal: { key: saved.readings[0].id, text: 'ſt', similarity: 100 } });
  expect(saved.pages[0].lines[0].parts.cuts[0]).toBe(65);
  await btn(d, 'Specimen library').click();
  const book = page.getByRole('dialog', { name: 'Specimen library' });
  await book.getByLabel('Specimen type').selectOption('group');
  await expect(book.locator('nav button')).toHaveCount(2);
  await btn(book, 'Close').click();
  await btn(d, 'Line transcription').click();
  await btn(view, 'Words and letter groups').click();
  await expect(boundaries.first()).toHaveAttribute('aria-valuenow', '65');
  await expect(dialog.getByText('Already in the library')).toBeVisible();
  await btn(dialog, 'Cancel').click();
  await view.getByLabel('Scribal hand').fill('B');
  await btn(view, 'Words and letter groups').click();
  await expect(choice).toHaveCount(0);
  await expect(dialog.getByLabel('Diplomatic reading')).toHaveValue('');
});

test('unseen words are spelt locally from one verified line with inspectable evidence and no implicit approval', async ({ page }, testInfo) => {
  const d = await start(page);
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 300;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#371e13';
    for (const [j, word] of ['ima', 'mai', 'mxi'].entries()) {
      let x = 70;
      const y = 40 + j * 90;
      for (const letter of word) {
        if (letter === 'm') {
          c.fillRect(x, y + 12, 44, 8);
          for (const k of [0, 18, 36]) c.fillRect(x + k, y + 12, 8, 36);
          x += 44;
        } else if (letter === 'a') {
          for (const k of [12, 26, 42]) c.fillRect(x, y + k, 24, 6);
          c.fillRect(x + 18, y + 12, 6, 36);
          c.fillRect(x, y + 26, 6, 22);
          x += 24;
        } else if (letter === 'i') {
          c.fillRect(x, y, 8, 8); c.fillRect(x, y + 14, 8, 34); x += 8;
        } else { c.fillRect(x, y, 18, 48); x += 18; }
        x += 6;
      }
    }
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  const external: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && /modules|transkribus/.test(r.url())) external.push(r.url()); });
  await d.getByLabel('Open scan', { exact: true }).setInputFiles({
    name: 'practice.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64'),
  });
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Detect lines').click();
  await expect(view.locator('.paleo-order button')).toHaveCount(3);
  const text = view.getByLabel('Line transcription text');
  await text.fill('ima');
  await text.press('Control+Enter');
  await page.setViewportSize({ width: 390, height: 844 });
  await btn(view, 'Transcribe full page').click();
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  const option = batch.getByLabel(/Read unfamiliar words/);
  await expect(option).not.toBeChecked();
  await option.check();
  await expect(batch.getByText('Letter specimens and potential teaching examples · 1')).toBeVisible();
  await btn(batch, 'Prepare page draft').click();
  const field = batch.getByLabel('Review line');
  await expect(field).toHaveValue('mai');
  const results = batch.locator('.paleo-letter-results');
  await results.locator('summary').click();
  await expect(results.locator('button')).toHaveCount(3);
  await results.locator('button').first().click();
  await expect(results).toContainText('Inferred from · ima · practice.png · Line 1');
  await expect(batch.locator('.paleo-letter-mark')).toHaveCount(1);
  expect(await batch.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('unseen-word.png') });
  await btn(batch, 'Next incomplete line').click();
  await expect(field).toHaveValue('m[…]i');
  await expect(batch.locator('.paleo-letter-mark')).toHaveCount(0);
  await expect(batch.locator('.paleo-page-image i')).toHaveCount(1);
  await field.fill('mái');
  await btn(batch, 'Verify and advance').click();
  await expect(field).toHaveValue('mai');
  await btn(batch, 'Apply page to lines').click();
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.readings).toHaveLength(0);
  expect(saved.pages[0].lines[1]).toMatchObject({ verified: false, text: 'mai' });
  expect(await download(page, btn(d, 'Verified lines · TXT'))).toBe('practice.png\nima\n\nmái');
  expect(external).toEqual([]);
});

async function teachingPdf(page: Page, keep = false) {
  const d = await start(page);
  if (keep) await d.getByLabel('Keep new scans on this device').check();
  const bytes = Buffer.alloc(820 * 540, 255);
  for (const [j, word] of ['TIL', 'LIT'].entries()) {
    let x = 70;
    for (const letter of word) {
      for (let y = 0; y < 44; y++) {
        const pos = (110 + j * 135 + y) * 820 + x;
        if (letter === 'T' && y >= 9) bytes.fill(20, pos + 9, pos + 18);
        else bytes.fill(20, pos, pos + (letter === 'T' || letter === 'L' && y >= 35 ? 27 : 9));
      }
      x += letter === 'I' ? 15 : 33;
    }
  }
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(makeScanPdf(bytes,
    '/Width 820 /Height 540 /ColorSpace /DeviceGray /BitsPerComponent 8'));
  const chooser = page.getByRole('dialog', { name: 'Choose PDF page' });
  await btn(chooser, 'Open selected page').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Detect lines').click();
  await expect(view.locator('.paleo-order button')).toHaveCount(2);
  await view.getByLabel('Line transcription text').fill('TIL');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  await btn(d, 'Browse PDF').click();
  await btn(chooser, 'Next PDF page').click();
  await btn(chooser, 'Open selected page').click();
  // The PDF has two open leaves by the time the HTR dialog starts.
  const initial = JSON.parse(await download(page, btn(d, 'Export project')));
  await btn(d, 'Line transcription').click();
  await btn(view, 'Transcribe full page').click();
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  return { d, view, batch, initial };
}

test('unseen words can use a separate verified teaching leaf from the original PDF without changing that leaf', async ({ page }) => {
  const { d, view, batch, initial } = await teachingPdf(page);
  await batch.getByLabel(/Read unfamiliar words/).check();
  const leaf = batch.getByLabel('Additional page with verified lines');
  await expect(leaf).toHaveValue('');
  await leaf.selectOption({ label: 'MS-1623.pdf · PDF 1/3' });
  await btn(batch, 'Prepare page draft').click();
  await expect(batch.getByLabel('Review line')).toHaveValue('TIL');
  await btn(batch, 'Next line').click();
  await expect(batch.getByLabel('Review line')).toHaveValue('LIT');
  await batch.locator('.paleo-letter-results summary').click();
  await batch.locator('.paleo-letter-results button').first().click();
  await expect(batch.locator('.paleo-letter-results')).toContainText('MS-1623.pdf · PDF 1/3 · Line 1');
  await btn(batch, 'Apply page to lines').click();
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.pages[0]).toEqual(initial.pages[0]);
  expect(saved.pages[1].lines[1]).toMatchObject({ verified: false, text: 'LIT' });
  expect(saved.readings).toHaveLength(0);
});

test('full page drafts a PDF leaf from another leaf, reviews only selected lines and preserves text on repeat', async ({ page }, testInfo) => {
  const d = await start(page);
  const bytes = Buffer.alloc(820 * 540, 255);
  for (const top of [125, 235, 345]) for (let y = top; y < top + 38; y++) {
    for (let k = 0; k < 100; k += 10) bytes.fill(20, y * 820 + 70 + k, y * 820 + 75 + k);
    for (let k = 0; k < (top === 235 ? 100 : 220); k += 10) bytes.fill(20, y * 820 + 270 + k, y * 820 + 275 + k);
  }
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(makeScanPdf(bytes,
    '/Width 820 /Height 540 /ColorSpace /DeviceGray /BitsPerComponent 8'));
  const chooser = page.getByRole('dialog', { name: 'Choose PDF page' });
  await btn(chooser, 'Open selected page').click();
  await select(page, d);
  await d.getByLabel('Diplomatic reading').fill('Anno');
  await btn(d, 'Verify reading').click();
  await btn(d, 'Browse PDF').click();
  await btn(chooser, 'Next PDF page').click();
  await btn(chooser, 'Open selected page').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  const field = batch.getByLabel('Review line', { exact: true });
  const run = btn(batch, 'Prepare page draft');
  const open = btn(view, 'Transcribe full page');
  await open.click();
  await expect(batch.getByLabel('Look for missing lines')).toBeChecked();
  await run.click();
  await expect(batch.locator('nav button')).toHaveCount(3);
  await expect(field).toHaveValue('Anno […]');
  await expect(batch.locator('.paleo-page-image i')).toHaveCount(1);
  await batch.screenshot({ path: testInfo.outputPath('page-review.png') });
  await field.fill('Anno Domini');
  await field.press('Control+Enter');
  await expect(field).toHaveValue('Anno Anno');
  await btn(batch, 'Next incomplete line').click();
  await expect(batch.locator('nav button').last()).toHaveAttribute('aria-current', 'true');
  await field.fill('Anno incerto');
  await btn(batch, 'Exclude this line').click();
  await btn(batch, 'Include again').click();
  await expect(field).toHaveValue('Anno incerto');
  await btn(batch, 'Apply page to lines').click();
  const rows = view.locator('.paleo-order button');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Verified');
  await expect(rows.nth(1)).toContainText('Draft');
  await open.click();
  await expect(batch.getByLabel('Look for missing lines')).not.toBeChecked();
  await batch.getByLabel('Look for missing lines').check();
  await run.click();
  await expect(batch.locator('nav button')).toHaveCount(3);
  await expect(field).toHaveValue('Anno Anno');
  await expect(field).toBeEditable();
  await btn(batch, 'Previous line').click();
  await expect(field).toHaveValue('Anno Domini');
  await expect(field).not.toBeEditable();
  await btn(batch, 'Next unverified line').click();
  await expect(field).toHaveValue('Anno Anno');
  await btn(batch, 'Cancel').click();
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.readings).toHaveLength(1);
  expect(saved.pages[0].lines).toBeUndefined();
  expect(saved.pages[1].lines.map((l: { text: string; verified: boolean }) => [l.text, l.verified])).toEqual([
    ['Anno Domini', true], ['Anno Anno', false], ['Anno incerto', false],
  ]);
  expect(saved.pages[1].lines[1].parts.mode).toBe('word');
  expect(await download(page, btn(d, 'Verified lines · TXT'))).toBe('MS-1623.pdf · PDF 2/3\nAnno Domini\n\n');
});

test('full page handles an untrained rotated photo on mobile without committing a cancelled review', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await sidewaysScan(page));
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Rotate left 90°').click();
  await page.setViewportSize({ width: 390, height: 844 });
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  const field = batch.getByLabel('Review line');
  const rows = view.locator('.paleo-order button');
  for (const cancel of [true, false]) {
    await btn(view, 'Transcribe full page').click();
    await expect(batch.getByText(/No matching specimens yet/)).toBeVisible();
    await batch.getByLabel('Hand for new lines').fill('B');
    await btn(batch, 'Prepare page draft').click();
    await expect(batch.locator('nav button')).toHaveCount(5);
    await expect(field).toHaveValue('');
    await expect(btn(batch, 'Verify and advance')).toBeDisabled();
    await field.fill('[…] […]');
    await expect(btn(batch, 'Verify and advance')).toBeDisabled();
    await field.fill('Prima');
    await btn(batch, 'Verify and advance').click();
    await expect(field).toHaveValue('');
    await btn(batch, 'Exclude this line').click();
    await btn(batch, 'Next unverified line').click();
    await expect(batch.locator('nav button').nth(2)).toHaveAttribute('aria-current', 'true');
    await field.fill('Tertia');
    expect(await batch.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
    await page.screenshot({ path: testInfo.outputPath('page-review-mobile.png') });
    if (cancel) {
      page.once('dialog', prompt => prompt.accept());
      await btn(batch, 'Cancel').click();
      await expect(rows).toHaveCount(0);
    } else await btn(batch, 'Apply page to lines').click();
  }
  await expect(rows).toHaveCount(4);
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.pages[0].rotation).toBe(270);
  expect(saved.pages[0].lines[0]).toMatchObject({ hand: 'B', text: 'Prima', verified: true });
  expect(saved.pages[0].lines[1]).toMatchObject({ hand: 'B', text: 'Tertia', verified: false });
  expect(saved.pages[0].lines[1].box.height).toBeGreaterThan(saved.pages[0].lines[1].box.width);
  expect(saved.readings).toHaveLength(0);
});

test('adaptive line preview uses verified neighbours and corrections but never learns from its own draft', async ({ page }, testInfo) => {
  const d = await start(page);
  const bytes = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 300;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#fff6db'; c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#493221';
    for (const y of [25, 125, 225]) {
      c.fillRect(30, y, 10, 48); c.fillRect(36, y, 100, 8);
      for (const x of [190, 350]) {
        c.fillRect(x, y, 6, 48); c.fillRect(x, y + 33, 36, 5); c.fillRect(x + 30, y + 18, 6, 20);
      }
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await d.getByLabel('Open scan', { exact: true }).setInputFiles({
    name: 'repeated-words.png', mimeType: 'image/png', buffer: Buffer.from(bytes, 'base64'),
  });
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Words and letter groups' });
  const text = view.getByLabel('Line transcription text');
  const preview = dialog.locator('.paleo-adaptive');
  const insert = btn(preview, 'Insert suggested draft into empty line');
  const open = btn(view, 'Words and letter groups');
  const toggle = dialog.getByLabel('Adaptive line preview', { exact: true });
  const verify = btn(dialog, 'Verify specimen');
  const hand = view.getByLabel('Scribal hand');
  await expect(btn(view, 'Detect lines')).toBeEnabled();
  for (const y of [0, 100, 200]) {
    await view.locator('.paleo-sheet canvas').press('Enter');
    for (const [field, value] of [['X', '0'], ['Y', String(y)], ['Width', '480'], ['Height', '100']])
      await view.getByLabel(field, { exact: true }).fill(value);
    await btn(view, 'Add as line').click();
    await hand.fill('A');
  }
  await view.locator('.paleo-order button').first().click();
  await text.fill('Anno Domini Domino');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Previous line').click();
  await open.click();
  for (const token of ['Anno', 'Domini', 'Domino']) {
    await btn(dialog, 'From the verified line · ' + token).click();
    await verify.click();
  }
  await btn(dialog, 'Apply to line').click();
  await btn(view, 'Next line').click();
  await open.click();
  await toggle.check();
  await expect(preview.locator('p')).toHaveText('Anno […] […]');
  await dialog.getByRole('button', { name: /Anno · 100\/100/ }).click();
  await verify.click();
  await expect(preview.locator('p')).toHaveText('Anno Domini […]');
  await dialog.getByText('Why this order?').click();
  await expect(dialog.locator('.paleo-evidence')).toContainText('Verified word pairs · 1');
  await dialog.getByRole('button', { name: /Domini · 100\/100/ }).click();
  await dialog.getByLabel('Diplomatic reading').fill('Domino');
  await expect(insert).toHaveCount(0);
  await verify.click();
  await expect(preview.locator('p')).toHaveText('Anno Domino Domino');
  await expect(dialog.locator('.paleo-evidence')).toContainText('Corrections to other readings · 1');
  await btn(dialog, 'Apply division and specimens only').click();
  await expect(text).toHaveValue('');
  await btn(view, 'Next line').click();
  await hand.fill('B');
  await open.click();
  await toggle.check();
  await expect(preview.locator('p')).toHaveText('[…] […] […]');
  await expect(insert).toBeDisabled();
  await btn(dialog, 'Cancel').click();
  await hand.fill('A');
  await page.setViewportSize({ width: 390, height: 844 });
  await open.click();
  await toggle.check();
  await expect(preview.locator('p')).toHaveText('Anno Domino Domino');
  await preview.getByRole('button', { name: 'Part 2 · Suggested · Domino' }).click();
  await preview.getByRole('checkbox', { name: 'Exclude non-text mark', exact: true }).check();
  await expect(preview.locator('p')).toHaveText('Anno Domino');
  await preview.getByRole('checkbox', { name: 'Exclude non-text mark', exact: true }).uncheck();
  await preview.getByLabel('Leave a gap here').check();
  await expect(preview.locator('p')).toHaveText('Anno […] Domino');
  await dialog.getByLabel('Right to left').check();
  await expect(preview.locator('p')).toHaveText('Domino […] Anno');
  await dialog.getByLabel('Right to left').uncheck();
  await expect(preview.locator('p')).toHaveText('Anno […] Domino');
  await insert.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await page.screenshot({ path: testInfo.outputPath('adaptive.png') });
  await insert.click();
  await expect(text).toHaveValue('Anno […] Domino');
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.readings).toHaveLength(5);
  expect(saved.readings[4]).toMatchObject({ literal: 'Domino', proposal: { text: 'Domini', similarity: 100 } });
  expect(saved.pages[0].lines[2]).toMatchObject({ verified: false, text: 'Anno […] Domino' });
  expect(await download(page, btn(d, 'Verified lines · TXT'))).not.toContain('Anno […] Domino');
  await btn(d, 'Line transcription').click();
  await view.locator('.paleo-order button').last().click();
  await open.click();
  await toggle.check();
  await expect(preview.locator('p')).toHaveText('Anno Domino Domino');
  await expect(insert).toHaveCount(0);
  await btn(dialog, 'Cancel').click();
  await expect(text).toHaveValue('Anno […] Domino');
});

test('verified PDF words require individual approval and discarding the transcript also discards new keys', async ({ page }) => {
  const d = await start(page);
  const bytes = Buffer.alloc(820 * 540, 255);
  for (const x of [30, 230]) for (let y = 16; y < 55; y++)
    for (let k = 0; k < 120; k += 10) bytes.fill(20, y * 820 + x + k, y * 820 + x + k + 5);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(makeScanPdf(bytes,
    '/Width 820 /Height 540 /ColorSpace /DeviceGray /BitsPerComponent 8'));
  await btn(page.getByRole('dialog', { name: 'Choose PDF page' }), 'Open selected page').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await expect(btn(view, 'Detect lines')).toBeEnabled();
  await view.locator('.paleo-sheet canvas').press('Enter');
  for (const [field, value] of [['X', '0'], ['Y', '0'], ['Width', '400'], ['Height', '80']])
    await view.getByLabel(field, { exact: true }).fill(value);
  await btn(view, 'Add as line').click();
  await view.getByLabel('Line transcription text').fill('Anno Domini');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Save lines').click();
  const dialog = page.getByRole('dialog', { name: 'Words and letter groups' });
  for (const discard of [true, false]) {
    await btn(view, 'Words and letter groups').click();
    await expect(dialog.locator('.paleo-part')).toHaveCount(2);
    await expect(dialog.getByLabel('Diplomatic reading')).toHaveValue('');
    if (discard) {
      await dialog.getByLabel('Right to left').check();
      await btn(dialog, 'Detect again').click();
      await expect(dialog.locator('.paleo-part').last()).toHaveAttribute('aria-pressed', 'true');
      await expect(btn(dialog, 'From the verified line · Anno')).toBeVisible();
      await btn(dialog, 'Merge with next').click();
      await expect(dialog.locator('.paleo-part')).toHaveCount(1);
      await expect(btn(dialog, 'From the verified line · Anno')).toHaveCount(0);
      await btn(dialog, 'Undo division change').click();
      await expect(dialog.locator('.paleo-part').last()).toHaveAttribute('aria-pressed', 'true');
      await dialog.getByLabel('Right to left').uncheck();
    }
    await btn(dialog, 'From the verified line · Anno').click();
    await btn(dialog, 'Verify specimen').click();
    await expect(btn(dialog, 'From the verified line · Domini')).toBeVisible();
    await expect(dialog.getByLabel('Use reviewed parts for the empty line draft')).toHaveCount(0);
    await dialog.getByLabel('Adaptive line preview', { exact: true }).check();
    await expect(dialog.locator('.paleo-adaptive .verified')).toHaveText('Anno');
    await expect(dialog.getByText('Preview only. The line already contains text.')).toBeVisible();
    await expect(btn(dialog, 'Insert suggested draft into empty line')).toHaveCount(0);
    await btn(dialog, 'Apply to line').click();
    await expect(view.getByLabel('Line transcription text')).toHaveValue('Anno Domini');
    if (discard) page.once('dialog', prompt => prompt.accept());
    else await btn(view, 'Save lines').click();
    await btn(view, 'Close').click();
    const saved = JSON.parse(await download(page, btn(d, 'Export project')));
    expect(saved.readings).toHaveLength(discard ? 0 : 1);
    expect(saved.pages[0].lines[0]).toMatchObject({ verified: true, text: 'Anno Domini' });
    if (discard) {
      expect(saved.pages[0].lines[0].parts).toBeUndefined();
      await btn(d, 'Line transcription').click();
    } else {
      expect(saved.readings[0]).toMatchObject({ page: saved.pages[0].sha256, status: 'verified', kind: 'word', literal: 'Anno' });
      expect(saved.pages[0].pdf.number).toBe(1);
    }
  }
});

test('guided lines preview a rotated selection, adjust dividers and keep source coordinates', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await sidewaysScan(page));
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const canvas = view.locator('.paleo-sheet canvas');
  const guides = page.getByRole('dialog', { name: 'Divide into lines', exact: true });
  const rows = view.locator('.paleo-order button');
  const count = guides.getByLabel('Number of lines');
  const dividers = guides.getByRole('slider');
  const apply = btn(guides, 'Apply frames');
  await btn(view, 'Rotate left 90°').click();
  await expect(btn(view, 'Detect lines')).toBeEnabled();
  await canvas.press('Enter');
  for (const [field, value] of [['X', '0'], ['Y', '0'], ['Width', '820'], ['Height', '540']]) {
    await view.getByLabel(field, { exact: true }).fill(value);
  }
  await btn(view, 'Divide into lines').click();
  await expect(count).toHaveValue('5');
  await expect(dividers).toHaveCount(4);
  await expect(guides.getByLabel('Align to ink gaps')).toBeChecked();
  await btn(guides, 'Cancel').click();
  await expect(rows).toHaveCount(0);
  await btn(view, 'Divide into lines').click();
  await count.fill('251');
  await expect(apply).toBeDisabled();
  await count.fill('5');
  await guides.getByLabel('Align to ink gaps').uncheck();
  await expect(dividers.first()).toHaveAttribute('aria-valuenow', '108');
  await dividers.first().press('ArrowUp');
  await expect(dividers.first()).toHaveAttribute('aria-valuenow', '107');
  await btn(guides, 'Undo adjustment').click();
  await expect(dividers.first()).toHaveAttribute('aria-valuenow', '108');
  const bounds = (await dividers.first().boundingBox())!;
  const paper = (await guides.locator('.paleo-guide-paper').boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, paper.y + paper.height / 6, { steps: 4 });
  await page.mouse.up();
  const offset = Number(await dividers.first().getAttribute('aria-valuenow'));
  expect(Math.abs(offset - 90)).toBeLessThan(2);
  await btn(guides, 'Next divider').click();
  await btn(guides, 'Move divider down').click();
  await expect(dividers.nth(1)).toHaveAttribute('aria-valuenow', '217');
  await guides.screenshot({ path: testInfo.outputPath('guides.png') });
  await apply.click();
  await expect(rows).toHaveCount(5);
  await expect(view.getByLabel('Height', { exact: true })).toHaveValue(String(offset));
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.pages[0].rotation).toBe(270);
  expect(saved.pages[0].lines[0].box).toEqual({ x: 540 - offset, y: 0, width: offset, height: 820 });
  expect(saved.pages[0].lines[1].box).toEqual({ x: 323, y: 0, width: 217 - offset, height: 820 });
  await expect(btn(d, 'Verified lines · TXT')).toBeDisabled();
});

test('guided lines divide one verified PDF frame on a narrow screen without discarding its transcription', async ({ page }, testInfo) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await archivePdf(page));
  const picker = page.getByRole('dialog', { name: 'Choose PDF page', exact: true });
  await btn(picker, 'Open selected page').click();
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const canvas = view.locator('.paleo-sheet canvas');
  const rows = view.locator('.paleo-order button');
  const text = view.getByLabel('Line transcription text');
  const guides = page.getByRole('dialog', { name: 'Divide into lines', exact: true });
  const apply = btn(guides, 'Apply frames');
  await canvas.press('Enter');
  await view.getByLabel('Height', { exact: true }).fill('280');
  await btn(view, 'Add as line').click();
  await view.getByLabel('Scribal hand').fill('B');
  await text.fill('Kglmed ſzolgája');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Save lines').click();
  await view.getByLabel('Show frames').uncheck();
  await canvas.press('Enter');
  await view.getByLabel('Height', { exact: true }).fill('280');
  await btn(view, 'Divide into lines').click();
  await expect(guides.getByRole('alert')).toContainText('Existing lines');
  await expect(apply).toBeDisabled();
  await guides.press('Escape');
  await btn(view, 'Clear selection').click();
  await expect(rows.first()).toContainText('Verified');
  await btn(view, 'Divide into lines').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await guides.getByLabel('Number of lines').fill('3');
  await expect(guides.getByText(/full transcription stays/)).toBeVisible();
  expect(await guides.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await guides.screenshot({ path: testInfo.outputPath('guides-mobile.png') });
  await apply.click();
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Draft');
  await expect(text).toHaveValue('Kglmed ſzolgája');
  await btn(view, 'Next line').click();
  await expect(text).toHaveValue('');
  await expect(view.getByLabel('Scribal hand')).toHaveValue('B');
  await btn(view, 'Save lines').click();
  await expect(btn(view, 'Save lines')).toBeDisabled();
  await btn(view, 'Close').click();
  await expect(view).toHaveCount(0);
  const saved = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(saved.pages[0].lines[0]).toMatchObject({ verified: false, text: 'Kglmed ſzolgája', hand: 'B' });
  await expect(btn(d, 'Verified lines · TXT')).toBeDisabled();
});

test('straighten a curved column on mobile, retain the original photograph and reopen corrected rows', async ({ page }) => {
  const d = await start(page);
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#fff6db'; c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#493221'; c.font = '18px serif';
    for (let i = 0; i < 5; i++) for (let x = 20; x < 600; x += 22) {
      const t = x / 640;
      const y = 55 + i * 44 + 36 * (t - .5) + 60 * 4 * t * (1 - t);
      c.fillText('m', x, y);
    }
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  await d.getByLabel('Open scan', { exact: true }).setInputFiles({
    name: 'curved-folio.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const canvas = view.locator('.paleo-sheet canvas');
  await expect(btn(view, 'Detect lines')).toBeEnabled();
  await canvas.press('Enter');
  for (const [field, value] of [['X', '0'], ['Y', '0'], ['Width', '640'], ['Height', '360']])
    await view.getByLabel(field, { exact: true }).fill(value);
  await btn(view, 'Add as line').click();
  await view.getByLabel('Line transcription text').fill('Earlier transcription');
  await page.setViewportSize({ width: 390, height: 844 });
  const original = await canvas.evaluate(el => (el as HTMLCanvasElement).toDataURL());
  await btn(view, 'Straighten lines').click();
  const dialog = page.getByRole('dialog', { name: 'Straighten lines', exact: true });
  await expect(dialog.getByLabel('Straightened preview')).toBeVisible();
  expect(await dialog.getByLabel('Straightened preview').evaluate(el => (el as HTMLCanvasElement).height)).toBeLessThan(360);
  await expect(dialog.getByLabel('Number of lines')).toHaveValue('5');
  await expect(btn(dialog, 'Estimated lines · 5')).toBeDisabled();
  await dialog.getByLabel('Number of lines').fill('4');
  await btn(dialog, 'Reset correction').click();
  await expect(dialog.getByLabel('Number of lines')).toHaveValue('4');
  await btn(dialog, 'Estimate from ink').click();
  await expect(dialog.getByLabel('Number of lines')).toHaveValue('4');
  await btn(dialog, 'Estimated lines · 5').click();
  await expect(dialog.locator('.paleo-divider')).toHaveCount(4);
  await dialog.getByLabel('Show original frame').check();
  await expect(dialog.getByLabel('Straightened preview')).toHaveCount(0);
  await expect(btn(dialog, 'Apply frames')).toBeDisabled();
  await dialog.getByLabel('Show original frame').uncheck();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await btn(dialog, 'Apply frames').click();
  await expect(view.locator('.paleo-order button')).toHaveCount(5);
  await expect(view.getByLabel('Line transcription text')).toHaveValue('Earlier transcription');
  await expect(view.getByLabel('Straightened preview')).toBeVisible();
  expect(await canvas.evaluate(el => (el as HTMLCanvasElement).toDataURL())).toBe(original);
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const exported = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(exported.version).toBe(6);
  expect(exported.pages[0].lines).toHaveLength(5);
  expect(exported.pages[0].lines[0].strip.tops).toHaveLength(9);
  expect(exported.pages[0].lines[0].verified).toBe(false);
  await btn(d, 'Line transcription').click();
  await expect(view.getByLabel('Straightened preview')).toBeVisible();
  await btn(view, 'Straighten lines').click();
  await expect(dialog.getByLabel('Number of lines')).toHaveValue('1');
  await btn(dialog, 'Cancel').click();
  await view.getByLabel('Show original frame').check();
  await expect(view.getByLabel('Straightened preview')).toHaveCount(0);
});

test('estimate connected lines, insert a missing divider locally and undo without moving its neighbours', async ({ page }, testInfo) => {
  const d = await start(page);
  const buffer = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 300;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#fff6db'; c.fillRect(0, 0, 480, 300);
    c.fillStyle = '#493221';
    // Even in the gaps, ink spans a fifth of the column.
    for (let x = 0; x < 480; x += 15) {
      c.fillRect(x, 0, 3, 300);
      for (let y = 16; y < 300; y += 50) c.fillRect(x + 4, y, 7, 18);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await d.getByLabel('Open scan', { exact: true }).setInputFiles({
    name: 'dense.png', mimeType: 'image/png', buffer: Buffer.from(buffer, 'base64'),
  });
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await expect(btn(view, 'Detect lines')).toBeEnabled();
  await view.locator('.paleo-sheet canvas').press('Enter');
  for (const [field, value] of [['X', '0'], ['Y', '0'], ['Width', '480'], ['Height', '300']])
    await view.getByLabel(field, { exact: true }).fill(value);
  await page.setViewportSize({ width: 390, height: 844 });
  await btn(view, 'Divide into lines').click();
  const dialog = page.getByRole('dialog', { name: 'Divide into lines', exact: true });
  const count = dialog.getByLabel('Number of lines');
  const dividers = dialog.getByRole('slider');
  const values = () => dividers.evaluateAll(nodes => nodes.map(n => Number(n.getAttribute('aria-valuenow'))));
  await expect(count).toHaveValue('6');
  const initial = await values();
  expect(initial).toHaveLength(5);
  await count.fill('3');
  await expect(dividers).toHaveCount(2);
  await btn(dialog, 'Estimated lines · 6').click();
  expect(await values()).toEqual(initial);
  await dividers.first().press('ArrowDown');
  const adjusted = await values();
  expect(adjusted[0]).toBe(initial[0] + 1);
  await btn(dialog, 'Add divider').click();
  await expect(btn(dialog, 'Apply frames')).toBeDisabled();
  const paper = (await dialog.locator('.paleo-guide-paper').boundingBox())!;
  await page.mouse.click(paper.x + paper.width / 2, paper.y + paper.height / 4);
  await expect(count).toHaveValue('7');
  const inserted = await values();
  expect(Math.abs(inserted[1] - 75)).toBeLessThan(2);
  expect(inserted.filter((_, i) => i !== 1)).toEqual(adjusted);
  await btn(dialog, 'Remove selected divider').click();
  expect(await values()).toEqual(adjusted);
  await btn(dialog, 'Undo adjustment').click();
  expect(await values()).toEqual(inserted);
  await btn(dialog, 'Undo adjustment').click();
  expect(await values()).toEqual(adjusted);
  await btn(dialog, 'Add divider').press('Enter');
  await expect(count).toHaveValue('7');
  await btn(dialog, 'Undo adjustment').click();
  await expect(count).toHaveValue('6');
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await dialog.screenshot({ path: testInfo.outputPath('estimated-lines.png') });
  await btn(dialog, 'Apply frames').click();
  await expect(view.locator('.paleo-order button')).toHaveCount(6);
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const exported = JSON.parse(await download(page, btn(d, 'Export project')));
  expect(exported.pages[0].lines.map((l: { box: { y: number } }) => l.box.y)).toEqual([0, ...adjusted]);
});

test('local neural HTR learns joined lines, saves weights separately and trains again only on verified corrections', async ({ page }, testInfo) => {
  const d = await start(page);
  const words = ['TIL', 'LLT', 'ILT', 'TLI', 'LIT', 'ITL'];
  const png = await page.evaluate(rows => {
    const canvas = document.createElement('canvas');
    canvas.width = 360; canvas.height = 640;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = '#322319';
    for (const [j, word] of rows.entries()) {
      const y = 16 + 80 * j;
      for (let i = 0; i < word.length; i++) {
        const x = 25 + i * 36;
        if (j === 6 && i === 1) {
          for (let k = 0; k < 3; k++) c.fillRect(x + 24 - k * 4, y + k * 4, 8, 4);
          c.fillRect(x + 12, y + 20, 8, 28);
        } else c.fillRect(x + (word[i] === 'L' ? 0 : 12), y, 8, 48);
        if (word[i] !== 'I') c.fillRect(x, y + (word[i] === 'T' ? 0 : 40), 32, 8);
      }
      c.fillRect(25, y + 32, word.length * 36, 4);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  }, [...words, 'TILT', 'TTL']);
  const uploads: string[] = [];
  page.on('request', r => { if (r.method() === 'POST' && /modules|transkribus|htr/.test(r.url())) uploads.push(r.url()); });
  await d.getByLabel('Open scan', { exact: true }).setInputFiles({
    name: 'connected.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Detect lines').click();
  await expect(view.locator('.paleo-order button')).toHaveCount(8);
  const text = view.getByLabel('Line transcription text');
  for (const word of words) {
    await text.fill(word);
    await text.press('Control+Enter');
  }
  await btn(view, 'Save lines').click();
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  const enable = async () => {
    await btn(view, 'Transcribe full page').click();
    await batch.getByLabel(/Local neural handwriting/).check();
  };
  await enable();
  const prepare = btn(batch, 'Prepare page draft');
  await expect(prepare).toBeDisabled();
  await expect(batch.getByText('Eligible verified lines · 6')).toBeVisible();
  await batch.getByLabel('Handwriting model').selectOption('own');
  await btn(batch, 'Train local model').click();
  await expect(batch.getByText('Exact matches on training lines · 6/6', { exact: false })).toBeVisible({ timeout: 15000 });
  const saved = await download(page, btn(batch, 'Save HTR model'));
  const model = JSON.parse(saved);
  expect(model).toMatchObject({ format: 'omi-line-htr', rounds: 1, alphabet: ['T', 'I', 'L'] });
  expect(Object.keys(model).sort()).toEqual(['alphabet', 'format', 'hand', 'rounds', 'rtl', 'version', 'weights']);
  page.once('dialog', dialog => dialog.accept());
  await btn(batch, 'Forget model').click();
  await expect(prepare).toBeDisabled();
  const file = batch.locator('input[type=file]');
  const load = (data: string) => file.setInputFiles({ name: 'model.json', mimeType: 'application/json', buffer: Buffer.from(data) });
  await load(JSON.stringify({ ...model, hand: 'Other' }));
  await expect(batch.getByText(/Invalid OMI HTR file/)).toBeVisible();
  await expect(prepare).toBeDisabled();
  await load(saved);
  await expect(prepare).toBeEnabled();
  await prepare.click();
  const field = batch.getByLabel('Review line');
  await expect(field).toHaveValue('TILT');
  await expect(batch.getByText(/Neural draft/)).toBeVisible();
  await field.fill('TÍLT');
  await btn(batch, 'Verify and advance').click();
  await expect(field).toHaveValue('TTL');
  await btn(batch, 'Apply page to lines').click();
  await btn(view, 'Save lines').click();
  await btn(view, 'Close').click();
  const exported = await download(page, btn(d, 'Export project'));
  expect(exported).not.toContain('weights');
  expect(JSON.parse(exported).pages[0].lines[7]).toMatchObject({ verified: false, text: 'TTL' });
  expect(await download(page, btn(d, 'Verified lines · TXT'))).toBe(['connected.png', ...words, 'TÍLT', ''].join('\n'));
  await btn(d, 'Line transcription').click();
  await enable();
  await expect(batch.getByText('Eligible verified lines · 7')).toBeVisible();
  await btn(batch, 'Test on current page · 7').click();
  await expect(batch.getByText(/Character error rate .*1\/22/)).toBeVisible();
  await btn(batch, 'Continue training').click();
  await expect(batch.getByRole('status')).toContainText('Training rounds · 2 · Symbols · 4', { timeout: 15000 });
  await expect(batch.getByRole('status')).toContainText('Exact matches on training lines · 7/7');
  await btn(batch, 'Test on current page · 7').click();
  const changes = batch.locator('p[role=status]');
  await expect(changes).toContainText(/Before last training .*1\/22/);
  await expect(changes).toContainText(/After last training .*0\/22/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await batch.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await batch.screenshot({ path: testInfo.outputPath('neural-mobile.png') });
  await btn(batch, 'Undo last training').click();
  expect(await download(page, btn(batch, 'Save HTR model'))).toBe(saved);
  expect(uploads).toEqual([]);
});

test('neural HTR trains from a selected local PDF leaf and keeps the model when continuing is stopped', async ({ page }) => {
  const { d, view, batch, initial } = await teachingPdf(page);
  await batch.getByLabel(/Local neural handwriting/).check();
  await batch.getByLabel('Handwriting model').selectOption('own');
  await expect(btn(batch, 'Train local model')).toBeDisabled();
  await batch.getByLabel('Additional page with verified lines').selectOption({ label: 'MS-1623.pdf · PDF 1/3' });
  await btn(batch, 'Train local model').click();
  await expect(batch.getByRole('status')).toContainText('Exact matches on training lines · 1/1', { timeout: 15000 });
  const checkpoint = await download(page, btn(batch, 'Save HTR model'));
  // Keep the worker pending for deterministic cancellation on fast machines.
  const worker = /\/htr\.worker[^/]*$/;
  await page.route(worker, route => route.fulfill({ contentType: 'text/javascript', body: 'self.onmessage = () => {};' }));
  await btn(batch, 'Continue training').click();
  await btn(batch, 'Stop').click();
  await page.unroute(worker);
  await expect(batch.getByText('Stopped. No changes were applied.')).toBeVisible();
  expect(await download(page, btn(batch, 'Save HTR model'))).toBe(checkpoint);
  await batch.getByLabel('Additional page with verified lines').selectOption({ index: 0 });
  await btn(batch, 'Prepare page draft').click();
  await expect(batch.getByLabel('Review line')).toHaveValue('TIL');
  await btn(batch, 'Cancel').click();
  await btn(view, 'Close').click();
  expect(JSON.parse(await download(page, btn(d, 'Export project'))).pages[0]).toEqual(initial.pages[0]);
});

test('medieval Latin starts without examples, keeps hands separate and can undo and reload a local correction', async ({ page }) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await scan(page));
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  const open = async () => {
    await btn(view, 'Transcribe full page').click();
    await batch.getByLabel(/Local neural handwriting/).check();
    await batch.getByLabel('Hand for training and recognition').fill('MS A');
  };
  await open();
  const startLatin = btn(batch, 'Start with medieval Latin');
  const prepare = btn(batch, 'Prepare page draft'), save = btn(batch, 'Save HTR model');
  const rtl = batch.getByLabel('Right to left');
  await rtl.check();
  await expect(startLatin).toHaveCount(0);
  await rtl.uncheck();
  await expect(prepare).toBeDisabled();
  await expect(batch.getByText(/48% character error rate/)).toBeVisible();
  await startLatin.click();
  await expect(batch.getByLabel('Adjust ink contrast automatically for each page')).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await batch.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await page.setViewportSize({ width: 1440, height: 900 });
  const base = await download(page, save);
  expect(JSON.parse(base)).toMatchObject({ version: 2, rounds: 0, hand: 'MS A', rtl: false });
  await batch.getByLabel('Hand for training and recognition').fill('MS B');
  await expect(prepare).toBeDisabled();
  await batch.getByLabel('Hand for training and recognition').fill('MS A');
  await prepare.click();
  const field = batch.getByLabel('Review line');
  await expect(field).toBeEditable();
  await field.fill('Árvíz');
  await btn(batch, 'Verify and advance').click();
  await btn(batch, 'Apply page to lines').click();
  await btn(view, 'Save lines').click();
  await open();
  await expect(batch.getByText('Eligible verified lines · 1')).toBeVisible();
  await btn(batch, 'Compare unadapted models · 1').click();
  const comparison = batch.locator('p[role=status]');
  await expect(comparison).toContainText('Character error rate (CER)', { timeout: 20000 });
  for (const name of ['Medieval Latin', 'Latin letters', 'German Kurrent', 'Hungarian'])
    await expect(comparison).toContainText(name);
  expect((await comparison.textContent())?.match(/Unread lines/g)).toHaveLength(4);
  expect(await download(page, save)).toBe(base);
  await btn(batch, 'Continue training').click();
  await expect(batch.getByRole('status')).toContainText('Training rounds · 1', { timeout: 15000 });
  const adapted = await download(page, save);
  expect(JSON.parse(adapted).alphabet).toContain('Á');
  await btn(batch, 'Test on current page · 1').click();
  await expect(comparison).toContainText('Before last training');
  await expect(comparison).toContainText('After last training');
  expect((await comparison.textContent())?.match(/Unread lines/g)).toHaveLength(2);
  expect(await download(page, save)).toBe(adapted);
  expect(JSON.parse(adapted).weights).not.toEqual(JSON.parse(base).weights);
  await btn(batch, 'Undo last training').click();
  expect(await download(page, save)).toBe(base);
  page.once('dialog', dialog => dialog.accept());
  await batch.locator('input[type=file]').setInputFiles({
    name: 'latin.json', mimeType: 'application/json', buffer: Buffer.from(adapted),
  });
  await expect(batch.getByRole('status')).toContainText('Training rounds · 1');
  expect(await download(page, save)).toBe(adapted);
});

test('historical HTR keeps all models and undo copies separate while switching within a hand', async ({ page }) => {
  const { d, view, batch, initial } = await teachingPdf(page);
  await batch.getByLabel(/Local neural handwriting/).check();
  const selectModel = batch.getByLabel('Handwriting model');
  const save = btn(batch, 'Save HTR model');
  await selectModel.selectOption('mikes');
  await expect(batch.getByText(/Untested on authentic Hungarian manuscripts/)).toBeVisible();
  await btn(batch, 'Start with synthetic Hungarian').click();
  const original = await download(page, save);
  expect(JSON.parse(original).encoder).toMatch(/^omi-hungarian-synthetic-/);
  await batch.getByLabel('Additional page with verified lines').selectOption({ label: 'MS-1623.pdf · PDF 1/3' });
  await btn(batch, 'Continue training').click();
  await expect(batch.getByRole('status')).toContainText('Training rounds · 1', { timeout: 15000 });
  const adapted = await download(page, save);
  await selectModel.selectOption('bullinger');
  await expect(btn(batch, 'Prepare page draft')).toBeDisabled();
  await btn(batch, 'Start with Latin letters').click();
  expect(JSON.parse(await download(page, save)).encoder).toMatch(/^omi-bullinger-/);
  await selectModel.selectOption('hanse');
  await btn(batch, 'Start with German Kurrent').click();
  const german = await download(page, save);
  expect(JSON.parse(german).encoder).toMatch(/^omi-hanse-kurrent-/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await batch.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(3);
  await selectModel.selectOption('mikes');
  expect(await download(page, save)).toBe(adapted);
  await btn(batch, 'Undo last training').click();
  expect(await download(page, save)).toBe(original);
  await selectModel.selectOption('hanse');
  expect(await download(page, save)).toBe(german);
  await btn(batch, 'Cancel').click();
  await btn(view, 'Close').click();
  expect(JSON.parse(await download(page, btn(d, 'Export project')))).toEqual(initial);
});

test('HTR warns about a held-out regression, restores both versions after reload and removes local copies', async ({ page }) => {
  test.setTimeout(90_000); // Includes two full application reloads and two real training rounds.
  const { d, view, batch, initial } = await teachingPdf(page, true);
  const neural = batch.getByLabel(/Local neural handwriting/);
  const remember = batch.getByLabel('Remember HTR models on this device');
  const save = btn(batch, 'Save HTR model');
  const enable = async () => {
    await btn(view, 'Transcribe full page').click();
    await neural.check();
  };
  const reopen = async () => {
    await page.reload();
    await start(page);
    await expect(d.locator('.paleo-sheet canvas')).toBeVisible();
    await btn(d, 'Line transcription').click();
    await enable();
  };
  await neural.check();
  await expect(batch.getByText('Trained models may retain information learned from the sources.', { exact: false })).toBeVisible();
  await expect(remember).not.toBeChecked();
  await batch.getByLabel('Handwriting model').selectOption('own');
  await batch.getByLabel('Additional page with verified lines').selectOption({ index: 1 });
  await expect(batch.getByLabel('Test page excluded from this training round')).toHaveCount(0);
  await btn(batch, 'Train local model').click();
  await expect(batch.getByRole('status')).toContainText('Training lines only', { timeout: 15000 });
  const first = await download(page, save);
  await remember.check();
  await expect(remember).toBeEnabled();
  await btn(batch, 'Cancel').click();
  // Give a duplicate letter form a deliberately conflicting label on the second leaf.
  await btn(view, 'Detect lines').click();
  await view.getByLabel('Line transcription text').fill('XXX');
  await btn(view, 'Verify and advance').click();
  await btn(view, 'Save lines').click();
  await enable();
  await expect(batch.getByLabel('Test page excluded from this training round').locator('option:checked'))
    .toHaveText('MS-1623.pdf · PDF 1/3');
  await btn(batch, 'Continue training').click();
  await expect(batch.getByRole('alert')).toContainText('Character error rate increased', { timeout: 15000 });
  await expect(batch.getByRole('status')).toContainText('Test lines excluded from this round');
  await expect(batch.getByRole('status')).toContainText('(0/3) →');
  await expect(remember).toBeEnabled();
  const next = await download(page, save);
  await reopen();
  await expect(remember).toBeChecked();
  await expect(batch.getByRole('alert')).toContainText('Character error rate increased');
  expect(await download(page, save)).toBe(next);
  await btn(batch, 'Undo last training').click();
  await expect(batch.getByRole('alert')).toHaveCount(0);
  await expect(remember).toBeEnabled();
  expect(await download(page, save)).toBe(first);
  await btn(batch, 'Cancel').click();
  await btn(view, 'Close').click();
  const exported = await download(page, btn(d, 'Export project'));
  expect(exported).not.toContain('weights');
  expect(JSON.parse(exported).pages[0]).toEqual(initial.pages[0]);
  await btn(d, 'Close').click();
  await page.getByRole('button', { name: 'Open reading workspace' }).click();
  await btn(d, 'Line transcription').click();
  await enable();
  expect(await download(page, save)).toBe(first);
  await expect(btn(batch, 'Undo last training')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await remember.uncheck();
  await expect(remember).toBeEnabled();
  await reopen();
  await expect(remember).not.toBeChecked();
  await batch.getByLabel('Handwriting model').selectOption('own');
  await expect(save).toHaveCount(0);
});

test('a stale HTR workspace cannot restore a model removed by another writer', async ({ page }) => {
  const d = await start(page);
  await d.getByLabel('Open scan', { exact: true }).setInputFiles(await scan(page));
  await btn(d, 'Line transcription').click();
  const view = page.getByRole('dialog', { name: 'Line transcription', exact: true });
  await btn(view, 'Transcribe full page').click();
  const batch = page.getByRole('dialog', { name: 'Transcribe full page', exact: true });
  await batch.getByLabel(/Local neural handwriting/).check();
  await btn(batch, 'Start with medieval Latin').click();
  const remember = batch.getByLabel('Remember HTR models on this device');
  const save = btn(batch, 'Save HTR model');
  const base = await download(page, save);
  const key = 'omi:discipline-workspace:v1:user%3Ae2e-editor:default:org.omi.palaeography';
  const inspect = (remove: boolean) => page.evaluate(({ remove, key }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('omi-palaeography-htr');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('workspaces', 'readwrite');
      const store = tx.objectStore('workspaces'), record = store.get(key);
      if (remove) store.delete(key);
      tx.onabort = () => { db.close(); reject(tx.error); };
      tx.oncomplete = () => { db.close(); resolve(record.result?.rows.length ?? null); };
    };
  }), { remove, key });
  expect(await inspect(false)).toBeNull();
  await remember.check();
  await expect(remember).toBeEnabled();
  expect(await inspect(true)).toEqual(1);
  await batch.getByLabel('Handwriting model').selectOption('own');
  await expect(batch.getByRole('alert')).toContainText('changed in another window');
  await batch.getByLabel('Handwriting model').selectOption('medieval');
  expect(await download(page, save)).toBe(base);
  expect(await inspect(false)).toBeNull();
});
