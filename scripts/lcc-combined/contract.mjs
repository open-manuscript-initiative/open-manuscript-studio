import { COHORTS, LEGACY_POLICY_PATH, POLICY_PATH, PROFILE as COORDINATION_PROFILE, fixture,
  validateClientResult, validateServerResult as validateCoordinationServerResult } from '../lcc-load/contract.mjs';
import { FIXTURE as PDF_FIXTURE, validateDriverResult, validateObservation } from '../lcc-processing/contract.mjs';

export { COHORTS, PDF_FIXTURE };

const orders = [['baseline', 'shared', 'local'], ['local', 'baseline', 'shared'], ['shared', 'local', 'baseline']];
export const ARMS = Object.freeze(COHORTS.flatMap((clientCount, index) =>
  orders[index].map(mode => Object.freeze({ clientCount, mode }))));

export const PROFILE = Object.freeze({
  id: 'omi-combined-coordination-processing-workload/1',
  coordination: COORDINATION_PROFILE,
  renderFixtureId: PDF_FIXTURE.id,
  arms: ARMS,
  warmupsPerRenderingArm: 1,
  measuredRendersPerRenderingArm: 1,
  cpuBusyPercent: 100,
  memoryReserveMiB: 256,
  processorPriority: 10,
  sampleIntervalMs: 50,
  coordinationTimeoutMs: 120000,
  pdfDriverTimeoutMs: 240000,
});

export const SCOPE = Object.freeze({
  topology: 'single-host-loopback-separate-processes', workload: 'coordination-with-one-independent-pdf',
  clientTopology: 'single-node-driver-multiple-protocol-actors',
  realAuthentication: true, realPostgresql: true, pdfIsIndependentFixture: true,
  browserUiMeasured: false, physicalDeviceMeasured: false, perDeviceClientMemoryMeasured: false,
  concurrentRenderingCapacityMeasured: false, releaseAcceptance: false, egressSandbox: false,
});

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const DATABASE_COUNTERS = ['xactCommit', 'xactRollback', 'blocksRead', 'blocksHit',
  'tuplesReturned', 'tuplesFetched', 'tuplesInserted', 'tuplesUpdated', 'tuplesDeleted', 'tempFiles', 'tempBytes', 'deadlocks'];
const TICKET_PATH = 'POST /api/collaboration/documents/:documentId/connection-ticket';
const WEBSOCKET_PATH = 'UPGRADE /collaboration/ws';

function requireValue(ok, description) {
  if (!ok) throw new TypeError('Invalid combined load evidence: ' + description + '.');
}

function object(value, keys) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), 'object shape');
  requireValue(Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected or missing fields');
}

function count(value, maximum = Number.MAX_SAFE_INTEGER) {
  requireValue(Number.isSafeInteger(value) && value >= 0 && value <= maximum, 'bounded counter');
}

function duration(value, maximum = PROFILE.pdfDriverTimeoutMs + 5000) {
  requireValue(Number.isFinite(value) && value >= 0 && value <= maximum, 'bounded monotonic duration');
}

function hash(value, pattern = HASH) {
  requireValue(typeof value === 'string' && pattern.test(value), 'digest identity');
}

function fixed(value, expected) {
  if (Array.isArray(expected)) {
    requireValue(Array.isArray(value) && value.length === expected.length &&
      Reflect.ownKeys(value).length === value.length + 1, 'fixed array shape');
    expected.forEach((entry, index) => fixed(value[index], entry));
  } else if (expected !== null && typeof expected === 'object') {
    object(value, Object.keys(expected));
    for (const [key, entry] of Object.entries(expected)) fixed(value[key], entry);
  } else requireValue(value === expected, 'fixed protocol value');
}

function timestamp(value) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, 'UTC timestamp');
}

function failure(value) {
  if (value === null) return;
  object(value, ['code', 'phase']);
  requireValue(typeof value.code === 'string' && /^LCC_[A-Z0-9_]{1,70}$/.test(value.code) &&
    typeof value.phase === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(value.phase), 'controlled failure identity');
}

function database(value) {
  object(value, ['status', 'statsResetBefore', 'statsResetAfter', 'before', 'after', 'delta']);
  requireValue(value.status === 'observed', 'database observation status');
  for (const key of ['statsResetBefore', 'statsResetAfter']) if (value[key] !== null) timestamp(value[key]);
  for (const key of ['before', 'after', 'delta']) {
    object(value[key], DATABASE_COUNTERS);
    for (const counter of DATABASE_COUNTERS) count(value[key][counter]);
  }
  for (const key of DATABASE_COUNTERS) requireValue(value.after[key] - value.before[key] === value.delta[key], 'database counter delta');
}

/** Observer outputs retain counters only; private observation/invocation IDs
 * used to match IPC messages never become evidence fields. */
export function validateProcessorResult(value) {
  object(value, ['observation', 'execution']);
  validateObservation(value.observation);
  object(value.execution, ['started', 'settled', 'succeeded', 'activeConfirmations', 'durationMs']);
  const execution = value.execution;
  for (const key of ['started', 'settled', 'succeeded', 'activeConfirmations']) count(execution[key], 1);
  requireValue(execution.settled <= execution.started && execution.succeeded <= execution.settled &&
    execution.activeConfirmations <= execution.started, 'executor lifecycle counters');
  if (execution.settled) {
    duration(execution.durationMs);
    requireValue(execution.durationMs > 0, 'settled execution duration');
  } else requireValue(execution.durationMs === null, 'unfinished execution duration');
  return value;
}

function accepted(value, clientCount) {
  if (value === null) return;
  object(value, ['round', 'expectedActors', 'acceptedActors', 'connectionsAtWatch',
    'connectionsAtAcceptance', 'firstAcceptanceMs', 'lastAcceptanceMs', 'complete']);
  requireValue(value.round === 0 && value.complete === true && value.expectedActors === clientCount &&
    value.acceptedActors === clientCount && value.connectionsAtWatch === clientCount &&
    value.connectionsAtAcceptance === clientCount, 'complete first-round accepted marker proof');
  duration(value.firstAcceptanceMs, PROFILE.coordinationTimeoutMs);
  duration(value.lastAcceptanceMs, PROFILE.coordinationTimeoutMs);
  requireValue(value.lastAcceptanceMs >= value.firstAcceptanceMs, 'server-local acceptance order');
}

/** Reuse the production-coordination result contract without reusing its
 * coordination-only zero-processing acceptance rule for the shared arm. */
export function validateServerResult(value, clientCount) {
  requireValue(COHORTS.includes(clientCount), 'supported server cohort');
  object(value, ['metrics', 'persistence', 'network', 'accepted']);
  validateCoordinationServerResult({ metrics: value.metrics, persistence: value.persistence, network: value.network });
  accepted(value.accepted, clientCount);
  return value;
}

export function validateProcessingResult(value, mode) {
  requireValue(mode === 'shared' || mode === 'local', 'rendering placement');
  object(value, ['driver', 'processor']);
  if (value.driver !== null) {
    validateDriverResult(value.driver);
    requireValue(value.driver.mode === mode, 'render driver placement');
  }
  if (value.processor !== null) validateProcessorResult(value.processor);
  return value;
}

const OVERLAP_EVENTS = ['cohortReady', 'executionStarted', 'roundReleased', 'serverAccepted',
  'clientConverged', 'executionActiveConfirmed', 'executionSettled', 'pdfVerified', 'recoveryReleased'];

/** A causal proof, not a subtraction of unrelated process clock origins.
 * Server acceptance and client convergence may be received in either order. */
export function validateOverlapProof(value, clientCount) {
  object(value, ['protocol', 'readyActors', 'acceptedActors', 'convergedActors', 'order']);
  requireValue(COHORTS.includes(clientCount) && value.protocol === 'omi-combined-overlap/1' &&
    value.readyActors === clientCount && value.acceptedActors === clientCount &&
    value.convergedActors === clientCount, 'overlap cohort proof');
  object(value.order, OVERLAP_EVENTS);
  const order = value.order;
  Object.values(order).forEach(item => { count(item, 64); requireValue(item > 0, 'observed causal event ordinal'); });
  requireValue(new Set(Object.values(order)).size === OVERLAP_EVENTS.length &&
    order.cohortReady < order.executionStarted && order.executionStarted < order.roundReleased &&
    order.roundReleased < Math.min(order.serverAccepted, order.clientConverged) &&
    Math.max(order.serverAccepted, order.clientConverged) < order.executionActiveConfirmed &&
    order.executionActiveConfirmed < order.executionSettled && order.executionSettled < order.pdfVerified &&
    order.pdfVerified < order.recoveryReleased, 'actual execution and first-round causal overlap');
  return value;
}

function completeProcessing(value, mode, confirmations) {
  requireValue(value?.driver?.status === 'completed' && value.processor !== null,
    'missing verified render or processor observation');
  const { driver, processor } = value;
  const { execution, observation } = processor;
  requireValue(execution.started === 1 && execution.settled === 1 && execution.succeeded === 1 &&
    execution.activeConfirmations === confirmations && execution.durationMs <= driver.request.elapsedMs + 1,
  'one complete real executor invocation');
  const controls = mode === 'local' ? 1 : 0;
  const bodyBytes = mode === 'local' ? PDF_FIXTURE.jobBytes : PDF_FIXTURE.htmlBytes;
  const responseBytes = driver.request.responseBodyBytes + (controls ? driver.control.responseBodyBytes : 0);
  requireValue(observation.complete && observation.requests === 1 + controls && observation.renderRequests === 1 &&
    observation.controlRequests === controls && observation.otherRequests === 0 &&
    observation.requestBodyBytesDeclared === bodyBytes && observation.bytesRead > bodyBytes &&
    observation.bytesWritten > responseBytes, 'real processor request and framed transport accounting');
}

function completeNetwork(value, clientCount, mode, processing) {
  const { network } = value;
  const { api, websocket } = network;
  const rendering = mode === 'shared';
  // Current drivers use v1. Historical /1 receipts retain the original GET
  // label; either way a shared trial must have exactly one discovery request.
  const policyLabel = Object.hasOwn(api.requestPathCounts, 'GET ' + POLICY_PATH)
    ? 'GET ' + POLICY_PATH : 'GET ' + LEGACY_POLICY_PATH;
  const expectedApi = { [TICKET_PATH]: clientCount, ...(rendering ? { [policyLabel]: 1, PROCESSING: 1 } : {}) };
  const expectedWebsocket = { [WEBSOCKET_PATH]: clientCount };
  for (const [counter, expected] of [[api, expectedApi], [websocket, expectedWebsocket]]) {
    for (const [key, countValue] of Object.entries(counter.requestPathCounts)) {
      requireValue(countValue === (expected[key] ?? 0), 'unexpected measured request path');
    }
    for (const [key, countValue] of Object.entries(expected)) {
      requireValue(counter.requestPathCounts[key] === countValue, 'missing measured request path');
    }
    requireValue(counter.bytesRead > 0 && counter.bytesWritten > 0 && counter.connectionsObserved > 0,
      'actual coordination transport observations');
  }
  requireValue(network.complete && api.requestCount === clientCount + (rendering ? 2 : 0) && api.upgradeCount === 0 &&
    api.processingRequests === (rendering ? 1 : 0) && websocket.requestCount === 0 &&
    websocket.upgradeCount === clientCount && websocket.processingRequests === 0,
  'shared render versus coordination-only API placement');
  requireValue(api.bytesRead > clientCount * 2 + (rendering ? PDF_FIXTURE.jobBytes : 0), 'combined API input bytes');
  if (rendering) requireValue(api.bytesWritten > processing.driver.request.responseBodyBytes +
    processing.driver.control.responseBodyBytes, 'combined API output bytes');
}

function trial(value, expected) {
  object(value, ['clientCount', 'mode', 'status', 'fixture', 'priorities', 'warmup',
    'client', 'server', 'database', 'processing', 'overlap', 'failure']);
  requireValue(value.clientCount === expected.clientCount && value.mode === expected.mode &&
    ['completed', 'failed'].includes(value.status), 'fixed trial order and status');
  fixed(value.fixture, fixture(value.clientCount));
  if (value.priorities !== null) {
    object(value.priorities, ['api', 'processor']);
    for (const priority of [value.priorities.api, ...(value.priorities.processor === null ? [] : [value.priorities.processor])]) {
      requireValue(Number.isInteger(priority) && priority >= -20 && priority <= 19, 'observed process priority');
    }
  }
  if (value.client !== null) validateClientResult(value.client, value.clientCount);
  if (value.server !== null) validateServerResult(value.server, value.clientCount);
  if (value.database !== null) {
    object(value.database, ['main', 'identity']);
    database(value.database.main); database(value.database.identity);
  }
  if (value.mode === 'baseline') {
    requireValue(value.warmup === null && value.processing === null && value.overlap === null,
      'baseline has no PDF workload or fabricated processor metrics');
  } else {
    if (value.warmup !== null) validateProcessingResult(value.warmup, value.mode);
    if (value.processing !== null) validateProcessingResult(value.processing, value.mode);
    if (value.overlap !== null) validateOverlapProof(value.overlap, value.clientCount);
  }
  failure(value.failure);
  if (value.status !== 'completed') {
    requireValue(value.failure !== null, 'failed trial reason');
    return;
  }
  requireValue(value.failure === null && value.client?.status === 'completed' && value.server !== null &&
    value.database !== null && value.priorities !== null, 'complete coordination and lifecycle observations');
  const { client, server } = value;
  requireValue(server.accepted !== null && server.persistence?.valid === true && server.persistence.snapshotBytes > 0 &&
    server.persistence.textSha256 === client.final.textSha256 &&
    server.persistence.stateVectorSha256 === client.final.stateVectorSha256 &&
    server.persistence.editCount === client.final.editCount, 'accepted and persisted collaborative state');
  requireValue(server.metrics.wallMs >= client.rounds.at(-1).actualOffsetMs, 'complete server observation window');
  for (const record of Object.values(value.database)) {
    requireValue(record.statsResetBefore === record.statsResetAfter, 'database statistics reset during observation');
  }
  if (value.mode === 'baseline') requireValue(value.priorities.processor === null, 'baseline processor absent');
  else {
    requireValue(value.priorities.processor === PROFILE.processorPriority && value.overlap !== null,
      'observed renderer priority and causal overlap');
    completeProcessing(value.warmup, value.mode, 0);
    completeProcessing(value.processing, value.mode, 1);
    requireValue(client.rounds[0].completedActors === value.overlap.convergedActors &&
      server.accepted.acceptedActors === value.overlap.acceptedActors &&
      client.readyActors === value.overlap.readyActors &&
      client.rounds[0].elapsedMs <= value.processing.processor.execution.durationMs + 1,
    'first-round observations agree with executor overlap');
  }
  completeNetwork(server, value.clientCount, value.mode, value.processing);
}

function version(value) {
  requireValue(typeof value === 'string' && /^[a-zA-Z0-9 .()+_-]{1,160}$/.test(value), 'bounded tool version');
}

function sourceAndEnvironment(source, environment) {
  object(source, ['commit', 'dirty', 'node', 'lockfiles']);
  hash(source.commit, COMMIT);
  requireValue(typeof source.dirty === 'boolean' && typeof source.node === 'string' &&
    /^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9._-]{1,60})?$/.test(source.node), 'source runtime');
  object(source.lockfiles, ['frontendSha256', 'serverSha256']);
  Object.values(source.lockfiles).forEach(value => hash(value));
  object(environment, ['platform', 'architecture', 'availableParallelism', 'totalMemoryBytes', 'postgres', 'tools']);
  for (const key of ['platform', 'architecture']) requireValue(typeof environment[key] === 'string' &&
    /^[a-z0-9_-]{1,32}$/.test(environment[key]), 'host identity');
  for (const key of ['availableParallelism', 'totalMemoryBytes']) {
    count(environment[key]); requireValue(environment[key] > 0, 'host resource observation');
  }
  if (environment.postgres !== null) {
    object(environment.postgres, ['version', 'binarySha256', 'initdbBinarySha256']);
    version(environment.postgres.version);
    hash(environment.postgres.binarySha256); hash(environment.postgres.initdbBinarySha256);
  }
  if (environment.tools !== null) {
    const hashes = ['rendererLockSha256', 'rendererEntrySha256', 'chromiumSha256', 'qpdfSha256', 'pdftotextSha256', 'serifFontSha256'];
    const versions = ['chromiumVersion', 'playwrightVersion', 'qpdfVersion', 'pdftotextVersion'];
    object(environment.tools, ['rendererVersion', ...hashes, ...versions]);
    requireValue(environment.tools.rendererVersion === '11.0.4', 'pinned renderer');
    hashes.forEach(key => hash(environment.tools[key]));
    versions.forEach(key => version(environment.tools[key]));
  }
}

/** Preserve compatible LCC-12a/12b child contracts; this separate acceptance
 * additionally binds fresh arms, baseline counterparts and real causal overlap. */
export function validateReceipt(value) {
  object(value, ['protocol', 'status', 'source', 'environment', 'scope', 'profile',
    'startedAt', 'completedAt', 'trials', 'failure', 'cleanup']);
  requireValue(value.protocol === 'omi-combined-load-evidence/1' &&
    ['completed', 'failed'].includes(value.status), 'receipt identity');
  sourceAndEnvironment(value.source, value.environment);
  fixed(value.scope, SCOPE); fixed(value.profile, PROFILE);
  timestamp(value.startedAt); timestamp(value.completedAt);
  requireValue(Date.parse(value.completedAt) >= Date.parse(value.startedAt), 'timestamp order');
  requireValue(Array.isArray(value.trials) && value.trials.length <= ARMS.length &&
    Reflect.ownKeys(value.trials).length === value.trials.length + 1, 'bounded ordered trial prefix');
  value.trials.forEach((entry, index) => {
    trial(entry, ARMS[index]);
    requireValue(index === value.trials.length - 1 || entry.status === 'completed', 'trial continued after failure');
  });
  failure(value.failure);
  object(value.cleanup, ['serverStopped', 'processorStopped', 'clientStopped', 'pdfDriverStopped',
    'postgresStopped', 'temporaryDirectoryRemoved']);
  Object.values(value.cleanup).forEach(entry => requireValue(typeof entry === 'boolean', 'cleanup observation'));
  if (value.status === 'completed') {
    requireValue(!value.source.dirty && /^v24\./.test(value.source.node) && value.environment.platform === 'linux' &&
      value.environment.postgres !== null && value.environment.tools !== null &&
      value.trials.length === ARMS.length && value.trials.every(entry => entry.status === 'completed') &&
      value.failure === null && Object.values(value.cleanup).every(Boolean), 'incomplete completed receipt');
  } else requireValue(value.failure !== null, 'failed receipt reason');
  return value;
}

export function summarizeReceipt(value) {
  validateReceipt(value);
  const trials = value.trials.map((entry, index) => ({
    trial: index + 1, clientCount: entry.clientCount, mode: entry.mode, status: entry.status,
    priorities: entry.priorities,
    rounds: entry.client?.rounds.map(round => ({
      round: round.round, phase: entry.mode === 'baseline' ? 'baseline' : round.round === 0
        ? 'during-render' : 'recovery-after-verified-pdf',
      scheduledOffsetMs: round.scheduledOffsetMs, actualOffsetMs: round.actualOffsetMs,
      completedActors: round.completedActors, elapsedMs: round.elapsedMs, actorConvergenceMs: round.actorConvergenceMs,
    })) ?? [],
    serverProcess: entry.server?.metrics ?? null,
    aggregateNodeClientProcess: entry.client?.metrics ?? null,
    acceptedFirstRound: entry.server?.accepted ?? null,
    renderElapsedMs: entry.processing?.driver?.request?.elapsedMs ?? null,
    renderExecutionMs: entry.processing?.processor?.execution?.durationMs ?? null,
    renderWindowApiProcessTree: entry.processing?.driver?.samples?.api ?? null,
    renderWindowProcessorTree: entry.processing?.driver?.samples?.processor ?? null,
    coordinationNetwork: entry.server?.network ?? null,
    processorNetwork: entry.processing?.processor?.observation ?? null,
    clientHttp: entry.client?.http ?? null, clientWebsocketPayload: entry.client?.websocket ?? null,
    databaseCounterDeltas: entry.database ? { main: entry.database.main.delta, identity: entry.database.identity.delta } : null,
    warmupCompleted: entry.mode === 'baseline' ? null : entry.warmup?.driver?.status === 'completed',
    overlap: entry.overlap, failure: entry.failure,
  }));
  const comparisons = COHORTS.map(clientCount => {
    const baseline = trials.find(entry => entry.clientCount === clientCount && entry.mode === 'baseline' && entry.status === 'completed');
    return { clientCount, baselineTrial: baseline?.trial ?? null,
      placements: ['shared', 'local'].map(mode => {
        const observed = trials.find(entry => entry.clientCount === clientCount && entry.mode === mode && entry.status === 'completed');
        return { mode, trial: observed?.trial ?? null,
          roundElapsedMs: baseline && observed ? observed.rounds.map((round, index) => ({
            round: round.round, baseline: baseline.rounds[index].elapsedMs, observed: round.elapsedMs,
            delta: round.elapsedMs - baseline.rounds[index].elapsedMs,
            baselineActualOffsetMs: baseline.rounds[index].actualOffsetMs, observedActualOffsetMs: round.actualOffsetMs,
          })) : null };
      }) };
  });
  return {
    protocol: 'omi-combined-load-summary/1', status: value.status, sourceCommit: value.source.commit,
    descriptiveOnly: true, speedupEstablished: false, releaseAcceptance: false,
    observationsPerCompletedCohortAndMode: 1, warmupsExcludedFromComparison: true,
    comparisons, trials,
    unsupported: { gpuMemory: null, databaseCpu: null, browserUiLatency: null, perDeviceClientMemory: null,
      concurrentRenderingCapacity: null, renderedCollaborativeRevision: null, totalSimultaneousServerPeakRss: null },
    failure: value.failure, cleanup: { ...value.cleanup },
  };
}

export function renderSummary(value) {
  const summary = summarizeReceipt(value);
  const shown = entry => entry === null || entry === undefined ? '—' : String(entry);
  const lines = [
    '# LCC-12c combined coordination and rendering evidence', '',
    `Status: **${summary.status}**. Source: \`${summary.sourceCommit}\`.`, '',
    'Each cohort has fresh baseline, shared-render and local-render arms in the fixed rotated order. The API and production collaboration transport share one process. One Node driver holds 20, 50 or 100 protocol actors; these are not physical browser devices.', '',
    'Actors edit the fixed approximately 8 KiB Y.Text document. Each rendering arm additionally renders one independent 74-page PDF specimen after a separate verified warmup. The PDF is not an export of the live collaborative revision.', '',
    '| Trial | Actors | Mode | Status | Round 0 ms | Round 1 ms | Round 2 ms | PDF POST ms | Executor ms | Overlap proved |',
    '| --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...summary.trials.map(entry => `| ${entry.trial} | ${entry.clientCount} | ${entry.mode} | ${entry.status} | ${shown(entry.rounds[0]?.elapsedMs)} | ${shown(entry.rounds[1]?.elapsedMs)} | ${shown(entry.rounds[2]?.elapsedMs)} | ${shown(entry.renderElapsedMs)} | ${shown(entry.renderExecutionMs)} | ${entry.mode === 'baseline' ? 'not applicable' : entry.overlap ? 'yes' : 'no'} |`), '',
    'For rendering arms, actual production-executor entry releases round 0. The server must observe every accepted marker and every actor must converge before that same invocation confirms it is still executing. The PDF must then finish and pass independent verification before recovery rounds resume. Own-process durations and causal event order are retained; independent clock origins are never subtracted.', '',
    '| Actors | Placement | Round 0 delta vs baseline ms | Round 1 delta ms | Round 2 delta ms |',
    '| --- | --- | ---: | ---: | ---: |',
    ...summary.comparisons.flatMap(group => group.placements.map(entry => `| ${group.clientCount} | ${entry.mode} | ${shown(entry.roundElapsedMs?.[0]?.delta)} | ${shown(entry.roundElapsedMs?.[1]?.delta)} | ${shown(entry.roundElapsedMs?.[2]?.delta)} |`)), '',
    'Each completed cohort/arm supplies one observation. Deltas are descriptive paired observations from this invocation, without medians, percentiles, performance thresholds or a speedup/capacity verdict. Recovery rounds target offsets 8 and 16 seconds after release; actual offsets remain in the evidence and can be later when PDF verification delays resume.', '',
    '| Trial | Mode | API read/written bytes | WS read/written bytes | Processor read/written bytes | Renderer sampled RSS bytes | Renderer CPU lower bound ms |',
    '| --- | --- | --- | --- | --- | ---: | ---: |',
    ...summary.trials.map(entry => `| ${entry.trial} | ${entry.mode} | ${shown(entry.coordinationNetwork?.api.bytesRead)}/${shown(entry.coordinationNetwork?.api.bytesWritten)} | ${shown(entry.coordinationNetwork?.websocket.bytesRead)}/${shown(entry.coordinationNetwork?.websocket.bytesWritten)} | ${shown(entry.processorNetwork?.bytesRead)}/${shown(entry.processorNetwork?.bytesWritten)} | ${shown(entry.renderWindowProcessorTree?.sampledPeakSummedRssBytes)} | ${shown(entry.renderWindowProcessorTree?.observedCpuDeltaMsLowerBound)} |`), '',
    'All arms retain real ticket and WebSocket traffic. Only the shared arm may record a publication-processing request at the API. Baseline processor values are absent by design. Socket bytes include their transport framing; body and socket counts overlap and are not additive.', '',
    'Coordination CPU/RSS and the shorter render-window process-tree samples have distinct observation windows. Renderer CPU is a lower bound, RSS is a sampled sum, and partial scan counts remain explicit in the JSON evidence. Separate component peaks are not summed into a simultaneous peak. Warmup activity is excluded from measured database snapshots by closing its temporary API before the fresh measured API starts.', '',
    'This workload does not establish semantic publication fidelity, export consistency of a collaborative revision, browser responsiveness, physical-device memory, GPU usage, WAN performance, concurrent rendering capacity or complete LCC-12/release acceptance.', '',
    'Cleanup: ' + Object.entries(summary.cleanup).map(([key, result]) => `${key}=**${result}**`).join(', ') + '.',
  ];
  if (summary.failure) lines.push('', `Failure: \`${summary.failure.code}\` during \`${summary.failure.phase}\`.`);
  return lines.join('\n') + '\n';
}
