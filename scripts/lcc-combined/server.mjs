import { getPriority } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

import { COHORTS, SEED, marker, startProcessMeasurement, verifyContent } from '../lcc-load/contract.mjs';
import { closeApi, createNetworkObserver, readPersistedCoordinationProof,
  seedCoordinationFixture, startCoordinationBackend } from '../lcc-load/server.mjs';
import { validateDirectories } from '../lcc-processing/server.mjs';

const MODES = new Set(['baseline', 'shared', 'local']);
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const ORIGIN = 'http://127.0.0.1';

function invalidConfiguration() { throw new Error('Invalid isolated combined configuration.'); }

export function combinedWorkspace(root, role) {
  if (!['seed', 'api'].includes(role)) invalidConfiguration();
  return join(root, role === 'seed' ? 's' : 'a');
}

export function validateOwnedConfig(environment) {
  const runId = environment.LCC_COMBINED_RUN_ID;
  const role = environment.LCC_COMBINED_ROLE;
  const cohort = Number(environment.LCC_COMBINED_COHORT);
  const mode = environment.LCC_COMBINED_MODE;
  const root = environment.LCC_COMBINED_ROOT;
  const workspace = environment.LCC_COMBINED_WORKSPACE;
  const documentId = environment.LCC_COMBINED_DOCUMENT_ID;
  const absolute = value => typeof value === 'string' && value.length > 1 && value.length <= 4096 &&
    isAbsolute(value) && resolve(value) === value &&
    !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
  if (!/^[a-f0-9]{24}$/.test(runId ?? '') || !['seed', 'api'].includes(role) || !MODES.has(mode) ||
      !COHORTS.includes(cohort) || environment.LCC_COMBINED_COHORT !== String(cohort) ||
      !UUID.test(documentId ?? '') || !absolute(root) || !absolute(workspace) ||
      workspace !== combinedWorkspace(root, role) || join(root, 'w.sock').length > 102 ||
      environment.NODE_ENV !== 'test' || environment.FRONTEND_ORIGIN !== ORIGIN ||
      environment.MANUSCRIPT_COLLABORATION_ENABLED !== 'true' || environment.COLLABORATION_WS_HOST !== '127.0.0.1' ||
      !/^[1-9][0-9]{0,4}$/.test(environment.COLLABORATION_WS_PORT ?? '') ||
      Number(environment.COLLABORATION_WS_PORT) > 65535 || !HASH.test(environment.INTEGRATION_MASTER_KEY ?? '')) invalidConfiguration();
  if (Object.keys(environment).some(key => /^(?:PG|VIVLIOSTYLE_|OMI_WORKSTATION_)/.test(key))) invalidConfiguration();
  for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'DOTENV_CONFIG_PATH', 'DOTENV_CONFIG_CONTENT', 'LCC_PAIRING_TOKEN',
    'STUDIO_REMOTE_RENDER_ENABLED', 'STUDIO_REMOTE_IMPORT_ENABLED',
    'STUDIO_REMOTE_CONVERSION_ENABLED', 'STUDIO_REMOTE_VALIDATION_ENABLED']) {
    if (environment[key] !== undefined) invalidConfiguration();
  }
  const database = `omi_lcc_${runId}_combined_${cohort}_${mode}`;
  const urls = ['DATABASE_URL', 'IDENTITY_DATABASE_URL'].map((key, index) => {
    const raw = environment[key];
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
  const shared = role === 'api' && mode === 'shared';
  if (environment.STUDIO_COMPUTE_MODE !== (shared ? 'shared' : 'coordination-only')) invalidConfiguration();
  if (shared) {
    if (environment.PDF_WORKER_REQUIRED !== 'true' || environment.PDF_WORKER_SOCKET !== join(root, 'w.sock')) invalidConfiguration();
  } else if (environment.PDF_WORKER_SOCKET !== undefined || environment.PDF_WORKER_REQUIRED !== undefined) invalidConfiguration();
  return Object.freeze({ runId, role, cohort, mode, root, workspace, documentId, origin: ORIGIN });
}

/** Observe integrated Y.Text changes only. This never changes the document,
 * authorization hooks, connection lifetime or persistence configuration. */
export function watchAcceptedRound({ text, cohort, connectionCount, onAccepted, onError }) {
  if (!COHORTS.includes(cohort) || text.toString() !== SEED || connectionCount() !== cohort) {
    throw new Error('Round observation requires the complete synchronized cohort.');
  }
  const expected = new Set(Array.from({ length: cohort }, (_, index) => marker(0, index)));
  const maximumLength = SEED.length + [...expected].reduce((sum, token) => sum + token.length, 0);
  const seen = new Set();
  const started = performance.now();
  let firstAcceptanceMs = null, lastAcceptanceMs = null, accepted = null, disposed = false;
  const dispose = () => { if (!disposed) { disposed = true; text.unobserve(changed); } };
  const changed = () => {
    try {
      const current = text.toString();
      if (!current.startsWith(SEED) || current.length > maximumLength || connectionCount() !== cohort) {
        throw new Error('Invalid observed cohort state.');
      }
      const tokens = new Set();
      const token = /\[omi-lcc:r0:u[0-9]+\]/y;
      let position = SEED.length;
      while (position < current.length) {
        token.lastIndex = position;
        const match = token.exec(current);
        if (!match || !expected.has(match[0]) || tokens.has(match[0])) throw new Error('Invalid observed edit.');
        tokens.add(match[0]);
        position = token.lastIndex;
      }
      if ([...seen].some(value => !tokens.has(value))) throw new Error('An accepted edit was removed.');
      const elapsed = performance.now() - started;
      for (const value of tokens) if (!seen.has(value)) {
        seen.add(value);
        firstAcceptanceMs ??= elapsed;
        lastAcceptanceMs = elapsed;
      }
      if (seen.size !== cohort) return;
      verifyContent(current, cohort, 1);
      accepted = Object.freeze({ round: 0, expectedActors: cohort, acceptedActors: seen.size,
        connectionsAtWatch: cohort, connectionsAtAcceptance: connectionCount(), firstAcceptanceMs, lastAcceptanceMs, complete: true });
      dispose();
      onAccepted(accepted);
    } catch (error) { dispose(); onError(error); }
  };
  text.observe(changed);
  return Object.freeze({ dispose, result: () => accepted });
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
  let stage = 'CONFIGURATION', requestId, config, api, ws, stopCollaborationServer, prisma, identityPrisma;
  let state = 'starting', ending = false, initializing = true, startupInterrupted = false, cleanupPromise, measurement, watcher;
  const network = createNetworkObserver();
  const active = () => { if (startupInterrupted) throw new Error('Startup interrupted.'); };
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      watcher?.dispose();
      if (ws) { const owned = ws; ws = null; await bounded(stopCollaborationServer(owned), 200000); }
      await bounded(closeApi(api), 200000); api = null;
      await bounded(Promise.all([prisma?.$disconnect(), identityPrisma?.$disconnect()]), 10000);
    })();
    return cleanupPromise;
  };
  const fail = async () => {
    if (ending) return;
    ending = true;
    process.exitCode = 1;
    await send({ type: 'failed', ...(requestId ? { requestId } : {}), code: 'LCC_COMBINED_SERVER_' + stage }).catch(() => {});
    await cleanup().catch(() => {});
    measurement?.stop(); network.dispose();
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
    ({ prisma } = await import('../../server/dist/lib/prisma.js'));
    ({ identityPrisma } = await import('../../server/dist/lib/identityPrisma.js'));
    active();
    if (config.role === 'seed') {
      stage = 'SEED';
      const seeded = await seedCoordinationFixture(config);
      active();
      await cleanup();
      active();
      await send({ type: 'seeded', runId: config.runId, cohort: config.cohort, mode: config.mode,
        documentId: config.documentId, ...seeded });
      ending = true;
      process.disconnect();
      return;
    }
    stage = 'STARTUP';
    ({ api, ws, stopCollaborationServer } = await startCoordinationBackend(network));
    active();
    api.on('error', interrupted);
    ws.httpServer.on('error', interrupted);
    state = 'ready';
    let handling = false;
    process.on('message', message => {
      void (async () => {
        stage = 'IPC';
        if (ending || handling || !message || typeof message !== 'object' || Array.isArray(message) ||
            !REQUEST_ID.test(message.requestId ?? '')) throw new Error('Invalid benchmark message.');
        const allowed = message.type === 'measure-finish' ? ['type', 'requestId', 'expected'] : ['type', 'requestId'];
        if (Object.keys(message).some(key => !allowed.includes(key))) throw new Error('Invalid benchmark message.');
        handling = true;
        requestId = message.requestId;
        if (message.type === 'measure-start' && state === 'ready') {
          stage = 'MEASUREMENT';
          measurement = startProcessMeasurement();
          network.start();
          state = 'measuring';
          await send({ type: 'measurement-started', requestId });
        } else if (message.type === 'watch-round' && state === 'measuring' && !watcher) {
          stage = 'ROUND';
          const document = ws.hocuspocus.documents.get(config.documentId);
          if (!document) throw new Error('Synchronized document is unavailable.');
          const watchRequestId = requestId;
          watcher = watchAcceptedRound({ text: document.getText('synthetic-content'), cohort: config.cohort,
            connectionCount: () => document.getConnections().length,
            onAccepted: accepted => { void send({ type: 'accepted', requestId: watchRequestId, accepted }).catch(fail); },
            onError: () => { stage = 'ROUND'; void fail(); },
          });
          await send({ type: 'round-watched', requestId });
        } else if (message.type === 'measure-finish' && state === 'measuring' && watcher?.result() &&
            message.expected && Object.keys(message.expected).length === 2 &&
            HASH.test(message.expected.textSha256 ?? '') && HASH.test(message.expected.stateVectorSha256 ?? '')) {
          state = 'finishing';
          stage = 'PERSISTENCE';
          watcher.dispose();
          const owned = ws; ws = null;
          await bounded(stopCollaborationServer(owned), 200000);
          const persistence = await readPersistedCoordinationProof(config, message.expected);
          stage = 'SHUTDOWN';
          await cleanup();
          const traffic = network.stop();
          const metrics = measurement.stop();
          if (!traffic.complete) { stage = 'OBSERVATION'; throw new Error('Incomplete traffic observation.'); }
          await send({ type: 'finished', requestId, metrics, persistence, network: traffic, accepted: watcher.result() });
          state = 'done'; ending = true;
          process.disconnect();
        } else if (message.type === 'shutdown' && state === 'ready') {
          state = 'stopping'; stage = 'SHUTDOWN';
          await cleanup();
          network.dispose();
          await send({ type: 'stopped', requestId, runId: config.runId, cohort: config.cohort, mode: config.mode, confirmed: true });
          state = 'done'; ending = true;
          process.disconnect();
        } else throw new Error('Invalid benchmark transition.');
        handling = false;
      })().catch(fail);
    });
    initializing = false;
    await send({ type: 'ready', runId: config.runId, cohort: config.cohort, mode: config.mode, pid: process.pid,
      apiOrigin: `http://127.0.0.1:${api.address().port}`, wsUrl: `ws://127.0.0.1:${ws.httpServer.address().port}/collaboration/ws`,
      priority: getPriority(0) });
  } catch { initializing = false; await fail(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runChild();
