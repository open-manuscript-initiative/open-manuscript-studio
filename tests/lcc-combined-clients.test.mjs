import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { Server } from '../server/node_modules/@hocuspocus/server/dist/hocuspocus-server.esm.js';
import { createCombinedGates, validateCombinedRunMessage } from '../scripts/lcc-combined/clients.mjs';
import { ClientLoadError, runClients } from '../scripts/lcc-load/clients.mjs';
import { fixture, SEED, validateClientResult, verifyContent } from '../scripts/lcc-load/contract.mjs';

const runId = 'c'.repeat(24);
const documentId = '11111111-2222-4333-8444-555555555555';
const frontendOrigin = 'http://127.0.0.1';
const identity = { runId, cohort: 20, mode: 'shared' };
const ready = { readyActors: 20, maxConnected: 20, connectionAttempts: 20 };
const control = type => ({ type, ...identity });
function instruction(mode = 'shared') {
  return { type: 'run', runId, cohort: 20, mode, apiOrigin: 'http://127.0.0.1:5319',
    wsUrl: 'ws://127.0.0.1:5322/collaboration/ws', frontendOrigin, documentId,
    actors: Array.from({ length: 20 }, (_, index) => ({ index,
      userId: '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
      token: String(index).padStart(43, '0') })), fixture: fixture(20) };
}

test('combined instructions add only a bound mode and retain the original full-cohort validator', async () => {
  for (const mode of ['baseline', 'shared', 'local']) {
    const accepted = validateCombinedRunMessage(instruction(mode), runId);
    assert.equal(accepted.mode, mode);
    assert.equal(accepted.instruction.mode, undefined);
    assert.ok(Object.isFrozen(accepted.instruction.actors));
  }
  for (const invalid of [null, { ...instruction(), mode: 'remote' }, { ...instruction(), mode: ['shared'] },
    { ...instruction(), extra: true }, { ...instruction(), cohort: 2 },
    { ...instruction(), apiOrigin: 'https://example.test' }, { ...instruction(), runId: 'd'.repeat(24) }]) {
    assert.throws(() => validateCombinedRunMessage(invalid, runId), ClientLoadError);
  }
  const { instruction: input } = validateCombinedRunMessage(instruction(), runId);
  for (const invalid of [null, { timeoutMs: 1 }, { afterReady: true }, { afterRound: null }]) {
    await assert.rejects(runClients(input, undefined, invalid), { code: 'invalid-lifecycle' });
  }
});

test('one-shot gates bind both controls to actual readiness and completed first-round observations', async () => {
  const events = [];
  const gates = createCombinedGates(identity, event => { events.push(event); });
  const signal = new AbortController().signal;
  const waitingReady = gates.afterReady(ready, signal);
  assert.deepEqual(events, [{ type: 'cohort-ready', ...ready, ...identity }]);
  gates.receive(control('release'));
  await waitingReady;
  const round = { round: 0, completedActors: 20, elapsedMs: 37 };
  const waitingRound = gates.afterRound(round, signal);
  assert.deepEqual(events[1], { type: 'round-complete', ...round, ...identity });
  gates.receive(control('resume'));
  await waitingRound;
  await gates.afterRound({ round: 1, completedActors: 20, elapsedMs: 11 }, signal);
  await gates.afterRound({ round: 2, completedActors: 20, elapsedMs: 13 }, signal);
  gates.finish();
  assert.equal(events.length, 2);
  // This is a gate contract test; it creates no completed workload receipt.
});

test('early, wrong-identity, duplicate and unexpected controls fail closed', async () => {
  const fresh = () => createCombinedGates(identity, () => {});
  assert.throws(() => fresh().receive(control('release')), { code: 'combined-control-invalid' });
  const badControls = [control('resume'), { ...control('release'), runId: 'd'.repeat(24) },
    { ...control('release'), cohort: 50 }, { ...control('release'), mode: 'local' },
    { ...control('release'), extra: 'private-unexpected-field' }];
  for (const message of badControls) {
    const gates = fresh(), signal = new AbortController().signal;
    const pending = gates.afterReady(ready, signal);
    const rejected = assert.rejects(pending, { code: 'combined-control-invalid' });
    assert.throws(() => gates.receive(message), { code: 'combined-control-invalid' });
    await rejected;
  }
  for (const duplicate of ['release', 'resume']) {
    const gates = fresh(), signal = new AbortController().signal;
    const pending = gates.afterReady(ready, signal);
    gates.receive(control('release')); await pending;
    if (duplicate === 'resume') {
      const round = gates.afterRound({ round: 0, completedActors: 20, elapsedMs: 1 }, signal);
      gates.receive(control('resume')); await round;
    }
    assert.throws(() => gates.receive(control(duplicate)), { code: 'combined-control-invalid' });
  }
});

async function cohortFixture(t) {
  const input = validateCombinedRunMessage(instruction(), runId).instruction;
  const tokens = new Set(input.actors.map(actor => actor.token));
  let document;
  const server = new Server({ address: '127.0.0.1', port: 0, quiet: true, stopOnSignals: false,
    async onAuthenticate({ token, requestHeaders, connectionConfig }) {
      assert.equal(requestHeaders.get('origin'), frontendOrigin);
      if (!tokens.has(token)) throw new Error('Synthetic ticket refused.');
      connectionConfig.readOnly = false;
      return {};
    },
    async onLoadDocument({ document: loaded }) {
      loaded.getText('synthetic-content').insert(0, SEED);
      document = loaded;
    },
  });
  await server.listen();
  const api = createServer((request, response) => {
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/api/collaboration/documents/' + documentId + '/connection-ticket');
    assert.equal(request.headers.origin, frontendOrigin);
    const token = request.headers.authorization?.slice('Bearer '.length);
    assert.ok(tokens.has(token));
    request.resume();
    request.once('end', () => response.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      ticket: { token, documentId, role: 'EDITOR', expiresAt: new Date(Date.now() + 300_000).toISOString(),
        webSocketPath: '/collaboration/ws' },
    })));
  });
  api.listen(0, '127.0.0.1');
  await once(api, 'listening');
  t.after(async () => {
    await new Promise(resolve => { api.close(resolve); api.closeAllConnections(); });
    await server.destroy();
  });
  // Real protocol actors against a small isolated test authority. These tests
  // intentionally abort and produce no completed PostgreSQL/load evidence.
  return { input: { ...input, apiOrigin: 'http://127.0.0.1:' + api.address().port,
    wsUrl: 'ws://127.0.0.1:' + server.httpServer.address().port + '/collaboration/ws' },
  text: () => document.getText('synthetic-content').toString() };
}

test('all actors synchronize before an awaited ready hook, and abort defeats an unsettled hook', { timeout: 15_000 }, async t => {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const fixture = await cohortFixture(t);
  const observed = Promise.withResolvers(), held = Promise.withResolvers();
  const running = runClients(fixture.input, controller.signal, {
    afterReady(info, signal) { assert.equal(signal.aborted, false); observed.resolve(info); return held.promise; },
  });
  assert.deepEqual(await observed.promise, ready);
  assert.equal(fixture.text(), SEED);
  controller.abort(new ClientLoadError('test-cancelled', 'trial'));
  const result = await running;
  assert.equal(result.status, 'failed');
  assert.equal(result.failure.code, 'test-cancelled');
  assert.deepEqual(result.rounds, []);
  assert.equal(fixture.text(), SEED);
  held.reject(new Error('private late callback detail'));
  await delay(0);
  validateClientResult(result, 20);
  assert.ok(!JSON.stringify(result).includes('private late callback detail'));
});

test('round elapsed time is finalized before the hook and excludes the held renderer-verification gate', { timeout: 15_000 }, async t => {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const fixture = await cohortFixture(t);
  const observed = Promise.withResolvers();
  const running = runClients(fixture.input, controller.signal, {
    afterRound(info) { observed.resolve(info); return new Promise(() => {}); },
  });
  const round = await observed.promise;
  assert.deepEqual(Object.keys(round).sort(), ['completedActors', 'elapsedMs', 'round']);
  assert.equal(round.round, 0);
  assert.equal(round.completedActors, 20);
  assert.equal(verifyContent(fixture.text(), 20, 1).editCount, 20);
  await delay(100);
  controller.abort(new ClientLoadError('test-cancelled', 'trial'));
  const result = await running;
  assert.equal(result.rounds.length, 1);
  assert.equal(result.rounds[0].elapsedMs, round.elapsedMs);
  assert.ok(result.metrics.wallMs >= round.elapsedMs + 90);
  assert.equal(result.status, 'failed');
  validateClientResult(result, 20);
});

function forkCombined(t) {
  const child = fork(new URL('../scripts/lcc-combined/clients.mjs', import.meta.url), [], {
    cwd: tmpdir(), env: { LCC_RUN_ID: runId }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
  });
  return { child, exited };
}

test('combined IPC holds real actors at both gates and rejects a duplicate resume without leaking credentials', { timeout: 20_000 }, async t => {
  const fixture = await cohortFixture(t);
  const { child, exited } = forkCombined(t);
  const [initial] = await once(child, 'message');
  assert.deepEqual(initial, { type: 'ready', runId });
  let next = once(child, 'message');
  child.send({ ...fixture.input, mode: 'shared' });
  const [cohort] = await next;
  assert.deepEqual(cohort, { type: 'cohort-ready', ...identity, ...ready });
  assert.equal(fixture.text(), SEED);
  next = once(child, 'message');
  child.send(control('release'));
  const [round] = await next;
  assert.equal(round.type, 'round-complete');
  assert.equal(round.round, 0);
  assert.equal(round.completedActors, 20);
  assert.equal(verifyContent(fixture.text(), 20, 1).editCount, 20);
  next = once(child, 'message');
  child.send(control('resume'));
  child.send(control('resume'));
  const [completed] = await next;
  assert.deepEqual(Object.keys(completed).sort(), ['cohort', 'mode', 'result', 'runId', 'type']);
  assert.equal(completed.type, 'result');
  assert.equal(completed.mode, 'shared');
  assert.equal(completed.result.status, 'failed');
  assert.equal(completed.result.failure.code, 'combined-control-invalid');
  assert.equal(completed.result.rounds[0].elapsedMs, round.elapsedMs);
  validateClientResult(completed.result, 20);
  const encoded = JSON.stringify([cohort, round, completed]);
  for (const actor of fixture.input.actors) {
    assert.ok(!encoded.includes(actor.token));
    assert.ok(!encoded.includes(actor.userId));
  }
  assert.ok(!encoded.includes(documentId));
  assert.equal((await exited)[0], 1);
});

test('combined child exits promptly when the controller disconnects before its run', { timeout: 10_000 }, async t => {
  const { child, exited } = forkCombined(t);
  await once(child, 'message');
  child.disconnect();
  assert.equal((await exited)[0], 1);
});
