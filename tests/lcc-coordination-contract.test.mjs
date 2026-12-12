import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

import {
  COHORTS, PROFILE, SEED, digest, fixture, marker, startProcessMeasurement,
  summarizeReceipt, validateClientResult, validateLoopbackOrigin, validateReceipt,
  validateServerResult, verifyContent,
} from '../scripts/lcc-load/contract.mjs';

function edits(clients, rounds = PROFILE.rounds) {
  return Array.from({ length: rounds }, (_, round) =>
    Array.from({ length: clients }, (_, index) => marker(round, index))).flat();
}

test('workload fixes complete cohorts, scheduling and a content-neutral ASCII seed', () => {
  assert.deepEqual(COHORTS, [20, 50, 100]);
  assert.deepEqual(PROFILE, {
    id: 'omi-lcc-coordination-workload/1', rounds: 3,
    roundOffsetsMs: [0, 8000, 16000], sampleIntervalMs: 50, trialTimeoutMs: 120000,
  });
  assert.ok(Object.isFrozen(COHORTS));
  assert.ok(Object.isFrozen(PROFILE));
  assert.ok(Object.isFrozen(PROFILE.roundOffsetsMs));
  assert.match(SEED, /^[\x20-\x7e\n]+$/);
  assert.ok(Buffer.byteLength(SEED) >= 8000 && Buffer.byteLength(SEED) <= 9000);
  assert.equal(Buffer.byteLength(SEED), SEED.length);
  const identities = COHORTS.map(clientCount => {
    const value = fixture(clientCount);
    assert.ok(Object.isFrozen(value));
    assert.equal(value.workloadId, PROFILE.id);
    assert.equal(value.clientCount, clientCount);
    assert.equal(value.rounds, 3);
    assert.equal(value.seedBytes, Buffer.byteLength(SEED));
    assert.equal(value.expectedEdits, clientCount * 3);
    assert.match(value.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(fixture(clientCount), value);
    return value.sha256;
  });
  assert.equal(new Set(identities).size, COHORTS.length);
  assert.equal(identities[0], '4c4de950fc7aaabfc5ecead2867440e8196aae663e18cfc25a3762fafe1f71fe',
    'the versioned 20-actor workload retains its canonical identity');
  for (const invalid of [0, 1, 2, 19, 21, 99, 101, 20.5, '20', NaN, Infinity, null]) {
    assert.throws(() => fixture(invalid));
  }
});

test('digest binds exact bytes without implicit value conversion', () => {
  const text = 'Synthetic Unicode check: \u00c1rv\u00edzt\u0171r\u0151 \ud83d\ude00';
  assert.equal(digest(text), createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex'));
  assert.equal(digest(Buffer.from(text, 'utf8')), digest(text));
  assert.notEqual(digest(text + '\n'), digest(text));
  assert.equal(digest('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const invalid of [undefined, null, {}, [], 0, new Uint8Array([1])]) {
    assert.throws(() => digest(invalid), TypeError);
  }
});

test('edit identity and verification preserve the seed and accept any complete edit order', () => {
  assert.equal(marker(0, 0), '[omi-lcc:r0:u0]');
  assert.equal(marker(2, 99), '[omi-lcc:r2:u99]');
  for (const clientCount of COHORTS) {
    const tokens = edits(clientCount);
    assert.equal(new Set(tokens).size, clientCount * 3);
    const ordered = SEED + tokens.join('');
    const reversed = SEED + tokens.toReversed().join('');
    assert.deepEqual(verifyContent(ordered, clientCount), { textSha256: digest(ordered), editCount: clientCount * 3 });
    assert.deepEqual(verifyContent(reversed, clientCount), { textSha256: digest(reversed), editCount: clientCount * 3 });
    assert.notEqual(digest(ordered), digest(reversed), 'the receipt also binds actual converged order');
  }
  assert.equal(verifyContent(SEED + marker(0, 1) + marker(0, 0), 2, 1).editCount, 2);
  for (const [round, index] of [[-1, 0], [3, 0], [0.5, 0], [0, -1], [0, 100], [0, 1.5], ['0', 0], [0, Infinity]]) {
    assert.throws(() => marker(round, index));
  }
});

test('content verification rejects missing, duplicate, reordered seed and malformed/extra edits', () => {
  const tokens = edits(20);
  const valid = SEED + tokens.join('');
  const altered = [...tokens];
  altered[1] = altered[0]; // Same length: duplicate identity must fail independently of size.
  const unexpected = [...tokens];
  unexpected[1] = marker(0, 99);
  for (const invalid of [
    undefined, null, Buffer.from(valid), '', valid.slice(1), valid + ' ',
    SEED.slice(0, -1) + 'x' + tokens.join(''),
    tokens[0] + SEED + tokens.slice(1).join(''),
    SEED + tokens.slice(1).join(''),
    SEED + altered.join(''), SEED + unexpected.join(''),
    valid.replace('[omi-lcc:r0:u0]', '[omi-lcc:r0:uA]'),
    valid.replace('[omi-lcc:r0:u0]', '[omi-lcc:r0:u00]'),
    valid.replace('[omi-lcc:r0:u0]', '[omi-lcc:r3:u0]'),
    valid.replace('[omi-lcc:r0:u0]', ' [omi-lcc:r0:u0]'),
    valid.replace('[omi-lcc:r0:u0]', '[omi-lcc:r0:u0]]'),
    valid.replace('[omi-lcc:r0:u0]', '[omi-lcc:r0:u0'),
    valid.replace('[omi-lcc:r0:u0]', '[omi-lcc:r0:u\u0000]'),
    valid + marker(0, 0),
  ]) assert.throws(() => verifyContent(invalid, 20));
  for (const invalid of [0, -1, 101, 1.5, NaN, '20']) assert.throws(() => verifyContent(valid, invalid));
  for (const invalid of [0, -1, 4, 1.5, NaN, '3']) assert.throws(() => verifyContent(valid, 20, invalid));
});

test('loopback contract permits only literal numeric hosts, explicit valid ports and fixed paths', () => {
  for (const value of ['http://127.0.0.1:5317', 'http://127.0.0.1:5317/', 'http://127.0.0.1:80/', 'http://127.0.0.1:65535/']) {
    const url = validateLoopbackOrigin(value);
    assert.ok(url instanceof URL);
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.pathname, '/');
    assert.equal(url.username + url.password + url.search + url.hash, '');
  }
  const ws = validateLoopbackOrigin('ws://127.0.0.1:5322/collaboration/ws', 'ws:');
  assert.equal(ws.protocol, 'ws:');
  assert.equal(ws.pathname, '/collaboration/ws');
  for (const value of [
    'https://127.0.0.1:5317/', 'http://localhost:5317/', 'http://127.1:5317/',
    'http://2130706433:5317/', 'http://0x7f000001:5317/', 'http://0177.0.0.1:5317/',
    'http://127.0.0.2:5317/', 'http://127.0.0.1.:5317/', 'http://[::1]:5317/',
    'http://[::ffff:127.0.0.1]:5317/', 'http://0.0.0.0:5317/', 'http://example.test:5317/',
    'http://127.0.0.1/', 'http://127.0.0.1:0/', 'http://127.0.0.1:65536/',
    'http://127.0.0.1:05317/', 'http://user:secret@127.0.0.1:5317/',
    'http://127.0.0.1:5317/?token=secret', 'http://127.0.0.1:5317/#fragment',
    'http://127.0.0.1:5317/?', 'http://127.0.0.1:5317/#',
    'http://127.0.0.1:5317/./', 'http://127.0.0.1:5317/a/../',
    'http://127.0.0.1:5317//', 'http://127.0.0.1:5317/%2f',
    'http://127.0.0.1:5317\\', 'http://127.0.0.1:5317/\n',
    ' http://127.0.0.1:5317/', 'HTTP://127.0.0.1:5317/',
    'http://127.0.0.1:5317/collaboration/ws', 'ws://127.0.0.1:5322/collaboration/ws',
    'file:///tmp/benchmark', {}, new URL('http://127.0.0.1:5317/'),
  ]) assert.throws(() => validateLoopbackOrigin(value));
  for (const value of ['ws://127.0.0.1:5322', 'ws://127.0.0.1:5322/',
    'ws://127.0.0.1:5322/collaboration/ws/', 'ws://127.0.0.1:5322/collaboration/ws?ticket=secret',
    'ws://127.0.0.1:5322/collaboration/./ws', 'http://127.0.0.1:5322/collaboration/ws']) {
    assert.throws(() => validateLoopbackOrigin(value, 'ws:'));
  }
  for (const protocol of ['https:', 'wss:', 'ftp:', '', false, {}]) {
    assert.throws(() => validateLoopbackOrigin('http://127.0.0.1:5317/', protocol));
  }
});

test('measurement reports its own CPU delta and sampled RSS, and stop is idempotent', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let rss = 1000;
  let reads = 0;
  t.mock.method(process, 'memoryUsage', () => {
    reads += 1;
    return { rss, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 };
  });
  const cpu = t.mock.method(process, 'cpuUsage', previous => {
    if (previous) {
      assert.deepEqual(previous, { user: 100, system: 40 });
      return { user: 37, system: 11 };
    }
    return { user: 100, system: 40 };
  });
  const measurement = startProcessMeasurement();
  rss = 5000;
  t.mock.timers.tick(PROFILE.sampleIntervalMs);
  rss = 2000;
  t.mock.timers.tick(PROFILE.sampleIntervalMs);
  rss = 3000;
  const result = measurement.stop();
  assert.equal(result.cpuUserMicros, 37);
  assert.equal(result.cpuSystemMicros, 11);
  assert.equal(result.rssStartBytes, 1000);
  assert.equal(result.rssEndBytes, 3000);
  assert.equal(result.sampledRssPeakBytes, 5000);
  assert.equal(result.sampleCount, 4, 'initial, two periodic, and final observations');
  assert.equal(result.intervalMs, 50);
  assert.ok(Number.isFinite(result.wallMs) && result.wallMs >= 0);
  assert.ok(Object.isFrozen(result));
  const readsAtStop = reads;
  t.mock.timers.tick(1000);
  assert.equal(reads, readsAtStop, 'stopping removes the sampler');
  assert.strictEqual(measurement.stop(), result);
  assert.equal(cpu.mock.calls.length, 2, 'CPU is read from this process at the two boundaries');
});

test('real own-process counters are finite observations with reconciled RSS bounds', async () => {
  const measurement = startProcessMeasurement();
  await delay(PROFILE.sampleIntervalMs + 20);
  const result = measurement.stop();
  for (const key of ['cpuUserMicros', 'cpuSystemMicros', 'rssStartBytes', 'rssEndBytes', 'sampledRssPeakBytes', 'sampleCount', 'intervalMs']) {
    assert.ok(Number.isSafeInteger(result[key]) && result[key] >= 0, key);
  }
  assert.ok(result.rssStartBytes > 0);
  assert.ok(result.rssEndBytes > 0);
  assert.ok(result.sampledRssPeakBytes >= Math.max(result.rssStartBytes, result.rssEndBytes));
  assert.ok(result.sampleCount >= 3);
  assert.ok(result.wallMs >= PROFILE.sampleIntervalMs);
  assert.strictEqual(measurement.stop(), result);
});

// These numbers and proofs are validator fixtures, never benchmark evidence.
function receiptFixture() {
  const measured = () => ({ cpuUserMicros: 12345, cpuSystemMicros: 4567,
    rssStartBytes: 1000000, rssEndBytes: 1200000, sampledRssPeakBytes: 1400000,
    sampleCount: 402, intervalMs: 50, wallMs: 20000 });
  const database = () => {
    const before = Object.fromEntries(['xactCommit', 'xactRollback', 'blocksRead', 'blocksHit',
      'tuplesReturned', 'tuplesFetched', 'tuplesInserted', 'tuplesUpdated', 'tuplesDeleted',
      'tempFiles', 'tempBytes', 'deadlocks'].map(key => [key, 0]));
    const after = { ...before, xactCommit: 12, blocksHit: 14, tuplesReturned: 20, tuplesUpdated: 3 };
    return { status: 'observed', statsResetBefore: null, statsResetAfter: null,
      before, after, delta: { ...after } };
  };
  return {
    protocol: 'omi-coordination-load-evidence/1', status: 'completed',
    source: { commit: 'a'.repeat(40), dirty: false, node: 'v24.24.0',
      lockfiles: { frontendSha256: 'b'.repeat(64), serverSha256: 'c'.repeat(64) } },
    environment: { platform: 'linux', architecture: 'x64', availableParallelism: 4,
      totalMemoryBytes: 8 * 1024 ** 3,
      postgres: { version: 'postgres (PostgreSQL) 16.11', binarySha256: 'd'.repeat(64), initdbBinarySha256: 'e'.repeat(64) } },
    scope: { workload: 'coordination-only', computeMode: 'coordination-only',
      topology: 'single-host-loopback-server-and-client-driver', realAuthentication: true,
      realPostgresql: true, browserMeasured: false, publicationProcessingMeasured: false,
      perDeviceClientMemoryMeasured: false, releaseAcceptance: false, egressSandbox: false },
    profile: { ...PROFILE, roundOffsetsMs: [...PROFILE.roundOffsetsMs] },
    requestedCohorts: [...COHORTS], startedAt: '2026-01-01T00:00:00.000Z', completedAt: '2026-01-01T00:02:00.000Z',
    trials: COHORTS.map(clientCount => {
      const final = { ...verifyContent(SEED + edits(clientCount).join(''), clientCount),
        stateVectorSha256: digest('Synthetic validator fixture vector ' + clientCount) };
      return {
        clientCount, fixture: { ...fixture(clientCount) }, status: 'completed', failure: null,
        client: { status: 'completed', readyActors: clientCount, maxConnected: clientCount, connectionAttempts: clientCount,
          metrics: measured(),
          http: { requests: clientCount, requestBodyBytes: 2 * clientCount, responseBodyBytes: 300 * clientCount,
            statusCounts: { '201': clientCount }, failedRequests: 0 },
          websocket: { sentPayloadBytes: 800 * clientCount, receivedPayloadBytes: 12000 * clientCount,
            sentMessages: 8 * clientCount, receivedMessages: 8 * clientCount },
          rounds: PROFILE.roundOffsetsMs.map((scheduledOffsetMs, round) => ({
            round, scheduledOffsetMs, actualOffsetMs: scheduledOffsetMs,
            completedActors: clientCount, elapsedMs: 20,
            actorConvergenceMs: Array.from({ length: clientCount }, (_, index) => 5 + index / 10),
          })),
          initialSyncMs: Array.from({ length: clientCount }, (_, index) => 10 + index), final, failure: null },
        server: { metrics: measured(), persistence: { valid: true, ...final, snapshotBytes: 17000 },
          network: { scope: 'server-loopback-socket-counters', includesHttpAndWebSocketFraming: true,
            excludesIpTcpHeaders: true, complete: true,
            api: { connectionsObserved: clientCount, connectionsOpened: clientCount,
              bytesRead: 400 * clientCount, bytesWritten: 600 * clientCount, requestCount: clientCount,
              upgradeCount: 0, processingRequests: 0,
              requestPathCounts: { 'POST /api/collaboration/documents/:documentId/connection-ticket': clientCount } },
            websocket: { connectionsObserved: clientCount, connectionsOpened: clientCount,
              bytesRead: 900 * clientCount, bytesWritten: 14000 * clientCount, requestCount: 0,
              upgradeCount: clientCount, processingRequests: 0,
              requestPathCounts: { 'UPGRADE /collaboration/ws': clientCount } } } },
        database: { main: database(), identity: database() },
      };
    }),
    failure: null,
    cleanup: { serverStopped: true, clientStopped: true, postgresStopped: true, temporaryDirectoryRemoved: true },
  };
}

test('complete receipt binds all cohorts, real observation scopes and converged persisted proofs', () => {
  const receipt = receiptFixture();
  assert.strictEqual(validateReceipt(receipt), receipt);
  const summary = summarizeReceipt(receipt);
  assert.equal(summary.protocol, 'omi-coordination-load-summary/1');
  assert.equal(summary.status, 'completed');
  assert.equal(summary.sourceCommit, receipt.source.commit);
  assert.deepEqual(summary.trials.map(trial => trial.clientCount), COHORTS);
  assert.equal(summary.trials[0].editCount, 60);
  assert.equal(summary.trials[0].initialSyncMs.samples, 20);
  assert.equal(summary.trials[0].initialSyncMs.medianMs, 19);
  assert.equal(summary.trials[0].initialSyncMs.p95Ms, 28);
  assert.equal(summary.scope.releaseAcceptance, false);
  assert.ok(Object.values(summary.unsupported).every(value => value === null));
  assert.equal(summary.trials[0].aggregateNodeClientProcess.sampledRssPeakBytes, 1400000);
});

test('child-result validators reject malformed or private fields before evidence assignment', () => {
  const { client, server } = receiptFixture().trials[0];
  assert.strictEqual(validateClientResult(client, 20), client);
  assert.strictEqual(validateServerResult(server), server);
  for (const invalid of [undefined, null, [], {}, { ...client, actors: ['private-token'] }]) {
    assert.throws(() => validateClientResult(invalid, 20), TypeError);
  }
  for (const cohort of [0, 2, 19, '20', NaN]) {
    assert.throws(() => validateClientResult(client, cohort), TypeError);
  }
  const clientWithRawHeaders = structuredClone(client);
  clientWithRawHeaders.http.headers = { Authorization: 'private-token' };
  assert.throws(() => validateClientResult(clientWithRawHeaders, 20), TypeError);
  const clientWithInvalidCounters = structuredClone(client);
  clientWithInvalidCounters.metrics.sampleCount = -1;
  assert.throws(() => validateClientResult(clientWithInvalidCounters, 20), TypeError);

  for (const invalid of [undefined, null, [], {}, { ...server, databaseUrl: 'private-url' }]) {
    assert.throws(() => validateServerResult(invalid), TypeError);
  }
  const serverWithRawContent = structuredClone(server);
  serverWithRawContent.persistence.text = 'private-document';
  assert.throws(() => validateServerResult(serverWithRawContent), TypeError);
  const serverWithInvalidDigest = structuredClone(server);
  serverWithInvalidDigest.persistence.textSha256 = 'invalid';
  assert.throws(() => validateServerResult(serverWithInvalidDigest), TypeError);
});

test('receipt refuses false completion, mismatched proofs, hidden retries and unobserved metrics', () => {
  const cases = [
    receipt => { receipt.status = 'complete'; },
    receipt => { receipt.source.dirty = true; },
    receipt => { receipt.source.commit = 'main'; },
    receipt => { receipt.source.lockfiles.serverSha256 = 'f'.repeat(63); },
    receipt => { receipt.environment.postgres = null; },
    receipt => { receipt.scope.browserMeasured = true; },
    receipt => { receipt.scope.releaseAcceptance = true; },
    receipt => { receipt.scope.egressSandbox = true; },
    receipt => { receipt.profile.roundOffsetsMs[2] = 100; },
    receipt => { receipt.requestedCohorts = [20, 50]; },
    receipt => { receipt.completedAt = '2025-01-01T00:00:00.000Z'; },
    receipt => { receipt.trials.pop(); },
    receipt => { receipt.trials[1].clientCount = 20; },
    receipt => { receipt.trials[0].fixture.sha256 = 'f'.repeat(64); },
    receipt => { receipt.trials[0].client = null; },
    receipt => { receipt.trials[0].server = null; },
    receipt => { receipt.trials[0].database = null; },
    receipt => { receipt.trials[0].client.connectionAttempts += 1; },
    receipt => { receipt.trials[0].client.readyActors -= 1; },
    receipt => { receipt.trials[0].client.maxConnected -= 1; },
    receipt => { receipt.trials[0].client.http.statusCounts = { '200': 20 }; },
    receipt => { receipt.trials[0].client.http.failedRequests = 1; },
    receipt => { receipt.trials[0].client.http.requestBodyBytes = 0; },
    receipt => { receipt.trials[0].client.initialSyncMs[0] = null; },
    receipt => { receipt.trials[0].client.rounds[2].actualOffsetMs = 15999; },
    receipt => { receipt.trials[0].client.rounds[1].completedActors = 0; },
    receipt => { receipt.trials[0].client.rounds.pop(); },
    receipt => { receipt.trials[0].client.final.editCount = 59; },
    receipt => { receipt.trials[0].client.metrics.wallMs = 15999; },
    receipt => { receipt.trials[0].server.metrics.cpuUserMicros = -1; },
    receipt => { receipt.trials[0].server.metrics.sampledRssPeakBytes = 100; },
    receipt => { receipt.trials[0].server.metrics.sampleCount = 0; },
    receipt => { receipt.trials[0].server.metrics.wallMs = NaN; },
    receipt => { receipt.trials[0].server.persistence.textSha256 = 'f'.repeat(64); },
    receipt => { receipt.trials[0].server.persistence.stateVectorSha256 = 'f'.repeat(64); },
    receipt => { receipt.trials[0].server.persistence.snapshotBytes = 0; },
    receipt => { receipt.trials[0].server.network.complete = false; },
    receipt => { receipt.trials[0].server.network.api.requestCount += 1; },
    receipt => { receipt.trials[0].server.network.api.connectionsOpened += 1; },
    receipt => {
      const api = receipt.trials[0].server.network.api;
      api.processingRequests = 1; api.requestPathCounts.PROCESSING = 1; api.requestCount += 1;
    },
    receipt => { receipt.trials[0].database.main.delta.xactCommit += 1; },
    receipt => { receipt.trials[0].database.main.statsResetAfter = '2026-01-01T00:00:01.000Z'; },
    receipt => { receipt.cleanup.postgresStopped = false; },
    receipt => { receipt.failure = { code: 'fixture_failure', phase: 'test' }; },
  ];
  for (const mutate of cases) {
    const receipt = receiptFixture(); mutate(receipt);
    assert.throws(() => validateReceipt(receipt), TypeError);
    assert.throws(() => summarizeReceipt(receipt), TypeError);
  }
});

test('receipt rejects fields that could export credentials, paths, raw messages or unsupported measurements', () => {
  const cases = [
    receipt => { receipt.token = 'must-not-export'; },
    receipt => { receipt.source.env = { SECRET: 'must-not-export' }; },
    receipt => { receipt.environment.postgres.databaseUrl = 'postgresql://secret@localhost/live'; },
    receipt => { receipt.trials[0].client.http.headers = { Authorization: 'must-not-export' }; },
    receipt => { receipt.trials[0].client.websocket.payloads = ['must-not-export']; },
    receipt => { receipt.trials[0].server.network.api.requestPathCounts['GET /api/private-document-id'] = 1; },
    receipt => { receipt.trials[0].database.main.queryCount = 12; },
    receipt => { receipt.trials[0].server.metrics.browserRss = 0; },
    receipt => { receipt.scope.externalEndpoint = 'https://example.test/'; },
    receipt => { receipt.cleanup.temporaryDirectoryPath = '/private/path'; },
  ];
  for (const mutate of cases) {
    const receipt = receiptFixture(); mutate(receipt);
    assert.throws(() => validateReceipt(receipt), TypeError);
  }
});

test('failed receipts preserve bounded partial evidence without claiming successful completion', () => {
  const receipt = receiptFixture();
  receipt.status = 'failed'; receipt.source.dirty = true; receipt.environment.postgres = null;
  receipt.trials = [];
  receipt.failure = { code: 'sourceDirty', phase: 'preflight' };
  receipt.cleanup.temporaryDirectoryRemoved = false;
  assert.strictEqual(validateReceipt(receipt), receipt);
  assert.equal(summarizeReceipt(receipt).status, 'failed');

  const partial = receiptFixture();
  partial.status = 'failed'; partial.trials = partial.trials.slice(0, 1);
  partial.failure = { code: 'trialFailed', phase: 'actors' };
  const trial = partial.trials[0];
  trial.status = 'failed'; trial.failure = { code: 'actorTimeout', phase: 'rounds' };
  trial.server = null; trial.database = null;
  trial.client.status = 'failed'; trial.client.failure = { code: 'actorTimeout', phase: 'rounds', actorIndex: 2 };
  trial.client.initialSyncMs[2] = null; trial.client.final = null; trial.client.rounds = [];
  assert.strictEqual(validateReceipt(partial), partial);
  const summary = summarizeReceipt(partial);
  assert.equal(summary.trials[0].serverProcess, null);
  assert.equal(summary.trials[0].editCount, null);
  assert.equal(summary.trials[0].initialSyncMs.samples, 19);
  trial.client.failure.code = 'secret token or raw error text';
  assert.throws(() => validateReceipt(partial));
});
