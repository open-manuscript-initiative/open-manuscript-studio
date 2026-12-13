import { request as httpRequest } from 'node:http';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import {
  COHORTS, PROFILE, SEED, digest, fixture, marker, startProcessMeasurement,
  validateLoopbackOrigin, verifyContent,
} from './contract.mjs';

const RUN_ID = /^[a-f0-9]{24}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const FRONTEND_ORIGIN = 'http://127.0.0.1';
const MAX_TICKET_BYTES = 16 * 1024;
const HTTP_TIMEOUT_MS = 15_000;
const MAX_WS_MESSAGE_BYTES = 1024 * 1024;
const MAX_WS_TOTAL_BYTES = 64 * 1024 * 1024;
const CLOSE_TIMEOUT_MS = 3000;
const milliseconds = value => Math.max(0, Math.round(value));

export class ClientLoadError extends Error {
  constructor(code, phase, actorIndex) {
    super('Coordination client failed: ' + code + '.');
    this.name = 'ClientLoadError';
    this.code = code;
    this.phase = phase;
    if (actorIndex !== undefined) this.actorIndex = actorIndex;
  }
}

function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function exactKeys(value, keys) {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

/** This executable accepts only a controller-owned, exact cohort instruction.
 * Credentials stay in process memory and never enter a result or error string. */
export function validateRunMessage(value, runId) {
  const keys = ['type', 'runId', 'cohort', 'apiOrigin', 'wsUrl', 'frontendOrigin', 'documentId', 'actors', 'fixture'];
  if (!RUN_ID.test(runId ?? '') || !exactKeys(value, keys) || value.type !== 'run' || value.runId !== runId ||
      !COHORTS.includes(value.cohort) || value.frontendOrigin !== FRONTEND_ORIGIN || typeof value.documentId !== 'string' || !UUID.test(value.documentId)) {
    throw new ClientLoadError('invalid-instruction', 'input');
  }
  try {
    validateLoopbackOrigin(value.apiOrigin, 'http:');
    validateLoopbackOrigin(value.wsUrl, 'ws:');
  } catch { throw new ClientLoadError('invalid-destination', 'input'); }
  const expected = fixture(value.cohort);
  if (!exactKeys(value.fixture, Object.keys(expected)) || Object.keys(expected).some(key => value.fixture[key] !== expected[key]) ||
      !Array.isArray(value.actors) || value.actors.length !== value.cohort) {
    throw new ClientLoadError('invalid-fixture', 'input');
  }
  const users = new Set(), tokens = new Set();
  const actors = value.actors.map((actor, index) => {
    if (!exactKeys(actor, ['index', 'userId', 'token']) || actor.index !== index || typeof actor.userId !== 'string' || !UUID.test(actor.userId) ||
        typeof actor.token !== 'string' || !TOKEN.test(actor.token) || users.has(actor.userId) || tokens.has(actor.token)) {
      throw new ClientLoadError('invalid-actor', 'input', index);
    }
    users.add(actor.userId); tokens.add(actor.token);
    return Object.freeze({ index, userId: actor.userId, token: actor.token });
  });
  return Object.freeze({ ...value, fixture: expected, actors: Object.freeze(actors) });
}

export function httpCounters() {
  return { requests: 0, requestBodyBytes: 0, responseBodyBytes: 0, statusCounts: {}, failedRequests: 0 };
}
export function websocketCounters() {
  return { sentPayloadBytes: 0, receivedPayloadBytes: 0, sentMessages: 0, receivedMessages: 0 };
}

/** WebSocket application payload only: excludes protocol/TCP/TLS framing. */
export function payloadByteLength(value) {
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8');
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (value instanceof Blob) return value.size;
  throw new ClientLoadError('invalid-websocket-payload', 'connect');
}

function parseTicket(value, documentId, index) {
  const ticket = record(value) ? value.ticket : undefined;
  if (!record(ticket) || typeof ticket.token !== 'string' || !TOKEN.test(ticket.token) || ticket.documentId !== documentId ||
      ticket.webSocketPath !== '/collaboration/ws' || !['OWNER', 'EDITOR', 'AUTHOR'].includes(ticket.role) ||
      typeof ticket.expiresAt !== 'string' || !Number.isFinite(Date.parse(ticket.expiresAt)) || Date.parse(ticket.expiresAt) <= Date.now()) {
    throw new ClientLoadError('invalid-ticket', 'ticket', index);
  }
  return ticket.token;
}

/** One real HTTP request; Node http does not follow redirects or retry. Body
 * counters cover bytes written/read by this client, not packet-level traffic. */
export async function requestConnectionTicket(config, actor, counters, signal) {
  try {
    validateLoopbackOrigin(config.apiOrigin, 'http:');
    if (config.frontendOrigin !== FRONTEND_ORIGIN || typeof config.documentId !== 'string' || !UUID.test(config.documentId) ||
        typeof actor.token !== 'string' || !TOKEN.test(actor.token)) throw new Error();
  } catch { throw new ClientLoadError('invalid-destination', 'ticket', actor.index); }
  signal?.throwIfAborted();
  counters.requests++;
  try {
    const body = await new Promise((resolveBody, reject) => {
      let settled = false;
      const request = httpRequest(new URL('/api/collaboration/documents/' + config.documentId + '/connection-ticket', config.apiOrigin), {
        method: 'POST', agent: false,
        headers: { Authorization: 'Bearer ' + actor.token, Origin: config.frontendOrigin,
          Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': '2', Connection: 'close' },
      });
      const fail = code => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        signal?.removeEventListener('abort', abort);
        request.destroy();
        reject(signal?.aborted && signal.reason instanceof ClientLoadError ? signal.reason : new ClientLoadError(code, 'ticket', actor.index));
      };
      const abort = () => fail('cancelled');
      const deadline = setTimeout(() => fail('ticket-timeout'), HTTP_TIMEOUT_MS);
      signal?.addEventListener('abort', abort, { once: true });
      request.once('finish', () => { counters.requestBodyBytes += 2; });
      request.once('error', () => fail('ticket-transport'));
      request.once('response', response => {
        const status = response.statusCode ?? 0;
        counters.statusCounts[status] = (counters.statusCounts[status] ?? 0) + 1;
        if (status !== 201) { response.destroy(); fail('ticket-status'); return; }
        if (response.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
            Number(response.headers['content-length']) > MAX_TICKET_BYTES) {
          response.destroy(); fail('ticket-response'); return;
        }
        const chunks = [];
        let bytes = 0;
        response.on('data', chunk => {
          counters.responseBodyBytes += chunk.byteLength;
          bytes += chunk.byteLength;
          if (bytes > MAX_TICKET_BYTES) { response.destroy(); fail('ticket-response'); return; }
          chunks.push(chunk);
        });
        response.once('aborted', () => fail('ticket-transport'));
        response.once('error', () => fail('ticket-transport'));
        response.once('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          signal?.removeEventListener('abort', abort);
          resolveBody(Buffer.concat(chunks, bytes));
        });
      });
      request.end('{}');
    });
    signal?.throwIfAborted();
    let value;
    try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
    catch { throw new ClientLoadError('ticket-response', 'ticket', actor.index); }
    return parseTicket(value, config.documentId, actor.index);
  } catch (error) {
    counters.failedRequests++;
    if (error instanceof ClientLoadError) throw error;
    throw new ClientLoadError('cancelled', 'ticket', actor.index);
  }
}

function expectedLength(count, rounds) {
  let length = SEED.length;
  for (let round = 0; round < rounds; round++) for (let index = 0; index < count; index++) length += marker(round, index).length;
  return length;
}

/** Importable single-actor core for real, small protocol correctness tests.
 * Only runClients() below can produce a full 20/50/100 cohort result. */
export function createProtocolActor({ index, wsUrl, frontendOrigin, documentId, ticket, counters = websocketCounters(),
  signal, startedAt = performance.now(), onAttempt = () => {}, onOpen = () => {}, onClose = () => {}, onFailure = () => {} }) {
  validateLoopbackOrigin(wsUrl, 'ws:');
  if (!Number.isSafeInteger(index) || index < 0 || index >= 100 || frontendOrigin !== FRONTEND_ORIGIN ||
      typeof documentId !== 'string' || !UUID.test(documentId) || typeof ticket !== 'string' || !TOKEN.test(ticket)) throw new ClientLoadError('invalid-actor', 'input', index);
  signal?.throwIfAborted();
  const document = new Y.Doc();
  const text = document.getText('synthetic-content');
  let provider, socket, failed, closing = false, closePromise;
  let authenticated = false, readyComplete = false, lastRound = -1, pending;
  const connections = new Set();
  const closed = [];
  let resolveReady, rejectReady;
  const ready = new Promise((resolveValue, reject) => { resolveReady = resolveValue; rejectReady = reject; });
  void ready.catch(() => {});

  function fail(code, phase) {
    if (failed || closing) return;
    failed = code instanceof ClientLoadError ? code : new ClientLoadError(code, phase, index);
    rejectReady(failed);
    pending?.reject(failed);
    socket?.disconnect();
    onFailure(failed);
  }
  function observe() {
    if (failed || closing) return;
    if (!readyComplete && authenticated && provider?.synced) {
      if (text.toString() !== SEED) { fail('initial-content-mismatch', 'sync'); return; }
      readyComplete = true;
      resolveReady(milliseconds(performance.now() - startedAt));
    }
    if (pending && pending.startedAt !== null && text.length >= pending.length) {
      try {
        verifyContent(text.toString(), pending.count, pending.round + 1);
        const completed = pending;
        pending = undefined;
        completed.resolve(milliseconds(performance.now() - completed.startedAt));
      } catch { fail('convergence-mismatch', 'round'); }
    }
  }
  const abort = () => fail(signal.reason instanceof ClientLoadError ? signal.reason : 'cancelled', 'trial');
  signal?.addEventListener('abort', abort, { once: true });

  class MeasuredWebSocket extends WebSocket {
    constructor(url) {
      if (url !== wsUrl) throw new ClientLoadError('invalid-destination', 'connect', index);
      onAttempt();
      super(url, { headers: { Origin: frontendOrigin } });
      let opened = false;
      let resolveClosed;
      closed.push(new Promise(resolveValue => { resolveClosed = resolveValue; }));
      connections.add(this);
      this.addEventListener('open', () => { opened = true; onOpen(); if (closing) this.close(); });
      this.addEventListener('close', () => {
        connections.delete(this);
        if (opened) { opened = false; onClose(); }
        resolveClosed();
        fail('unexpected-disconnect', readyComplete ? 'round' : 'connect');
      });
      this.addEventListener('error', () => fail('websocket-transport', 'connect'));
      this.addEventListener('message', event => {
        try {
          const bytes = payloadByteLength(event.data);
          counters.receivedMessages++;
          counters.receivedPayloadBytes += bytes;
          if (bytes > MAX_WS_MESSAGE_BYTES || counters.receivedPayloadBytes > MAX_WS_TOTAL_BYTES) fail('websocket-budget', 'sync');
        } catch { fail('invalid-websocket-payload', 'sync'); }
      });
    }
    send(data) {
      const bytes = payloadByteLength(data);
      if (bytes > MAX_WS_MESSAGE_BYTES || counters.sentPayloadBytes + bytes > MAX_WS_TOTAL_BYTES) {
        fail('websocket-budget', 'round'); return;
      }
      super.send(data);
      counters.sentMessages++;
      counters.sentPayloadBytes += bytes;
    }
  }
  try {
    socket = new HocuspocusProviderWebsocket({ url: wsUrl, WebSocketPolyfill: MeasuredWebSocket,
      autoConnect: false, maxAttempts: 1, initialDelay: 0, jitter: false, timeout: HTTP_TIMEOUT_MS,
      messageReconnectTimeout: PROFILE.trialTimeoutMs + 10_000,
      onMaxAttemptsFailed: () => fail('connection-attempt-failed', 'connect') });
    provider = new HocuspocusProvider({ websocketProvider: socket, name: documentId, document, token: ticket,
      flushDelay: false,
      onAuthenticated: ({ scope }) => {
        if (scope !== 'read-write') { fail('read-only-ticket', 'connect'); return; }
        authenticated = true; observe();
      },
      onAuthenticationFailed: () => fail('authentication-failed', 'connect'),
      onSynced: observe });
    text.observe(observe);
    provider.attach();
    void socket.connect().catch(() => fail('connection-attempt-failed', 'connect'));
  } catch { fail('connection-attempt-failed', 'connect'); }

  return Object.freeze({
    index, ready,
    prepareRound(round, count) {
      if (failed) throw failed;
      if (!readyComplete || closing || pending || round !== lastRound + 1 || !Number.isSafeInteger(count) || count < 1 || count > 100 || index >= count) {
        throw new ClientLoadError('invalid-round', 'round', index);
      }
      const length = expectedLength(count, round + 1);
      const promise = new Promise((resolveValue, reject) => {
        pending = { round, count, length, startedAt: null, resolve: resolveValue, reject };
      });
      void promise.catch(() => {});
      return promise;
    },
    insertRound(round) {
      if (failed) throw failed;
      if (!pending || pending.round !== round || pending.startedAt !== null || closing) throw new ClientLoadError('invalid-round', 'round', index);
      pending.startedAt = performance.now();
      lastRound = round;
      text.insert(text.length, marker(round, index));
      observe();
    },
    proof(count, rounds = PROFILE.rounds) {
      if (failed) throw failed;
      return { ...verifyContent(text.toString(), count, rounds), stateVectorSha256: digest(Buffer.from(Y.encodeStateVector(document))) };
    },
    close() {
      if (closePromise) return closePromise;
      closing = true;
      signal?.removeEventListener('abort', abort);
      const cancelled = failed ?? new ClientLoadError('cancelled', 'close', index);
      if (!readyComplete) rejectReady(cancelled);
      pending?.reject(cancelled);
      text.unobserve(observe);
      try { provider?.destroy(); } finally { socket?.destroy(); document.destroy(); }
      closePromise = new Promise((resolveClose, reject) => {
        const timeout = setTimeout(() => reject(new ClientLoadError('close-timeout', 'close', index)), CLOSE_TIMEOUT_MS);
        void Promise.all(closed).then(() => { clearTimeout(timeout); resolveClose(); });
        if (!connections.size) { clearTimeout(timeout); resolveClose(); }
      });
      return closePromise;
    },
  });
}

async function waitUntil(target, signal) {
  while (performance.now() < target) {
    signal.throwIfAborted();
    await new Promise((resolveWait, reject) => {
      const done = () => { signal.removeEventListener('abort', abort); resolveWait(); };
      const timer = setTimeout(done, Math.max(1, Math.ceil(target - performance.now())));
      const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  signal.throwIfAborted();
}

/** Import-side lifecycle hooks may hold a combined workload at a boundary.
 * They never enter the private run instruction or alter the fixed schedule.
 * A hook that does not settle must still release on the cohort's own deadline.
 */
async function lifecycleBoundary(hook, observation, signal) {
  if (!hook) return;
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    await Promise.race([cancelled, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return hook(Object.freeze(observation), signal);
    })]);
    signal.throwIfAborted();
  } finally { signal.removeEventListener('abort', abort); }
}

/** The driver holds N logical clients in one process. Its CPU/RSS observations
 * are aggregate Node-driver costs, never per-user or browser memory. */
export async function runClients(instruction, externalSignal, lifecycle = {}) {
  const config = validateRunMessage(instruction, instruction?.runId);
  if (!record(lifecycle) || Object.keys(lifecycle).some(key => !['afterReady', 'afterRound'].includes(key) ||
      typeof lifecycle[key] !== 'function')) throw new ClientLoadError('invalid-lifecycle', 'input');
  const measure = startProcessMeasurement();
  const http = httpCounters(), websocket = websocketCounters();
  const clients = [], startup = [];
  const initialSyncMs = Array(config.cohort).fill(null), rounds = [];
  const controller = new AbortController();
  let failure = null, final = null, readyActors = 0, connected = 0, maxConnected = 0, connectionAttempts = 0;
  const fail = error => {
    if (failure) return;
    const known = error instanceof ClientLoadError ? error : new ClientLoadError('client-failure', 'trial');
    failure = { code: known.code, phase: known.phase, ...(known.actorIndex === undefined ? {} : { actorIndex: known.actorIndex }) };
    controller.abort(known);
  };
  const externalAbort = () => fail(externalSignal.reason instanceof ClientLoadError ? externalSignal.reason : new ClientLoadError('cancelled', 'trial'));
  externalSignal?.addEventListener('abort', externalAbort, { once: true });
  if (externalSignal?.aborted) externalAbort();
  const timeout = setTimeout(() => fail(new ClientLoadError('trial-timeout', 'trial')), PROFILE.trialTimeoutMs);
  try {
    for (const actor of config.actors) {
      startup.push((async () => {
        const startedAt = performance.now();
        const ticket = await requestConnectionTicket(config, actor, http, controller.signal);
        controller.signal.throwIfAborted();
        const client = createProtocolActor({ index: actor.index, wsUrl: config.wsUrl,
          frontendOrigin: config.frontendOrigin, documentId: config.documentId, ticket, counters: websocket,
          signal: controller.signal, startedAt, onFailure: fail,
          onAttempt: () => { connectionAttempts++; },
          onOpen: () => { connected++; maxConnected = Math.max(maxConnected, connected); },
          onClose: () => { connected--; } });
        clients[actor.index] = client;
        initialSyncMs[actor.index] = await client.ready;
        readyActors++;
      })());
    }
    await Promise.all(startup);
    controller.signal.throwIfAborted();
    await lifecycleBoundary(lifecycle.afterReady, { readyActors, maxConnected, connectionAttempts }, controller.signal);
    const barrier = performance.now();
    for (let round = 0; round < PROFILE.rounds; round++) {
      await waitUntil(barrier + PROFILE.roundOffsetsMs[round], controller.signal);
      const started = performance.now();
      const row = { round, scheduledOffsetMs: PROFILE.roundOffsetsMs[round], actualOffsetMs: Math.floor(started - barrier),
        completedActors: 0, elapsedMs: 0, actorConvergenceMs: Array(config.cohort).fill(null) };
      rounds.push(row);
      const convergence = Promise.all(clients.map(client => client.prepareRound(round, config.cohort).then(elapsed => {
        row.actorConvergenceMs[client.index] = elapsed;
        row.completedActors++;
      })));
      void convergence.catch(() => {});
      try {
        // Every actor makes its edit in this turn, before yielding to incoming
        // socket updates. No sequential await hides the concurrent workload.
        for (const client of clients) client.insertRound(round);
        await convergence;
      } finally { row.elapsedMs = milliseconds(performance.now() - started); }
      await lifecycleBoundary(lifecycle.afterRound, {
        round, completedActors: row.completedActors, elapsedMs: row.elapsedMs,
      }, controller.signal);
    }
    const proofs = clients.map(client => client.proof(config.cohort));
    if (!proofs.every(proof => proof.textSha256 === proofs[0].textSha256 && proof.stateVectorSha256 === proofs[0].stateVectorSha256 && proof.editCount === config.fixture.expectedEdits)) {
      throw new ClientLoadError('final-convergence-mismatch', 'final');
    }
    final = proofs[0];
  } catch (error) { fail(error); }
  finally {
    await Promise.allSettled(startup);
    const cleanup = await Promise.allSettled(clients.filter(Boolean).map(async client => client.close()));
    for (const result of cleanup) if (result.status === 'rejected') fail(result.reason);
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', externalAbort);
  }
  return { status: failure ? 'failed' : 'completed', readyActors, maxConnected, connectionAttempts,
    metrics: measure.stop(), http, websocket, rounds, initialSyncMs, final: failure ? null : final, failure };
}

async function main() {
  const runId = process.env.LCC_RUN_ID;
  if (!RUN_ID.test(runId ?? '') || typeof process.send !== 'function') { process.exitCode = 1; return; }
  const controller = new AbortController();
  let accepted = false;
  const stop = () => {
    controller.abort(new ClientLoadError('controller-disconnected', 'trial'));
    if (!accepted) {
      clearTimeout(waiting);
      process.exitCode = 1;
      if (process.connected) process.disconnect();
    }
  };
  process.once('disconnect', stop);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  const waiting = setTimeout(() => { process.exitCode = 1; process.disconnect(); }, PROFILE.trialTimeoutMs);
  process.on('message', message => {
    if (accepted) { controller.abort(new ClientLoadError('duplicate-instruction', 'input')); return; }
    accepted = true;
    clearTimeout(waiting);
    let config;
    try { config = validateRunMessage(message, runId); }
    catch { process.exitCode = 1; process.disconnect(); return; }
    void runClients(config, controller.signal).then(result => {
      process.exitCode = result.status === 'completed' ? 0 : 1;
      if (process.connected) process.send({ type: 'result', runId, cohort: config.cohort, result }, () => { if (process.connected) process.disconnect(); });
    }).catch(() => { process.exitCode = 1; if (process.connected) process.disconnect(); });
  });
  process.send({ type: 'ready', runId });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
