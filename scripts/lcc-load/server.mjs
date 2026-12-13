import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { COHORTS, PROFILE, SEED, digest, fixture, startProcessMeasurement, verifyContent } from './contract.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const HASH = /^[a-f0-9]{64}$/;
const PROCESSING_PATHS = new Set([
  '/api/publication/render/pdf', '/api/publication/render/press', '/api/publication/render/press-proof',
  '/api/publication/inspect/pdf-pages', '/api/publication/slice/pdf', '/api/import/pdf',
  '/api/publication/validate/jats',
]);

/** The controller additionally proves cluster ownership by creating it. A
 * loopback URL alone would not authorize touching an existing database. */
export function validateOwnedConfig(environment) {
  const invalid = () => { throw new Error('Invalid isolated benchmark configuration.'); };
  const runId = environment.LCC_RUN_ID;
  const cohort = Number(environment.LCC_COHORT);
  const documentId = environment.LCC_DOCUMENT_ID;
  if (!/^[a-f0-9]{24}$/.test(runId ?? '') || !COHORTS.includes(cohort) ||
      String(cohort) !== environment.LCC_COHORT || !UUID.test(documentId ?? '') ||
      environment.NODE_ENV !== 'test' || environment.STUDIO_COMPUTE_MODE !== 'coordination-only' ||
      environment.FRONTEND_ORIGIN !== 'http://127.0.0.1' ||
      environment.MANUSCRIPT_COLLABORATION_ENABLED !== 'true' ||
      environment.COLLABORATION_WS_HOST !== '127.0.0.1' ||
      !/^[1-9][0-9]{0,4}$/.test(environment.COLLABORATION_WS_PORT ?? '') ||
      Number(environment.COLLABORATION_WS_PORT) > 65535 ||
      !HASH.test(environment.INTEGRATION_MASTER_KEY ?? '')) invalid();
  const database = `omi_lcc_${runId}_${cohort}`;
  const urls = ['DATABASE_URL', 'IDENTITY_DATABASE_URL'].map((name, index) => {
    const raw = environment[name];
    if (typeof raw !== 'string' || raw.length > 1024 || /\s/.test(raw)) invalid();
    let url;
    try { url = new URL(raw); } catch { invalid(); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
        !/^[1-9][0-9]{0,4}$/.test(url.port) || Number(url.port) > 65535 ||
        url.pathname !== '/' + database + (index ? '_id' : '') || !url.username || url.search || url.hash) invalid();
    // Reject spellings that the URL parser normalized, including alternate
    // host spellings and separators. Driver query options are never accepted.
    const literalAuthority = raw.slice(raw.indexOf('://') + 3).split('/')[0];
    if (!literalAuthority?.endsWith(`@127.0.0.1:${url.port}`)) invalid();
    return url;
  });
  if (urls[0].port !== urls[1].port || urls[0].username !== urls[1].username ||
      urls[0].password !== urls[1].password) invalid();
  return Object.freeze({ runId, cohort, documentId, origin: environment.FRONTEND_ORIGIN });
}

function safeRequestLabel(request, upgrade) {
  let path;
  try { path = new URL(request.url, 'http://127.0.0.1').pathname.toLowerCase().replace(/\/+$/, ''); }
  catch { return { label: 'OTHER', processing: false }; }
  if (!upgrade && PROCESSING_PATHS.has(path)) return { label: 'PROCESSING', processing: true };
  if (upgrade) return { label: path === '/collaboration/ws' ? 'UPGRADE /collaboration/ws' : 'OTHER', processing: false };
  if (request.method === 'POST' && /^\/api\/collaboration\/documents\/[^/]+\/connection-ticket$/.test(path)) {
    return { label: 'POST /api/collaboration/documents/:documentId/connection-ticket', processing: false };
  }
  if (request.method === 'GET' && ['/api/collaboration/status', '/api/publication/compute-policy'].includes(path)) {
    return { label: 'GET ' + path, processing: false };
  }
  return { label: 'OTHER', processing: false };
}

/** Passive socket/request observation only: no body listeners, parsing,
 * endpoint, middleware replacement, or authentication changes. */
export function createNetworkObserver() {
  const connections = new Set();
  const removers = [];
  const empty = () => ({ connectionsObserved: 0, connectionsOpened: 0, bytesRead: 0, bytesWritten: 0,
    requestCount: 0, upgradeCount: 0, processingRequests: 0, requestPathCounts: Object.create(null) });
  const totals = { api: empty(), websocket: empty() };
  let measuring = false, started = false, complete = true, report;
  const counters = socket => {
    const result = { read: socket.bytesRead, written: socket.bytesWritten };
    if (!Object.values(result).every(value => Number.isSafeInteger(value) && value >= 0)) {
      complete = false;
      return { read: 0, written: 0 };
    }
    return result;
  };
  const observe = (entry, opened) => {
    entry.baseline = opened ? { read: 0, written: 0 } : counters(entry.socket);
    entry.observed = true;
    totals[entry.kind].connectionsObserved++;
    if (opened) totals[entry.kind].connectionsOpened++;
  };
  const countRequest = (kind, request, upgrade) => {
    if (!measuring) return;
    const counter = totals[kind];
    const { label, processing } = safeRequestLabel(request, upgrade);
    counter[upgrade ? 'upgradeCount' : 'requestCount']++;
    counter.requestPathCounts[label] = (counter.requestPathCounts[label] ?? 0) + 1;
    if (processing) counter.processingRequests++;
  };
  const dispose = () => {
    for (const remove of removers.splice(0)) remove();
    for (const entry of connections) entry.socket.off('close', entry.onClose);
  };
  return Object.freeze({
    attach(server, kind) {
      if (started || !Object.hasOwn(totals, kind)) throw new Error('Invalid benchmark observer setup.');
      const onConnection = socket => {
        if (connections.size >= 4096) { complete = false; return; }
        const entry = { socket, kind, observed: false, closed: false, baseline: null, final: null };
        entry.onClose = () => {
          entry.closed = true;
          entry.final = counters(socket);
          if (!entry.observed) connections.delete(entry);
        };
        socket.once('close', entry.onClose);
        connections.add(entry);
        if (measuring) observe(entry, true);
      };
      const onRequest = request => countRequest(kind, request, false);
      const onUpgrade = request => countRequest(kind, request, true);
      server.on('connection', onConnection);
      server.on('request', onRequest);
      server.on('upgrade', onUpgrade);
      removers.push(() => {
        server.off('connection', onConnection); server.off('request', onRequest); server.off('upgrade', onUpgrade);
      });
    },
    start() {
      if (started) throw new Error('Benchmark observer already started.');
      started = true;
      measuring = true;
      for (const entry of connections) if (!entry.closed) observe(entry, false);
    },
    stop() {
      if (report) return report;
      if (!started) throw new Error('Benchmark observer has not started.');
      measuring = false;
      for (const entry of connections) {
        if (!entry.observed) continue;
        const end = entry.final ?? counters(entry.socket);
        if (end.read < entry.baseline.read || end.written < entry.baseline.written) complete = false;
        totals[entry.kind].bytesRead += Math.max(0, end.read - entry.baseline.read);
        totals[entry.kind].bytesWritten += Math.max(0, end.written - entry.baseline.written);
      }
      dispose();
      for (const counter of Object.values(totals)) {
        counter.requestPathCounts = Object.freeze(Object.fromEntries(Object.entries(counter.requestPathCounts).sort()));
        Object.freeze(counter);
      }
      report = Object.freeze({ scope: 'server-loopback-socket-counters', includesHttpAndWebSocketFraming: true,
        excludesIpTcpHeaders: true, complete, ...totals });
      return report;
    },
    dispose,
  });
}

function send(message) {
  return new Promise((resolveSent, reject) => {
    if (!process.connected || typeof process.send !== 'function') { reject(new Error('Benchmark IPC unavailable.')); return; }
    process.send(message, error => error ? reject(new Error('Benchmark IPC unavailable.')) : resolveSent());
  });
}

export async function closeApi(server) {
  if (!server?.listening) return;
  await new Promise((resolveClosed, reject) => {
    server.close(error => error ? reject(error) : resolveClosed());
    server.closeIdleConnections();
  });
}

/** Trusted fixture setup outside every measured window. Both harnesses use
 * actual registration and document creation, with no synthetic auth bypass. */
export async function seedCoordinationFixture(config) {
  const Y = await import('yjs');
  const { prisma } = await import('../../server/dist/lib/prisma.js');
  const { registerUser } = await import('../../server/dist/services/authService.js');
  const { createCollaborativeDocument } = await import('../../server/dist/services/collaborationInvitationService.js');
  const actors = [];
  for (let index = 0; index < config.cohort; index++) {
    const account = await registerUser({ email: `lcc-${config.runId}-${config.cohort}-${index}@example.test`,
      password: 'Lcc0-' + randomBytes(24).toString('base64url'), fullName: 'Synthetic author ' + index });
    actors.push({ index, userId: account.user.id, token: account.token });
  }
  const initial = new Y.Doc();
  try {
    initial.getText('synthetic-content').insert(0, SEED);
    await createCollaborativeDocument(actors[0].userId, { documentId: config.documentId,
      title: 'Synthetic coordination workload', initialState: Buffer.from(Y.encodeStateAsUpdate(initial)).toString('base64') });
  } finally { initial.destroy(); }
  await prisma.collaborationMember.createMany({ data: actors.slice(1).map(actor => ({
    documentId: config.documentId, userId: actor.userId, role: 'EDITOR',
  })) });
  return { actors, fixture: fixture(config.cohort) };
}

/** Start the unchanged production API and authenticated collaboration server
 * in one process. The caller owns observation and final persistence drain. */
export async function startCoordinationBackend(network) {
  const { app } = await import('../../server/dist/app.js');
  const { startCollaborationServer, stopCollaborationServer } = await import('../../server/dist/collaboration/collaborationServer.js');
  const ws = await startCollaborationServer();
  let api;
  try {
    network?.attach(ws.httpServer, 'websocket');
    api = app.listen(0, '127.0.0.1');
    network?.attach(api, 'api');
    await once(api, 'listening');
    return { api, ws, stopCollaborationServer };
  } catch (error) {
    await closeApi(api).catch(() => {});
    await stopCollaborationServer(ws).catch(() => {});
    throw error;
  }
}

/** Must be called after the real collaboration server has flushed its stores.
 * Read the actual saved state independently from the clients' final proof. */
export async function readPersistedCoordinationProof(config, expected) {
  if (!HASH.test(expected?.textSha256 ?? '') || !HASH.test(expected?.stateVectorSha256 ?? '')) {
    throw new Error('Invalid expected benchmark state.');
  }
  const Y = await import('yjs');
  const { prisma } = await import('../../server/dist/lib/prisma.js');
  const stored = await prisma.collaborativeDocumentState.findUniqueOrThrow({
    where: { documentId: config.documentId }, select: { state: true },
  });
  if (!stored.state || stored.state.byteLength > 8 * 1024 * 1024) throw new Error('Invalid stored benchmark state.');
  const restored = new Y.Doc();
  try {
    Y.applyUpdate(restored, stored.state);
    const verified = verifyContent(restored.getText('synthetic-content').toString(), config.cohort, PROFILE.rounds);
    const stateVectorSha256 = digest(Buffer.from(Y.encodeStateVector(restored)));
    if (verified.textSha256 !== expected.textSha256 || stateVectorSha256 !== expected.stateVectorSha256) {
      throw new Error('Persisted benchmark state differs from the clients.');
    }
    return { valid: true, ...verified, stateVectorSha256, snapshotBytes: stored.state.byteLength };
  } finally { restored.destroy(); }
}

async function runChild(mode) {
  let stage = 'CONFIGURATION', requestId;
  let prisma, identityPrisma, ws, api, stopCollaborationServer, measurement;
  let state = 'starting', ending = false;
  const network = createNetworkObserver();
  const cleanup = async () => {
    if (ws) { const owned = ws; ws = null; await stopCollaborationServer(owned); }
    await closeApi(api); api = null;
    await Promise.all([prisma?.$disconnect(), identityPrisma?.$disconnect()]);
  };
  const fail = async () => {
    if (ending) return;
    ending = true;
    await send({ type: 'failed', ...(requestId ? { requestId } : {}), code: 'LCC_SERVER_' + stage }).catch(() => {});
    await cleanup().catch(() => {});
    measurement?.stop(); network.dispose();
    process.exitCode = 1;
    if (process.connected) process.disconnect();
  };
  process.once('disconnect', () => {
    if (!ending) { stage = 'PARENT_DISCONNECTED'; void fail(); }
  });
  try {
    if (!process.connected || typeof process.send !== 'function' || !['seed', 'serve'].includes(mode)) throw new Error('Invalid child invocation.');
    const config = validateOwnedConfig(process.env);
    stage = 'BOOTSTRAP';
    ({ prisma } = await import('../../server/dist/lib/prisma.js'));
    ({ identityPrisma } = await import('../../server/dist/lib/identityPrisma.js'));
    if (mode === 'seed') {
      stage = 'SEED';
      const seeded = await seedCoordinationFixture(config);
      await cleanup();
      await send({ type: 'seeded', runId: config.runId, cohort: config.cohort,
        documentId: config.documentId, ...seeded });
      ending = true;
      process.disconnect();
      return;
    }

    stage = 'STARTUP';
    ({ api, ws, stopCollaborationServer } = await startCoordinationBackend(network));
    state = 'ready';
    process.on('message', message => {
      void (async () => {
        stage = 'IPC';
        if (!message || typeof message !== 'object' || Array.isArray(message) || !REQUEST_ID.test(message.requestId ?? '')) {
          throw new Error('Invalid benchmark request.');
        }
        requestId = message.requestId;
        if (message.type === 'measure-start' && state === 'ready') {
          state = 'measuring';
          stage = 'MEASUREMENT';
          measurement = startProcessMeasurement();
          network.start();
          await send({ type: 'measurement-started', requestId });
          return;
        }
        if (message.type !== 'measure-finish' || state !== 'measuring' ||
            !message.expected || !HASH.test(message.expected.textSha256 ?? '') ||
            !HASH.test(message.expected.stateVectorSha256 ?? '')) throw new Error('Invalid benchmark finish.');
        state = 'finishing';
        stage = 'PERSISTENCE';
        // The measured window deliberately includes draining pending stores,
        // independent persisted-state verification and connection shutdown.
        const owned = ws; ws = null;
        await stopCollaborationServer(owned);
        const persistence = await readPersistedCoordinationProof(config, message.expected);
        stage = 'SHUTDOWN';
        await cleanup();
        const traffic = network.stop();
        const metrics = measurement.stop();
        if (!traffic.complete) { stage = 'OBSERVATION'; throw new Error('Incomplete benchmark traffic observation.'); }
        await send({ type: 'finished', requestId, metrics, persistence, network: traffic });
        state = 'done'; ending = true;
        process.disconnect();
      })().catch(fail);
    });
    await send({ type: 'ready', runId: config.runId, cohort: config.cohort, pid: process.pid,
      apiOrigin: `http://127.0.0.1:${api.address().port}`, wsUrl: `ws://127.0.0.1:${ws.httpServer.address().port}/collaboration/ws` });
  } catch { await fail(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await runChild(process.argv.length === 3 ? process.argv[2] : undefined);
}
