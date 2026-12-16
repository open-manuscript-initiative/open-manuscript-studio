import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { devices, expect } from '@playwright/test';
import { validateLoopbackOrigin } from '../lcc-load/contract.mjs';
import { validateBrowserResult } from './contract.mjs';
import { ACCEPTED_MARKER, BASE_TEXT, BLOCK_ID, FINAL_TEXT, INITIAL_TEXT, REMOVED_MARKER, REQUIRED_MARKERS, SECTION_ID } from './fixture.mjs';

const LOCAL_ORIGIN = 'http://127.0.0.1:43871';
const RUNTIME = '/scripts/lcc-collaborative/browser-runtime.mjs';
const PARAGRAPH = '.omi-continuous-tiptap-editor [data-block-id="' + BLOCK_ID + '"]';
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_PDF_BYTES = 16 * 1024 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');
const requireValue = (condition, code) => { if (!condition) throw new Error(code); };

/** Passive request parsing. No route handlers, fulfilled responses, renderer
 * substitutes or browser credentials are retained in the resulting evidence. */
export function captureRenderRequest(url, method, body, origin) {
  if (method !== 'POST') return null;
  const parsed = new URL(url);
  const shared = parsed.origin === origin && parsed.pathname === '/api/publication/render/pdf';
  const local = parsed.origin === LOCAL_ORIGIN && parsed.pathname === '/render/pdf';
  if (!shared && !local) return null;
  requireValue(!parsed.search && !parsed.hash && !parsed.username && !parsed.password &&
    Buffer.isBuffer(body) && body.length > 0 && body.length <= MAX_HTML_BYTES * 2,
  'LCC_BROWSER_RENDER_REQUEST');
  let payload;
  try { payload = JSON.parse(body.toString('utf8')); } catch { throw new Error('LCC_BROWSER_RENDER_REQUEST'); }
  requireValue(payload && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === 2 && typeof payload.html === 'string' &&
    Buffer.byteLength(payload.html) > 0 && Buffer.byteLength(payload.html) <= MAX_HTML_BYTES &&
    typeof payload.fileName === 'string' && /^[A-Za-z0-9._-]{1,256}\.pdf$/.test(payload.fileName),
  'LCC_BROWSER_RENDER_REQUEST');
  return { kind: shared ? 'shared' : 'local', html: payload.html, fileName: payload.fileName };
}

// Independently compare the HTTP exchange with the actual intercepted bytes.
// Never copy the pairing code, job identifier or headers into the receipt.
export function checkRenderBinding(mode, request, response, pdf, seen) {
  const keys = ['x-omi-compute-profile', 'x-omi-compute-job', 'x-omi-compute-input'];
  const output = 'x-omi-compute-output';
  const sent = request.headers(), received = response.headers();
  const invalid = 'LCC_BROWSER_RENDER_RESPONSE';
  if (mode === 'shared') {
    requireValue([...keys, output].every(key => sent[key] === undefined && received[key] === undefined), invalid);
    return;
  }
  const job = sent[keys[1]];
  requireValue(mode === 'local' && sent[keys[0]] === 'render-pdf/1' &&
    typeof job === 'string' && /^[a-f0-9]{32}$/.test(job) && !seen.has(job) &&
    sent[keys[2]] === hash(request.postDataBuffer()) && sent[output] === undefined &&
    keys.every(key => received[key] === sent[key]) && received[output] === hash(pdf) &&
    received['content-length'] === String(pdf.length), invalid);
  seen.add(job);
}

/** Preserve every transport check while reporting only fixed, content-free
 * failure categories. In particular, a CDP body-read error must not be confused
 * with an HTTP failure, nor treated as successful artifact observation. */
export async function observeRenderResponse(mode, response, seenJobs) {
  let failure = 'LCC_BROWSER_RENDER_STATUS';
  try {
    requireValue(response.status() === 200, failure);
    failure = 'LCC_BROWSER_RENDER_HEADERS';
    requireValue((await response.headerValue('content-type'))?.split(';')[0] === 'application/pdf' &&
      await response.headerValue('x-omi-pdf-renderer') === 'vivliostyle-cli' &&
      await response.headerValue('x-omi-pdf-renderer-version') === '11.0.4', failure);
    failure = 'LCC_BROWSER_RENDER_BODY_UNAVAILABLE';
    // body() already waits for the response's terminal network state and
    // rejects an unavailable/incomplete body. Playwright's client-side
    // finished() waiter is not settled by requestfailed, so awaiting it first
    // can deadlock the observer until the whole browser is closed.
    const bytes = await response.body();
    failure = 'LCC_BROWSER_RENDER_BODY_SIZE';
    requireValue(bytes.length > 5 && bytes.length <= MAX_PDF_BYTES, failure);
    failure = 'LCC_BROWSER_RENDER_BINDING';
    checkRenderBinding(mode, response.request(), response, bytes, seenJobs);
    return bytes;
  } catch {
    // Raw protocol errors can contain URLs, request data or browser state.
    throw new Error(failure);
  }
}

const RENDER_OBSERVATION_FAILURES = new Set([
  'LCC_BROWSER_RENDER_STATUS', 'LCC_BROWSER_RENDER_HEADERS', 'LCC_BROWSER_RENDER_BODY_UNAVAILABLE',
  'LCC_BROWSER_RENDER_BODY_SIZE', 'LCC_BROWSER_RENDER_BINDING', 'LCC_BROWSER_RENDER_REQUEST_FAILED',
  'LCC_BROWSER_RENDER_ABORTED', 'LCC_BROWSER_RENDER_DISCONNECTED', 'LCC_BROWSER_RENDER_TIMEOUT',
  'LCC_BROWSER_RENDER_CONTEXT_CHANGED', 'LCC_BROWSER_RENDER_COMPUTE_INTEGRITY',
  'LCC_BROWSER_RENDER_COMPUTE_FAILED', 'LCC_BROWSER_RENDER_COMPUTE_BUSY',
  'LCC_BROWSER_RENDER_UI_READY_AFTER_ABORT',
]);

export function renderRequestFailure(request) {
  // Only release fixed categories. Never log the browser's raw error text.
  switch (request.failure()?.errorText) {
    case 'net::ERR_ABORTED': return new Error('LCC_BROWSER_RENDER_ABORTED');
    case 'net::ERR_CONNECTION_RESET':
    case 'net::ERR_CONNECTION_CLOSED':
    case 'net::ERR_EMPTY_RESPONSE': return new Error('LCC_BROWSER_RENDER_DISCONNECTED');
    case 'net::ERR_TIMED_OUT': return new Error('LCC_BROWSER_RENDER_TIMEOUT');
    default: return new Error('LCC_BROWSER_RENDER_REQUEST_FAILED');
  }
}

/** An aborted fetch is sometimes the consequence of an explicit reader
 * rejection, rather than its cause. Only allow fixed UI messages; never
 * put rendered manuscript, a URL, arbitrary errors or credentials in a receipt. */
export function diagnoseReaderAbort(messages, artifactReady) {
  const known = new Map([
    ['The manuscript, account or PDF processor changed. Prepare the PDF again.', 'CONTEXT_CHANGED'],
    ['The PDF could not be verified against this request. The result was discarded.', 'COMPUTE_INTEGRITY'],
    ['PDF processing failed. Check the workstation tools and settings.', 'COMPUTE_FAILED'],
    ['The PDF processor is busy. Retry when it is available.', 'COMPUTE_BUSY'],
  ]);
  for (const message of messages) {
    const code = known.get(message);
    if (code) return new Error('LCC_BROWSER_RENDER_' + code);
  }
  return new Error(artifactReady ? 'LCC_BROWSER_RENDER_UI_READY_AFTER_ABORT' : 'LCC_BROWSER_RENDER_ABORTED');
}

/** The receipt has a bounded code field, so retain the scenario phase in that
 * code without copying any observed URL, headers or underlying error text. */
export function browserFailureCode(error, phase) {
  const stage = /^[A-Z][A-Z0-9_]{0,31}$/.test(phase ?? '') ? phase : 'SCENARIO';
  const code = error?.message;
  if (RENDER_OBSERVATION_FAILURES.has(code)) return 'LCC_BROWSER_' + stage + '_' + code.slice('LCC_BROWSER_'.length);
  return /^LCC_[A-Z0-9_]{1,70}$/.test(code ?? '') ? code : 'LCC_BROWSER_' + stage + '_FAILED';
}

export function isProcessingPost(url, method, origin) {
  if (method !== 'POST') return false;
  const parsed = new URL(url);
  // The actual paired worker uses these body-free admission controls before
  // render dispatch. They are transport coordination, not extra PDF processing.
  if (parsed.origin === LOCAL_ORIGIN && !parsed.search && !parsed.hash &&
      !parsed.username && !parsed.password &&
      ['/queue/reserve', '/queue/release'].includes(parsed.pathname)) return false;
  const path = parsed.pathname.toLowerCase().replace(/\/+$/, '');
  return (parsed.origin === origin && (path.startsWith('/api/publication/') ||
    path.startsWith('/api/v1/publication/') || path === '/api/import/pdf')) ||
    parsed.origin === LOCAL_ORIGIN;
}

async function captureSource(page, allowPending = false) {
  return page.evaluate(async ({ runtime, allowPending }) => {
    const [{ useStudioStore }, { extractManuscriptState }, { canonicalizeManuscriptState },
      { resolvePublicationProfile }, { canonicalJson }] = await Promise.all([
      import('/src/app/useStudioStore.ts'), import('/src/model/versioning.ts'),
      import('/src/model/stateDigest.ts'), import('/src/model/publicationProfile.ts'), import(runtime),
    ]);
    const state = useStudioStore.getState(), source = state.manuscript;
    const head = source.revisionHistory.revisions.find(item => item.id === source.headRevisionId);
    if (allowPending && state.hasOpenDocument && state.pendingChangeSet) return null;
    if (!state.hasOpenDocument || state.pendingChangeSet || !head) throw new Error('Uncommitted source.');
    const canonicalState = canonicalizeManuscriptState(head.snapshot.state);
    if (canonicalState !== canonicalizeManuscriptState(extractManuscriptState(source))) throw new Error('Source mismatch.');
    return { manuscriptId: source.id, revisionId: source.headRevisionId, canonicalState,
      canonicalProfile: canonicalJson(resolvePublicationProfile(source)) };
  }, { runtime: RUNTIME, allowPending });
}

async function readSharedState(page) {
  return page.locator(PARAGRAPH).evaluate(async (paragraph, runtime) =>
    (await import(runtime)).captureMountedYjsState(paragraph), RUNTIME);
}

async function storeText(page) {
  return page.evaluate(async blockId => {
    const { useStudioStore } = await import('/src/app/useStudioStore.ts');
    const blocks = useStudioStore.getState().manuscript.sections.flatMap(section => section.blocks);
    const block = blocks.find(item => item.id === blockId);
    if (!block) return null;
    try {
      const json = JSON.parse(block.content);
      if (json.type !== 'doc' || json.content?.length !== 1 || json.content[0].type !== 'paragraph') return null;
      return (json.content[0].content ?? []).map(item => item.type === 'text' ? item.text : '').join('');
    } catch { return block.content; }
  }, BLOCK_ID);
}

/** A live replica may keep deleted content for undo even when its peer
 * garbage-collects that content. For this single-paragraph fixture, require
 * equal visible content, clocks and deletion coverage, not identical encoding
 * of deleted payloads. Owner/server full-update evidence remains byte-exact. */
export function sharedProjectionConverged(owner, peer, expectedText) {
  return owner.text === expectedText && peer.text === expectedText &&
    Buffer.from(owner.vector).equals(Buffer.from(peer.vector)) &&
    Array.isArray(owner.deletions) && Array.isArray(peer.deletions) &&
    JSON.stringify(owner.deletions) === JSON.stringify(peer.deletions);
}

async function waitForCommittedProjection(owner, editor, documentId, expectedText) {
  // Only the owner's OMI revision is being exported. The peer must have
  // projected the same edit, but own revision IDs and idle commits independently.
  // Never checkpoint on behalf of the UI or retry a render.
  let pending = 'REPLICAS';
  try {
    await expect.poll(async () => {
      const [ownerState, peerState, ownerText, peerText, ownerSource] = await Promise.all([
        readSharedState(owner), readSharedState(editor), storeText(owner), storeText(editor),
        captureSource(owner, true),
      ]);
      if (!sharedProjectionConverged(ownerState, peerState, expectedText)) { pending = 'REPLICAS'; return false; }
      if (ownerText !== expectedText || peerText !== expectedText) { pending = 'TEXT'; return false; }
      if (ownerSource?.manuscriptId !== documentId) { pending = 'OWNER_REVISION'; return false; }
      return true;
    }, { timeout: 30000 }).toBe(true);
  } catch {
    // Report only a bounded condition code; never copy browser/store data.
    throw new Error('LCC_BROWSER_PROJECTION_' + pending);
  }
}

async function selectPeerText(page, remove) {
  // Transport synchronization can precede the editor's editable-state effect.
  // Wait for the same actual editable surface as the PostgreSQL browser gate;
  // the owner's passive capture remains valid while its editor is hidden.
  const target = page.locator('.omi-continuous-tiptap-editor[contenteditable="true"] [data-block-id="' + BLOCK_ID + '"]');
  await expect(target).toBeVisible();
  await target.evaluate((paragraph, { blockId, remove, marker }) => {
    const editor = paragraph.closest('.ProseMirror')?.editor;
    if (!editor || !editor.isEditable) throw new Error('Peer editor is unavailable.');
    let selection;
    editor.state.doc.forEach((node, offset) => {
      if (node.attrs.omiBlockId !== blockId) return;
      if (remove) {
        if (!node.textContent.startsWith(marker + ' ')) throw new Error('Missing deletion marker.');
        selection = { from: offset + 1, to: offset + 1 + marker.length + 1 };
      } else selection = offset + 1 + node.content.size;
    });
    if (selection === undefined) throw new Error('Peer paragraph is unavailable.');
    editor.commands.setTextSelection(selection);
    editor.view.focus();
  }, { blockId: BLOCK_ID, remove, marker: REMOVED_MARKER });
  // Selection is prepared without modifying the document. The actual change
  // enters through the focused production editor's keyboard handlers.
  if (remove) await page.keyboard.press('Backspace');
  else await page.keyboard.type(' ' + ACCEPTED_MARKER);
}

async function installPdfReadGate(page) {
  await page.evaluate(() => {
    const original = Blob.prototype.arrayBuffer;
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const gate = { reached: false, release, restore: () => { Blob.prototype.arrayBuffer = original; release(); } };
    globalThis.__lccCollaborativePdfRead = gate;
    Blob.prototype.arrayBuffer = function () {
      // Start the real immutable Blob read now. Hold only its Promise delivery,
      // after real rendering and transport have completed; never change bytes.
      const actual = original.call(this);
      if (!gate.reached && this.type.split(';')[0] === 'application/pdf' && this.size > 5) {
        gate.reached = true;
        return actual.then(async bytes => { await pending; return bytes; });
      }
      return actual;
    };
  });
}

async function restorePdfReadGate(page) {
  await page.evaluate(() => {
    globalThis.__lccCollaborativePdfRead?.restore();
    delete globalThis.__lccCollaborativePdfRead;
  });
}

async function download(page, button, maximumBytes) {
  const pending = page.waitForEvent('download', { timeout: 15000 });
  void pending.catch(() => {});
  await button.click();
  const item = await pending;
  const path = await item.path();
  requireValue(path && await item.failure() === null, 'LCC_BROWSER_DOWNLOAD_FAILED');
  const size = (await stat(path)).size;
  requireValue(size > 0 && size <= maximumBytes, 'LCC_BROWSER_DOWNLOAD_SIZE');
  const bytes = await readFile(path);
  requireValue(bytes.length === size, 'LCC_BROWSER_DOWNLOAD_SIZE');
  return { bytes, fileName: item.suggestedFilename() };
}

/** Actual two-account browser workflow. Only the peer edits shared text; the
 * owner consumes the normal hidden Yjs-to-OMI projection and reader export UI. */
export async function runBrowserScenario({ browser, origin, mode, accounts, documentId,
  pairingCode, addEditor, verifyPdf, signal }) {
  let phase = 'CONFIGURATION', observerFailure = null, reader;
  const contexts = [], downloads = [], records = [], observations = [];
  let otherProcessingPosts = 0, staleDownloads;
  const interrupted = () => { void Promise.allSettled(contexts.map(context => context.close())); };
  const active = () => {
    if (signal?.aborted) throw new Error('LCC_BROWSER_' + phase + '_INTERRUPTED');
    if (observerFailure) throw observerFailure;
  };
  signal?.addEventListener('abort', interrupted, { once: true });
  try {
    requireValue(validateLoopbackOrigin(origin).origin === origin && ['local', 'shared'].includes(mode) &&
      /^[a-f0-9-]{36}$/.test(documentId) && Array.isArray(accounts) && accounts.length === 2 &&
      accounts.every(account => account && ['id', 'email', 'password'].every(key => typeof account[key] === 'string' &&
        account[key].length > 0 && account[key].length <= 256)) && accounts[0].id !== accounts[1].id &&
      typeof addEditor === 'function' && typeof verifyPdf === 'function' &&
      (mode !== 'local' || /^[a-f0-9]{64}$/.test(pairingCode)), 'LCC_BROWSER_CONFIGURATION');
    active();
    phase = 'SIGN_IN';
    const pages = [];
    for (const [index, account] of accounts.entries()) {
      // The production collaborative reader is a presentation-device surface.
      // Use the same mobile emulation as its reader regressions for the owner;
      // the peer remains desktop. This is not a physical-device measurement.
      const presentation = index === 0
        ? { userAgent: devices['Pixel 7'].userAgent, hasTouch: true, viewport: { width: 851, height: 900 } }
        : { viewport: { width: 1440, height: 900 } };
      const context = await browser.newContext({ ...presentation, locale: 'en-US', acceptDownloads: true });
      contexts.push(context);
      context.setDefaultTimeout(15000); context.setDefaultNavigationTimeout(60000);
      const page = await context.newPage(); pages.push(page);
      page.on('pageerror', () => { observerFailure ??= new Error('LCC_BROWSER_RUNTIME_ERROR'); });
      await page.goto(origin);
      await page.getByLabel('Email address').fill(account.email);
      await page.getByLabel('Password', { exact: true }).fill(account.password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByRole('button', { name: /^New OMI study/ }).click();
      active();
    }
    const [owner, editor] = pages;
    // A top-level reload or navigation loses the exact live editing session;
    // distinguish it from a transport abort without logging page URLs.
    for (const page of pages) page.on('domcontentloaded', () => {
      observerFailure ??= new Error('LCC_BROWSER_SESSION_NAVIGATED');
    });
    owner.on('download', item => { downloads.push(item.suggestedFilename()); });
    const byRequest = new Map(), seenJobs = new Set();
    owner.on('request', request => {
      try {
        const captured = captureRenderRequest(request.url(), request.method(), request.postDataBuffer(), origin);
        if (!captured) {
          if (isProcessingPost(request.url(), request.method(), origin)) otherProcessingPosts++;
          return;
        }
        requireValue(captured.kind === mode && records.length < 3, 'LCC_BROWSER_UNEXPECTED_RENDER');
        const record = { ...captured, responseSha256: null, successful: false };
        record.source = captureSource(owner).catch(() => {
          observerFailure ??= new Error('LCC_BROWSER_SOURCE_CAPTURE'); return null;
        });
        records.push(record); byRequest.set(request, record);
      } catch { observerFailure ??= new Error('LCC_BROWSER_RENDER_REQUEST'); }
    });
    // Observe the completed transfer once. The response event only means
    // headers arrived. A terminal failure must never compete with a body read.
    owner.on('requestfinished', request => {
      const record = byRequest.get(request);
      if (!record) return;
      const observed = request.response().then(response => {
        requireValue(response, 'LCC_BROWSER_RENDER_BODY_UNAVAILABLE');
        return observeRenderResponse(mode, response, seenJobs);
      }, () => { throw new Error('LCC_BROWSER_RENDER_BODY_UNAVAILABLE'); }).then(bytes => {
        record.responseSha256 = hash(bytes); record.successful = true;
      }).catch(error => { observerFailure ??= error; });
      observations.push(observed);
    });
    owner.on('requestfailed', request => {
      if (byRequest.has(request)) observerFailure ??= renderRequestFailure(request);
    });

    phase = 'CREATE_DOCUMENT';
    const manuscript = await owner.evaluate(async fixture => {
      const [{ useStudioStore }, { extractManuscriptState, createInitialVersioningEnvelope },
        { createCollaborationDocument }, { encodeInitialCollaborationState }, { buildSectionNumberMap }] = await Promise.all([
        import('/src/app/useStudioStore.ts'), import('/src/model/versioning.ts'),
        import('/src/services/collaborationApi.ts'), import('/src/editor/collaborationDocument.ts'),
        import('/src/model/sectionNumbering.ts'),
      ]);
      const base = extractManuscriptState(useStudioStore.getState().manuscript);
      const timestamp = new Date().toISOString();
      const state = { ...base, id: fixture.documentId, title: 'Collaborative revision evidence', locale: 'en',
        updatedAt: timestamp, sections: [{ id: fixture.sectionId, title: '', blocks: [
          { id: fixture.blockId, type: 'paragraph', content: fixture.text },
        ] }] };
      const current = { ...state, ...createInitialVersioningEnvelope(state, { summary: 'Synthetic collaborative fixture', timestamp }) };
      useStudioStore.getState().loadManuscript(current);
      await createCollaborationDocument({ documentId: current.id, title: current.title,
        initialState: encodeInitialCollaborationState([{ rootSectionId: fixture.sectionId, sections: current.sections }],
          buildSectionNumberMap(current.sections, current.sectionNumberingStyle)) });
      globalThis.dispatchEvent(new Event('omi:collaboration-access-changed'));
      return useStudioStore.getState().manuscript;
    }, { documentId, sectionId: SECTION_ID, blockId: BLOCK_ID, text: BASE_TEXT });
    await addEditor(documentId, accounts[1].id);
    await editor.evaluate(async current => {
      const { useStudioStore } = await import('/src/app/useStudioStore.ts');
      useStudioStore.getState().loadManuscript(current);
      globalThis.dispatchEvent(new Event('omi:collaboration-access-changed'));
    }, manuscript);
    for (const [index, page] of pages.entries()) {
      phase = index === 0 ? 'OWNER_TRANSPORT' : 'PEER_TRANSPORT';
      await expect(page.locator('[data-collaboration-transport-phase]'))
        .toHaveAttribute('data-collaboration-transport-phase', 'synchronized', { timeout: 30000 });
    }
    phase = 'INITIAL_PEER_EDIT';
    await selectPeerText(editor, false);
    for (const [index, page] of pages.entries()) {
      phase = index === 0 ? 'OWNER_PROJECTION' : 'PEER_PROJECTION';
      await expect.poll(() => storeText(page), { timeout: 20000 }).toBe(INITIAL_TEXT);
    }
    phase = 'INITIAL_COMMITTED_PROJECTION';
    await waitForCommittedProjection(owner, editor, documentId, INITIAL_TEXT);
    active();
    phase = mode === 'local' ? 'LOCAL_PROCESSOR_PAIRING' : 'SHARED_PROCESSOR_SELECTION';
    if (mode === 'local') await owner.context().grantPermissions(['local-network-access'], { origin });
    await owner.evaluate(async ({ mode, pairingCode }) => {
      const { connectWorkstation, selectServerProcessor } = await import('/src/services/publicationProcessor.ts');
      if (mode === 'local') await connectWorkstation(pairingCode, AbortSignal.timeout(10000));
      else selectServerProcessor();
    }, { mode, pairingCode });
    phase = 'WORKSPACE_MENU';
    const switcher = owner.locator('.focus-workspace-switcher:visible');
    await switcher.getByRole('button', { name: /^Workspace:/ }).click();
    const publication = switcher.locator('[data-workspace-option="publication"]');
    await expect(publication).not.toHaveAttribute('aria-disabled', 'true');
    phase = 'READER_OPEN';
    await publication.click();
    reader = owner.locator('[data-publication-reader-workspace] .mobile-publication-presentation');
    await expect(reader).toBeVisible();
    await expect(owner.locator('[data-integrated-publication-workspace]')).toHaveCount(0);
    const save = reader.getByRole('button', { name: 'Save print PDF', exact: true });
    const refresh = reader.getByRole('button', { name: 'Refresh preview', exact: true });
    const artifactButton = reader.getByRole('button', { name: /^Download document \(/ });
    const sidecarButton = reader.getByRole('button', { name: 'Download verification JSON', exact: true });
    phase = 'READER_COMMITTED_PROJECTION';
    // Switching workspaces parks the authoring view, but its collaborative
    // projection continues to run. Confirm convergence on the retained editor
    // after that transition, then refresh the read-only preview from the final
    // committed source. This is setup only: never retry or hide a failed render.
    await waitForCommittedProjection(owner, editor, documentId, INITIAL_TEXT);
    phase = 'READER_READY';
    await expect(refresh).toBeEnabled({ timeout: 30000 });
    await refresh.click();
    await expect(save).toBeEnabled({ timeout: 30000 });
    active();

    const verifyExport = async (index, recovered) => {
      await expect.poll(() => { active(); return artifactButton.isVisible(); }, { timeout: 180000 }).toBe(true);
      await expect.poll(() => records.length, { timeout: 10000 }).toBe(index + 1);
      const record = records[index], source = await record.source;
      requireValue(source?.manuscriptId === documentId, 'LCC_BROWSER_SOURCE_CAPTURE');
      // Finish the independent transport observation before either download
      // starts a browser delivery/navigation. Match the stale-export barrier;
      // a ready UI artifact does not prove that the CDP observer has finished.
      await expect.poll(() => { active(); return record.successful; }, { timeout: 30000 }).toBe(true);
      const pdf = await download(owner, artifactButton, MAX_PDF_BYTES);
      const sidecar = await download(owner, sidecarButton, 64 * 1024);
      await Promise.all(observations); active();
      requireValue(record.successful && hash(pdf.bytes) === record.responseSha256 && pdf.fileName === record.fileName &&
        sidecar.fileName === pdf.fileName + '.omi-build.json', 'LCC_BROWSER_DOWNLOAD_MISMATCH');
      return verifyPdf({ pdf: pdf.bytes, sidecarText: sidecar.bytes.toString('utf8'), fileName: pdf.fileName,
        expected: { ...source, html: record.html,
          requiredMarkers: recovered ? [...REQUIRED_MARKERS] : [...REQUIRED_MARKERS, REMOVED_MARKER],
          forbiddenMarkers: recovered ? [REMOVED_MARKER] : [] } });
    };

    phase = 'INITIAL_EXPORT';
    await save.click();
    const initial = await verifyExport(0, false);
    requireValue(downloads.length === 2, 'LCC_BROWSER_UNEXPECTED_DOWNLOAD');
    phase = 'STALE_EXPORT';
    const downloadsBeforeStale = downloads.length;
    await installPdfReadGate(owner);
    try {
      await save.click();
      await expect.poll(() => { active(); return owner.evaluate(() => globalThis.__lccCollaborativePdfRead?.reached); },
        { timeout: 180000 }).toBe(true);
      await expect.poll(() => records.length, { timeout: 10000 }).toBe(2);
      // The race deliberately holds provenance after actual rendering and
      // transport. Capture the complete response independently before the peer
      // edit aborts the shared fetch; do not make CDP response observation race
      // that cancellation or wait indefinitely after a failed request.
      phase = 'STALE_RESPONSE_OBSERVATION';
      await expect.poll(() => { active(); return records[1].successful; }, { timeout: 30000 }).toBe(true);
      phase = 'STALE_SOURCE_CAPTURE';
      const staleSource = await records[1].source;
      requireValue(staleSource?.manuscriptId === documentId, 'LCC_BROWSER_SOURCE_CAPTURE');
      phase = 'STALE_EXPORT';
      await expect(artifactButton).toHaveCount(0); await expect(sidecarButton).toHaveCount(0);
      const before = await readSharedState(owner);
      requireValue(before.text === INITIAL_TEXT, 'LCC_BROWSER_INITIAL_SHARED_STATE');
      await selectPeerText(editor, true);
      await expect.poll(() => storeText(owner), { timeout: 20000 }).toBe(FINAL_TEXT);
      await expect.poll(async () => (await readSharedState(owner)).text, { timeout: 20000 }).toBe(FINAL_TEXT);
      const after = await readSharedState(owner);
      requireValue(hash(Buffer.from(before.vector)) === hash(Buffer.from(after.vector)) &&
        hash(Buffer.from(before.update)) !== hash(Buffer.from(after.update)), 'LCC_BROWSER_DELETE_ONLY_PROOF');
      const changed = await owner.evaluate(async canonicalBefore => {
        const [{ useStudioStore }, { extractManuscriptState }, { canonicalizeManuscriptState }] = await Promise.all([
          import('/src/app/useStudioStore.ts'), import('/src/model/versioning.ts'), import('/src/model/stateDigest.ts'),
        ]);
        return canonicalizeManuscriptState(extractManuscriptState(useStudioStore.getState().manuscript)) !== canonicalBefore;
      }, staleSource.canonicalState);
      requireValue(changed && downloads.length === 2, 'LCC_BROWSER_STALE_SOURCE');
      await owner.evaluate(() => globalThis.__lccCollaborativePdfRead.release());
      await expect(refresh).toBeEnabled({ timeout: 30000 });
      await expect(reader.getByText('The manuscript has changed. Refresh the preview.', { exact: true }).first()).toBeVisible();
      await expect(artifactButton).toHaveCount(0); await expect(sidecarButton).toHaveCount(0);
      await Promise.all(observations); active();
      requireValue(records.length === 2 && records[1].successful && downloads.length === 2,
        'LCC_BROWSER_STALE_DELIVERY');
      staleDownloads = downloads.length - downloadsBeforeStale;
    } finally { await restorePdfReadGate(owner).catch(() => {}); }

    phase = 'RECOVERY_COMMITTED_PROJECTION';
    await waitForCommittedProjection(owner, editor, documentId, FINAL_TEXT);
    active();
    phase = 'RECOVERY_EXPORT';
    await refresh.click();
    await expect(save).toBeEnabled({ timeout: 30000 });
    requireValue(records.length === 2 && downloads.length === 2, 'LCC_BROWSER_AUTOMATIC_RETRY');
    await save.click();
    const recovered = await verifyExport(2, true);
    requireValue(downloads.length === 4, 'LCC_BROWSER_UNEXPECTED_DOWNLOAD');
    phase = 'FINAL_SHARED_STATE';
    const final = await readSharedState(owner);
    requireValue(final.text === FINAL_TEXT, 'LCC_BROWSER_FINAL_SHARED_STATE');
    active();
    const result = { mode, contexts: contexts.length, exports: { initial, recovered },
      stale: { heldPdfRead: true, deletionOnly: true, stateVectorUnchanged: true, fullUpdateChanged: true,
        sourceChanged: true, deliverySuppressed: true, downloads: staleDownloads },
      requests: { sharedRenderPosts: records.filter(item => item.kind === 'shared').length,
        localRenderPosts: records.filter(item => item.kind === 'local').length, otherProcessingPosts,
        successfulRenderResponses: records.filter(item => item.successful).length },
      final: { updateSha256: hash(Buffer.from(final.update)), stateVectorSha256: hash(Buffer.from(final.vector)),
        textSha256: hash(final.text), rootIds: final.rootIds, blockIds: final.blockIds,
        markerCounts: Object.fromEntries([...REQUIRED_MARKERS, REMOVED_MARKER].map(marker =>
          [marker, final.text.split(marker).length - 1])) } };
    return validateBrowserResult(result, mode);
  } catch (error) {
    // eslint-disable-next-line preserve-caught-error -- Raw Playwright errors can contain private account inputs or document data.
    if (signal?.aborted) throw new Error('LCC_BROWSER_' + phase + '_INTERRUPTED');
    // Let an aborted reader settle before reading only its known, fixed UI
    // rejection categories. Do not retry, deliver, or accept an aborted response.
    if (observerFailure?.message === 'LCC_BROWSER_RENDER_ABORTED' && reader) {
      try {
        await expect(reader.getByRole('button', { name: 'Refresh preview', exact: true }))
          .toBeEnabled({ timeout: 5000 });
        observerFailure = diagnoseReaderAbort(await reader.getByRole('alert').allTextContents(),
          await reader.getByRole('button', { name: /^Download document \(/ }).isVisible());
      } catch { /* The original fixed transport code is sufficient. */ }
    }
    // A failed response may prevent the download button from ever appearing.
    // Keep that observed failure instead of the resulting visibility timeout.
    // eslint-disable-next-line preserve-caught-error -- Only bounded stage codes may cross the browser child boundary.
    throw new Error(browserFailureCode(observerFailure ?? error, phase));
  } finally {
    signal?.removeEventListener('abort', interrupted);
    await Promise.allSettled(contexts.map(context => context.close()));
    await Promise.allSettled(observations);
  }
}
