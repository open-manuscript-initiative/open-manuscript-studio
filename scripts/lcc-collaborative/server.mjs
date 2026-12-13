import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { chmod } from 'node:fs/promises';
import { constants as osConstants, getPriority, setPriority } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { digest } from '../lcc-load/contract.mjs';
import { closeApi, startCoordinationBackend } from '../lcc-load/server.mjs';
import { validateDirectories } from '../lcc-processing/server.mjs';
import { BLOCK_ID, FINAL_TEXT, REMOVED_MARKER, REQUIRED_MARKERS, SECTION_ID } from './fixture.mjs';

const ROLES = new Set(['api', 'worker-local', 'worker-shared']);
const WORKSPACE_NAMES = Object.freeze({ api: 'a', 'worker-local': 'l', 'worker-shared': 'w' });
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const ORIGIN = 'http://127.0.0.1:5317';
const PROCESSING_PATHS = new Set([
  '/api/publication/render/pdf', '/api/publication/render/press', '/api/publication/render/press-proof',
  '/api/publication/inspect/pdf-pages', '/api/publication/slice/pdf', '/api/import/pdf',
  '/api/publication/validate/jats',
]);

function invalidConfiguration() { throw new Error('Invalid isolated collaborative configuration.'); }

export function collaborativeWorkspace(root, role) {
  if (!ROLES.has(role)) invalidConfiguration();
  return join(root, WORKSPACE_NAMES[role]);
}

/** Controller ownership still requires a freshly created cluster and private
 * directories. These checks forbid pointing a child at any unrelated scope. */
export function validateOwnedConfig(environment) {
  const runId = environment.LCC_COLLABORATIVE_RUN_ID;
  const role = environment.LCC_COLLABORATIVE_ROLE;
  const mode = environment.LCC_COLLABORATIVE_MODE;
  const root = environment.LCC_COLLABORATIVE_ROOT;
  const workspace = environment.LCC_COLLABORATIVE_WORKSPACE;
  const documentId = environment.LCC_COLLABORATIVE_DOCUMENT_ID;
  const absolute = value => typeof value === 'string' && value.length > 1 && value.length <= 4096 &&
    isAbsolute(value) && resolve(value) === value &&
    !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
  const absent = keys => { if (keys.some(key => environment[key] !== undefined)) invalidConfiguration(); };
  if (!/^[a-f0-9]{24}$/.test(runId ?? '') || !ROLES.has(role) || !['shared', 'local'].includes(mode) ||
      !absolute(root) || !absolute(workspace) || workspace !== collaborativeWorkspace(root, role) ||
      join(root, 'w.sock').length > 102 || environment.LCC_COLLABORATIVE_ORIGIN !== ORIGIN || environment.NODE_ENV !== 'test') {
    invalidConfiguration();
  }
  if (Object.keys(environment).some(key => /^PG/.test(key))) invalidConfiguration();
  absent(['NODE_OPTIONS', 'NODE_PATH', 'DOTENV_CONFIG_PATH', 'DOTENV_CONFIG_CONTENT',
    'STUDIO_REMOTE_RENDER_ENABLED', 'STUDIO_REMOTE_IMPORT_ENABLED',
    'STUDIO_REMOTE_CONVERSION_ENABLED', 'STUDIO_REMOTE_VALIDATION_ENABLED']);
  const socketPath = join(root, 'w.sock');
  if (role === 'api') {
    if (!UUID.test(documentId ?? '') || environment.FRONTEND_ORIGIN !== ORIGIN ||
        !HASH.test(environment.INTEGRATION_MASTER_KEY ?? '') || environment.MANUSCRIPT_COLLABORATION_ENABLED !== 'true' ||
        environment.COLLABORATION_WS_HOST !== '127.0.0.1' ||
        !/^[1-9][0-9]{0,4}$/.test(environment.COLLABORATION_WS_PORT ?? '') ||
        Number(environment.COLLABORATION_WS_PORT) > 65535) invalidConfiguration();
    absent(['LCC_PAIRING_TOKEN', ...Object.keys(environment).filter(key => /^(?:VIVLIOSTYLE_|OMI_WORKSTATION_)/.test(key))]);
    const database = `omi_lcc_${runId}_collaborative_${mode}`;
    const urls = ['DATABASE_URL', 'IDENTITY_DATABASE_URL'].map((name, index) => {
      const raw = environment[name];
      if (typeof raw !== 'string' || raw.length > 1024 || /\s/.test(raw)) invalidConfiguration();
      let url;
      try { url = new URL(raw); } catch { invalidConfiguration(); }
      if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
          !/^[1-9][0-9]{0,4}$/.test(url.port) || Number(url.port) > 65535 ||
          url.pathname !== '/' + database + (index ? '_id' : '') || !url.username || !url.password ||
          url.search || url.hash) invalidConfiguration();
      const authority = raw.slice(raw.indexOf('://') + 3).split('/')[0];
      if (!authority?.endsWith(`@127.0.0.1:${url.port}`)) invalidConfiguration();
      return url;
    });
    if (urls[0].port !== urls[1].port || urls[0].username !== urls[1].username ||
        urls[0].password !== urls[1].password) invalidConfiguration();
    if (environment.STUDIO_COMPUTE_MODE !== (mode === 'shared' ? 'shared' : 'coordination-only')) invalidConfiguration();
    if (mode === 'shared') {
      if (environment.PDF_WORKER_REQUIRED !== 'true' || environment.PDF_WORKER_SOCKET !== socketPath) invalidConfiguration();
    } else absent(['PDF_WORKER_REQUIRED', 'PDF_WORKER_SOCKET']);
  } else {
    if (role !== 'worker-' + mode) invalidConfiguration();
    absent(['DATABASE_URL', 'IDENTITY_DATABASE_URL', 'INTEGRATION_MASTER_KEY']);
    if (documentId !== undefined && !UUID.test(documentId)) invalidConfiguration();
    if (environment.MANUSCRIPT_COLLABORATION_ENABLED !== undefined && environment.MANUSCRIPT_COLLABORATION_ENABLED !== 'false') {
      invalidConfiguration();
    }
    if (!absolute(environment.VIVLIOSTYLE_CLI_JS) || !absolute(environment.VIVLIOSTYLE_EXECUTABLE_BROWSER) ||
        environment.VIVLIOSTYLE_TIMEOUT_SECONDS !== '120' || environment.TMPDIR !== workspace) invalidConfiguration();
    absent(['VIVLIOSTYLE_BIN']);
    if (environment.STUDIO_COMPUTE_MODE !== undefined && environment.STUDIO_COMPUTE_MODE !==
        (mode === 'shared' ? 'shared' : 'coordination-only')) invalidConfiguration();
    if (mode === 'local') {
      absent(['PDF_WORKER_SOCKET', 'PDF_WORKER_REQUIRED']);
      if (!HASH.test(environment.LCC_PAIRING_TOKEN ?? '') || environment.OMI_WORKSTATION_CPU_BUSY_PERCENT !== '100' ||
          environment.OMI_WORKSTATION_MIN_AVAILABLE_MIB !== '256' ||
          (environment.OMI_WORKSTATION_RESOURCE_PROFILE !== undefined && environment.OMI_WORKSTATION_RESOURCE_PROFILE !== 'balanced')) {
        invalidConfiguration();
      }
    } else {
      absent(['LCC_PAIRING_TOKEN']);
      if (environment.PDF_WORKER_SOCKET !== undefined && environment.PDF_WORKER_SOCKET !== socketPath) invalidConfiguration();
      if (environment.PDF_WORKER_REQUIRED !== undefined && environment.PDF_WORKER_REQUIRED !== 'true') invalidConfiguration();
    }
  }
  return Object.freeze({ runId, role, mode, root, workspace, socketPath, origin: ORIGIN,
    ...(role === 'api' ? { documentId } : {}) });
}

/** Passive whole-arm request accounting; real browser CORS and workstation
 * queue controls remain untouched and are not mistaken for PDF submissions. */
export function createProcessingObserver(server, role) {
  if (!ROLES.has(role)) throw new Error('Invalid processing observation role.');
  let processingRequests = 0, renderRequests = 0, unconfirmed = false;
  const active = new Set();
  const onRequest = (request, response) => {
    let path;
    try { path = new URL(request.url, 'http://127.0.0.1').pathname.toLowerCase().replace(/\/+$/, ''); }
    catch { path = ''; }
    const renderPath = role === 'api' ? '/api/publication/render/pdf' : role === 'worker-local' ? '/render/pdf' : '/v1/render';
    const rendering = request.method === 'POST' && path === renderPath;
    const processing = request.method === 'POST' && (role === 'api' ? PROCESSING_PATHS.has(path) : rendering);
    if (processing) processingRequests++;
    if (rendering) renderRequests++;
    const entry = {};
    active.add(entry);
    const done = () => {
      response.off('finish', done); response.off('close', done);
      if (processing && (!response.writableFinished || response.statusCode !== 200)) unconfirmed = true;
      active.delete(entry);
    };
    response.once('finish', done); response.once('close', done);
  };
  server.on('request', onRequest);
  return Object.freeze({
    result: () => Object.freeze({ processingRequests, renderRequests }),
    shutdownConfirmed: () => active.size === 0 && !unconfirmed,
    dispose: () => { server.off('request', onRequest); },
  });
}

/** Fresh restoration from the actual PostgreSQL snapshot. Fixed root, block,
 * full text and deletion marker checks are independent of browser assertions.
 * Full updates include delete sets; a state vector alone does not prove them. */
export async function inspectPersistedSnapshot(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > 8 * 1024 * 1024) {
    throw new Error('Invalid collaborative snapshot.');
  }
  const [Y, { yXmlFragmentToProsemirrorJSON }] = await Promise.all([import('yjs'), import('@tiptap/y-tiptap')]);
  const document = new Y.Doc();
  try {
    Y.applyUpdate(document, bytes);
    const rootIds = [...document.share.keys()].sort();
    if (rootIds.length !== 1 || rootIds[0] !== SECTION_ID) throw new Error('Unexpected collaborative roots.');
    const json = yXmlFragmentToProsemirrorJSON(document.getXmlFragment(SECTION_ID));
    const block = json.content?.[0];
    if (json.type !== 'doc' || json.content?.length !== 1 || block?.type !== 'paragraph' ||
        block.attrs?.omiSectionId !== SECTION_ID || block.attrs?.omiBlockId !== BLOCK_ID ||
        !Array.isArray(block.content) || block.content.some(node => node.type !== 'text' || typeof node.text !== 'string' || node.marks?.length)) {
      throw new Error('Unexpected collaborative block structure.');
    }
    const text = block.content.map(node => node.text).join('');
    if (text !== FINAL_TEXT) throw new Error('Persisted collaborative text differs from the fixed final fixture.');
    const markerCounts = Object.fromEntries([...REQUIRED_MARKERS, REMOVED_MARKER]
      .map(value => [value, text.split(value).length - 1]));
    if (REQUIRED_MARKERS.some(value => markerCounts[value] !== 1) || markerCounts[REMOVED_MARKER] !== 0) {
      throw new Error('Persisted collaborative marker proof failed.');
    }
    return Object.freeze({ valid: true, snapshotBytes: bytes.byteLength,
      updateSha256: digest(Buffer.from(Y.encodeStateAsUpdate(document))),
      stateVectorSha256: digest(Buffer.from(Y.encodeStateVector(document))), textSha256: digest(text),
      rootIds, blockIds: [BLOCK_ID], markerCounts });
  } finally { document.destroy(); }
}

function send(message) {
  return new Promise((resolveSent, reject) => {
    if (!process.connected || typeof process.send !== 'function') { reject(new Error('IPC unavailable.')); return; }
    process.send(message, error => error ? reject(new Error('IPC unavailable.')) : resolveSent());
  });
}

async function bounded(promise, milliseconds) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Bounded shutdown expired.')), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function runChild() {
  let stage = 'CONFIGURATION', requestId, config, api, ws, worker, stopCollaborationServer, prisma, identityPrisma, observer;
  let state = 'starting', ending = false, initializing = true, interruptedDuringStartup = false, cleanupPromise;
  let accounts, membershipAdded = false;
  const active = () => { if (interruptedDuringStartup) throw new Error('Startup interrupted.'); };
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      if (ws) { const owned = ws; ws = null; await bounded(stopCollaborationServer(owned), 200000); }
      await bounded(closeApi(api), 200000); api = null;
      await bounded(closeApi(worker), 200000);
      await bounded(Promise.all([prisma?.$disconnect(), identityPrisma?.$disconnect()]), 10000);
      if (worker && !observer?.shutdownConfirmed()) throw new Error('Renderer shutdown is unconfirmed.');
      observer?.dispose();
    })();
    return cleanupPromise;
  };
  const fail = async () => {
    if (ending) return;
    ending = true; process.exitCode = 1;
    await send({ type: 'failed', ...(requestId ? { requestId } : {}), code: 'LCC_COLLABORATIVE_' + stage }).catch(() => {});
    await cleanup().catch(() => {});
    if (process.connected) process.disconnect();
  };
  const interrupted = () => {
    if (ending) return;
    stage = 'INTERRUPTED';
    if (initializing) { interruptedDuringStartup = true; return; }
    void fail();
  };
  process.once('SIGTERM', interrupted);
  process.once('SIGINT', interrupted);
  process.once('disconnect', interrupted);
  process.once('uncaughtException', interrupted);
  process.once('unhandledRejection', interrupted);
  try {
    if (!process.connected || typeof process.send !== 'function' || process.argv.length !== 2) invalidConfiguration();
    config = validateOwnedConfig(process.env);
    await validateDirectories(config);
    active();
    stage = 'BOOTSTRAP';
    if (config.role === 'api') {
      ({ prisma } = await import('../../server/dist/lib/prisma.js'));
      ({ identityPrisma } = await import('../../server/dist/lib/identityPrisma.js'));
      const { registerUser } = await import('../../server/dist/services/authService.js');
      active();
      accounts = [];
      for (const role of ['owner', 'editor']) {
        const email = `lcc-${config.runId}-${config.mode}-${role}@example.test`;
        const password = 'Lcc0-' + randomBytes(24).toString('base64url');
        const account = await registerUser({ email, password, fullName: 'Synthetic ' + role, interfaceLanguage: 'en' });
        accounts.push({ role, email, password, userId: account.user.id });
        active();
      }
      stage = 'STARTUP';
      ({ api, ws, stopCollaborationServer } = await startCoordinationBackend());
      observer = createProcessingObserver(api, config.role);
      api.on('error', interrupted); ws.httpServer.on('error', interrupted);
    } else {
      stage = 'STARTUP';
      const priority = osConstants.priority.PRIORITY_BELOW_NORMAL;
      if (getPriority(0) < priority) setPriority(0, priority);
      if (getPriority(0) !== priority) throw new Error('Unexpected renderer priority.');
      if (config.role === 'worker-shared') {
        const { createPdfWorkerServer } = await import('../../server/dist/workers/pdfWorkerServer.js');
        active();
        worker = createPdfWorkerServer();
        observer = createProcessingObserver(worker, config.role);
        worker.listen(config.socketPath);
      } else {
        const { createWorkstationProcessor } = await import('../../server/dist/workers/workstationPdf.js');
        active();
        worker = createWorkstationProcessor(config.origin, process.env.LCC_PAIRING_TOKEN);
        observer = createProcessingObserver(worker, config.role);
        worker.listen(43871, '127.0.0.1');
      }
      await once(worker, 'listening');
      if (config.role === 'worker-shared') await chmod(config.socketPath, 0o600);
      worker.on('error', interrupted);
    }
    active(); state = 'ready';
    let handling = false;
    process.on('message', message => {
      void (async () => {
        stage = 'IPC';
        if (ending || handling || !message || typeof message !== 'object' || Array.isArray(message) ||
            Object.keys(message).some(key => !['type', 'requestId'].includes(key)) ||
            !REQUEST_ID.test(message.requestId ?? '')) throw new Error('Invalid collaborative request.');
        handling = true; requestId = message.requestId;
        if (message.type === 'add-editor' && config.role === 'api' && state === 'ready' && !membershipAdded) {
          stage = 'MEMBERSHIP';
          const document = await prisma.collaborativeDocument.findUniqueOrThrow({
            where: { id: config.documentId }, select: { ownerUserId: true },
          });
          if (document.ownerUserId !== accounts[0].userId) throw new Error('Unexpected fixture owner.');
          await prisma.collaborationMember.create({ data: {
            documentId: config.documentId, userId: accounts[1].userId, role: 'EDITOR',
          } });
          membershipAdded = true;
          await send({ type: 'editor-added', requestId });
        } else if (message.type === 'verify-persisted' && config.role === 'api' && state === 'ready' && membershipAdded) {
          stage = 'PERSISTENCE'; state = 'verifying';
          const owned = ws; ws = null;
          await bounded(stopCollaborationServer(owned), 200000);
          const stored = await prisma.collaborativeDocumentState.findUniqueOrThrow({
            where: { documentId: config.documentId }, select: { state: true },
          });
          const persistence = await inspectPersistedSnapshot(stored.state);
          state = 'verified';
          await send({ type: 'persisted', requestId, persistence });
        } else if (message.type === 'shutdown' && ['ready', 'verified'].includes(state)) {
          state = 'stopping'; stage = 'SHUTDOWN';
          await cleanup();
          await send({ type: 'stopped', requestId, runId: config.runId, mode: config.mode, role: config.role,
            confirmed: true, traffic: observer.result() });
          state = 'done'; ending = true;
          process.disconnect();
        } else throw new Error('Invalid collaborative transition.');
        handling = false;
      })().catch(fail);
    });
    initializing = false;
    await send({ type: 'ready', runId: config.runId, mode: config.mode, role: config.role, pid: process.pid,
      ...(config.role === 'api'
        ? { apiOrigin: `http://127.0.0.1:${api.address().port}`, wsUrl: `ws://127.0.0.1:${ws.httpServer.address().port}/collaboration/ws`, accounts }
        : { origin: config.role === 'worker-shared' ? null : 'http://127.0.0.1:43871', priority: getPriority(0) }) });
  } catch { initializing = false; await fail(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runChild();
