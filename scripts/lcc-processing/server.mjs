import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { constants as fsConstants } from 'node:fs';
import { access, chmod, lstat, realpath } from 'node:fs/promises';
import { constants as osConstants, getPriority, setPriority } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { POLICY_PATH } from '../lcc-load/contract.mjs';

const ROLES = new Set(['seed', 'api-shared', 'api-local', 'worker-shared', 'worker-local']);
const WORKSPACE_NAMES = Object.freeze({ seed: 's', 'api-shared': 'a', 'api-local': 'b', 'worker-shared': 'w', 'worker-local': 'l' });
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const HASH = /^[a-f0-9]{64}$/;
const ORIGIN = 'http://127.0.0.1';
const LOCAL_PORT = 43871;
const DRAIN_TIMEOUT_MS = 200000;
const MAX_CONNECTIONS = 4096;

function invalidConfiguration() { throw new Error('Invalid isolated processing configuration.'); }

function absent(environment, keys) {
  if (keys.some(key => environment[key] !== undefined)) invalidConfiguration();
}

function absolutePath(value) {
  return typeof value === 'string' && value.length > 1 && value.length <= 4096 &&
    !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    isAbsolute(value) && resolve(value) === value;
}

/** Fixed short labels preserve room for Chromium's nested Unix socket paths. */
export function processingWorkspace(root, role) {
  if (!ROLES.has(role)) invalidConfiguration();
  return join(root, WORKSPACE_NAMES[role]);
}

/** Syntax is only one part of ownership. The controller creates the fresh
 * cluster/directories; the child also checks their private filesystem identity
 * before importing any application code or opening a listener.
 */
export function validateOwnedConfig(environment) {
  const runId = environment.LCC_PROCESSING_RUN_ID;
  const role = environment.LCC_PROCESSING_ROLE;
  const root = environment.LCC_PROCESSING_ROOT;
  const workspace = environment.LCC_PROCESSING_WORKSPACE;
  if (!/^[a-f0-9]{24}$/.test(runId ?? '') || !ROLES.has(role) ||
      environment.NODE_ENV !== 'test' || environment.LCC_PROCESSING_ORIGIN !== ORIGIN ||
      !absolutePath(root) || !absolutePath(workspace) || workspace !== processingWorkspace(root, role) ||
      join(root, 'w.sock').length > 102) invalidConfiguration();
  if (Object.keys(environment).some(key => /^PG/.test(key))) invalidConfiguration();
  absent(environment, ['NODE_OPTIONS', 'NODE_PATH', 'DOTENV_CONFIG_PATH', 'DOTENV_CONFIG_CONTENT',
    'STUDIO_REMOTE_RENDER_ENABLED', 'STUDIO_REMOTE_IMPORT_ENABLED',
    'STUDIO_REMOTE_CONVERSION_ENABLED', 'STUDIO_REMOTE_VALIDATION_ENABLED']);
  if (environment.MANUSCRIPT_COLLABORATION_ENABLED !== undefined &&
      environment.MANUSCRIPT_COLLABORATION_ENABLED !== 'false') invalidConfiguration();

  const socketPath = join(root, 'w.sock');
  const worker = role.startsWith('worker-');
  if (worker) {
    absent(environment, ['DATABASE_URL', 'IDENTITY_DATABASE_URL', 'INTEGRATION_MASTER_KEY']);
    if (!absolutePath(environment.VIVLIOSTYLE_CLI_JS) || !absolutePath(environment.VIVLIOSTYLE_EXECUTABLE_BROWSER) ||
        environment.VIVLIOSTYLE_TIMEOUT_SECONDS !== '120' || environment.TMPDIR !== workspace) invalidConfiguration();
    absent(environment, ['VIVLIOSTYLE_BIN']);
    if (environment.STUDIO_COMPUTE_MODE !== undefined && environment.STUDIO_COMPUTE_MODE !==
        (role === 'worker-shared' ? 'shared' : 'coordination-only')) invalidConfiguration();
    if (environment.PDF_WORKER_SOCKET !== undefined && environment.PDF_WORKER_SOCKET !== socketPath) invalidConfiguration();
    if (environment.PDF_WORKER_REQUIRED !== undefined && environment.PDF_WORKER_REQUIRED !== 'true') invalidConfiguration();
    if (role === 'worker-local') {
      absent(environment, ['PDF_WORKER_SOCKET', 'PDF_WORKER_REQUIRED']);
      if (!HASH.test(environment.LCC_PAIRING_TOKEN ?? '') ||
          environment.OMI_WORKSTATION_CPU_BUSY_PERCENT !== '100' ||
          environment.OMI_WORKSTATION_MIN_AVAILABLE_MIB !== '256' ||
          (environment.OMI_WORKSTATION_RESOURCE_PROFILE !== undefined &&
            environment.OMI_WORKSTATION_RESOURCE_PROFILE !== 'balanced')) invalidConfiguration();
    } else absent(environment, ['LCC_PAIRING_TOKEN']);
  } else {
    absent(environment, ['LCC_PAIRING_TOKEN', ...Object.keys(environment).filter(key => key.startsWith('VIVLIOSTYLE_'))]);
    if (environment.FRONTEND_ORIGIN !== ORIGIN || !HASH.test(environment.INTEGRATION_MASTER_KEY ?? '')) invalidConfiguration();
    const database = `omi_lcc_${runId}_processing`;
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
    if (role === 'api-shared') {
      if (environment.STUDIO_COMPUTE_MODE !== 'shared' || environment.PDF_WORKER_REQUIRED !== 'true' ||
          environment.PDF_WORKER_SOCKET !== socketPath) invalidConfiguration();
    } else {
      absent(environment, ['PDF_WORKER_SOCKET', 'PDF_WORKER_REQUIRED']);
      if (role === 'api-local' && environment.STUDIO_COMPUTE_MODE !== 'coordination-only') invalidConfiguration();
      if (role === 'seed' && environment.STUDIO_COMPUTE_MODE !== undefined &&
          !['shared', 'coordination-only'].includes(environment.STUDIO_COMPUTE_MODE)) invalidConfiguration();
    }
  }
  return Object.freeze({ runId, role, root, workspace, socketPath, origin: ORIGIN });
}

export async function validateDirectories(config) {
  if (process.platform !== 'linux' || process.getuid?.() === 0) invalidConfiguration();
  for (const directory of [config.root, config.workspace]) {
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o077) ||
        await realpath(directory) !== directory) invalidConfiguration();
  }
  if (![config.root, config.workspace].includes(process.cwd())) invalidConfiguration();
  if (config.role.startsWith('worker-')) {
    for (const name of ['VIVLIOSTYLE_CLI_JS', 'VIVLIOSTYLE_EXECUTABLE_BROWSER']) {
      const path = process.env[name];
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink()) invalidConfiguration();
      await access(path, name === 'VIVLIOSTYLE_EXECUTABLE_BROWSER' ? fsConstants.X_OK : fsConstants.R_OK);
    }
  }
}

function requestKind(role, request) {
  const render = role.startsWith('api-') ? '/api/publication/render/pdf'
    : role === 'worker-local' ? '/render/pdf' : '/v1/render';
  if (request.method === 'POST' && request.url === render) return 'renderRequests';
  const control = role.startsWith('api-') ? POLICY_PATH
    : role === 'worker-local' ? '/capability' : null;
  if (control !== null && request.method === 'GET' && request.url === control) return 'controlRequests';
  return 'otherRequests';
}

/** Observes headers and socket counters, never request body streams. Multiple
 * windows exclude warm-up/setup bytes, including on reused keep-alive sockets.
 * Declared Content-Length is labeled separately from actual transport bytes.
 */
export function createTrafficObserver(server, role) {
  if (!ROLES.has(role) || role === 'seed') throw new Error('Invalid observation role.');
  const liveSockets = new Set();
  const activeRequests = new Set();
  let window;
  let unconfirmedRender = false;
  let overflow = false;
  const counters = socket => ({ read: socket.bytesRead, written: socket.bytesWritten });
  const valid = value => Number.isSafeInteger(value) && value >= 0;
  const observeSocket = entry => {
    if (!window || window.entries.has(entry)) return;
    window.entries.set(entry, counters(entry.socket));
    window.result.connections++;
  };
  const onConnection = socket => {
    if (liveSockets.size >= MAX_CONNECTIONS) {
      overflow = true;
      if (window) window.result.complete = false;
      return;
    }
    const entry = { socket, final: null };
    entry.onClose = () => { entry.final = counters(socket); liveSockets.delete(entry); };
    socket.once('close', entry.onClose);
    liveSockets.add(entry);
    observeSocket(entry);
  };
  const onRequest = (request, response) => {
    const kind = requestKind(role, request);
    const entry = { render: kind === 'renderRequests' };
    activeRequests.add(entry);
    const done = () => {
      response.off('finish', done);
      response.off('close', done);
      if (entry.render && (!response.writableFinished || response.statusCode !== 200)) unconfirmedRender = true;
      activeRequests.delete(entry);
    };
    response.once('finish', done);
    response.once('close', done);
    if (!window) return;
    const result = window.result;
    result.requests++;
    result[kind]++;
    const length = request.headers['content-length'];
    if (request.headers['transfer-encoding'] !== undefined ||
        (length !== undefined && (typeof length !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(length)))) {
      result.complete = false;
      return;
    }
    const bytes = length === undefined ? 0 : Number(length);
    if (!valid(bytes) || !valid(result.requestBodyBytesDeclared + bytes)) result.complete = false;
    else result.requestBodyBytesDeclared += bytes;
  };
  server.on('connection', onConnection);
  server.on('request', onRequest);
  return Object.freeze({
    start() {
      if (window || activeRequests.size) throw new Error('Invalid observation boundary.');
      window = { entries: new Map(), result: { requests: 0, renderRequests: 0, controlRequests: 0,
        otherRequests: 0, requestBodyBytesDeclared: 0, connections: 0, bytesRead: 0, bytesWritten: 0, complete: !overflow } };
      for (const entry of liveSockets) observeSocket(entry);
    },
    finish() {
      if (!window) throw new Error('Observation has not started.');
      const { entries, result } = window;
      window = null;
      if (activeRequests.size) result.complete = false;
      for (const [entry, start] of entries) {
        const end = entry.final ?? counters(entry.socket);
        if (![start.read, start.written, end.read, end.written].every(valid) ||
            end.read < start.read || end.written < start.written) result.complete = false;
        else {
          result.bytesRead += end.read - start.read;
          result.bytesWritten += end.written - start.written;
        }
      }
      if (Object.entries(result).some(([key, value]) => key !== 'complete' && !valid(value))) result.complete = false;
      return Object.freeze(result);
    },
    shutdownConfirmed() { return activeRequests.size === 0 && !unconfirmedRender; },
    dispose() {
      server.off('connection', onConnection);
      server.off('request', onRequest);
      for (const entry of liveSockets) entry.socket.off('close', entry.onClose);
      liveSockets.clear();
      window = null;
    },
  });
}

function send(message) {
  return new Promise((resolveSent, reject) => {
    if (!process.connected || typeof process.send !== 'function') { reject(new Error('IPC unavailable.')); return; }
    process.send(message, error => error ? reject(new Error('IPC unavailable.')) : resolveSent());
  });
}

async function bounded(promise, timeoutMs) {
  let timer;
  try {
    return await Promise.race([promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Bounded shutdown expired.')), timeoutMs); })]);
  } finally { clearTimeout(timer); }
}

async function runChild() {
  let stage = 'CONFIGURATION', requestId, config, server, observer, prisma, identityPrisma;
  let state = 'starting', ending = false, cleanupPromise, initializing = true, startupInterrupted = false;
  const active = () => { if (startupInterrupted) throw new Error('Startup interrupted.'); };
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      if (server?.listening) await bounded(new Promise((resolveClosed, reject) => {
        server.close(error => error ? reject(error) : resolveClosed());
        server.closeIdleConnections();
      }), DRAIN_TIMEOUT_MS);
      await bounded(Promise.all([prisma?.$disconnect(), identityPrisma?.$disconnect()]), 10000);
      if (config?.role.startsWith('worker-') && !observer?.shutdownConfirmed()) {
        throw new Error('Renderer shutdown is unconfirmed.');
      }
      observer?.dispose();
    })();
    return cleanupPromise;
  };
  const fail = async () => {
    if (ending) return;
    ending = true;
    process.exitCode = 1;
    await send({ type: 'failed', ...(requestId ? { requestId } : {}), code: 'LCC_PROCESSING_' + stage }).catch(() => {});
    await cleanup().catch(() => {});
    if (process.connected) process.disconnect();
  };
  const interrupted = () => {
    if (ending) return;
    stage = 'INTERRUPTED';
    if (initializing) { startupInterrupted = true; return; }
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
    if (!config.role.startsWith('worker-')) {
      ({ prisma } = await import('../../server/dist/lib/prisma.js'));
      ({ identityPrisma } = await import('../../server/dist/lib/identityPrisma.js'));
      active();
    }
    if (config.role === 'seed') {
      stage = 'SEED';
      const { registerUser } = await import('../../server/dist/services/authService.js');
      active();
      const account = await registerUser({ email: `lcc-${config.runId}-processing@example.test`,
        password: 'Lcc0-' + randomBytes(24).toString('base64url'), fullName: 'Synthetic processing author' });
      await cleanup();
      active();
      await send({ type: 'seeded', runId: config.runId, token: account.token });
      ending = true;
      process.disconnect();
      return;
    }
    stage = 'STARTUP';
    if (config.role.startsWith('worker-')) {
      const target = osConstants.priority.PRIORITY_BELOW_NORMAL;
      if (getPriority(0) < target) setPriority(0, target);
      if (getPriority(0) !== target) throw new Error('Worker priority differs from the paired policy.');
    }
    if (config.role.startsWith('api-')) {
      const { app } = await import('../../server/dist/app.js');
      active();
      server = app.listen(0, '127.0.0.1');
    } else if (config.role === 'worker-shared') {
      const { createPdfWorkerServer } = await import('../../server/dist/workers/pdfWorkerServer.js');
      active();
      server = createPdfWorkerServer();
      server.listen(config.socketPath);
    } else {
      const { createWorkstationProcessor } = await import('../../server/dist/workers/workstationPdf.js');
      active();
      server = createWorkstationProcessor(config.origin, process.env.LCC_PAIRING_TOKEN);
      server.listen(LOCAL_PORT, '127.0.0.1');
    }
    observer = createTrafficObserver(server, config.role);
    await once(server, 'listening');
    if (config.role === 'worker-shared') await chmod(config.socketPath, 0o600);
    active();
    server.on('error', interrupted);
    state = 'ready';
    let handling = false;
    process.on('message', message => {
      void (async () => {
        stage = 'IPC';
        if (ending || handling || !message || typeof message !== 'object' || Array.isArray(message) ||
            Object.keys(message).some(key => !['type', 'requestId'].includes(key)) ||
            !REQUEST_ID.test(message.requestId ?? '')) throw new Error('Invalid benchmark message.');
        handling = true;
        requestId = message.requestId;
        if (message.type === 'observe-start' && state === 'ready') {
          stage = 'OBSERVATION';
          observer.start();
          state = 'observing';
          await send({ type: 'observation-started', requestId });
        } else if (message.type === 'observe-finish' && state === 'observing') {
          stage = 'OBSERVATION';
          const observation = observer.finish();
          state = 'ready';
          await send({ type: 'observation-finished', requestId, observation });
        } else if (message.type === 'shutdown' && state === 'ready') {
          state = 'stopping';
          stage = 'SHUTDOWN';
          await cleanup();
          await send({ type: 'stopped', requestId, runId: config.runId, role: config.role, confirmed: true });
          state = 'stopped';
          ending = true;
          process.disconnect();
        } else throw new Error('Invalid benchmark transition.');
        handling = false;
      })().catch(fail);
    });
    initializing = false;
    await send({ type: 'ready', runId: config.runId, role: config.role, pid: process.pid,
      origin: config.role === 'worker-shared' ? null : `http://127.0.0.1:${server.address().port}`,
      priority: getPriority(0) });
  } catch { initializing = false; await fail(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runChild();
