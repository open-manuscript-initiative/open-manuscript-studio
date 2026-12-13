import { ACCEPTED_MARKER, KEPT_MARKER, REMOVED_MARKER } from './fixture.mjs';

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9._:-]{1,160}$/;
export const MODES = Object.freeze(['local', 'shared']);
export const SCOPE = Object.freeze({
  topology: 'single-host-two-authenticated-browser-contexts',
  surface: 'production-collaborative-publication-reader',
  ownerContext: 'emulated-mobile-presentation', peerContext: 'desktop',
  realAuthentication: true, realPostgresql: true, realRendering: true,
  source: 'one-live-plain-text-omi-study',
  staleBoundary: 'real-pdf-provenance-read-after-rendering',
  physicalDeviceAcceptance: false, concurrentCapacityMeasured: false,
  publicationFidelityAcceptance: false, releaseAcceptance: false,
});

function requireValue(value, label) {
  if (!value) throw new TypeError('Invalid collaborative export evidence: ' + label + '.');
}
function object(value, keys) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null), 'object');
  requireValue(Reflect.ownKeys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)), 'fields');
}
function fixed(value, expected) {
  if (Array.isArray(expected)) {
    requireValue(Array.isArray(value) && value.length === expected.length &&
      Reflect.ownKeys(value).length === value.length + 1, 'array');
    expected.forEach((entry, index) => fixed(value[index], entry));
  } else if (expected !== null && typeof expected === 'object') {
    object(value, Object.keys(expected));
    for (const [key, entry] of Object.entries(expected)) fixed(value[key], entry);
  } else requireValue(value === expected, 'fixed value');
}
function count(value, maximum = Number.MAX_SAFE_INTEGER) {
  requireValue(Number.isSafeInteger(value) && value >= 0 && value <= maximum, 'counter');
}
function hash(value) { requireValue(typeof value === 'string' && HASH.test(value), 'digest'); }
function failure(value) {
  if (value === null) return;
  object(value, ['code', 'phase']);
  requireValue(/^LCC_[A-Z0-9_]{1,70}$/.test(value.code) && /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/.test(value.phase), 'failure');
}
function timestamp(value) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, 'timestamp');
}

export function validateExport(value, recovered = false) {
  object(value, ['revisionId', 'stateSha256', 'profileSha256', 'htmlSha256', 'pdfSha256',
    'byteLength', 'sidecarSha256', 'buildId', 'pageCount', 'textSha256',
    'normalizedTextSha256', 'textNormalization', 'softHyphenCount',
    'requiredMarkers', 'forbiddenMarkers', 'markersVerified']);
  requireValue(typeof value.revisionId === 'string' && ID.test(value.revisionId), 'revision');
  for (const key of ['stateSha256', 'profileSha256', 'htmlSha256', 'pdfSha256', 'sidecarSha256', 'textSha256', 'normalizedTextSha256']) hash(value[key]);
  requireValue(value.textNormalization === 'remove-u00ad-only/1', 'declared text normalization');
  count(value.softHyphenCount, 4 * 1024 * 1024);
  requireValue((value.textSha256 === value.normalizedTextSha256) === (value.softHyphenCount === 0), 'normalization identity');
  requireValue(/^urn:omi:publication-build:sha256:[a-f0-9]{64}$/.test(value.buildId), 'build identity');
  count(value.byteLength, 16 * 1024 * 1024); requireValue(value.byteLength > 5, 'PDF bytes');
  count(value.pageCount, 20); requireValue(value.pageCount > 0, 'PDF pages');
  requireValue(value.requiredMarkers === (recovered ? 2 : 3) && value.forbiddenMarkers === (recovered ? 1 : 0) &&
    value.markersVerified === true, 'actual PDF markers');
  return value;
}

export function validateFinal(value) {
  object(value, ['updateSha256', 'stateVectorSha256', 'textSha256', 'rootIds', 'blockIds', 'markerCounts']);
  for (const key of ['updateSha256', 'stateVectorSha256', 'textSha256']) hash(value[key]);
  fixed(value.rootIds, ['lcc-live-study']);
  fixed(value.blockIds, ['lcc-live-paragraph']);
  fixed(value.markerCounts, { [KEPT_MARKER]: 1, [ACCEPTED_MARKER]: 1, [REMOVED_MARKER]: 0 });
  return value;
}

export function validateBrowserResult(value, mode) {
  object(value, ['mode', 'contexts', 'exports', 'stale', 'requests', 'final']);
  requireValue(MODES.includes(mode) && value.mode === mode && value.contexts === 2, 'two real browser contexts');
  object(value.exports, ['initial', 'recovered']);
  validateExport(value.exports.initial); validateExport(value.exports.recovered, true);
  for (const key of ['revisionId', 'stateSha256', 'htmlSha256', 'pdfSha256', 'textSha256', 'normalizedTextSha256', 'buildId']) {
    requireValue(value.exports.initial[key] !== value.exports.recovered[key], 'changed captured revision and output');
  }
  fixed(value.stale, { heldPdfRead: true, deletionOnly: true, stateVectorUnchanged: true,
    fullUpdateChanged: true, sourceChanged: true, deliverySuppressed: true, downloads: 0 });
  fixed(value.requests, { sharedRenderPosts: mode === 'shared' ? 3 : 0,
    localRenderPosts: mode === 'local' ? 3 : 0, otherProcessingPosts: 0, successfulRenderResponses: 3 });
  validateFinal(value.final);
  return value;
}

export function validatePersistence(value) {
  object(value, ['valid', 'snapshotBytes', 'updateSha256', 'stateVectorSha256', 'textSha256', 'rootIds', 'blockIds', 'markerCounts']);
  requireValue(value.valid === true, 'persisted collaborative state');
  count(value.snapshotBytes, 1024 * 1024); requireValue(value.snapshotBytes > 0, 'persisted state bytes');
  const { valid: _valid, snapshotBytes: _bytes, ...final } = value;
  validateFinal(final);
  return value;
}

export function validateTraffic(value) {
  object(value, ['processingRequests', 'renderRequests']);
  Object.values(value).forEach(entry => count(entry, 20));
  requireValue(value.renderRequests <= value.processingRequests, 'render traffic subset');
  return value;
}

export function validateReceipt(value) {
  object(value, ['protocol', 'status', 'source', 'environment', 'scope', 'startedAt', 'completedAt', 'trials', 'failure', 'cleanup']);
  requireValue(value.protocol === 'omi-collaborative-export-evidence/1' && ['completed', 'failed'].includes(value.status), 'protocol');
  fixed(value.scope, SCOPE);
  object(value.source, ['commit', 'dirty', 'node', 'lockfiles']);
  requireValue(/^[a-f0-9]{40}$/.test(value.source.commit) && typeof value.source.dirty === 'boolean' &&
    /^v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9._-]{1,60})?$/.test(value.source.node), 'source');
  object(value.source.lockfiles, ['frontendSha256', 'serverSha256']); Object.values(value.source.lockfiles).forEach(hash);
  object(value.environment, ['platform', 'architecture', 'postgres', 'tools']);
  for (const key of ['platform', 'architecture']) requireValue(typeof value.environment[key] === 'string' &&
    /^[a-z0-9_-]{1,32}$/.test(value.environment[key]), 'host');
  if (value.environment.postgres !== null) {
    object(value.environment.postgres, ['version', 'binarySha256', 'initdbBinarySha256']);
    requireValue(typeof value.environment.postgres.version === 'string' &&
      /^[A-Za-z0-9 .()+_-]{1,160}$/.test(value.environment.postgres.version), 'PostgreSQL version');
    hash(value.environment.postgres.binarySha256); hash(value.environment.postgres.initdbBinarySha256);
  }
  if (value.environment.tools !== null) {
    const hashes = ['rendererLockSha256', 'rendererEntrySha256', 'chromiumSha256', 'qpdfSha256', 'pdftotextSha256', 'serifFontSha256'];
    const versions = ['chromiumVersion', 'playwrightVersion', 'qpdfVersion', 'pdftotextVersion'];
    object(value.environment.tools, ['rendererVersion', ...hashes, ...versions]);
    requireValue(value.environment.tools.rendererVersion === '11.0.4', 'pinned renderer');
    hashes.forEach(key => hash(value.environment.tools[key]));
    versions.forEach(key => requireValue(typeof value.environment.tools[key] === 'string' &&
      /^[A-Za-z0-9 .()+_-]{1,160}$/.test(value.environment.tools[key]), 'tool version'));
  }
  timestamp(value.startedAt); timestamp(value.completedAt);
  requireValue(Date.parse(value.completedAt) >= Date.parse(value.startedAt), 'time order');
  requireValue(Array.isArray(value.trials) && value.trials.length <= MODES.length &&
    Reflect.ownKeys(value.trials).length === value.trials.length + 1, 'ordered trials');
  value.trials.forEach((row, index) => {
    object(row, ['mode', 'status', 'browser', 'persistence', 'apiTraffic', 'workerTraffic', 'failure']);
    requireValue(row.mode === MODES[index] && ['completed', 'failed'].includes(row.status), 'fixed trial order');
    requireValue(index === value.trials.length - 1 || row.status === 'completed', 'no continuation after failure');
    if (row.browser !== null) validateBrowserResult(row.browser, row.mode);
    if (row.persistence !== null) validatePersistence(row.persistence);
    for (const traffic of [row.apiTraffic, row.workerTraffic]) if (traffic !== null) validateTraffic(traffic);
    failure(row.failure);
    if (row.status === 'completed') {
      requireValue(row.browser !== null && row.persistence !== null && row.apiTraffic !== null && row.workerTraffic !== null &&
        row.failure === null, 'complete observed trial');
      for (const key of ['updateSha256', 'stateVectorSha256', 'textSha256']) {
        requireValue(row.browser.final[key] === row.persistence[key], 'independent persisted state agrees');
      }
      const shared = row.mode === 'shared' ? 3 : 0;
      fixed(row.apiTraffic, { processingRequests: shared, renderRequests: shared });
      fixed(row.workerTraffic, { processingRequests: 3, renderRequests: 3 });
    } else requireValue(row.failure !== null, 'failed trial reason');
  });
  object(value.cleanup, ['browserStopped', 'frontendStopped', 'apiStopped', 'workerStopped', 'postgresStopped', 'temporaryDirectoryRemoved']);
  Object.values(value.cleanup).forEach(entry => requireValue(typeof entry === 'boolean', 'cleanup observation'));
  failure(value.failure);
  if (value.status === 'completed') requireValue(!value.source.dirty && /^v24\./.test(value.source.node) &&
    value.environment.platform === 'linux' && value.environment.postgres !== null && value.environment.tools !== null &&
    value.trials.length === MODES.length && value.trials.every(row => row.status === 'completed') &&
    value.failure === null && Object.values(value.cleanup).every(Boolean), 'incomplete completed receipt');
  else requireValue(value.failure !== null, 'failed receipt reason');
  return value;
}

export function renderSummary(value) {
  validateReceipt(value);
  const shown = item => item === undefined || item === null ? '—' : String(item);
  return [
    '# LCC-12d live collaborative reader export', '',
    `Status: **${value.status}**. Source: \`${value.source.commit}\`.`, '',
    'Two real authenticated browser contexts edit one ordinary OMI study through the production collaboration transport: an emulated mobile presentation context exports from the reader while a desktop peer edits. Each placement uses a fresh owned PostgreSQL database pair and actual production PDF renderer. The owner remains in the reader while a peer deletion reaches its hidden authoring projection.', '',
    '| Placement | Status | Real render responses | Initial / recovered pages | Stale delivery suppressed | API processing requests | Persisted state agrees |',
    '| --- | --- | ---: | --- | --- | ---: | --- |',
    ...value.trials.map(row => `| ${row.mode} | ${row.status} | ${shown(row.browser?.requests.successfulRenderResponses)} | ${shown(row.browser?.exports.initial.pageCount)} / ${shown(row.browser?.exports.recovered.pageCount)} | ${shown(row.browser?.stale.deliverySuppressed)} | ${shown(row.apiTraffic?.processingRequests)} | ${shown(row.persistence?.valid)} |`), '',
    'Acceptance requires an initial export, a deliberately invalidated pending export, and an explicit recovery export in each arm. Initial and recovered PDFs must pass qpdf/Poppler checks, with sidecars binding the independently hashed captured revision state, publication profile, exact HTML and downloaded PDF bytes. Semantic marker matching removes only U+00AD discretionary soft hyphens; evidence retains raw and normalized text digests and the removed character count. The deletion-only case must retain the state vector while changing the full Yjs update, with no stale PDF or sidecar becoming downloadable.', '',
    'The race barrier holds only the full read of an already-rendered PDF used for provenance. It does not delay or replace rendering and does not claim that the peer deletion occurs during renderer execution. LCC-12c supplies separate operation-overlap evidence.', '',
    'This is a small synthetic browser correctness fixture on one Linux host. It does not establish physical-device acceptance, publication-wide semantic/visual fidelity, simultaneous rendering capacity, or complete LCC-12/release acceptance.', '',
    'Cleanup: ' + Object.entries(value.cleanup).map(([key, result]) => `${key}=**${result}**`).join(', ') + '.',
    ...(value.failure ? ['', `Failure: \`${value.failure.code}\` during \`${value.failure.phase}\`.`] : []), '',
  ].join('\n');
}
