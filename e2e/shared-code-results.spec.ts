import { samplePlot } from '../src/model/functionPlot';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as sync from 'y-protocols/sync';
import { writeAuthenticated } from '@hocuspocus/common';
import { installMockStudioApi } from './support/mockStudioApi';

function seed() {
  const doc = new Y.Doc();
  function block(name: string, id: string, text?: string, attrs: Record<string, unknown> = {}) {
    const node = new Y.XmlElement(name);
    doc.getXmlFragment('section-one').push([node]);
    node.setAttribute('omiBlockId', id);
    node.setAttribute('omiSectionId', 'section-one');
    node.setAttribute('omiBlockType', name === 'heading' ? 'heading' : 'paragraph');
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value as string);
    if (text) node.push([new Y.XmlText(text)]);
  }
  block('heading', 'heading', 'Introduction', { level: 1 });
  block('codeBlock', 'source', "SELECT 'A' AS Name, 3 AS Total", { language: 'sql', omiHideFromPublication: true });
  for (const kind of ['table', 'chart']) {
    block('omiVisualBlock', kind, undefined, { omiBlockType: kind, omiAnchorId: kind, omiVisual: {
      kind, cells: [['Name', 'Total'], ['A', '1']], sourceCodeBlockId: 'source', sourceCodeDigest: 'a'.repeat(64),
      ...(kind === 'chart' ? { chartType: 'line', showLegend: false } : { headerRows: 1 }),
    } });
  }
  block('paragraph', 'block-one', 'Test paragraph.');
  return doc;
}

// The browser runs the real Hocuspocus provider and TipTap binding. The fixture
// relays binary Yjs updates and can delay server acknowledgement independently.
async function join(page: Page, room: Y.Doc, role: 'EDITOR' | 'VIEWER' | 'AUTHOR') {
  const file = await readFile(new URL('./fixtures/shared-manuscript.omi', import.meta.url));
  const identity = { id: 'user:' + role, fullName: 'Test ' + role };
  await installMockStudioApi(page, { identity, authenticated: true, workflowRole: 'researcher', collaboration: {
    enabled: true, packageBase64: file.toString('base64'),
    invitation: { email: 'editor@example.test', role, documentId: 'manuscript-test', documentTitle: 'Shared', status: 'pending' },
  } });
  await page.route('**/api/collaboration/documents/*/access', route => route.fulfill({ json: {
    members: [{ userId: identity.id, role, displayName: identity.fullName }], invitations: [],
  } }));
  await page.route('**/api/collaboration/documents/*/connection-ticket', route => route.fulfill({ json: { ticket: {
    documentId: 'manuscript-test', role, webSocketPath: '/collaboration/ws', token: 'test',
    expiresAt: new Date(Date.now() + 120000).toISOString(),
  } } }));
  const state = { writes: 0, delay: false, acknowledge: () => {} };
  await page.routeWebSocket(/\/collaboration\/ws/, socket => {
    let name = '';
    function reply(kind: number, write: (out: encoding.Encoder) => void) {
      const out = encoding.createEncoder();
      encoding.writeVarString(out, name);
      encoding.writeVarUint(out, kind);
      write(out);
      socket.send(Buffer.from(encoding.toUint8Array(out)));
    }
    function broadcast(bytes: Uint8Array, from: unknown) {
      if (name && from !== socket) reply(0, out => sync.writeUpdate(out, bytes));
    }
    room.on('update', broadcast);
    socket.onClose(() => room.off('update', broadcast));
    socket.onMessage(bytes => {
      if (typeof bytes === 'string') return;
      const input = decoding.createDecoder(bytes);
      name = decoding.readVarString(input);
      const kind = decoding.readVarUint(input);
      if (kind === 2) reply(2, out => writeAuthenticated(out, role === 'VIEWER' ? 'readonly' : 'read-write'));
      if (kind !== 0) return;
      const type = decoding.readVarUint(input);
      if (type === sync.messageYjsSyncStep1) {
        reply(0, out => sync.writeSyncStep2(out, room));
      } else if (type === sync.messageYjsUpdate && role !== 'VIEWER') {
        Y.applyUpdate(room, decoding.readVarUint8Array(input), socket);
        state.writes++;
      }
      const ack = () => reply(8, out => encoding.writeVarInt(out, 1));
      if (state.delay) state.acknowledge = ack;
      else ack();
    });
  });
  await page.goto('/?collaborationInvite=one-time-invitation-token');
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(page.locator('.omi-linked-status')).toHaveCount(2, { timeout: 15000 });
  return state;
}

async function start(page: Page) {
  const menu = page.getByRole('dialog').filter({ has: page.getByRole('navigation', { name: 'Manuscript menu' }) });
  await page.getByRole('button', { name: 'Manuscript menu', exact: true }).click();
  await menu.getByRole('checkbox', { name: 'Show all tools' }).check();
  await menu.getByRole('button', { name: 'Publication', exact: true }).click();
  await page.getByRole('navigation', { name: 'Publication tasks' }).getByRole('button', { name: 'Files and export', exact: true }).click();
  await page.locator('.html-export-panel').getByRole('button', { name: /^Export HTML/ }).click();
  return page.getByRole('dialog', { name: 'Check linked results' });
}

test('shared batch updates both peers in one message and waits for acknowledgement before exporting', async ({ page, browser }) => {
  const room = seed();
  const peer = await browser.newPage();
  try {
    const client = await join(page, room, 'EDITOR');
    const other = await join(peer, room, 'AUTHOR');
    const review = await start(page);
    await review.getByRole('button', { name: 'Rerun selected sources (1)' }).click();
    await expect(review.locator('.omi-result-preview')).toHaveCount(2);
    const previous = client.writes;
    const remoteWrites = other.writes;
    client.delay = true;
    await review.getByRole('button', { name: 'Apply updates (2)' }).click();
    await expect(review).toContainText('Waiting for the shared document');
    await expect(peer.locator('.omi-linked-status')).toHaveCount(0);
    await expect(peer.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('3');
    await expect(peer.locator('.omi-chart-block svg[data-chart-type="line"]')).toBeVisible();
    expect(client.writes - previous).toBe(1);
    expect(other.writes).toBe(remoteWrites);
    const download = page.locator('.html-export-panel').getByRole('button', { name: /^Download document/ });
    await expect(download).toHaveCount(0);
    client.delay = false;
    client.acknowledge();
    await expect(download).toBeVisible();
    await expect(page.locator('.omi-linked-status')).toHaveCount(0);
    const history = peer.locator('.omi-linked-history');
    await expect(history).toHaveCount(2);
    await expect(history.first()).toContainText('Updated by Test EDITOR');
    const at = await history.first().locator('time').getAttribute('datetime');
    expect(new Date(at!).toISOString()).toBe(at);
    await expect(history.last().locator('time')).toHaveAttribute('datetime', at!);
    const table = peer.locator('[data-block-id="table"] .omi-linked-history');
    await table.locator('summary').click();
    await expect(table).toContainText('No editor or time recorded');
    await table.getByRole('button', { name: 'Restore this result' }).click();
    await table.getByRole('button', { name: 'Cancel' }).click();
    expect(other.writes).toBe(remoteWrites);
    await table.getByRole('button', { name: 'Restore this result' }).click();
    await table.getByRole('button', { name: 'Confirm restore' }).click();
    await expect(page.locator('[data-block-id="table"] .omi-linked-history')).toContainText('Restored by Test AUTHOR');
    await expect(page.locator('.omi-linked-status')).toHaveCount(1);
    await expect(peer.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('1');
    const root = room.getXmlFragment('section-one');
    expect((root.get(3) as Y.XmlElement).getAttribute('omiVisual')).toMatchObject({
      cells: [['Name', 'Total'], ['A', '3']], showLegend: false,
    });
    expect((root.get(1) as Y.XmlElement).getAttribute('omiHideFromPublication')).toBe(true);
    expect(other.writes - remoteWrites).toBe(1);
    if (!await table.locator('details[open]').count()) await table.locator('summary').click();
    await expect(table.locator('li').first()).toContainText('Updated by Test EDITOR');
    await table.getByRole('button', { name: 'Restore this result' }).first().click();
    await table.getByRole('button', { name: 'Confirm restore' }).click();
    await expect(page.locator('.omi-linked-status')).toHaveCount(0);
    await expect(peer.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('3');
  } finally { await peer.close(); room.destroy(); }
});

test('a concurrent source change invalidates the entire shared preview', async ({ page }) => {
  const room = seed();
  try {
    const client = await join(page, room, 'AUTHOR');
    const review = await start(page);
    await review.getByRole('button', { name: 'Rerun selected sources (1)' }).click();
    await expect(review.locator('.omi-result-preview')).toHaveCount(2);
    const previous = client.writes;
    const source = room.getXmlFragment('section-one').get(1) as Y.XmlElement;
    const code = source.get(0) as Y.XmlText;
    code.insert(code.length, ' /* peer edit */');
    await expect(page.locator('pre code.language-sql')).toContainText('peer edit');
    await review.getByRole('button', { name: 'Apply updates (2)' }).click();
    await expect(review).toContainText('manuscript or permission changed');
    await expect(page.locator('.omi-linked-status')).toHaveCount(2);
    await expect(page.locator('.html-export-panel').getByRole('button', { name: /^Download document/ })).toHaveCount(0);
    expect(client.writes).toBe(previous);
  } finally { room.destroy(); }
});

test('viewers can check linked results without rerunning or writing to the shared document', async ({ page }) => {
  const room = seed();
  try {
    const client = await join(page, room, 'VIEWER');
    const review = await start(page);
    await expect(review).toContainText('Out of date (2)');
    await expect(review.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(review.getByRole('button', { name: /Rerun selected/ })).toHaveCount(0);
    expect(client.writes).toBe(0);
  } finally { room.destroy(); }
});

test('single chart refresh keeps a readable history for a viewer and only the editor can restore', async ({ page, browser }) => {
  const room = seed();
  const viewer = await browser.newPage();
  try {
    await join(page, room, 'EDITOR');
    const observer = await join(viewer, room, 'VIEWER');
    await page.locator('[data-block-id="chart"] .omi-linked-status button').click();
    const dialog = page.getByRole('dialog', { name: 'Code editor' });
    await dialog.getByRole('button', { name: 'Rerun locally' }).click();
    await dialog.getByRole('button', { name: 'Update chart', exact: true }).click();
    const history = viewer.locator('.omi-linked-history');
    await expect(history).toContainText('Updated by Test EDITOR');
    await history.locator('summary').click();
    await expect(history.locator('li')).toHaveCount(1);
    await expect(history.getByRole('button', { name: 'Restore this result' })).toHaveCount(0);
    await history.getByRole('button', { name: 'Compare with current' }).click();
    const comparison = viewer.getByRole('dialog', { name: 'Compare results' });
    await expect(comparison.locator('.omi-diff-point[data-change=modified]')).toContainText('1→3 (+2)');
    await comparison.locator('summary').click();
    await expect(comparison.locator('svg[data-chart-type=line] g[data-change=modified]')).toHaveCount(2);
    await comparison.getByRole('button', { name: 'Data table' }).click();
    await expect(comparison.locator('td[data-change=modified]')).toHaveText('1→3');
    const editable = page.locator('.omi-linked-history');
    await editable.locator('summary').click();
    await editable.getByRole('button', { name: 'Restore this result' }).click();
    await editable.getByRole('button', { name: 'Confirm restore' }).click();
    await expect(comparison.getByRole('alert')).toContainText('This result has changed');
    await comparison.getByRole('button', { name: 'Close comparison' }).click();
    await expect(history).toContainText('Restored by Test EDITOR');
    await expect(viewer.locator('.omi-linked-status')).toHaveCount(2);
    expect((room.getXmlFragment('section-one').get(3) as Y.XmlElement).getAttribute('omiVisual')).toMatchObject({
      cells: [['Name', 'Total'], ['A', '1']], showLegend: false, chartType: 'line',
    });
    expect(observer.writes).toBe(0);
  } finally { await viewer.close(); room.destroy(); }
});

test('a remote table edit invalidates an open restore confirmation', async ({ page }) => {
  const room = seed();
  try {
    const table = room.getXmlFragment('section-one').get(2) as Y.XmlElement;
    const initial = table.getAttribute('omiVisual') as unknown as Record<string, unknown>;
    const withHistory = { ...initial, resultHistory: { previous: [{ cells: [['Name', 'Total'], ['A', '42']] }] } };
    table.setAttribute('omiVisual', withHistory as unknown as string);
    const client = await join(page, room, 'AUTHOR');
    const history = page.locator('.omi-linked-history');
    await history.locator('summary').click();
    await history.getByRole('button', { name: 'Restore this result' }).click();
    const confirm = history.getByRole('button', { name: 'Confirm restore' });
    await expect(confirm).toBeVisible();
    const writes = client.writes;
    table.setAttribute('omiVisual', { ...withHistory, cells: [['Name', 'Total'], ['A', '77']] } as unknown as string);
    await expect(page.locator('.omi-visual-block--table td textarea').nth(1)).toHaveValue('77');
    await expect(confirm).toHaveCount(0);
    expect(client.writes).toBe(writes);
  } finally { room.destroy(); }
});

test('compare results on mobile distinguishes blank, removed and added cells and leaves the document unchanged', async ({ page }) => {
  const room = seed();
  try {
    const table = room.getXmlFragment('section-one').get(2) as Y.XmlElement;
    const initial = table.getAttribute('omiVisual') as unknown as Record<string, unknown>;
    const cells = [['Name', 'Total', 'Comment'], ['A', '1', ''], ['B', '4', 'New']];
    const previous = [['Name', 'Total'], ['A', '1'], ['B', '3'], ['C', '7']];
    table.setAttribute('omiVisual', { ...initial, cells, resultHistory: { previous: [{ cells }, { cells: previous }] } } as unknown as string);
    const client = await join(page, room, 'AUTHOR');
    const before = Y.encodeStateVector(room);
    const writes = client.writes;
    await page.setViewportSize({ width: 390, height: 844 });
    const history = page.locator('.omi-linked-history');
    await history.locator('summary').click();
    const comparison = page.getByRole('dialog', { name: 'Compare results' });
    const buttons = history.getByRole('button', { name: 'Compare with current' });
    await buttons.first().click();
    await expect(comparison).toContainText('identical data');
    await page.keyboard.press('Escape');
    await buttons.last().click();
    await expect(comparison.locator('td[data-change=modified]')).toHaveText('3→4');
    await expect(comparison.locator('td[data-change=removed]')).toHaveText(['−C', '−7']);
    await expect(comparison.locator('td[data-change=added]')).toHaveText(['+Comment', '+Empty cell', '+New']);
    await expect(comparison.locator('tbody tr')).toHaveCount(4);
    await comparison.getByRole('checkbox').check();
    await expect(comparison.locator('td[data-change=same]')).toHaveCount(5);
    expect(await comparison.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await comparison.getByRole('button', { name: 'Close comparison' }).click();
    expect(client.writes).toBe(writes);
    expect(Y.encodeStateVector(room)).toEqual(before);
  } finally { room.destroy(); }
});

test('compare results reaches later chart points and filters the full data table without changing it', async ({ page }) => {
  const room = seed();
  try {
    const chart = room.getXmlFragment('section-one').get(3) as Y.XmlElement;
    const initial = chart.getAttribute('omiVisual') as unknown as Record<string, unknown>;
    const cells = Array.from({ length: 28 }, (_, r) => Array.from({ length: 12 }, (_, c) =>
      r === 0 ? 'Series ' + c : c === 0 ? 'Sample ' + r : String(r * c)));
    const previous = structuredClone(cells);
    previous[27][11] = '300';
    chart.setAttribute('omiVisual', { ...initial, cells, resultHistory: { previous: [{ cells: previous }] } } as unknown as string);
    const client = await join(page, room, 'VIEWER');
    const history = page.locator('.omi-linked-history');
    await history.locator('summary').click();
    await history.getByRole('button', { name: 'Compare with current' }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare results' });
    await expect(dialog.locator('.omi-diff-point')).toHaveCount(20);
    await dialog.getByRole('checkbox').check();
    await expect(dialog.locator('.omi-diff-point')).toHaveCount(1);
    await expect(dialog.locator('.omi-diff-point')).toContainText('300→297 (-3)');
    await dialog.getByRole('button', { name: 'Data table' }).click();
    await dialog.getByRole('button', { name: 'Rows · Next page' }).click();
    await dialog.getByRole('button', { name: 'Columns · Next page' }).click();
    await expect(dialog.locator('td[data-change=modified]')).toHaveText('300→297');
    await dialog.getByRole('checkbox').check();
    await expect(dialog.locator('td')).toHaveCount(1);
    await expect(dialog.locator('th[scope=row]')).toHaveText('28');
    await expect(dialog.locator('th[scope=col]')).toHaveText('12');
    expect(client.writes).toBe(0);
  } finally { room.destroy(); }
});

test('key column pairs reordered table rows for a viewer and rejects duplicate or blank identifiers', async ({ page }) => {
  const room = seed();
  try {
    const table = room.getXmlFragment('section-one').get(2) as Y.XmlElement;
    const initial = table.getAttribute('omiVisual') as unknown as Record<string, unknown>;
    const cells = [['Group', 'ID', 'Notes'], ['G', '02', ''], ['G', '01', 'B']];
    const previous = [cells[0], cells[2], cells[1]];
    table.setAttribute('omiVisual', { ...initial, cells, resultHistory: { previous: [{ cells: previous }] } } as unknown as string);
    const client = await join(page, room, 'VIEWER');
    await page.setViewportSize({ width: 390, height: 844 });
    const history = page.locator('.omi-linked-history');
    await history.locator('summary').click();
    await history.getByRole('button', { name: 'Compare with current' }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare results' });
    const key = dialog.getByRole('combobox', { name: 'Key column' });
    await expect(dialog.locator('td[data-change=modified]')).toHaveCount(4);
    await key.selectOption({ label: '2 · ID' });
    await expect(dialog.getByRole('status')).toContainText('identical data');
    await key.selectOption('0');
    await expect(dialog.getByRole('alert')).toContainText('Previous · Row 3 · The key occurs more than once');
    await expect(dialog.locator('table')).toHaveCount(0);
    await key.selectOption('2');
    await expect(dialog.getByRole('alert')).toContainText('The key is blank');
    await key.selectOption('');
    await expect(dialog.locator('td[data-change=modified]')).toHaveCount(4);
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(client.writes).toBe(0);
  } finally { room.destroy(); }
});

test('key column marks the correct moved chart point and keeps its key visible when filtered', async ({ page }) => {
  const room = seed();
  try {
    const chart = room.getXmlFragment('section-one').get(3) as Y.XmlElement;
    const initial = chart.getAttribute('omiVisual') as unknown as Record<string, unknown>;
    const cells = [['Name', 'Total'], ['B', '7'], ['A', '1']];
    const previous = [cells[0], ['A', '1'], ['B', '4']];
    chart.setAttribute('omiVisual', { ...initial, cells, resultHistory: { previous: [{ cells: previous }] } } as unknown as string);
    const client = await join(page, room, 'VIEWER');
    const history = page.locator('.omi-linked-history');
    await history.locator('summary').click();
    await history.getByRole('button', { name: 'Compare with current' }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare results' });
    await dialog.getByRole('combobox', { name: 'Key column' }).selectOption('0');
    await dialog.getByRole('checkbox').check();
    await expect(dialog.locator('.omi-diff-point')).toHaveCount(1);
    await expect(dialog.locator('.omi-diff-point')).toContainText('4→7 (+3)');
    await dialog.locator('summary').click();
    const marks = dialog.locator('svg[data-chart-type=line] g[data-change=modified]');
    await expect(marks).toHaveCount(2);
    await expect(marks.first()).toHaveAttribute('transform', /^translate\(628 /);
    await expect(marks.last()).toHaveAttribute('transform', /^translate\(76 /);
    await dialog.getByRole('button', { name: 'Data table' }).click();
    await dialog.getByRole('checkbox').check();
    await expect(dialog.locator('th[scope=row]')).toHaveText('3 → 2');
    await expect(dialog.locator('td')).toHaveText(['B', '4→7']);
    expect(client.writes).toBe(0);
  } finally { room.destroy(); }
});

test('composite key columns are remembered independently for a table and chart without shared writes', async ({ page }) => {
  const room = seed();
  try {
    const cells = [['Place', 'Year', 'Total'], ['A', '1', '7'], ['A', '2', '4'], ['B', '1', '9']];
    const previous = [cells[0], cells[2], cells[3], cells[1]];
    for (const i of [2, 3]) {
      const node = room.getXmlFragment('section-one').get(i) as Y.XmlElement;
      const initial = node.getAttribute('omiVisual') as unknown as Record<string, unknown>;
      node.setAttribute('omiVisual', { ...initial, cells, resultHistory: { previous: [{ cells: previous }] } } as unknown as string);
    }
    const client = await join(page, room, 'VIEWER');
    await page.setViewportSize({ width: 390, height: 844 });
    const dialog = page.getByRole('dialog', { name: 'Compare results' });
    const open = async (index: number) => {
      const history = page.locator('.omi-linked-history').nth(index);
      if (!(await history.locator('details').evaluate(el => el.hasAttribute('open')))) await history.locator('summary').click();
      await history.getByRole('button', { name: 'Compare with current' }).click();
    };
    const primary = dialog.getByRole('combobox', { name: 'Key column' });
    for (const index of [0, 1]) {
      await open(index);
      await expect(primary).toHaveValue('');
      await primary.selectOption(String(index));
      await expect(dialog.getByRole('alert')).toContainText('more than once');
      await dialog.getByRole('combobox', { name: 'Add column' }).selectOption(String(1 - index));
      await expect(dialog.getByRole('status')).toContainText('identical data');
      expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.keyboard.press('Escape');
    }
    for (const index of [0, 1]) {
      await open(index);
      await expect(primary).toHaveValue(String(index));
      await expect(dialog.getByRole('status')).toContainText('identical data');
      await dialog.getByRole('button', { name: /^Remove column/ }).last().click();
      await expect(dialog.getByRole('alert')).toContainText('more than once');
      await primary.selectOption('');
      await page.keyboard.press('Escape');
      await open(index);
      await expect(primary).toHaveValue('');
      await page.keyboard.press('Escape');
    }
    expect(client.writes).toBe(0);
  } finally { room.destroy(); }
});

test('shared function plot compares the original axes and restores the whole graph', async ({ page }) => {
  const room = seed();
  try {
    const chart = room.getXmlFragment('section-one').get(3) as Y.XmlElement;
    const initial = chart.getAttribute('omiVisual') as unknown as Record<string, unknown>;
    const previous = samplePlot({ expressions: ['1/x'], xMin: -2, xMax: 2, yMin: -3, yMax: 3, xLabel: 'Time' })!;
    const current = samplePlot({ expressions: ['x^2'], xMin: -5, xMax: 5, xLabel: 'Distance' })!;
    chart.setAttribute('omiVisual', { ...initial, ...current, resultHistory: { previous: [previous] } } as unknown as string);
    await join(page, room, 'EDITOR');
    const history = page.locator('.omi-linked-history');
    await history.locator('summary').click();
    await history.getByRole('button', { name: 'Compare with current' }).click();
    const dialog = page.getByRole('dialog', { name: 'Compare results' });
    const graphs = dialog.locator('svg[data-chart-type="function"]');
    await expect(graphs).toHaveCount(2);
    await expect(graphs.first()).toContainText('Time');
    await expect(graphs.last()).toContainText('Distance');
    await dialog.getByRole('button', { name: 'Close comparison' }).click();
    await history.getByRole('button', { name: 'Restore this result' }).click();
    await history.getByRole('button', { name: 'Confirm restore' }).click();
    await expect(history).toContainText('Restored by Test EDITOR');
    await expect(page.locator('.omi-chart-block svg[data-chart-type="function"]')).toContainText('Time');
    expect(chart.getAttribute('omiVisual')).toMatchObject({ ...previous, showLegend: false });
  } finally { room.destroy(); }
});
