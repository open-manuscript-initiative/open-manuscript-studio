import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';

export const COHORTS = Object.freeze([20, 50, 100]);
export const PROFILE = Object.freeze({
  id: 'omi-lcc-coordination-workload/1',
  rounds: 3,
  roundOffsetsMs: Object.freeze([0, 8000, 16000]),
  sampleIntervalMs: 50,
  trialTimeoutMs: 120000,
});

// Fixed ASCII data only. This is a coordination fixture, not a manuscript or
// evidence of publication fidelity. Keep changes bound to the fixture digest.
export const SEED = 'Synthetic OMI coordination paragraph. No private manuscript or account data is used.\n'.repeat(100);

const MAX_CLIENTS = COHORTS.at(-1);

function requireInteger(value, minimum, maximum, name) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(`Invalid benchmark ${name}.`);
  }
}

/** Hash exact UTF-8 text or bytes; never implicitly serialize arbitrary values. */
export function digest(value) {
  if (typeof value !== 'string' && !Buffer.isBuffer(value)) {
    throw new TypeError('Benchmark digest input must be text or a Buffer.');
  }
  return createHash('sha256').update(value).digest('hex');
}

/** Round and actor indices are zero-based; every edit has an exact identity. */
export function marker(round, index) {
  requireInteger(round, 0, PROFILE.rounds - 1, 'round');
  requireInteger(index, 0, MAX_CLIENTS - 1, 'actor index');
  return `[omi-lcc:r${round}:u${index}]`;
}

function expectedMarkers(clientCount, rounds) {
  requireInteger(clientCount, 1, MAX_CLIENTS, 'client count');
  requireInteger(rounds, 1, PROFILE.rounds, 'round count');
  return Array.from({ length: rounds }, (_, round) =>
    Array.from({ length: clientCount }, (_, index) => marker(round, index))).flat();
}

/** Only complete 20/50/100 cohorts can identify an evidence fixture. */
export function fixture(clientCount) {
  if (!COHORTS.includes(clientCount)) throw new TypeError('Unsupported benchmark cohort.');
  const markers = expectedMarkers(clientCount, PROFILE.rounds);
  // This version's canonical workload has fixed key order and ASCII values.
  // Include scheduling, exact seed and every expected edit, not just dimensions.
  const canonical = JSON.stringify({ profile: PROFILE, clientCount, seed: SEED, markers });
  return Object.freeze({
    workloadId: PROFILE.id,
    clientCount,
    rounds: PROFILE.rounds,
    seedBytes: Buffer.byteLength(SEED, 'utf8'),
    expectedEdits: markers.length,
    sha256: digest(canonical),
  });
}

/** Order may differ under concurrent editing; missing/duplicate/extra edits may
 * not. Smaller actor counts are allowed only for focused correctness tests.
 */
export function verifyContent(text, clientCount, rounds = PROFILE.rounds) {
  const expected = expectedMarkers(clientCount, rounds);
  const expectedLength = SEED.length + expected.reduce((sum, token) => sum + token.length, 0);
  if (typeof text !== 'string' || text.length !== expectedLength || !text.startsWith(SEED)) {
    throw new Error('Benchmark content does not preserve the exact seed and edit set.');
  }
  const remaining = new Set(expected);
  const token = /\[omi-lcc:r[0-9]+:u[0-9]+\]/y;
  let position = SEED.length;
  while (position < text.length) {
    token.lastIndex = position;
    const match = token.exec(text);
    if (!match || !remaining.delete(match[0])) {
      throw new Error('Benchmark content contains an invalid, duplicate or unexpected edit.');
    }
    position = token.lastIndex;
  }
  if (remaining.size !== 0) throw new Error('Benchmark content is missing expected edits.');
  return Object.freeze({ textSha256: digest(text), editCount: expected.length });
}

/** Strict syntax only: the controller must additionally own the listener.
 * Loopback alone does not prove that a service is disposable or belongs to us.
 */
export function validateLoopbackOrigin(value, protocol = 'http:') {
  if ((protocol !== 'http:' && protocol !== 'ws:') || typeof value !== 'string' ||
      value.length > 200 || /\s/.test(value)) {
    throw new TypeError('Invalid benchmark loopback URL.');
  }
  // Validate the literal spelling before URL parsing can normalize aliases,
  // encoded characters, backslashes, dot segments or implicit default ports.
  const match = /^(http|ws):\/\/127\.0\.0\.1:([1-9][0-9]{0,4})(\/(?:collaboration\/ws)?)?$/.exec(value);
  const path = match?.[3] ?? '/';
  if (!match || match[1] + ':' !== protocol || Number(match[2]) > 65535 ||
      path !== (protocol === 'http:' ? '/' : '/collaboration/ws')) {
    throw new TypeError('Invalid benchmark loopback URL.');
  }
  return new URL(value);
}

/** Own-process observations only. RSS is sampled, not an operating-system peak;
 * CPU excludes child processes. In the driver this is aggregate Node memory,
 * never browser memory or a per-actor allocation estimate.
 */
export function startProcessMeasurement() {
  const cpuStart = process.cpuUsage();
  const started = performance.now();
  const rssStartBytes = process.memoryUsage().rss;
  let sampledRssPeakBytes = rssStartBytes;
  let sampleCount = 1;
  let stopped;
  const sample = () => {
    const rss = process.memoryUsage().rss;
    sampledRssPeakBytes = Math.max(sampledRssPeakBytes, rss);
    sampleCount += 1;
    return rss;
  };
  const timer = setInterval(sample, PROFILE.sampleIntervalMs);
  timer.unref();
  return Object.freeze({
    stop() {
      if (stopped) return stopped;
      clearInterval(timer);
      const rssEndBytes = sample();
      const cpu = process.cpuUsage(cpuStart);
      stopped = Object.freeze({
        cpuUserMicros: cpu.user,
        cpuSystemMicros: cpu.system,
        rssStartBytes,
        rssEndBytes,
        sampledRssPeakBytes,
        sampleCount,
        intervalMs: PROFILE.sampleIntervalMs,
        wallMs: performance.now() - started,
      });
      return stopped;
    },
  });
}

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const DATABASE_COUNTERS = ['xactCommit', 'xactRollback', 'blocksRead', 'blocksHit',
  'tuplesReturned', 'tuplesFetched', 'tuplesInserted', 'tuplesUpdated', 'tuplesDeleted',
  'tempFiles', 'tempBytes', 'deadlocks'];
export const POLICY_PATH = '/api/v1/publication/compute-policy';
export const LEGACY_POLICY_PATH = '/api/publication/compute-policy';
// Keep the coordination and collaborative observers aligned. Both validator
// routes dispatch processor work, even though neither accepts a manuscript.
const PROCESSING_PATHS = new Set([
  '/api/publication/render/pdf', '/api/publication/render/press', '/api/publication/render/press-proof',
  '/api/publication/inspect/pdf-pages', '/api/publication/slice/pdf', '/api/import/pdf',
  '/api/publication/validate/jats', '/api/publication/validate/press-connection',
  '/api/v1/publication/validate/press-connection',
]);
export function isServerProcessingPath(path) {
  return PROCESSING_PATHS.has(path);
}

const NETWORK_PATHS = [
  'POST /api/collaboration/documents/:documentId/connection-ticket',
  'GET /api/collaboration/status', 'GET ' + POLICY_PATH, 'GET ' + LEGACY_POLICY_PATH,
  'UPGRADE /collaboration/ws', 'PROCESSING', 'OTHER',
];
const RECEIPT_SCOPE = Object.freeze({
  workload: 'coordination-only', computeMode: 'coordination-only',
  topology: 'single-host-loopback-server-and-client-driver',
  realAuthentication: true, realPostgresql: true, browserMeasured: false,
  publicationProcessingMeasured: false, perDeviceClientMemoryMeasured: false,
  releaseAcceptance: false, egressSandbox: false,
});

function requireReceipt(ok, description) {
  if (!ok) throw new TypeError('Invalid coordination receipt: ' + description + '.');
}

function object(value, required, optional = []) {
  requireReceipt(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), 'object shape');
  const keys = Reflect.ownKeys(value);
  requireReceipt(required.every(key => Object.hasOwn(value, key)) &&
    keys.every(key => required.includes(key) || optional.includes(key)), 'unexpected or missing fields');
  return value;
}

function count(value) {
  requireReceipt(Number.isSafeInteger(value) && value >= 0, 'nonnegative integer counter');
}

function duration(value) {
  requireReceipt(Number.isFinite(value) && value >= 0 && value <= PROFILE.trialTimeoutMs + 30000,
    'bounded monotonic duration');
}

function hash(value, pattern = HASH) {
  requireReceipt(typeof value === 'string' && pattern.test(value), 'digest identity');
}

function timestamp(value) {
  requireReceipt(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, 'UTC timestamp');
}

function exact(value, expected) {
  if (Array.isArray(expected)) {
    requireReceipt(Array.isArray(value) && value.length === expected.length, 'fixed array shape');
    expected.forEach((item, index) => exact(value[index], item));
  } else if (expected !== null && typeof expected === 'object') {
    object(value, Object.keys(expected));
    for (const [key, item] of Object.entries(expected)) exact(value[key], item);
  } else requireReceipt(value === expected, 'fixed protocol value');
}

function failure(value, actorCount) {
  if (value === null) return;
  object(value, ['code', 'phase'], actorCount === undefined ? [] : ['actorIndex']);
  for (const key of ['code', 'phase']) {
    requireReceipt(typeof value[key] === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(value[key]),
      'controlled failure code');
  }
  if (Object.hasOwn(value, 'actorIndex')) {
    count(value.actorIndex);
    requireReceipt(value.actorIndex < actorCount, 'failure actor index');
  }
}

function metrics(value) {
  const counters = ['cpuUserMicros', 'cpuSystemMicros', 'rssStartBytes', 'rssEndBytes',
    'sampledRssPeakBytes', 'sampleCount', 'intervalMs'];
  object(value, [...counters, 'wallMs']);
  counters.forEach(key => count(value[key]));
  duration(value.wallMs);
  requireReceipt(value.rssStartBytes > 0 && value.rssEndBytes > 0 &&
    value.sampledRssPeakBytes >= Math.max(value.rssStartBytes, value.rssEndBytes), 'sampled RSS bounds');
  requireReceipt(value.sampleCount >= 2 && value.intervalMs === PROFILE.sampleIntervalMs, 'sampling boundaries');
}

function observationArray(value, length, complete) {
  requireReceipt(Array.isArray(value) && value.length === length, 'actor observation count');
  for (const entry of value) {
    if (entry === null) requireReceipt(!complete, 'missing completed actor observation');
    else duration(entry);
  }
}

function clientResult(value, clientCount) {
  object(value, ['status', 'readyActors', 'maxConnected', 'connectionAttempts', 'metrics',
    'http', 'websocket', 'rounds', 'initialSyncMs', 'final', 'failure']);
  requireReceipt(value.status === 'completed' || value.status === 'failed', 'client status');
  const complete = value.status === 'completed';
  for (const key of ['readyActors', 'maxConnected', 'connectionAttempts']) count(value[key]);
  requireReceipt(value.readyActors <= clientCount && value.maxConnected <= clientCount, 'actor bounds');
  metrics(value.metrics);
  object(value.http, ['requests', 'requestBodyBytes', 'responseBodyBytes', 'statusCounts', 'failedRequests']);
  for (const key of ['requests', 'requestBodyBytes', 'responseBodyBytes', 'failedRequests']) count(value.http[key]);
  object(value.http.statusCounts, [], Array.from({ length: 500 }, (_, index) => String(index + 100)));
  Object.values(value.http.statusCounts).forEach(count);
  const responses = Object.values(value.http.statusCounts).reduce((sum, item) => sum + item, 0);
  requireReceipt(Number.isSafeInteger(responses) && responses <= value.http.requests &&
    value.http.failedRequests <= value.http.requests &&
    value.http.requests - responses <= value.http.failedRequests &&
    value.http.requests - value.http.failedRequests <= (value.http.statusCounts['201'] ?? 0), 'HTTP accounting');
  object(value.websocket, ['sentPayloadBytes', 'receivedPayloadBytes', 'sentMessages', 'receivedMessages']);
  Object.values(value.websocket).forEach(count);
  observationArray(value.initialSyncMs, clientCount, complete);
  requireReceipt(Array.isArray(value.rounds) && value.rounds.length <= PROFILE.rounds, 'round count');
  let priorOffset = 0;
  value.rounds.forEach((round, index) => {
    object(round, ['round', 'scheduledOffsetMs', 'actualOffsetMs', 'completedActors', 'elapsedMs', 'actorConvergenceMs']);
    requireReceipt(round.round === index && round.scheduledOffsetMs === PROFILE.roundOffsetsMs[index], 'round identity');
    duration(round.actualOffsetMs); duration(round.elapsedMs); count(round.completedActors);
    requireReceipt(round.actualOffsetMs >= round.scheduledOffsetMs && round.actualOffsetMs >= priorOffset, 'round schedule');
    priorOffset = round.actualOffsetMs;
    observationArray(round.actorConvergenceMs, clientCount, complete);
    requireReceipt(round.completedActors === round.actorConvergenceMs.filter(item => item !== null).length,
      'round actor accounting');
  });
  if (value.final !== null) {
    object(value.final, ['textSha256', 'stateVectorSha256', 'editCount']);
    hash(value.final.textSha256); hash(value.final.stateVectorSha256); count(value.final.editCount);
  }
  failure(value.failure, clientCount);
  requireReceipt(complete ? value.failure === null : value.failure !== null, 'client failure state');
  if (complete) {
    requireReceipt(value.readyActors === clientCount && value.maxConnected === clientCount &&
      value.connectionAttempts === clientCount, 'complete simultaneous cohort without reconnection');
    requireReceipt(value.http.requests === clientCount && value.http.failedRequests === 0 &&
      value.http.requestBodyBytes === 2 * clientCount && value.http.responseBodyBytes > 0, 'complete ticket requests');
    exact(value.http.statusCounts, { '201': clientCount });
    requireReceipt(value.websocket.sentMessages >= clientCount && value.websocket.receivedMessages >= clientCount &&
      value.websocket.sentPayloadBytes > 0 && value.websocket.receivedPayloadBytes > 0, 'observed WebSocket traffic');
    requireReceipt(value.rounds.length === PROFILE.rounds && value.final !== null &&
      value.final.editCount === clientCount * PROFILE.rounds, 'complete edit proof');
    requireReceipt(value.metrics.wallMs >= value.rounds.at(-1).actualOffsetMs, 'complete observation window');
  }
}

/** Validate private child output before the controller retains it as evidence.
 * Cross-process convergence and the complete cohort set are checked later by
 * validateReceipt; this wrapper does not certify a trial or change its status.
 */
export function validateClientResult(value, clientCount) {
  requireReceipt(COHORTS.includes(clientCount), 'supported client-result cohort');
  clientResult(value, clientCount);
  return value;
}

function networkTransport(value) {
  object(value, ['connectionsObserved', 'connectionsOpened', 'bytesRead', 'bytesWritten',
    'requestCount', 'upgradeCount', 'requestPathCounts', 'processingRequests']);
  for (const key of ['connectionsObserved', 'connectionsOpened', 'bytesRead', 'bytesWritten',
    'requestCount', 'upgradeCount', 'processingRequests']) count(value[key]);
  object(value.requestPathCounts, [], NETWORK_PATHS);
  Object.values(value.requestPathCounts).forEach(count);
  const paths = Object.values(value.requestPathCounts).reduce((sum, item) => sum + item, 0);
  requireReceipt(Number.isSafeInteger(paths) && paths === value.requestCount + value.upgradeCount &&
    value.connectionsOpened <= value.connectionsObserved &&
    value.processingRequests === (value.requestPathCounts.PROCESSING ?? 0), 'passive server traffic accounting');
}

function serverResult(value) {
  object(value, ['metrics', 'persistence', 'network']);
  metrics(value.metrics);
  if (value.persistence !== null) {
    object(value.persistence, ['valid', 'textSha256', 'stateVectorSha256', 'editCount', 'snapshotBytes']);
    requireReceipt(typeof value.persistence.valid === 'boolean', 'persistence status');
    hash(value.persistence.textSha256); hash(value.persistence.stateVectorSha256);
    count(value.persistence.editCount); count(value.persistence.snapshotBytes);
  }
  object(value.network, ['scope', 'includesHttpAndWebSocketFraming', 'excludesIpTcpHeaders', 'complete', 'api', 'websocket']);
  requireReceipt(value.network.scope === 'server-loopback-socket-counters' &&
    value.network.includesHttpAndWebSocketFraming === true && value.network.excludesIpTcpHeaders === true &&
    typeof value.network.complete === 'boolean', 'network measurement scope');
  networkTransport(value.network.api); networkTransport(value.network.websocket);
}

/** Reject undeclared fields and malformed measurements before assignment. */
export function validateServerResult(value) {
  serverResult(value);
  return value;
}

function databaseResult(value, complete) {
  object(value, ['status', 'statsResetBefore', 'statsResetAfter', 'before', 'after', 'delta']);
  requireReceipt(value.status === 'observed', 'database observation status');
  for (const key of ['statsResetBefore', 'statsResetAfter']) if (value[key] !== null) timestamp(value[key]);
  for (const key of ['before', 'after', 'delta']) {
    object(value[key], DATABASE_COUNTERS);
    for (const counter of DATABASE_COUNTERS) count(value[key][counter]);
  }
  for (const key of DATABASE_COUNTERS) {
    requireReceipt(value.after[key] - value.before[key] === value.delta[key], 'database counter delta');
  }
  if (complete) requireReceipt(value.statsResetBefore === value.statsResetAfter, 'database statistics reset during trial');
}

/** Validate evidence and its limits, not release acceptance or server capacity.
 * Exact nested shapes prevent accidentally exporting raw URLs, tokens or logs.
 */
export function validateReceipt(receipt) {
  object(receipt, ['protocol', 'status', 'source', 'environment', 'scope', 'profile', 'requestedCohorts',
    'startedAt', 'completedAt', 'trials', 'failure', 'cleanup']);
  requireReceipt(receipt.protocol === 'omi-coordination-load-evidence/1' &&
    (receipt.status === 'completed' || receipt.status === 'failed'), 'receipt protocol or status');
  const complete = receipt.status === 'completed';
  object(receipt.source, ['commit', 'dirty', 'node', 'lockfiles']);
  hash(receipt.source.commit, COMMIT);
  requireReceipt(typeof receipt.source.dirty === 'boolean' && typeof receipt.source.node === 'string' &&
    /^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9._-]{1,60})?$/.test(receipt.source.node), 'source runtime');
  object(receipt.source.lockfiles, ['frontendSha256', 'serverSha256']);
  Object.values(receipt.source.lockfiles).forEach(value => hash(value));
  object(receipt.environment, ['platform', 'architecture', 'availableParallelism', 'totalMemoryBytes', 'postgres']);
  for (const key of ['platform', 'architecture']) {
    requireReceipt(typeof receipt.environment[key] === 'string' && /^[a-z0-9_-]{1,32}$/.test(receipt.environment[key]), 'host identity');
  }
  for (const key of ['availableParallelism', 'totalMemoryBytes']) {
    count(receipt.environment[key]); requireReceipt(receipt.environment[key] > 0, 'host resource observation');
  }
  if (receipt.environment.postgres !== null) {
    object(receipt.environment.postgres, ['version', 'binarySha256', 'initdbBinarySha256']);
    requireReceipt(typeof receipt.environment.postgres.version === 'string' &&
      /^[a-zA-Z0-9 .()+_-]{1,160}$/.test(receipt.environment.postgres.version), 'PostgreSQL version identity');
    hash(receipt.environment.postgres.binarySha256); hash(receipt.environment.postgres.initdbBinarySha256);
  }
  exact(receipt.scope, RECEIPT_SCOPE); exact(receipt.profile, PROFILE); exact(receipt.requestedCohorts, COHORTS);
  timestamp(receipt.startedAt); timestamp(receipt.completedAt);
  requireReceipt(Date.parse(receipt.completedAt) >= Date.parse(receipt.startedAt), 'receipt timestamp order');
  requireReceipt(Array.isArray(receipt.trials) && receipt.trials.length <= COHORTS.length, 'trial count');
  receipt.trials.forEach((trial, index) => {
    object(trial, ['clientCount', 'fixture', 'status', 'client', 'server', 'database', 'failure']);
    requireReceipt(trial.clientCount === COHORTS[index] &&
      (trial.status === 'completed' || trial.status === 'failed'), 'trial cohort or status');
    exact(trial.fixture, fixture(trial.clientCount));
    if (trial.client !== null) clientResult(trial.client, trial.clientCount);
    if (trial.server !== null) serverResult(trial.server);
    if (trial.database !== null) {
      object(trial.database, ['main', 'identity']);
      databaseResult(trial.database.main, trial.status === 'completed');
      databaseResult(trial.database.identity, trial.status === 'completed');
    }
    failure(trial.failure);
    if (trial.status === 'completed') {
      requireReceipt(trial.failure === null && trial.client?.status === 'completed' &&
        trial.server !== null && trial.database !== null, 'missing completed trial evidence');
      const { client, server } = trial;
      requireReceipt(server.persistence?.valid === true && server.persistence.snapshotBytes > 0 &&
        server.persistence.textSha256 === client.final.textSha256 &&
        server.persistence.stateVectorSha256 === client.final.stateVectorSha256 &&
        server.persistence.editCount === client.final.editCount, 'persisted convergence proof');
      requireReceipt(server.network.complete && server.network.api.processingRequests === 0 &&
        server.network.websocket.processingRequests === 0, 'zero observed server processing requests');
      requireReceipt(server.network.api.bytesRead > 0 && server.network.api.bytesWritten > 0 &&
        server.network.websocket.bytesRead > 0 && server.network.websocket.bytesWritten > 0 &&
        server.network.api.requestPathCounts[NETWORK_PATHS[0]] === trial.clientCount &&
        server.network.websocket.requestPathCounts['UPGRADE /collaboration/ws'] === trial.clientCount,
      'real authenticated HTTP and WebSocket observations');
      requireReceipt(server.metrics.wallMs >= PROFILE.roundOffsetsMs.at(-1), 'server observation window');
    } else requireReceipt(trial.failure !== null, 'failed trial reason');
  });
  failure(receipt.failure);
  object(receipt.cleanup, ['serverStopped', 'clientStopped', 'postgresStopped', 'temporaryDirectoryRemoved']);
  Object.values(receipt.cleanup).forEach(value => requireReceipt(typeof value === 'boolean', 'cleanup observation'));
  if (complete) {
    requireReceipt(!receipt.source.dirty && receipt.environment.postgres !== null && receipt.failure === null &&
      receipt.trials.length === COHORTS.length && receipt.trials.every(trial => trial.status === 'completed') &&
      Object.values(receipt.cleanup).every(Boolean), 'incomplete or dirty completed receipt');
  } else requireReceipt(receipt.failure !== null, 'failed receipt reason');
  return receipt;
}

function latencySummary(values) {
  const observed = values.filter(value => value !== null).toSorted((left, right) => left - right);
  if (!observed.length) return null;
  const at = fraction => observed[Math.ceil(observed.length * fraction) - 1];
  return { samples: observed.length, medianMs: at(0.5), p95Ms: at(0.95), maxMs: observed.at(-1) };
}

/** Descriptive observations only: no performance threshold or release verdict. */
export function summarizeReceipt(receipt) {
  validateReceipt(receipt);
  return {
    protocol: 'omi-coordination-load-summary/1', status: receipt.status,
    sourceCommit: receipt.source.commit, scope: { ...receipt.scope },
    trials: receipt.trials.map(trial => ({
      clientCount: trial.clientCount, status: trial.status, failure: trial.failure,
      serverProcess: trial.server?.metrics ?? null,
      aggregateNodeClientProcess: trial.client?.metrics ?? null,
      initialSyncMs: trial.client ? latencySummary(trial.client.initialSyncMs) : null,
      roundConvergenceMs: trial.client?.rounds.map(round => ({
        round: round.round, actualOffsetMs: round.actualOffsetMs,
        ...latencySummary(round.actorConvergenceMs),
      })) ?? [],
      serverNetwork: trial.server?.network ?? null,
      clientHttp: trial.client?.http ?? null,
      clientWebSocketPayload: trial.client?.websocket ?? null,
      databaseCounterDeltas: trial.database ? { main: trial.database.main.delta, identity: trial.database.identity.delta } : null,
      editCount: trial.client?.final?.editCount ?? null,
    })),
    unsupported: {
      databaseCpu: null, databaseQueryCount: null, browserMemory: null,
      browserInputLatency: null, perDeviceClientMemory: null, publicationProcessing: null,
    },
    failure: receipt.failure, cleanup: { ...receipt.cleanup },
  };
}
