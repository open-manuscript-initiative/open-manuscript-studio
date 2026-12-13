/** Fixed, single-actor placement experiment. Completion proves execution and
 * artifact checks, never a speed threshold, device result or capacity claim. */
export const PROFILE = Object.freeze({
  id: 'omi-processing-placement-profile/1',
  fixtureId: 'synthetic-fixed-layout-v1',
  actors: 1,
  warmupOrder: Object.freeze(['shared', 'local']),
  measuredOrder: Object.freeze(['shared', 'local', 'local', 'shared']),
  cpuBusyPercent: 100,
  memoryReserveMiB: 256,
  processorPriority: 10,
  sampleIntervalMs: 50,
  trialTimeoutMs: 240000,
});

export const FIXTURE = Object.freeze({
  id: PROFILE.fixtureId,
  htmlSha256: '4fcc2b748ad6c59621d56b374fade94d5533d5d187b419052a644a4bd362385e',
  jobSha256: 'c7aa7379fed320148dc0ec6cbbbfc1d609a0e4d4189047ee97396387ce64a546',
  htmlBytes: 80047,
  jobBytes: 80227,
  physicalPages: 74,
  articleCount: 8,
  syntheticNoteMarkers: 152,
});

// UTF-8 compact JSON of ordered {page: OMIPAGEddd, notes: [OMINOTEddd, ...]}
// records. This binds checked physical-page markers, not manuscript body text.
export const PAGE_EVIDENCE_SHA256 = '46929c7a6346bef066b9ce1a5e0e08842d6b9d1ec71b163169d859732526c1ff';

const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_CONTROL_BYTES = 16 * 1024;
const MAX_SAMPLES = 6000;
const ROLES = ['api-shared', 'api-local', 'worker-shared', 'worker-local'];
const SCOPE = Object.freeze({
  topology: 'single-host-loopback-separate-processes', workload: '74-page-render-only',
  realAuthentication: true, realPostgresql: true, browserUiMeasured: false,
  physicalDeviceMeasured: false, concurrentCapacityMeasured: false,
  releaseAcceptance: false, egressSandbox: false,
});

function requireValue(ok, description) {
  if (!ok) throw new TypeError('Invalid processing placement evidence: ' + description + '.');
}

function object(value, keys) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), 'object shape');
  const actual = Reflect.ownKeys(value);
  requireValue(actual.length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'unexpected or missing fields');
}

function count(value, maximum = Number.MAX_SAFE_INTEGER) {
  requireValue(Number.isSafeInteger(value) && value >= 0 && value <= maximum, 'bounded integer counter');
}

function hash(value, pattern = HASH) {
  requireValue(typeof value === 'string' && pattern.test(value), 'digest identity');
}

function fixed(value, expected) {
  if (Array.isArray(expected)) {
    requireValue(Array.isArray(value) && value.length === expected.length &&
      Reflect.ownKeys(value).length === expected.length + 1, 'fixed array shape');
    expected.forEach((item, index) => fixed(value[index], item));
  } else if (expected !== null && typeof expected === 'object') {
    object(value, Object.keys(expected));
    for (const [key, item] of Object.entries(expected)) fixed(value[key], item);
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

function sample(value, completed) {
  object(value, ['protocol', 'samplingIntervalMs', 'sampleLimitReached', 'samplingWindowMs',
    'observedMeanCorePermilleLowerBound', 'processSamples', 'partialOrUnavailableProcessScans',
    'observedProcessIdentities', 'sampledPeakSummedRssBytes', 'sampledPeakObservedProcesses',
    'observedCpuDeltaMsLowerBound', 'workspaceScans', 'partialOrUnavailableWorkspaceScans',
    'sampledPeakWorkspaceApparentBytes', 'sampledPeakWorkspaceAllocatedBytes']);
  requireValue(value.protocol === 'omi-linux-workstation-samples/1' &&
    value.samplingIntervalMs === PROFILE.sampleIntervalMs && typeof value.sampleLimitReached === 'boolean', 'sampler identity');
  count(value.samplingWindowMs, PROFILE.trialTimeoutMs + 5000);
  for (const key of ['processSamples', 'partialOrUnavailableProcessScans', 'workspaceScans', 'partialOrUnavailableWorkspaceScans']) {
    count(value[key], MAX_SAMPLES);
  }
  count(value.observedProcessIdentities, 32768);
  for (const key of ['observedMeanCorePermilleLowerBound', 'sampledPeakSummedRssBytes',
    'sampledPeakObservedProcesses', 'observedCpuDeltaMsLowerBound',
    'sampledPeakWorkspaceApparentBytes', 'sampledPeakWorkspaceAllocatedBytes']) {
    if (value[key] !== null) count(value[key]);
  }
  if (value.processSamples) {
    requireValue(value.sampledPeakSummedRssBytes !== null && value.sampledPeakObservedProcesses !== null &&
      value.sampledPeakObservedProcesses >= 1 && value.sampledPeakObservedProcesses <= value.observedProcessIdentities,
    'observed process coverage');
  } else {
    requireValue(value.sampledPeakSummedRssBytes === null && value.sampledPeakObservedProcesses === null &&
      value.observedProcessIdentities === 0, 'unavailable process metrics');
  }
  requireValue((value.observedCpuDeltaMsLowerBound !== null) === (value.processSamples >= 2), 'CPU observation coverage');
  requireValue(value.observedCpuDeltaMsLowerBound === null
    ? value.observedMeanCorePermilleLowerBound === null
    : value.samplingWindowMs === 0 || value.observedMeanCorePermilleLowerBound !== null, 'CPU mean coverage');
  if (value.observedMeanCorePermilleLowerBound !== null && value.samplingWindowMs > 0) {
    // The exported window is truncated to milliseconds; the original sampler
    // computes the mean from nanoseconds. Permit that bounded rounding range.
    const scaled = value.observedCpuDeltaMsLowerBound * 1000;
    requireValue(Number.isSafeInteger(scaled) &&
      value.observedMeanCorePermilleLowerBound >= Math.floor(scaled / (value.samplingWindowMs + 1)) &&
      value.observedMeanCorePermilleLowerBound <= Math.floor(scaled / value.samplingWindowMs), 'CPU mean accounting');
  }
  requireValue((value.sampledPeakWorkspaceApparentBytes !== null) === (value.workspaceScans > 0) &&
    (value.sampledPeakWorkspaceAllocatedBytes !== null) === (value.workspaceScans > 0), 'workspace observation coverage');
  if (completed) {
    requireValue(value.processSamples >= 2 && value.workspaceScans >= 2 && value.samplingWindowMs > 0 &&
      value.sampledPeakSummedRssBytes > 0 && !value.sampleLimitReached, 'completed sampling coverage');
  }
}

/** Validate before retaining a driver's JSON output. Unknown fields never
 * cross into published evidence, even when the driver reports failure. */
export function validateDriverResult(value) {
  object(value, ['protocol', 'status', 'mode', 'fixture', 'control', 'request', 'inspection', 'samples', 'failure']);
  requireValue(value.protocol === 'omi-processing-driver/1' && ['completed', 'failed'].includes(value.status) &&
    ['shared', 'local'].includes(value.mode), 'driver identity');
  const completed = value.status === 'completed';
  fixed(value.fixture, FIXTURE);
  if (value.control !== null) {
    object(value.control, ['kind', 'status', 'requestBodyBytes', 'responseBodyBytes']);
    requireValue(value.control.kind === (value.mode === 'shared' ? 'server-compute-policy' : 'workstation-handshake') &&
      value.control.status === 200 && value.control.requestBodyBytes === 0, 'content-free control request');
    count(value.control.responseBodyBytes, MAX_CONTROL_BYTES);
    requireValue(value.control.responseBodyBytes > 0, 'observed control response');
  }
  if (value.request !== null) {
    object(value.request, ['status', 'elapsedMs', 'requestBodyBytes', 'responseBodyBytes', 'responseSha256', 'renderer', 'rendererVersion']);
    requireValue(value.control !== null && value.request.status === 200 && value.request.requestBodyBytes === FIXTURE.jobBytes &&
      value.request.renderer === 'vivliostyle-cli' && value.request.rendererVersion === '11.0.4', 'render request identity');
    count(value.request.elapsedMs, PROFILE.trialTimeoutMs);
    count(value.request.responseBodyBytes, MAX_PDF_BYTES);
    requireValue(value.request.responseBodyBytes >= 5, 'bounded PDF response');
    hash(value.request.responseSha256);
  }
  if (value.inspection !== null) {
    requireValue(value.request !== null, 'inspection without rendered artifact');
    fixed(value.inspection, { pageCount: FIXTURE.physicalPages, pageMarkers: FIXTURE.physicalPages,
      noteMarkers: FIXTURE.syntheticNoteMarkers, pageEvidenceSha256: PAGE_EVIDENCE_SHA256, allMarkersVerified: true });
  }
  if (value.samples !== null) {
    object(value.samples, ['api', 'processor']);
    for (const samples of Object.values(value.samples)) {
      sample(samples, completed);
      if (value.request !== null) requireValue(samples.samplingWindowMs + 1 >= value.request.elapsedMs, 'render sampling window');
    }
  }
  failure(value.failure);
  if (completed) {
    requireValue(value.control !== null && value.request !== null && value.inspection !== null &&
      value.samples !== null && value.failure === null, 'missing completed driver evidence');
  } else requireValue(value.failure !== null, 'failed driver reason');
  return value;
}

/** Content-Length is declared request body size. Socket counters are actual
 * bytes including HTTP framing; neither includes IP/TCP headers. */
export function validateObservation(value) {
  object(value, ['requests', 'renderRequests', 'controlRequests', 'otherRequests',
    'requestBodyBytesDeclared', 'connections', 'bytesRead', 'bytesWritten', 'complete']);
  for (const key of Object.keys(value)) if (key !== 'complete') count(value[key]);
  requireValue(typeof value.complete === 'boolean' &&
    value.requests === value.renderRequests + value.controlRequests + value.otherRequests &&
    Number.isSafeInteger(value.renderRequests + value.controlRequests + value.otherRequests), 'request accounting');
  if (value.complete && value.requests > 0) requireValue(value.connections > 0 && value.bytesRead > 0, 'observed HTTP transport');
  return value;
}

function completedObservation(value, renders, controls, bodyBytes, responseBytes) {
  requireValue(value !== null && value.complete && value.renderRequests === renders &&
    value.controlRequests === controls && value.otherRequests === 0 &&
    value.requestBodyBytesDeclared === bodyBytes, 'actual processing placement');
  if (renders + controls === 0) {
    requireValue(value.connections === 0 && value.bytesRead === 0 && value.bytesWritten === 0, 'observed idle API transport');
  } else {
    requireValue(value.bytesRead > bodyBytes && value.bytesWritten > responseBytes, 'framed transport byte bounds');
  }
}

function row(value, expectedMode) {
  object(value, ['mode', 'status', 'driver', 'api', 'processor', 'failure']);
  requireValue(value.mode === expectedMode && ['completed', 'failed'].includes(value.status), 'trial order or status');
  if (value.driver !== null) {
    validateDriverResult(value.driver);
    requireValue(value.driver.mode === value.mode, 'driver placement identity');
  }
  if (value.api !== null) validateObservation(value.api);
  if (value.processor !== null) validateObservation(value.processor);
  failure(value.failure);
  if (value.status === 'completed') {
    requireValue(value.failure === null && value.driver?.status === 'completed', 'completed trial evidence');
    const request = value.driver.request, control = value.driver.control;
    if (value.mode === 'shared') {
      completedObservation(value.api, 1, 1, FIXTURE.jobBytes, request.responseBodyBytes + control.responseBodyBytes);
      completedObservation(value.processor, 1, 0, FIXTURE.htmlBytes, request.responseBodyBytes);
    } else {
      completedObservation(value.api, 0, 0, 0, 0);
      completedObservation(value.processor, 1, 1, FIXTURE.jobBytes, request.responseBodyBytes + control.responseBodyBytes);
    }
  } else requireValue(value.failure !== null, 'failed trial reason');
}

function rows(value, order) {
  requireValue(Array.isArray(value) && value.length <= order.length &&
    Reflect.ownKeys(value).length === value.length + 1, 'bounded trial list');
  value.forEach((entry, index) => {
    row(entry, order[index]);
    requireValue(index === value.length - 1 || entry.status === 'completed', 'trial continued after failure');
  });
}

function version(value) {
  requireValue(typeof value === 'string' && /^[a-zA-Z0-9 .()+_-]{1,160}$/.test(value), 'bounded tool version');
}

export function validateReceipt(value) {
  object(value, ['protocol', 'status', 'source', 'environment', 'scope', 'profile',
    'startedAt', 'completedAt', 'warmups', 'trials', 'failure', 'cleanup']);
  requireValue(value.protocol === 'omi-processing-placement-evidence/1' &&
    ['completed', 'failed'].includes(value.status), 'receipt identity');
  object(value.source, ['commit', 'dirty', 'node', 'lockfiles']);
  hash(value.source.commit, COMMIT);
  requireValue(typeof value.source.dirty === 'boolean' && typeof value.source.node === 'string' &&
    /^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9._-]{1,60})?$/.test(value.source.node), 'source runtime');
  object(value.source.lockfiles, ['frontendSha256', 'serverSha256']);
  Object.values(value.source.lockfiles).forEach(item => hash(item));
  const environment = value.environment;
  object(environment, ['platform', 'architecture', 'availableParallelism', 'totalMemoryBytes', 'postgres', 'tools', 'priorities']);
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
  if (environment.priorities !== null) {
    object(environment.priorities, ROLES);
    for (const priority of Object.values(environment.priorities)) requireValue(Number.isInteger(priority) &&
      priority >= -20 && priority <= 19, 'process priority');
  }
  fixed(value.scope, SCOPE); fixed(value.profile, PROFILE);
  timestamp(value.startedAt); timestamp(value.completedAt);
  requireValue(Date.parse(value.completedAt) >= Date.parse(value.startedAt), 'timestamp order');
  rows(value.warmups, PROFILE.warmupOrder); rows(value.trials, PROFILE.measuredOrder);
  if (value.trials.length) requireValue(value.warmups.length === PROFILE.warmupOrder.length &&
    value.warmups.every(item => item.status === 'completed'), 'measurement before complete warmup');
  failure(value.failure);
  object(value.cleanup, ['servicesStopped', 'postgresStopped', 'driverStopped', 'temporaryDirectoryRemoved']);
  Object.values(value.cleanup).forEach(item => requireValue(typeof item === 'boolean', 'cleanup observation'));
  if (value.status === 'completed') {
    requireValue(!value.source.dirty && /^v24\./.test(value.source.node) && environment.platform === 'linux' &&
      environment.postgres !== null && environment.tools !== null && environment.priorities !== null &&
      environment.priorities['worker-shared'] === PROFILE.processorPriority &&
      environment.priorities['worker-local'] === PROFILE.processorPriority &&
      value.warmups.length === PROFILE.warmupOrder.length && value.trials.length === PROFILE.measuredOrder.length &&
      [...value.warmups, ...value.trials].every(item => item.status === 'completed') &&
      value.failure === null && Object.values(value.cleanup).every(Boolean), 'incomplete completed receipt');
  } else requireValue(value.failure !== null, 'failed receipt reason');
  return value;
}

function median(values) {
  if (!values.length) return null;
  const ordered = values.toSorted((left, right) => left - right), middle = Math.floor(values.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function summarizeReceipt(value) {
  validateReceipt(value);
  const trials = value.trials.map((trial, index) => ({
    trial: index + 1, mode: trial.mode, status: trial.status,
    elapsedMs: trial.driver?.request?.elapsedMs ?? null,
    requestBodyBytes: trial.driver?.request?.requestBodyBytes ?? null,
    responseBodyBytes: trial.driver?.request?.responseBodyBytes ?? null,
    responseSha256: trial.driver?.request?.responseSha256 ?? null,
    pageEvidenceSha256: trial.driver?.inspection?.pageEvidenceSha256 ?? null,
    apiProcessTree: trial.driver?.samples?.api ?? null,
    processorProcessTree: trial.driver?.samples?.processor ?? null,
    apiNetwork: trial.api, processorNetwork: trial.processor, failure: trial.failure,
  }));
  return {
    protocol: 'omi-processing-placement-summary/1', status: value.status, sourceCommit: value.source.commit,
    descriptiveOnly: true, speedupEstablished: false, releaseAcceptance: false,
    warmupsExcluded: value.warmups.map(item => ({ mode: item.mode, status: item.status, failure: item.failure })),
    modes: Object.fromEntries(['shared', 'local'].map(mode => {
      const observed = trials.filter(item => item.mode === mode && item.status === 'completed');
      return [mode, { completedObservations: observed.length, elapsedMs: observed.map(item => item.elapsedMs),
        medianElapsedMs: median(observed.map(item => item.elapsedMs)) }];
    })),
    trials,
    unsupported: { gpuMemory: null, databaseCpu: null, browserUiLatency: null, physicalDeviceMemory: null,
      concurrentCapacity: null, totalSimultaneousServerPeakRss: null },
    failure: value.failure, cleanup: { ...value.cleanup },
  };
}

export function renderSummary(value) {
  const summary = summarizeReceipt(value);
  const shown = item => item === null || item === undefined ? '—' : String(item);
  const sampleCount = sampleValue => sampleValue
    ? `${sampleValue.partialOrUnavailableProcessScans}/${sampleValue.partialOrUnavailableWorkspaceScans}` : '—';
  const lines = [
    '# LCC-12b processing placement evidence', '',
    `Status: **${summary.status}**. Source: \`${summary.sourceCommit}\`.`, '',
    'One actor renders the same 74-page synthetic HTML on one Linux host. The shared path uses the authenticated API and a separate Unix-socket worker; the local path uses the paired workstation while its API remains in coordination-only mode.', '',
    `Completed measured observations: shared **${summary.modes.shared.completedObservations}**, local **${summary.modes.local.completedObservations}**. The two planned warmups are excluded.`, '',
    '| Trial | Mode | Render ms | API CPU lower bound ms | Renderer CPU lower bound ms | API sampled RSS bytes | Renderer sampled RSS bytes | Partial process/workspace scans (API; renderer) |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
    ...summary.trials.map(item => `| ${item.trial} (${item.status}) | ${item.mode} | ${shown(item.elapsedMs)} | ${shown(item.apiProcessTree?.observedCpuDeltaMsLowerBound)} | ${shown(item.processorProcessTree?.observedCpuDeltaMsLowerBound)} | ${shown(item.apiProcessTree?.sampledPeakSummedRssBytes)} | ${shown(item.processorProcessTree?.sampledPeakSummedRssBytes)} | ${sampleCount(item.apiProcessTree)}; ${sampleCount(item.processorProcessTree)} |`), '',
    '| Trial | Mode | API read bytes | API written bytes | Processor read bytes | Processor written bytes | Render request body bytes | PDF response bytes |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...summary.trials.map(item => `| ${item.trial} | ${item.mode} | ${shown(item.apiNetwork?.bytesRead)} | ${shown(item.apiNetwork?.bytesWritten)} | ${shown(item.processorNetwork?.bytesRead)} | ${shown(item.processorNetwork?.bytesWritten)} | ${shown(item.requestBodyBytes)} | ${shown(item.responseBodyBytes)} |`), '',
    `Descriptive median render time: shared **${shown(summary.modes.shared.medianElapsedMs)} ms**, local **${shown(summary.modes.local.medianElapsedMs)} ms**. Raw observations are retained; no performance threshold or speedup verdict is applied.`, '',
    'Sampling includes the control request and render transport, and ends before independent PDF verification. CPU is an observed process-tree lower bound; RSS is a sampled sum that can count shared pages more than once. API and renderer peaks remain separate and are not added into a claimed simultaneous peak. Partial scans remain explicit in the evidence.', '',
    'Socket bytes include HTTP framing and exclude IP/TCP headers. Declared request-body sizes, actual response-body sizes and socket totals describe overlapping layers and must not be added together. Both placements use loopback; WAN and TLS costs are unmeasured.', '',
    'The fixture verifies 74 ordered page markers and 152 ordered reference-note markers. It does not establish semantic footnote layout, visual fidelity, clickable DOI annotations, browser responsiveness, GPU memory, physical-device behavior or concurrent capacity. This is not complete LCC-12 or release acceptance.', '',
    `Cleanup: services stopped **${value.cleanup.servicesStopped}**, driver stopped **${value.cleanup.driverStopped}**, PostgreSQL stopped **${value.cleanup.postgresStopped}**, temporary directory removed **${value.cleanup.temporaryDirectoryRemoved}**.`,
  ];
  if (summary.failure) lines.push('', `Failure: \`${summary.failure.code}\` during \`${summary.failure.phase}\`.`);
  return lines.join('\n') + '\n';
}
