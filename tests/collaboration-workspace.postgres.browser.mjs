import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fork } from 'node:child_process';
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
    const { createTableBlock, createImageBlock } = await import('/src/model/visualBlocks.ts');
    const state = useStudioStore.getState();
    const { createAssetMetadata } = await import('/src/model/assets.ts');
    const { putAssetPayload } = await import('/src/services/assetRepository.ts');
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XkAAAAASUVORK5CYII=';
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
    const figure = await createAssetMetadata(bytes, { id:'sample-pixel', fileName:'sample.png', mediaType:'image/png', role:'figure' });
    await putAssetPayload(state.manuscript.id, figure.id, bytes);
    const {createFrameLayout, RECTANGLE_POINTS, FRAME_LAYOUT_EXTENSION} = await import('/src/model/publicationFrames.ts');
    const {clonePublicationStyleTemplate} = await import('/src/services/publicationStyleExport.ts');
    const {capturePublicationPageStyle} = await import('/src/model/publicationPageStyles.ts');
    const {PUBLICATION_TEMPLATE_EXTENSION} = await import('/src/model/publicationTemplates.ts');
    const style = clonePublicationStyleTemplate();
    style.pageStyles = {version:1,styles:[capturePublicationPageStyle(style,'main','Main page')],sections:[],pages:[]};
    const frames = createFrameLayout();
    frames.stories.push({id:'story',name:'Sample',text:'Proof'});
    frames.frames.push({id:'proof-frame',name:'Proof frame',kind:'text',page:0,xMm:10,yMm:10,widthMm:35,heightMm:25,
      rotation:0,shape:'rectangle',points:structuredClone(RECTANGLE_POINTS),styleId:'frame-style-default',storyId:'story'});
    const current = { ...state.manuscript, title: 'Two browser users', assets:[figure], extensions:{...state.manuscript.extensions,
      [FRAME_LAYOUT_EXTENSION]:frames,[PUBLICATION_TEMPLATE_EXTENSION]:{id:'proof',name:'Proof',version:1,style}},
      sections: [{ id: 'shared-study', title: '', blocks: [
        { id: 'shared-text', type: 'paragraph', content: 'Shared text' },
        { id: 'shared-sources', type: 'paragraph', content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
          { type: 'text', text: 'Source' }, { type: 'omiNote', attrs: { noteId: 'live-note', anchorId: 'live-anchor', label: '1', noteType: 'footnote' } },
        ] }] }) },
        createImageBlock({assetId:figure.id, src:'',mediaType:'image/png',fileName:'sample.png',alt:'Sample pixel',caption:'Test figure'},'sample-figure'),
        createTableBlock([['Author', 'Work'], ['Test author', 'Test work']], {}, 'shared-table'),
      ] }], annotations: [createNoteAnnotation({ id: 'live-note', anchorId: 'live-anchor', targetBlockId: 'shared-sources', body: 'Test source note' })] };
    state.loadManuscript(current);
    const studies = [{ rootSectionId: 'shared-study', sections: current.sections }];
    await createCollaborationDocument({ documentId: current.id, title: current.title,
      initialState: encodeInitialCollaborationState(studies, buildSectionNumberMap(current.sections, current.sectionNumberingStyle)) });
    const { buildOmiContainer, OMI_CONTAINER_VERSION } = await import('/src/services/omiContainer.ts');
    const { publishSharedManuscriptPackage } = await import('/src/services/collaborationApi.ts');
    const { requestStudioApi } = await import('/src/services/authApi.ts');
    const pending = await buildOmiContainer({...useStudioStore.getState().manuscript, title:'Working title before checkpoint'});
    await publishSharedManuscriptPackage({documentId:current.id, packageVersion:OMI_CONTAINER_VERSION, bytes:pending.bytes});
    let rejected;
    try {
      await requestStudioApi('/api/v1/collaboration/documents/'+current.id+'/publication-layout/baseline',{method:'POST',body:'{}'});
    } catch (error) { rejected = error; }
    if (rejected?.status !== 409 || rejected.code !== 'PUBLICATION_SOURCE_CHANGED') throw Error('A working package must request a checkpoint.');
    state.setTitle('Committed publication layout');
    state.checkpoint('manual');
    const committed = useStudioStore.getState().manuscript;
    const result = await buildOmiContainer(committed);
    if (!result.validForExport) throw Error('Invalid shared fixture package: '+JSON.stringify(result.diagnostics));
    await publishSharedManuscriptPackage({ documentId: committed.id, packageVersion: OMI_CONTAINER_VERSION, bytes: result.bytes });
    globalThis.dispatchEvent(new Event('omi:collaboration-access-changed'));
    return committed;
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
  const layoutUrl = origin + '/api/v1/collaboration/documents/' + manuscript.id + '/publication-layout';
  const panel = page => page.locator('details').filter({ has: page.getByText('Shared publication layout', { exact: true }) });
  // Freeze the committed package before either participant starts another working revision.
  await owner.page.getByText('Shared publication layout', {exact:true}).click();
  await panel(owner.page).getByRole('button', {name:'Start from the shared revision'}).click();
  await expect(panel(owner.page).getByLabel('Layout object')).toBeVisible();
  await owner.page.getByText('Shared publication layout', {exact:true}).click();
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

  for (const { page } of accounts) await page.getByText('Shared publication layout', {exact:true}).click();
  const field = page => panel(page).getByRole('textbox',{name:'Value',exact:true});
  for (const {page} of accounts) await panel(page).getByLabel('Layout object').selectOption('cell:shared-table');
  await expect(field(owner.page)).toHaveValue('Author');
  await expect(field(editor.page)).toHaveValue('Author', {timeout:15000});
  const baseline = await (await editor.context.request.get(layoutUrl)).json();
  await field(owner.page).fill('Layout A');
  await panel(owner.page).getByRole('button',{name:'Save change',exact:true}).click();
  await expect(field(editor.page)).toHaveValue('Layout A',{timeout:15000});
  const stale = await editor.context.request.patch(layoutUrl,{headers:{Origin:origin},data:{
    revisionId:baseline.revisionId,baselineDigest:baseline.baselineDigest,stateVersion:baseline.stateVersion,
    command:{kind:'cell',id:'shared-table',row:0,column:0,value:'stale overwrite'}}});
  assert.equal(stale.status(),409);
  await field(editor.page).fill('Layout B');
  await panel(editor.page).getByRole('button',{name:'Save change',exact:true}).click();
  await expect(field(owner.page)).toHaveValue('Layout B',{timeout:15000});
  const numeric = page => panel(page).getByRole('spinbutton',{name:'Value',exact:true});
  for (const {page} of accounts) await panel(page).getByLabel('Layout object').selectOption('frame:proof-frame');
  await numeric(editor.page).fill('18.5');
  await panel(editor.page).getByRole('button',{name:'Save change',exact:true}).click();
  await expect(numeric(owner.page)).toHaveValue('18.5',{timeout:15000});
  const styleId = baseline.layout.styles.defaultStyleId;
  for (const target of ['page:main','style:'+styleId]) {
    for (const {page} of accounts) await panel(page).getByLabel('Layout object').selectOption(target);
    const value = target==='page:main' ? '190' : '12.5';
    await numeric(owner.page).fill(value);
    await panel(owner.page).getByRole('button',{name:'Save change',exact:true}).click();
    await expect(numeric(editor.page)).toHaveValue(value,{timeout:15000});
  }
  const repeat = await owner.context.request.post(layoutUrl+'/baseline',{headers:{Origin:origin},data:{}});
  assert.equal(repeat.status(),200);
  assert.deepEqual(await repeat.json(),{created:false});
  const latest = await (await owner.context.request.get(layoutUrl)).json();
  assert.equal(latest.stateVersion,baseline.stateVersion+5);
  assert.equal(latest.layout.tables[0].table.cells[0][0],'Layout B');
  assert.equal(latest.layout.frames.frames[0].xMm,18.5);
  assert.equal(latest.layout.pages.styles[0].page.width,190);
  assert.equal(latest.layout.styles.items.find(style=>style.id===styleId).properties.fontSize,12.5);
  const downloading = owner.page.waitForEvent('download').catch(async error => { throw new Error(await panel(owner.page).innerText(), { cause: error }); });
  await panel(owner.page).getByRole('button', {name:'Download baseline revision with saved layout (.omi)'}).click();
  const file = await downloading;
  assert.ok(file.suggestedFilename().endsWith('-layout-5.omi'));
  const exported = await owner.page.evaluate(async base64 => {
    const { inspectOmiContainer } = await import('/src/services/omiContainerImport.ts');
    const { getAppliedPublicationTemplate } = await import('/src/model/publicationTemplates.ts');
    const { FRAME_LAYOUT_EXTENSION } = await import('/src/model/publicationFrames.ts');
    const plan = await inspectOmiContainer(Uint8Array.from(atob(base64), ch => ch.charCodeAt(0)));
    if (!plan.validForImport) throw Error(JSON.stringify(plan.diagnostics));
    const m = plan.manuscript;
    const style = getAppliedPublicationTemplate(m).style;
    return { image: btoa(String.fromCharCode(...plan.assets.find(a=>a.metadata.id==='sample-pixel').bytes)),
      cell: m.sections[0].blocks.find(b=>b.id==='shared-table').visual.cells[0][0],
      frame: m.extensions[FRAME_LAYOUT_EXTENSION].frames[0].xMm, page: style.pageStyles.styles[0].page.width,
      size: style.paragraphStyles.items.find(s=>s.id===style.paragraphStyles.defaultStyleId).properties.fontSize,
      parent: m.revisionHistory.revisions.at(-1).parentRevisionIds, note: m.annotations[0].id };
  }, (await readFile(await file.path())).toString('base64'));
  assert.deepEqual(exported,{image:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8XkAAAAASUVORK5CYII=',cell:'Layout B',frame:18.5,page:190,size:12.5,parent:[latest.revisionId],note:'live-note'});
  // Read through a freshly started Studio API process with an independent DB pool.
  const cold = fork(new URL('./support/publication-restart-api.mjs', import.meta.url), [], {execArgv:[]});
  try {
    const [port] = await once(cold,'message');
    const restored = await owner.context.request.get('http://127.0.0.1:'+port+new URL(layoutUrl).pathname);
    assert.equal(restored.status(),200);
    assert.deepEqual((await restored.json()).layout,latest.layout);
  } finally { const stopped = once(cold,'exit'); cold.kill(); await stopped; }

  const revoke = await owner.context.request.delete(origin + '/api/collaboration/documents/' + manuscript.id + '/members/' + editor.id,
    { headers: { Origin: origin } });
  assert.equal(revoke.ok(), true, 'owner can revoke the other account');
  const denied = await editor.context.request.patch(layoutUrl,{headers:{Origin:origin},data:{
    revisionId:latest.revisionId,baselineDigest:latest.baselineDigest,stateVersion:latest.stateVersion,
    command:{kind:'cell',id:'shared-table',row:0,column:0,value:'revoked overwrite'}}});
  assert.equal(denied.status(),403);
  assert.equal((await (await owner.context.request.get(layoutUrl)).json()).stateVersion,latest.stateVersion);
  const ticket = await editor.context.request.post(origin + '/api/collaboration/documents/' + manuscript.id + '/connection-ticket',
    { data: {}, headers: { Origin: origin } });
  assert.equal(ticket.status(), 403);
  await expect(status(editor.page)).not.toHaveAttribute('data-collaboration-transport-phase', 'synchronized', { timeout: 25000 });
  await expect(editor.page.locator('.omi-continuous-tiptap-editor[contenteditable="true"]')).toHaveCount(0, { timeout: 15000 });
  await type(owner.page, ' still editing');
  await expect.poll(() => text(owner.page)).toBe(expected + ' after restart still editing');
  const guest = await browser.newContext();
  try {
    assert.equal((await guest.request.get(layoutUrl)).status(), 401);
  } finally { await guest.close(); }
  for (const role of ['AUTHOR', 'VIEWER']) {
    await prisma.collaborationMember.update({
      where: {documentId_userId:{documentId:manuscript.id,userId:editor.id}},
      data:{role,revokedAt:null},
    });
    assert.equal((await editor.context.request.get(layoutUrl)).status(),403);
    assert.equal((await editor.context.request.get(layoutUrl+'/source')).status(),403);
    assert.equal((await editor.context.request.patch(layoutUrl,{headers:{Origin:origin},data:{
      baselineDigest: latest.baselineDigest,revisionId:latest.revisionId,stateVersion:latest.stateVersion,
      command:{kind:'cell', id:'shared-table',row:0,column:0,value:'restricted'},
    }})).status(),403);
  }
  assert.equal((await (await owner.context.request.get(layoutUrl)).json()).stateVersion, latest.stateVersion);
  assert.deepEqual(runtimeErrors, []);
});
