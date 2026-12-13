import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { FIXTURE, PAGE_EVIDENCE_SHA256, PROFILE, renderSummary, summarizeReceipt,
  validateDriverResult, validateObservation, validateReceipt } from '../scripts/lcc-processing/contract.mjs';

const digest = 'a'.repeat(64);
const problem = { code: 'LCC_RENDER_FAILED', phase: 'render' };

function samples(cpu = 1000, elapsedMs = 4000) {
  const window = elapsedMs + 50;
  return {
    protocol: 'omi-linux-workstation-samples/1', samplingIntervalMs: 50,
    sampleLimitReached: false, samplingWindowMs: window,
    observedMeanCorePermilleLowerBound: Math.floor(cpu * 1000 / (window + 0.5)),
    processSamples: 75, partialOrUnavailableProcessScans: 0,
    observedProcessIdentities: 4, sampledPeakSummedRssBytes: 128 * 1024 * 1024,
    sampledPeakObservedProcesses: 3, observedCpuDeltaMsLowerBound: cpu,
    workspaceScans: 75, partialOrUnavailableWorkspaceScans: 0,
    sampledPeakWorkspaceApparentBytes: 250000, sampledPeakWorkspaceAllocatedBytes: 253952,
  };
}

function driver(mode = 'shared', elapsedMs = 4000) {
  return {
    protocol: 'omi-processing-driver/1', status: 'completed', mode, fixture: { ...FIXTURE },
    control: { kind: mode === 'shared' ? 'server-compute-policy' : 'workstation-handshake',
      status: 200, requestBodyBytes: 0, responseBodyBytes: 256 },
    request: { status: 200, elapsedMs, requestBodyBytes: FIXTURE.jobBytes,
      responseBodyBytes: 144473, responseSha256: digest, renderer: 'vivliostyle-cli', rendererVersion: '11.0.4' },
    inspection: { pageCount: 74, pageMarkers: 74, noteMarkers: 152,
      pageEvidenceSha256: PAGE_EVIDENCE_SHA256, allMarkersVerified: true },
    samples: { api: samples(20, elapsedMs), processor: samples(1000, elapsedMs) }, failure: null,
  };
}

function observation(renders = 0, controls = 0, bodyBytes = 0, responseBytes = 0) {
  const requests = renders + controls;
  return { requests, renderRequests: renders, controlRequests: controls, otherRequests: 0,
    requestBodyBytesDeclared: bodyBytes, connections: requests,
    bytesRead: requests ? bodyBytes + 512 : 0,
    bytesWritten: requests ? responseBytes + 512 : 0, complete: true };
}

function row(mode, elapsedMs = 4000) {
  const result = driver(mode, elapsedMs);
  const output = result.request.responseBodyBytes, control = result.control.responseBodyBytes;
  return { mode, status: 'completed', driver: result,
    api: mode === 'shared' ? observation(1, 1, FIXTURE.jobBytes, output + control) : observation(),
    processor: mode === 'shared' ? observation(1, 0, FIXTURE.htmlBytes, output)
      : observation(1, 1, FIXTURE.jobBytes, output + control), failure: null };
}

function receipt() {
  return {
    protocol: 'omi-processing-placement-evidence/1', status: 'completed',
    source: { commit: 'b'.repeat(40), dirty: false, node: 'v24.24.0',
      lockfiles: { frontendSha256: digest, serverSha256: digest } },
    environment: { platform: 'linux', architecture: 'x64', availableParallelism: 4, totalMemoryBytes: 8 * 1024 ** 3,
      postgres: { version: 'postgres (PostgreSQL) 16.11', binarySha256: digest, initdbBinarySha256: digest },
      tools: { rendererVersion: '11.0.4', rendererLockSha256: digest, rendererEntrySha256: digest,
        chromiumVersion: '151.0.7922.34', chromiumSha256: digest, playwrightVersion: '1.61.0',
        qpdfVersion: '12.3.2', qpdfSha256: digest, pdftotextVersion: '24.02.0', pdftotextSha256: digest,
        serifFontSha256: digest },
      priorities: { 'api-shared': 0, 'api-local': 0, 'worker-shared': 10, 'worker-local': 10 } },
    scope: { topology: 'single-host-loopback-separate-processes', workload: '74-page-render-only',
      realAuthentication: true, realPostgresql: true, browserUiMeasured: false,
      physicalDeviceMeasured: false, concurrentCapacityMeasured: false, releaseAcceptance: false, egressSandbox: false },
    profile: structuredClone(PROFILE), startedAt: '2026-12-13T00:00:00.000Z', completedAt: '2026-12-13T00:01:00.000Z',
    warmups: PROFILE.warmupOrder.map(mode => row(mode)),
    trials: PROFILE.measuredOrder.map((mode, index) => row(mode, [5000, 4500, 4300, 4700][index])),
    failure: null, cleanup: { servicesStopped: true, postgresStopped: true, driverStopped: true, temporaryDirectoryRemoved: true },
  };
}

test('fixed profile and fixture bind the original render bytes and canonical physical marker order', () => {
  assert.ok(Object.isFrozen(PROFILE) && Object.isFrozen(PROFILE.warmupOrder) &&
    Object.isFrozen(PROFILE.measuredOrder) && Object.isFrozen(FIXTURE));
  assert.deepEqual(PROFILE.measuredOrder, ['shared', 'local', 'local', 'shared']);
  assert.equal(PROFILE.trialTimeoutMs, 240000);
  assert.equal(FIXTURE.htmlBytes, 80047);
  assert.equal(FIXTURE.jobBytes, 80227);
  const layout = Array.from({ length: 74 }, (_, index) => {
    const first = 2 * index + Math.min(index, 4) + 1;
    return { page: 'OMIPAGE' + String(index + 1).padStart(3, '0'),
      notes: Array.from({ length: index < 4 ? 3 : 2 }, (_, note) => 'OMINOTE' + String(first + note).padStart(3, '0')) };
  });
  assert.equal(createHash('sha256').update(JSON.stringify(layout)).digest('hex'), PAGE_EVIDENCE_SHA256);
  assert.equal(layout.flatMap(page => page.notes).length, 152);
});

test('completed driver results validate both real transport identities without copying data', () => {
  for (const mode of ['shared', 'local']) {
    const value = driver(mode);
    assert.equal(validateDriverResult(value), value);
  }
});

test('driver rejects wrong source, marker order, missing proof and undeclared private fields', () => {
  const changes = [
    value => { value.fixture.htmlSha256 = 'f'.repeat(64); },
    value => { value.fixture.articleCount = 7; },
    value => { value.inspection.pageEvidenceSha256 = 'f'.repeat(64); },
    value => { value.inspection.noteMarkers = 151; },
    value => { value.inspection = null; },
    value => { value.control.kind = 'workstation-handshake'; },
    value => { value.request.status = 201; },
    value => { value.request.requestBodyBytes--; },
    value => { value.request.responseBodyBytes = 8 * 1024 * 1024 + 1; },
    value => { value.control.responseBodyBytes = 16 * 1024 + 1; },
    value => { value.token = 'private-session'; },
    value => { value.request.headers = { authorization: 'private' }; },
    value => { value.samples.processor.pid = 123; },
  ];
  for (const change of changes) {
    const value = driver(); change(value);
    assert.throws(() => validateDriverResult(value), TypeError);
  }
});

test('sampler lower bounds reconcile while partial scans remain explicit', () => {
  const value = driver();
  value.samples.processor.partialOrUnavailableProcessScans = 2;
  value.samples.processor.partialOrUnavailableWorkspaceScans = 1;
  assert.equal(validateDriverResult(value), value);
  for (const change of [
    sample => { sample.observedCpuDeltaMsLowerBound = null; },
    sample => { sample.observedMeanCorePermilleLowerBound = 999999; },
    sample => { sample.sampleLimitReached = true; },
    sample => { sample.sampledPeakSummedRssBytes = null; },
    sample => { sample.processSamples = 1; },
    sample => { sample.samplingWindowMs = 100; },
    sample => { sample.samplingIntervalMs = 500; },
    sample => { sample.partialOrUnavailableProcessScans = 6001; },
  ]) {
    const copy = driver(); change(copy.samples.api);
    assert.throws(() => validateDriverResult(copy), TypeError);
  }
});

test('failed driver retains only validated partial observations and a fixed failure', () => {
  const value = driver();
  value.status = 'failed'; value.request = null; value.inspection = null; value.failure = { ...problem };
  assert.equal(validateDriverResult(value), value);
  value.samples = null; value.control = null;
  assert.equal(validateDriverResult(value), value);
  value.failure.message = 'raw transport error';
  assert.throws(() => validateDriverResult(value), TypeError);
});

test('failed sampling distinguishes unavailable counters from observed zero CPU', () => {
  const value = driver();
  value.status = 'failed'; value.control = null; value.request = null; value.inspection = null;
  value.failure = { ...problem };
  for (const sample of Object.values(value.samples)) {
    Object.assign(sample, { samplingWindowMs: 0, processSamples: 0, workspaceScans: 0,
      observedProcessIdentities: 0, observedMeanCorePermilleLowerBound: null,
      sampledPeakSummedRssBytes: null, sampledPeakObservedProcesses: null,
      observedCpuDeltaMsLowerBound: null, sampledPeakWorkspaceApparentBytes: null,
      sampledPeakWorkspaceAllocatedBytes: null });
  }
  assert.equal(validateDriverResult(value), value);
  value.samples.api.observedCpuDeltaMsLowerBound = 0;
  assert.throws(() => validateDriverResult(value), TypeError);
  value.samples.api = { ...samples(0), samplingWindowMs: 0, processSamples: 2, workspaceScans: 2,
    observedMeanCorePermilleLowerBound: 0 };
  // The sampler calculates its mean from nanoseconds while its exported
  // window truncates to milliseconds; a failed sub-millisecond run is valid.
  assert.equal(validateDriverResult(value), value);
});

test('passive observation rejects malformed counters and unknown request details', () => {
  const value = observation(1, 1, FIXTURE.jobBytes, 150000);
  assert.equal(validateObservation(value), value);
  assert.equal(validateObservation(observation()).requests, 0);
  for (const change of [
    item => { item.requests++; },
    item => { item.bytesRead = -1; },
    item => { item.connections = 0; },
    item => { item.bytesWritten = Number.MAX_SAFE_INTEGER + 1; },
    item => { item.complete = 'true'; },
    item => { item.url = 'http://127.0.0.1/private'; },
  ]) {
    const copy = structuredClone(value); change(copy);
    assert.throws(() => validateObservation(copy), TypeError);
  }
});

test('completed receipt requires all six correct rows and observed execution placement', () => {
  const value = receipt();
  assert.equal(validateReceipt(value), value);
  // Host-selected API priorities may differ; processor priorities are fixed.
  value.environment.priorities['api-shared'] = 5;
  assert.equal(validateReceipt(value), value);
  for (const change of [
    item => { item.trials.pop(); },
    item => { item.warmups.pop(); },
    item => { item.trials.reverse(); item.trials[0].mode = 'local'; },
    item => { item.trials[0].driver.mode = 'local'; },
    item => { item.trials[1].api = observation(1, 0, FIXTURE.jobBytes, 144473); },
    item => { item.trials[0].processor.requestBodyBytesDeclared = FIXTURE.jobBytes; },
    item => { item.trials[0].api.bytesWritten = 144473; },
    item => { item.trials[0].api.complete = false; },
    item => { item.trials[0].processor = null; },
    item => { item.source.dirty = true; },
    item => { item.source.node = 'v25.0.0'; },
    item => { item.environment.postgres = null; },
    item => { item.environment.tools = null; },
    item => { item.environment.tools.rendererVersion = '11.0.5'; },
    item => { item.environment.priorities['worker-local'] = 0; },
    item => { item.scope.realAuthentication = false; },
    item => { item.cleanup.temporaryDirectoryRemoved = false; },
  ]) {
    const copy = receipt(); change(copy);
    assert.throws(() => validateReceipt(copy), TypeError);
  }
});

test('failed receipts preserve an ordered prefix and never continue beyond a failed row', () => {
  const value = receipt();
  value.status = 'failed'; value.failure = { ...problem }; value.trials = [];
  value.warmups[1] = { mode: 'local', status: 'failed', driver: null, api: null, processor: null, failure: { ...problem } };
  value.cleanup.servicesStopped = false;
  assert.equal(validateReceipt(value), value);
  value.warmups = []; value.source.dirty = true;
  value.environment.postgres = null; value.environment.tools = null; value.environment.priorities = null;
  assert.equal(validateReceipt(value), value);
  value.trials.push(row('shared'));
  assert.throws(() => validateReceipt(value), TypeError);
  const continued = receipt();
  continued.status = 'failed'; continued.failure = { ...problem };
  continued.trials[0].status = 'failed'; continued.trials[0].failure = { ...problem };
  assert.throws(() => validateReceipt(continued), TypeError);
});

test('receipt rejects arbitrary paths, credentials, raw errors and additional array properties', () => {
  for (const change of [
    value => { value.environment.tools.chromiumPath = '/private/browser'; },
    value => { value.environment.tools.qpdfVersion = 'https://private.example/token'; },
    value => { value.source.credentials = 'secret'; },
    value => { value.trials[0].driver.inspection.bodyText = 'manuscript'; },
    value => { value.trials.private = 'secret'; },
    value => { value.profile.measuredOrder.private = 'secret'; },
  ]) {
    const value = receipt(); change(value);
    assert.throws(() => validateReceipt(value), TypeError);
  }
});

test('summary excludes warmups, retains separate raw process peaks and makes no speedup verdict', () => {
  const value = receipt();
  value.warmups[0].driver.request.elapsedMs = 1;
  const summary = summarizeReceipt(value);
  assert.deepEqual(summary.modes.shared, { completedObservations: 2, elapsedMs: [5000, 4700], medianElapsedMs: 4850 });
  assert.deepEqual(summary.modes.local, { completedObservations: 2, elapsedMs: [4500, 4300], medianElapsedMs: 4400 });
  assert.equal(summary.trials[0].apiProcessTree, value.trials[0].driver.samples.api);
  assert.equal(summary.trials[0].processorProcessTree, value.trials[0].driver.samples.processor);
  assert.equal(summary.unsupported.totalSimultaneousServerPeakRss, null);
  assert.equal(summary.descriptiveOnly, true);
  assert.equal(summary.speedupEstablished, false);
  assert.equal(summary.releaseAcceptance, false);
  const markdown = renderSummary(value);
  assert.match(markdown, /shared \*\*2\*\*, local \*\*2\*\*/);
  assert.match(markdown, /Partial process\/workspace scans/);
  assert.match(markdown, /API read bytes/);
  assert.match(markdown, /CPU is an observed process-tree lower bound/);
  assert.doesNotMatch(markdown, /p95|speedup of|% faster/);
});
