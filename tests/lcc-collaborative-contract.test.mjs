import assert from 'node:assert/strict';
import test from 'node:test';
import { MODES, SCOPE, renderSummary, validateBrowserResult, validateReceipt } from '../scripts/lcc-collaborative/contract.mjs';

const hash = n => String(n).repeat(64);
function final() { return { updateSha256: hash(4), stateVectorSha256: hash(5), textSha256: hash(6),
  rootIds: ['lcc-live-study'], blockIds: ['lcc-live-paragraph'], markerCounts: { OMIKEEP: 1, OMIACCEPTED: 1, OMIREMOVE: 0 } }; }
function exported(recovered = false) {
  const digest = recovered ? hash(2) : hash(1);
  return { revisionId: recovered ? 'revision-b' : 'revision-a', stateSha256: digest, profileSha256: hash(0),
    htmlSha256: digest, pdfSha256: digest, byteLength: 2000, sidecarSha256: digest,
    buildId: 'urn:omi:publication-build:sha256:' + digest, pageCount: 1, textSha256: digest,
    normalizedTextSha256: digest, textNormalization: 'remove-u00ad-only/1', softHyphenCount: 0,
    requiredMarkers: recovered ? 2 : 3, forbiddenMarkers: recovered ? 1 : 0, markersVerified: true };
}
function browser(mode) { return { mode, contexts: 2, exports: { initial: exported(), recovered: exported(true) },
  stale: { heldPdfRead: true, deletionOnly: true, stateVectorUnchanged: true, fullUpdateChanged: true,
    sourceChanged: true, deliverySuppressed: true, downloads: 0 },
  requests: { sharedRenderPosts: mode === 'shared' ? 3 : 0, localRenderPosts: mode === 'local' ? 3 : 0,
    otherProcessingPosts: 0, successfulRenderResponses: 3 }, final: final() }; }

// Numerical contract fixtures are not observed runtime evidence. The CI
// controller is the only publisher of actual completed receipts.
function completed() {
  return { protocol: 'omi-collaborative-export-evidence/1', status: 'completed',
    source: { commit: 'a'.repeat(40), dirty: false, node: 'v24.19.0',
      lockfiles: { frontendSha256: hash(0), serverSha256: hash(1) } },
    environment: { platform: 'linux', architecture: 'x64',
      postgres: { version: '16.16', binarySha256: hash(0), initdbBinarySha256: hash(0) },
      tools: { rendererVersion: '11.0.4', rendererLockSha256: hash(0), rendererEntrySha256: hash(0),
        chromiumSha256: hash(0), qpdfSha256: hash(0), pdftotextSha256: hash(0), serifFontSha256: hash(0),
        chromiumVersion: '151.0.7922.34', playwrightVersion: '1.62.1', qpdfVersion: 'qpdf version 11.9.0', pdftotextVersion: 'pdftotext version 24.02.0' } },
    scope: structuredClone(SCOPE), startedAt: '2026-12-13T00:00:00.000Z', completedAt: '2026-12-13T00:01:00.000Z',
    trials: MODES.map(mode => ({ mode, status: 'completed', browser: browser(mode),
      persistence: { valid: true, snapshotBytes: 500, ...final() },
      apiTraffic: { processingRequests: mode === 'shared' ? 3 : 0, renderRequests: mode === 'shared' ? 3 : 0 },
      workerTraffic: { processingRequests: 3, renderRequests: 3 }, failure: null })), failure: null,
    cleanup: { browserStopped: true, frontendStopped: true, apiStopped: true, workerStopped: true,
      postgresStopped: true, temporaryDirectoryRemoved: true } };
}

test('completed evidence binds both actual placements and independent persistence', () => {
  const receipt = completed(); assert.equal(validateReceipt(receipt), receipt);
  assert.match(renderSummary(receipt), /local \| completed \| 3/);
  assert.match(renderSummary(receipt), /does not delay or replace rendering/);
});

test('old snapshots, leaked processing and extra rerenders cannot pass acceptance', () => {
  const mutations = [
    receipt => { receipt.trials[0].persistence.updateSha256 = hash(8); },
    receipt => { receipt.trials[0].apiTraffic.processingRequests = 1; },
    receipt => { receipt.trials[1].apiTraffic.renderRequests = 0; },
    receipt => { receipt.trials[0].workerTraffic.renderRequests = 4; },
    receipt => { receipt.trials[0].browser.requests.localRenderPosts = 4; },
    receipt => { receipt.trials[0].browser.exports.recovered.stateSha256 = hash(1); },
    receipt => { receipt.trials[0].browser.exports.initial.textNormalization = 'ignore-punctuation'; },
    receipt => { receipt.trials[0].browser.exports.initial.normalizedTextSha256 = hash(8); },
  ];
  for (const mutate of mutations) { const receipt = completed(); mutate(receipt); assert.throws(() => validateReceipt(receipt)); }
});

test('a deletion-only update requires a full update change and zero stale delivery', () => {
  for (const key of ['deletionOnly', 'stateVectorUnchanged', 'fullUpdateChanged', 'sourceChanged', 'deliverySuppressed']) {
    const result = browser('local'); result.stale[key] = false;
    assert.throws(() => validateBrowserResult(result, 'local'));
  }
  const result = browser('local'); result.stale.downloads = 1;
  assert.throws(() => validateBrowserResult(result, 'local'));
});

test('private fields, skipped arms, dirty source and unconfirmed cleanup are rejected', () => {
  const mutations = [receipt => { receipt.trials[0].browser.sessionToken = 'private'; },
    receipt => { receipt.environment.tools.browserPath = '/private/path'; },
    receipt => { receipt.trials.pop(); }, receipt => { receipt.trials.reverse(); },
    receipt => { receipt.source.dirty = true; }, receipt => { receipt.cleanup.browserStopped = false; }];
  for (const mutate of mutations) { const receipt = completed(); mutate(receipt); assert.throws(() => validateReceipt(receipt)); }
});

test('bounded failed receipts retain observed partial work without inventing success', () => {
  const receipt = completed(); receipt.status = 'failed'; receipt.trials.length = 1;
  const row = receipt.trials[0]; row.status = 'failed'; row.browser = null; row.persistence = null;
  row.apiTraffic = null; row.workerTraffic = null;
  row.failure = receipt.failure = { code: 'LCC_BROWSER_SCENARIO_FAILED', phase: 'browser' };
  receipt.cleanup.browserStopped = false; receipt.cleanup.temporaryDirectoryRemoved = false;
  assert.equal(validateReceipt(receipt), receipt);
  assert.match(renderSummary(receipt), /LCC_BROWSER_SCENARIO_FAILED/);
  assert.match(renderSummary(receipt), /Acceptance requires/);
  assert.doesNotMatch(renderSummary(receipt), /Initial and recovered PDFs pass/);
});
