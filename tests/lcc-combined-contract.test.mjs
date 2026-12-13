import assert from 'node:assert/strict';
import test from 'node:test';

import { fixture } from '../scripts/lcc-load/contract.mjs';
import { PAGE_EVIDENCE_SHA256 } from '../scripts/lcc-processing/contract.mjs';
import { ARMS, COHORTS, PDF_FIXTURE, PROFILE, SCOPE, renderSummary, summarizeReceipt,
  validateOverlapProof, validateProcessingResult, validateProcessorResult,
  validateReceipt, validateServerResult } from '../scripts/lcc-combined/contract.mjs';

const HASH = 'a'.repeat(64), VECTOR = 'b'.repeat(64);
const FAILURE = { code: 'LCC_OVERLAP_UNCONFIRMED', phase: 'overlap' };
const COUNTERS = ['xactCommit', 'xactRollback', 'blocksRead', 'blocksHit', 'tuplesReturned',
  'tuplesFetched', 'tuplesInserted', 'tuplesUpdated', 'tuplesDeleted', 'tempFiles', 'tempBytes', 'deadlocks'];

function metrics() {
  return { cpuUserMicros: 200000, cpuSystemMicros: 10000,
    rssStartBytes: 64 * 1024 ** 2, rssEndBytes: 65 * 1024 ** 2, sampledRssPeakBytes: 66 * 1024 ** 2,
    sampleCount: 400, intervalMs: 50, wallMs: 20000 };
}

function client(clientCount, mode) {
  const extra = mode === 'shared' ? 10 : mode === 'local' ? 5 : 0;
  return { status: 'completed', readyActors: clientCount, maxConnected: clientCount,
    connectionAttempts: clientCount, metrics: metrics(),
    http: { requests: clientCount, requestBodyBytes: 2 * clientCount, responseBodyBytes: 250 * clientCount,
      statusCounts: { '201': clientCount }, failedRequests: 0 },
    websocket: { sentPayloadBytes: 1000 * clientCount, receivedPayloadBytes: 10000 * clientCount,
      sentMessages: 10 * clientCount, receivedMessages: 100 * clientCount },
    rounds: [0, 8000, 16000].map((offset, round) => ({ round, scheduledOffsetMs: offset, actualOffsetMs: offset,
      completedActors: clientCount, elapsedMs: clientCount + extra,
      actorConvergenceMs: Array(clientCount).fill(clientCount + extra) })),
    initialSyncMs: Array(clientCount).fill(100),
    final: { textSha256: HASH, stateVectorSha256: VECTOR, editCount: 3 * clientCount }, failure: null };
}

function transport(connections, requestCount, upgradeCount, processingRequests, requestPathCounts, bytesRead, bytesWritten) {
  return { connectionsObserved: connections, connectionsOpened: connections, requestCount, upgradeCount,
    processingRequests, requestPathCounts, bytesRead, bytesWritten };
}

function server(clientCount, mode) {
  const shared = mode === 'shared', requests = clientCount + (shared ? 2 : 0);
  return { metrics: metrics(),
    persistence: { valid: true, textSha256: HASH, stateVectorSha256: VECTOR,
      editCount: 3 * clientCount, snapshotBytes: 20000 },
    network: { scope: 'server-loopback-socket-counters', includesHttpAndWebSocketFraming: true,
      excludesIpTcpHeaders: true, complete: true,
      api: transport(requests, requests, 0, shared ? 1 : 0,
        { 'POST /api/collaboration/documents/:documentId/connection-ticket': clientCount,
          ...(shared ? { 'GET /api/v1/publication/compute-policy': 1, PROCESSING: 1 } : {}) },
        clientCount * 2 + (shared ? PDF_FIXTURE.jobBytes : 0) + requests * 512,
        clientCount * 500 + (shared ? 144473 + 256 : 0) + requests * 512),
      websocket: transport(clientCount, 0, clientCount, 0, { 'UPGRADE /collaboration/ws': clientCount },
        1000 * clientCount, 10000 * clientCount) },
    accepted: { round: 0, expectedActors: clientCount, acceptedActors: clientCount,
      connectionsAtWatch: clientCount, connectionsAtAcceptance: clientCount,
      firstAcceptanceMs: 10, lastAcceptanceMs: 30, complete: true } };
}

function samples(cpu = 1000) {
  return { protocol: 'omi-linux-workstation-samples/1', samplingIntervalMs: 50,
    sampleLimitReached: false, samplingWindowMs: 4050,
    observedMeanCorePermilleLowerBound: Math.floor(cpu * 1000 / 4050.5),
    processSamples: 75, partialOrUnavailableProcessScans: 0,
    observedProcessIdentities: 4, sampledPeakSummedRssBytes: 128 * 1024 ** 2,
    sampledPeakObservedProcesses: 3, observedCpuDeltaMsLowerBound: cpu,
    workspaceScans: 75, partialOrUnavailableWorkspaceScans: 0,
    sampledPeakWorkspaceApparentBytes: 250000, sampledPeakWorkspaceAllocatedBytes: 253952 };
}

function processing(mode, activeConfirmations = 1) {
  const local = mode === 'local', controls = local ? 1 : 0;
  return {
    driver: { protocol: 'omi-processing-driver/1', status: 'completed', mode, fixture: { ...PDF_FIXTURE },
      control: { kind: local ? 'workstation-handshake' : 'server-compute-policy', status: 200,
        requestBodyBytes: 0, responseBodyBytes: 256 },
      request: { status: 200, elapsedMs: 4000, requestBodyBytes: PDF_FIXTURE.jobBytes,
        responseBodyBytes: 144473, responseSha256: HASH, renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' },
      inspection: { pageCount: 74, pageMarkers: 74, noteMarkers: 152,
        pageEvidenceSha256: PAGE_EVIDENCE_SHA256, allMarkersVerified: true },
      samples: { api: samples(20), processor: samples() }, failure: null },
    processor: {
      observation: { requests: 1 + controls, renderRequests: 1, controlRequests: controls, otherRequests: 0,
        requestBodyBytesDeclared: local ? PDF_FIXTURE.jobBytes : PDF_FIXTURE.htmlBytes,
        connections: 1 + controls, bytesRead: (local ? PDF_FIXTURE.jobBytes : PDF_FIXTURE.htmlBytes) + 512,
        bytesWritten: 144473 + controls * 256 + 512, complete: true },
      execution: { started: 1, settled: 1, succeeded: 1, activeConfirmations, durationMs: 1000 },
    },
  };
}

function overlap(clientCount) {
  return { protocol: 'omi-combined-overlap/1', readyActors: clientCount,
    acceptedActors: clientCount, convergedActors: clientCount,
    order: { cohortReady: 1, executionStarted: 2, roundReleased: 3, serverAccepted: 4,
      clientConverged: 5, executionActiveConfirmed: 6, executionSettled: 7, pdfVerified: 8, recoveryReleased: 9 } };
}

function database() {
  return { status: 'observed', statsResetBefore: null, statsResetAfter: null,
    before: Object.fromEntries(COUNTERS.map(key => [key, 10])),
    after: Object.fromEntries(COUNTERS.map(key => [key, 20])),
    delta: Object.fromEntries(COUNTERS.map(key => [key, 10])) };
}

function row({ clientCount, mode }) {
  const baseline = mode === 'baseline';
  return { clientCount, mode, status: 'completed', fixture: fixture(clientCount),
    priorities: { api: 0, processor: baseline ? null : 10 },
    warmup: baseline ? null : processing(mode, 0), client: client(clientCount, mode),
    server: server(clientCount, mode), database: { main: database(), identity: database() },
    processing: baseline ? null : processing(mode), overlap: baseline ? null : overlap(clientCount), failure: null };
}

function receipt() {
  return { protocol: 'omi-combined-load-evidence/1', status: 'completed',
    source: { commit: 'c'.repeat(40), dirty: false, node: 'v24.24.0',
      lockfiles: { frontendSha256: HASH, serverSha256: HASH } },
    environment: { platform: 'linux', architecture: 'x64', availableParallelism: 4, totalMemoryBytes: 8 * 1024 ** 3,
      postgres: { version: '16.11', binarySha256: HASH, initdbBinarySha256: HASH },
      tools: { rendererVersion: '11.0.4', rendererLockSha256: HASH, rendererEntrySha256: HASH,
        chromiumVersion: '151.0.7922.34', chromiumSha256: HASH, playwrightVersion: '1.61.0',
        qpdfVersion: 'qpdf version 12.3.2', qpdfSha256: HASH,
        pdftotextVersion: 'pdftotext version 24.02.0', pdftotextSha256: HASH, serifFontSha256: HASH } },
    scope: structuredClone(SCOPE), profile: structuredClone(PROFILE),
    startedAt: '2026-12-13T10:00:00.000Z', completedAt: '2026-12-13T10:05:00.000Z',
    trials: ARMS.map(row), failure: null,
    cleanup: { serverStopped: true, processorStopped: true, clientStopped: true,
      pdfDriverStopped: true, postgresStopped: true, temporaryDirectoryRemoved: true } };
}

test('joint profile freezes nine rotated fresh arms and preserves both existing timeout contracts', () => {
  assert.deepEqual(COHORTS, [20, 50, 100]);
  assert.deepEqual(ARMS.map(entry => entry.clientCount + ':' + entry.mode), [
    '20:baseline', '20:shared', '20:local', '50:local', '50:baseline', '50:shared',
    '100:shared', '100:local', '100:baseline',
  ]);
  assert.ok(Object.isFrozen(PROFILE) && Object.isFrozen(ARMS) && ARMS.every(Object.isFrozen));
  assert.equal(PROFILE.coordinationTimeoutMs, 120000);
  assert.equal(PROFILE.pdfDriverTimeoutMs, 240000);
  assert.deepEqual(PROFILE.coordination.roundOffsetsMs, [0, 8000, 16000]);
  assert.equal(SCOPE.pdfIsIndependentFixture, true);
});

test('valid complete receipt binds real coordination and rendering child contracts without copying inputs', () => {
  const value = receipt();
  assert.equal(validateReceipt(value), value);
  assert.equal(validateServerResult(value.trials[1].server, 20), value.trials[1].server);
  assert.equal(validateProcessingResult(value.trials[1].processing, 'shared'), value.trials[1].processing);
  assert.equal(validateProcessorResult(value.trials[1].processing.processor), value.trials[1].processing.processor);
});

test('historical policy receipts remain readable but a second discovery request fails the trial', () => {
  const value = receipt();
  const api = value.trials[1].server.network.api;
  delete api.requestPathCounts['GET /api/v1/publication/compute-policy'];
  api.requestPathCounts['GET /api/publication/compute-policy'] = 1;
  assert.equal(validateReceipt(value), value);
  api.requestPathCounts['GET /api/v1/publication/compute-policy'] = 1;
  api.requestCount++;
  assert.throws(() => validateReceipt(value), TypeError);
});

test('causal overlap requires both observed acceptance and convergence before active confirmation', () => {
  const proof = overlap(20);
  assert.equal(validateOverlapProof(proof, 20), proof);
  [proof.order.serverAccepted, proof.order.clientConverged] = [proof.order.clientConverged, proof.order.serverAccepted];
  assert.equal(validateOverlapProof(proof, 20), proof);
  for (const change of [
    value => { value.order.executionStarted = 1; },
    value => { value.order.executionActiveConfirmed = 4; },
    value => { value.order.executionSettled = 5; },
    value => { value.order.pdfVerified = 9; value.order.recoveryReleased = 8; },
    value => { value.acceptedActors = 19; },
    value => { value.order.executionActiveConfirmed = null; },
    value => { value.order.rendererStartTimestamp = 42; },
    value => { value.invocation = 'private-observation-id'; },
  ]) {
    const invalid = overlap(20); change(invalid);
    assert.throws(() => validateOverlapProof(invalid, 20), TypeError);
  }
});

test('executor counters retain incomplete work without treating dispatch as successful execution', () => {
  const value = processing('shared').processor;
  value.execution = { started: 1, settled: 0, succeeded: 0, activeConfirmations: 0, durationMs: null };
  assert.equal(validateProcessorResult(value), value);
  for (const change of [
    entry => { entry.execution.succeeded = 1; },
    entry => { entry.execution.started = 2; },
    entry => { entry.execution.durationMs = 1; },
    entry => { entry.execution.activeConfirmations = 2; },
    entry => { entry.execution.started = 0; entry.execution.activeConfirmations = 1; },
    entry => { entry.execution.invocationId = 'private'; },
  ]) {
    const invalid = structuredClone(value); change(invalid);
    assert.throws(() => validateProcessorResult(invalid), TypeError);
  }
});

test('server proof rejects missing actors, connection loss, clock-order errors and leaked document state', () => {
  for (const change of [
    value => { value.accepted.acceptedActors = 19; },
    value => { value.accepted.connectionsAtWatch = 19; },
    value => { value.accepted.connectionsAtAcceptance = 19; },
    value => { value.accepted.firstAcceptanceMs = 31; },
    value => { value.accepted.complete = false; },
    value => { value.accepted.text = 'synthetic document content'; },
  ]) {
    const invalid = server(20, 'shared'); change(invalid);
    assert.throws(() => validateServerResult(invalid, 20), TypeError);
  }
  const partial = server(20, 'shared'); partial.accepted = null;
  assert.equal(validateServerResult(partial, 20), partial);
});

test('completed shared and local arms require correct traffic placement and both independent proofs', () => {
  for (const change of [
    value => { value.trials[1].processing.processor.execution.activeConfirmations = 0; },
    value => { value.trials[1].warmup.processor.execution.activeConfirmations = 1; },
    value => { value.trials[1].processing.processor.execution.succeeded = 0; },
    value => { value.trials[1].processing.processor.execution.durationMs = 5000; },
    value => { value.trials[1].server.accepted = null; },
    value => { value.trials[1].overlap = null; },
    value => { value.trials[1].server.persistence.textSha256 = 'f'.repeat(64); },
    value => { value.trials[1].processing.driver.inspection.noteMarkers = 151; },
    value => { value.trials[1].processing.processor.observation.requestBodyBytesDeclared = PDF_FIXTURE.jobBytes; },
    value => { value.trials[1].server.network.api.bytesWritten = 100; },
    value => { value.trials[1].server.network.complete = false; },
    value => { value.trials[2].server = server(20, 'shared'); },
    value => { value.trials[2].processing.driver.mode = 'shared'; },
    value => { value.trials[2].warmup = null; },
    value => { value.trials[2].priorities.processor = 0; },
  ]) {
    const invalid = receipt(); change(invalid);
    assert.throws(() => validateReceipt(invalid), TypeError);
  }
});

test('baseline has actual coordination traffic and absence of processing rather than synthesized zeros', () => {
  const value = receipt();
  assert.ok(value.trials[0].server.network.api.bytesRead > 0);
  assert.equal(validateReceipt(value), value);
  for (const change of [
    entry => { entry.processing = processing('shared'); },
    entry => { entry.warmup = processing('shared', 0); },
    entry => { entry.overlap = overlap(20); },
    entry => { entry.priorities.processor = 10; },
    entry => { entry.server.network.api.bytesRead = 0; },
    entry => { entry.server = server(20, 'shared'); },
  ]) {
    const invalid = receipt(); change(invalid.trials[0]);
    assert.throws(() => validateReceipt(invalid), TypeError);
  }
});

test('failed receipts preserve validated partial render holders and stop at the failed arm', () => {
  const value = receipt();
  value.status = 'failed'; value.failure = { ...FAILURE }; value.trials = value.trials.slice(0, 2);
  Object.assign(value.trials[1], { status: 'failed', priorities: null,
    warmup: { driver: processing('shared', 0).driver, processor: null },
    client: null, server: null, database: null, processing: { driver: null, processor: null },
    overlap: null, failure: { ...FAILURE } });
  value.cleanup.processorStopped = false;
  assert.equal(validateReceipt(value), value);
  value.trials.push(row(ARMS[2]));
  assert.throws(() => validateReceipt(value), TypeError);
  value.trials = []; value.source.dirty = true;
  value.environment.postgres = null; value.environment.tools = null;
  assert.equal(validateReceipt(value), value);
});

test('full receipt requires all fresh arms, clean source, matching DB snapshots and confirmed cleanup', () => {
  for (const change of [
    value => { value.trials.pop(); },
    value => { [value.trials[1], value.trials[2]] = [value.trials[2], value.trials[1]]; },
    value => { value.trials[0].fixture = fixture(50); },
    value => { value.source.dirty = true; },
    value => { value.environment.postgres = null; },
    value => { value.environment.tools = null; },
    value => { value.environment.priorities = {}; },
    value => { value.scope.pdfIsIndependentFixture = false; },
    value => { value.cleanup.pdfDriverStopped = false; },
    value => { value.trials[0].database.main.delta.xactCommit = 9; },
    value => { value.trials[0].database.main.statsResetAfter = '2026-12-13T10:03:00.000Z'; },
    value => { value.trials[0].database.main.queryCount = 100; },
    value => { value.trials[1].processing.driver.request.headers = { token: 'private' }; },
    value => { value.trials.private = 'leaked'; },
  ]) {
    const invalid = receipt(); change(invalid);
    assert.throws(() => validateReceipt(invalid), TypeError);
  }
});

test('one observation per cohort and arm is compared directly, with separate sampling windows and no peak summation', () => {
  const value = receipt();
  const summary = summarizeReceipt(value);
  assert.equal(summary.observationsPerCompletedCohortAndMode, 1);
  assert.equal(summary.comparisons.length, 3);
  assert.equal(summary.comparisons[0].placements[0].roundElapsedMs[0].delta, 10);
  assert.equal(summary.comparisons[0].placements[1].roundElapsedMs[0].delta, 5);
  assert.equal(summary.trials[0].renderWindowProcessorTree, null);
  assert.equal(summary.trials[1].serverProcess, value.trials[1].server.metrics);
  assert.equal(summary.trials[1].renderWindowProcessorTree, value.trials[1].processing.driver.samples.processor);
  assert.equal(summary.unsupported.totalSimultaneousServerPeakRss, null);
  assert.equal(summary.unsupported.renderedCollaborativeRevision, null);
  assert.equal(summary.speedupEstablished, false);
  assert.equal(summary.releaseAcceptance, false);
  assert.equal(Object.hasOwn(summary, 'medians'), false);
  const markdown = renderSummary(value);
  assert.match(markdown, /one independent 74-page PDF specimen/);
  assert.match(markdown, /before that same invocation confirms it is still executing/);
  assert.match(markdown, /Round 0 delta vs baseline ms/);
  assert.match(markdown, /Warmup activity is excluded from measured database snapshots/);
  assert.doesNotMatch(markdown, /% faster|speedup of/);
});

test('recovery offsets retain real delay and partial samples remain visible', () => {
  const value = receipt(), row = value.trials[1];
  row.client.rounds[1].actualOffsetMs = 17000;
  row.client.rounds[2].actualOffsetMs = 17500;
  row.processing.driver.samples.processor.partialOrUnavailableProcessScans = 1;
  assert.equal(validateReceipt(value), value);
  const summary = summarizeReceipt(value);
  assert.equal(summary.trials[1].rounds[1].actualOffsetMs, 17000);
  assert.equal(summary.trials[1].rounds[1].phase, 'recovery-after-verified-pdf');
  assert.equal(summary.trials[1].renderWindowProcessorTree.partialOrUnavailableProcessScans, 1);
});
