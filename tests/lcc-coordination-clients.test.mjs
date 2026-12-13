import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { fork } from 'node:child_process';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { Server } from '../server/node_modules/@hocuspocus/server/dist/hocuspocus-server.esm.js';
import {
  ClientLoadError, createProtocolActor, httpCounters, payloadByteLength, requestConnectionTicket,
  runClients, validateRunMessage, websocketCounters,
} from '../scripts/lcc-load/clients.mjs';
import { fixture, PROFILE, SEED } from '../scripts/lcc-load/contract.mjs';

const runId = 'a'.repeat(24);
const documentId = '11111111-2222-4333-8444-555555555555';
const frontendOrigin = 'http://127.0.0.1';
const actor = { index: 0, userId: '00000000-0000-4000-8000-000000000001', token: 'a'.repeat(43) };
function instruction() {
  return { type: 'run', runId, cohort: 20, apiOrigin: 'http://127.0.0.1:5319', wsUrl: 'ws://127.0.0.1:5322/collaboration/ws',
    frontendOrigin, documentId, actors: Array.from({ length: 20 }, (_, index) => ({ index,
      userId: '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
      token: String(index).padStart(43, '0') })), fixture: fixture(20) };
}
function ticket(overrides = {}) {
  return { ticket: { token: 't'.repeat(43), documentId, role: 'EDITOR', expiresAt: new Date(Date.now() + 300_000).toISOString(),
    webSocketPath: '/collaboration/ws', ...overrides } };
}

test('driver accepts only complete fixture-bound cohorts and exact loopback destinations', () => {
  const input = instruction();
  const accepted = validateRunMessage(input, runId);
  input.actors[0].token = 'mutated';
  assert.notEqual(accepted.actors[0].token, input.actors[0].token);
  assert.ok(Object.isFrozen(accepted));
  assert.ok(Object.isFrozen(accepted.actors[0]));
  const invalid = [null, { ...instruction(), runId: 'b'.repeat(24) }, { ...instruction(), cohort: 2 },
    { ...instruction(), extra: true }, { ...instruction(), frontendOrigin: 'http://localhost' },
    { ...instruction(), documentId: [documentId] }, { ...instruction(), actors: [] },
    { ...instruction(), fixture: { ...fixture(20), sha256: '0'.repeat(64) } }];
  for (const apiOrigin of ['http://localhost:5319', 'http://2130706433:5319', 'http://127.0.0.1',
    'https://127.0.0.1:5319', 'http://user:pass@127.0.0.1:5319', 'http://127.0.0.1:5319/api', 'http://127.0.0.1:5319?x=1']) {
    invalid.push({ ...instruction(), apiOrigin });
  }
  for (const wsUrl of ['ws://127.0.0.1:5322/other', 'ws://127.0.0.1:5322/collaboration/ws?token=secret',
    'ws://localhost:5322/collaboration/ws', 'wss://127.0.0.1:5322/collaboration/ws']) invalid.push({ ...instruction(), wsUrl });
  for (const value of invalid) assert.throws(() => validateRunMessage(value, runId), ClientLoadError);
  for (const change of [actors => { actors[1].index = 0; }, actors => { actors[1].userId = actors[0].userId; },
    actors => { actors[1].token = actors[0].token; }, actors => { actors[1].token = ['a'.repeat(43)]; },
    actors => { actors[1].token = 'secret\r\nheader'; }]) {
    const value = instruction(); change(value.actors);
    assert.throws(() => validateRunMessage(value, runId), { code: 'invalid-actor' });
  }
});

test('WebSocket byte counting respects UTF-8, binary views and immutable payload sizes', () => {
  assert.equal(payloadByteLength('árvíz😀'), Buffer.byteLength('árvíz😀'));
  const backing = new Uint8Array(32);
  assert.equal(payloadByteLength(backing.subarray(8, 11)), 3);
  assert.equal(payloadByteLength(backing.buffer), 32);
  assert.equal(payloadByteLength(new Blob(['hello'])), 5);
  assert.throws(() => payloadByteLength({ byteLength: 100 }), ClientLoadError);
});

test('minimal-environment child exits when its controller disconnects before a command', { timeout: 10_000 }, async t => {
  const child = fork(new URL('../scripts/lcc-load/clients.mjs', import.meta.url), [], {
    cwd: tmpdir(), env: { LCC_RUN_ID: runId }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); });
  const exited = once(child, 'exit');
  const [message] = await once(child, 'message');
  assert.deepEqual(message, { type: 'ready', runId });
  child.disconnect();
  const [code] = await exited;
  assert.equal(code, 1);
});

async function listenHttp(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return 'http://127.0.0.1:' + server.address().port;
}

test('ticket requests use each bearer and count actual bodies without redirects or retries', async t => {
  let mode = 'success', requests = 0;
  const apiOrigin = await listenHttp(t, (request, response) => {
    requests++;
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/api/collaboration/documents/' + documentId + '/connection-ticket');
    assert.equal(request.headers.authorization, 'Bearer ' + actor.token);
    assert.equal(request.headers.origin, frontendOrigin);
    assert.equal(request.headers.cookie, undefined);
    let input = '';
    request.setEncoding('utf8'); request.on('data', chunk => { input += chunk; });
    request.on('end', () => {
      assert.equal(input, '{}');
      if (mode === 'redirect') { response.writeHead(302, { Location: apiOrigin + '/never-follow' }).end(); return; }
      response.setHeader('Content-Type', 'application/json');
      response.statusCode = 201;
      if (mode === 'length') { response.setHeader('Content-Length', 16385); response.end('x'); return; }
      if (mode === 'stream') { response.write('x'.repeat(16385)); response.end(); return; }
      if (mode === 'malformed') { response.end('{'); return; }
      if (mode === 'wrong-document') { response.end(JSON.stringify(ticket({ documentId: 'different' }))); return; }
      if (mode === 'expired') { response.end(JSON.stringify(ticket({ expiresAt: '2020-01-01T00:00:00Z' }))); return; }
      response.end(JSON.stringify(ticket()));
    });
  });
  const config = { apiOrigin, frontendOrigin, documentId };
  const success = httpCounters();
  assert.equal(await requestConnectionTicket(config, actor, success, AbortSignal.timeout(10_000)), 't'.repeat(43));
  assert.equal(success.requests, 1);
  assert.equal(success.requestBodyBytes, 2);
  assert.ok(success.responseBodyBytes > 0);
  assert.deepEqual(success.statusCounts, { 201: 1 });
  assert.equal(success.failedRequests, 0);
  for (mode of ['redirect', 'length', 'stream', 'malformed', 'wrong-document', 'expired']) {
    const counters = httpCounters();
    await assert.rejects(requestConnectionTicket(config, actor, counters, AbortSignal.timeout(10_000)), ClientLoadError);
    assert.equal(counters.requests, 1);
    assert.equal(counters.requestBodyBytes, 2);
    assert.equal(counters.failedRequests, 1);
    assert.equal(Object.values(counters.statusCounts).reduce((sum, count) => sum + count, 0), 1);
  }
  assert.equal(requests, 7);
});

test('ticket cancellation and denied credentials produce failed cohort evidence without fabricated success', async t => {
  const apiOrigin = await listenHttp(t, (_request, response) => response.writeHead(401).end());
  const input = { ...instruction(), apiOrigin };
  const result = await runClients(input);
  assert.equal(result.status, 'failed');
  assert.equal(result.readyActors, 0);
  assert.equal(result.connectionAttempts, 0);
  assert.equal(result.final, null);
  assert.deepEqual(result.rounds, []);
  assert.equal(result.failure.phase, 'ticket');
  assert.equal(result.http.requests, 20);
  assert.equal(result.http.failedRequests, 20);
  const encoded = JSON.stringify(result);
  assert.ok(!encoded.includes(documentId));
  for (const item of input.actors) { assert.ok(!encoded.includes(item.userId)); assert.ok(!encoded.includes(item.token)); }
  const controller = new AbortController(); controller.abort();
  const counters = httpCounters();
  await assert.rejects(requestConnectionTicket(input, actor, counters, controller.signal), { name: 'AbortError' });
  assert.equal(counters.requests, 0);
});

async function protocolFixture(t, { seed = SEED, rejectAuthentication = false } = {}) {
  const server = new Server({ address: '127.0.0.1', port: 0, quiet: true, stopOnSignals: false,
    async onAuthenticate({ token, requestHeaders, connectionConfig }) {
      assert.equal(requestHeaders.get('origin'), frontendOrigin);
      if (rejectAuthentication || !['a'.repeat(43), 'b'.repeat(43)].includes(token)) throw new Error('Synthetic ticket refused.');
      connectionConfig.readOnly = false;
      return {};
    },
    async onLoadDocument({ document }) { document.getText('synthetic-content').insert(0, seed); },
  });
  await server.listen();
  const clients = [];
  t.after(async () => { await Promise.allSettled(clients.map(client => client.close())); await server.destroy(); });
  return { clients, wsUrl: 'ws://127.0.0.1:' + server.httpServer.address().port + '/collaboration/ws' };
}

test('two actual provider actors converge through concurrent rounds and close their owned sockets', { timeout: 20_000 }, async t => {
  // Focused in-memory protocol correctness only: no 20/50/100 load receipt,
  // PostgreSQL evidence or shortened production benchmark schedule is emitted.
  const { clients, wsUrl } = await protocolFixture(t);
  const counters = websocketCounters();
  let attempts = 0, connected = 0, maximum = 0;
  for (let index = 0; index < 2; index++) clients.push(createProtocolActor({ index, wsUrl, frontendOrigin, documentId,
    ticket: (index ? 'b' : 'a').repeat(43), counters, signal: AbortSignal.timeout(10_000),
    onAttempt: () => { attempts++; }, onOpen: () => { connected++; maximum = Math.max(maximum, connected); },
    onClose: () => { connected--; } }));
  const synchronization = await Promise.all(clients.map(client => client.ready));
  assert.ok(synchronization.every(value => Number.isSafeInteger(value) && value >= 0));
  for (let round = 0; round < PROFILE.rounds; round++) {
    const completion = Promise.all(clients.map(client => client.prepareRound(round, 2)));
    for (const client of clients) client.insertRound(round);
    assert.ok((await completion).every(value => Number.isSafeInteger(value) && value >= 0));
  }
  const proofs = clients.map(client => client.proof(2));
  assert.deepEqual(proofs[0], proofs[1]);
  assert.equal(proofs[0].editCount, 6);
  assert.equal(attempts, 2);
  assert.equal(maximum, 2);
  assert.ok(counters.sentPayloadBytes > 0 && counters.receivedPayloadBytes > 0);
  assert.ok(counters.sentMessages > 0 && counters.receivedMessages > 0);
  await Promise.all(clients.map(client => client.close()));
  assert.equal(connected, 0);
});

for (const scenario of ['wrong-seed', 'authentication']) {
  test('actor fails closed on ' + scenario + ' without reconnecting', { timeout: 20_000 }, async t => {
    const { clients, wsUrl } = await protocolFixture(t, scenario === 'wrong-seed' ? { seed: 'incorrect' } : { rejectAuthentication: true });
    let attempts = 0;
    const client = createProtocolActor({ index: 0, wsUrl, frontendOrigin, documentId, ticket: 'a'.repeat(43),
      signal: AbortSignal.timeout(10_000), onAttempt: () => { attempts++; } });
    clients.push(client);
    await assert.rejects(client.ready, { code: scenario === 'wrong-seed' ? 'initial-content-mismatch' : 'authentication-failed' });
    await client.close();
    assert.equal(attempts, 1);
  });
}
