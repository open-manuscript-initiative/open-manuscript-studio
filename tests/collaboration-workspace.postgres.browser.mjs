import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import * as Y from 'yjs';

// This gate owns two disposable databases provided by its CI job.
for (const [name, database] of [['DATABASE_URL', 'omi_uws_test'], ['IDENTITY_DATABASE_URL', 'omi_uws_identity_test']]) {
  const url = new URL(process.env[name]);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/' + database);
}
const origin = 'http://127.0.0.1:5317';
Object.assign(process.env, { NODE_ENV: 'test', INTEGRATION_MASTER_KEY: randomBytes(32).toString('hex'), FRONTEND_ORIGIN: origin, MANUSCRIPT_COLLABORATION_ENABLED: 'true',
  COLLABORATION_WS_HOST: '127.0.0.1', COLLABORATION_WS_PORT: '5322' });
const { app } = await import('../server/dist/app.js');
const { startCollaborationServer, stopCollaborationServer } = await import('../server/dist/collaboration/collaborationServer.js');
const { registerUser } = await import('../server/dist/services/authService.js');
const { prisma } = await import('../server/dist/lib/prisma.js');
const { identityPrisma } = await import('../server/dist/lib/identityPrisma.js');

test('two signed-in Studio workspaces preserve shared text through mode changes, reconnect and revocation', { timeout: 120000 }, async t => {
  const api = app.listen(0, '127.0.0.1');
  await once(api, 'listening');
  let ws, vite, browser;
  t.after(async () => {
    await browser?.close();
    await vite?.close();
    if (ws) await stopCollaborationServer(ws);
    await new Promise(resolve => { api.close(resolve); });
    await Promise.all([prisma.$disconnect(), identityPrisma.$disconnect()]);
  });
  ws = await startCollaborationServer();
  vite = await createServer({ logLevel: 'error', server: { host: '127.0.0.1', port: 5317, strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:' + api.address().port, '/collaboration/ws': { target: 'ws://127.0.0.1:5322', ws: true } } } });
  await vite.listen();
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  const suffix = randomUUID();
  const accounts = [];
  const runtimeErrors = [];
  for (const role of ['owner', 'editor']) {
    const email = role + '-' + suffix + '@example.test';
    const password = randomUUID();
    const account = await registerUser({ email, password, fullName: 'Test ' + role });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    page.on('pageerror', error => runtimeErrors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error' && /Cannot update a component|Maximum update depth/.test(message.text())) runtimeErrors.push(message.text());
    });
    await page.goto(origin);
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('button', { name: /^New OMI study/ }).click();
    accounts.push({ page, context, id: account.user.id });
  }
  const [owner, editor] = accounts;
  const manuscript = await owner.page.evaluate(async () => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const { createCollaborationDocument } = await import('/src/services/collaborationApi.ts');
    const { encodeInitialCollaborationState } = await import('/src/editor/collaborationDocument.ts');
    const { buildSectionNumberMap } = await import('/src/model/sectionNumbering.ts');
    const { createNoteAnnotation } = await import('/src/model/notes.ts');
    const { createTableBlock } = await import('/src/model/visualBlocks.ts');
    const state = useStudioStore.getState();
    const current = { ...state.manuscript, title: 'Two browser users',
      sections: [{ id: 'shared-study', title: '', blocks: [
        { id: 'shared-text', type: 'paragraph', content: 'Shared text' },
        { id: 'shared-sources', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
          { type: 'text', text: 'Source' }, { type: 'omiNote', attrs: { noteId: 'live-note', anchorId: 'live-anchor', label: '1', noteType: 'footnote' } },
        ] }] }) },
        createTableBlock([['Author', 'Work'], ['Test author', 'Test work']], {}, 'shared-table'),
      ] }], annotations: [createNoteAnnotation({ id: 'live-note', anchorId: 'live-anchor', targetBlockId: 'shared-sources', body: 'Test source note' })] };
    state.loadManuscript(current);
    const studies = [{ rootSectionId: 'shared-study', sections: current.sections }];
    await createCollaborationDocument({ documentId: current.id, title: current.title,
      initialState: encodeInitialCollaborationState(studies, buildSectionNumberMap(current.sections, current.sectionNumberingStyle)) });
    globalThis.dispatchEvent(new Event('omi:collaboration-access-changed'));
    return current;
  });
  // Fixture membership is scoped to the two real accounts. Both browsers obtain
  // their own connection tickets through the authenticated Studio HTTP endpoint.
  await prisma.collaborationMember.create({ data: { documentId: manuscript.id, userId: editor.id, role: 'EDITOR' } });
  await editor.page.evaluate(async current => {
    (await import('/src/app/useStudioStore.ts')).useStudioStore.getState().loadManuscript(current);
  }, manuscript);
  const target = page => page.locator('.omi-continuous-tiptap-editor[contenteditable="true"] [data-block-id="shared-text"]');
  // Awareness labels are widget DOM inside the paragraph. Read the editor
  // document to compare manuscript text independently of visible caret names.
  const text = page => target(page).evaluate(paragraph => {
    const doc = paragraph.closest('.ProseMirror').editor.state.doc;
    let value;
    doc.forEach(node => { if (node.attrs.omiBlockId === 'shared-text') value = node.textContent; });
    return value;
  });
  async function type(page, text) {
    await target(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(text);
  }
  const status = page => page.locator('[data-collaboration-transport-phase]');
  await expect(status(owner.page)).toHaveAttribute('data-collaboration-transport-phase', 'synchronized');
  await expect(status(editor.page)).toHaveAttribute('data-collaboration-transport-phase', 'synchronized');
  const view = await target(editor.page).evaluateHandle(paragraph => paragraph.closest('.ProseMirror').editor.view);
  await type(owner.page, ' from owner');
  await expect.poll(() => text(editor.page)).toBe('Shared text from owner');
  await editor.page.locator('.focus-proofing-button').click();
  await type(editor.page, ' and editor');
  const expected = 'Shared text from owner and editor';
  await expect.poll(() => text(owner.page)).toBe(expected);
  await editor.page.locator('.focus-proofing-button').click();

  // Close the sockets and restart the actual service with a fresh in-memory
  // document registry. Persisted Yjs bytes must retain both authors' changes.
  await stopCollaborationServer(ws);
  ws = null;
  await expect(status(owner.page)).not.toHaveAttribute('data-collaboration-transport-phase', 'synchronized');
  await expect(status(editor.page)).not.toHaveAttribute('data-collaboration-transport-phase', 'synchronized');
  const snapshot = await prisma.collaborativeDocumentState.findUniqueOrThrow({ where: { documentId: manuscript.id } });
  const restored = new Y.Doc();
  try {
    Y.applyUpdate(restored, snapshot.state);
    assert.ok(restored.getXmlFragment('shared-study').toString().includes(expected));
  } finally { restored.destroy(); }
  ws = await startCollaborationServer();
  await expect(status(owner.page)).toHaveAttribute('data-collaboration-transport-phase', 'synchronized', { timeout: 20000 });
  await expect(status(editor.page)).toHaveAttribute('data-collaboration-transport-phase', 'synchronized', { timeout: 20000 });
  await expect(target(editor.page)).toBeVisible();
  assert.ok(await view.evaluate(view => view.dom.isConnected && view.dom.editor.view === view));
  await view.dispose();
  for (const { page } of accounts) {
    await expect(page.locator('.omi-continuous-tiptap-editor [data-note-id="live-note"]')).toHaveCount(1);
    const table = page.locator('.omi-continuous-tiptap-editor .omi-table-editor');
    await expect(table).toHaveCount(1);
    await expect(table.getByRole('textbox', { name: 'Cell 2, 2', exact: true })).toHaveValue('Test work');
  }
  await type(editor.page, ' after restart');
  await expect.poll(() => text(owner.page)).toBe(expected + ' after restart');

  const revoke = await owner.context.request.delete(origin + '/api/collaboration/documents/' + manuscript.id + '/members/' + editor.id,
    { headers: { Origin: origin } });
  assert.equal(revoke.ok(), true, 'owner can revoke the other account');
  const ticket = await editor.context.request.post(origin + '/api/collaboration/documents/' + manuscript.id + '/connection-ticket',
    { data: {}, headers: { Origin: origin } });
  assert.equal(ticket.status(), 403);
  await expect(status(editor.page)).not.toHaveAttribute('data-collaboration-transport-phase', 'synchronized', { timeout: 25000 });
  await expect(editor.page.locator('.omi-continuous-tiptap-editor[contenteditable="true"]')).toHaveCount(0, { timeout: 15000 });
  await type(owner.page, ' still editing');
  await expect.poll(() => text(owner.page)).toBe(expected + ' after restart still editing');
  assert.deepEqual(runtimeErrors, []);
});
