import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request, Agent } from 'node:http';
import net from 'node:net';
import { fork } from 'node:child_process';
import test from 'node:test';

import { createNetworkObserver, validateOwnedConfig } from '../scripts/lcc-load/server.mjs';

function configuration() {
  const runId = 'a'.repeat(24);
  return { LCC_RUN_ID: runId, LCC_COHORT: '20', LCC_DOCUMENT_ID: 'd8cd9d62-aac0-42e5-bad0-04b25a82fa9d',
    DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/omi_lcc_${runId}_20`,
    IDENTITY_DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/omi_lcc_${runId}_20_id`,
    NODE_ENV: 'test', STUDIO_COMPUTE_MODE: 'coordination-only', FRONTEND_ORIGIN: 'http://127.0.0.1',
    MANUSCRIPT_COLLABORATION_ENABLED: 'true', COLLABORATION_WS_HOST: '127.0.0.1',
    COLLABORATION_WS_PORT: '54322', INTEGRATION_MASTER_KEY: 'b'.repeat(64) };
}

test('backend accepts only the controller-shaped loopback database pair and test policy', () => {
  const environment = configuration();
  assert.deepEqual(validateOwnedConfig(environment), { runId: 'a'.repeat(24), cohort: 20,
    documentId: environment.LCC_DOCUMENT_ID, origin: 'http://127.0.0.1' });
  for (const [name, value] of [
    ['LCC_RUN_ID', 'invalid'], ['LCC_COHORT', '21'], ['LCC_COHORT', '020'], ['LCC_DOCUMENT_ID', 'not-a-uuid'],
    ['NODE_ENV', 'production'], ['STUDIO_COMPUTE_MODE', 'shared'], ['FRONTEND_ORIGIN', 'https://studio.example'],
    ['MANUSCRIPT_COLLABORATION_ENABLED', 'false'], ['COLLABORATION_WS_HOST', '0.0.0.0'],
    ['COLLABORATION_WS_PORT', '0'], ['COLLABORATION_WS_PORT', '65536'], ['INTEGRATION_MASTER_KEY', 'short'],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', 'localhost')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', '127.1')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', 'example.org')],
    ['DATABASE_URL', environment.DATABASE_URL + '?host=example.org'],
    ['DATABASE_URL', environment.DATABASE_URL + '#fragment'],
    ['DATABASE_URL', environment.DATABASE_URL.replace('_20', '_50')],
    ['IDENTITY_DATABASE_URL', environment.DATABASE_URL],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('54321', '54323')],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('private-secret', 'different')],
  ]) {
    assert.throws(() => validateOwnedConfig({ ...environment, [name]: value }),
      { message: 'Invalid isolated benchmark configuration.' }, name);
  }
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return server.address().port;
}

function post(port, path, body, agent) {
  return new Promise((resolveResponse, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, path, agent, method: 'POST', headers: {
      'Content-Length': Buffer.byteLength(body), 'Content-Type': 'application/json', Authorization: 'Bearer fixture-private-token',
    } }, response => { response.resume(); response.once('end', resolveResponse); });
    outgoing.once('error', reject);
    outgoing.end(body);
  });
}

test('passive real HTTP observation excludes setup and retains closed socket deltas without reading bodies', async t => {
  const bodies = [];
  let observedSocket;
  const server = createServer((incoming, response) => {
    const chunks = [];
    incoming.on('data', chunk => chunks.push(chunk));
    incoming.once('end', () => { bodies.push(Buffer.concat(chunks).toString()); response.writeHead(204).end(); });
  });
  server.on('connection', socket => { observedSocket = socket; });
  const observer = createNetworkObserver();
  observer.attach(server, 'api');
  const port = await listen(t, server);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  await post(port, '/setup?private=not-reported', '{"setup":true}', agent);
  const before = { read: observedSocket.bytesRead, written: observedSocket.bytesWritten };
  observer.start();
  await post(port, '/api/collaboration/documents/private-document-id/connection-ticket?secret=hidden', '{"synthetic":true}', agent);
  const closed = once(observedSocket, 'close');
  agent.destroy();
  await closed;
  const report = observer.stop();
  assert.equal(observer.stop(), report);
  assert.equal(report.complete, true);
  assert.deepEqual(bodies, ['{"setup":true}', '{"synthetic":true}']);
  assert.equal(report.api.connectionsObserved, 1);
  assert.equal(report.api.connectionsOpened, 0);
  assert.equal(report.api.bytesRead, observedSocket.bytesRead - before.read);
  assert.equal(report.api.bytesWritten, observedSocket.bytesWritten - before.written);
  assert.ok(report.api.bytesRead > Buffer.byteLength(bodies[1]));
  assert.equal(report.api.requestCount, 1);
  assert.equal(report.api.processingRequests, 0);
  assert.deepEqual(report.api.requestPathCounts, { 'POST /api/collaboration/documents/:documentId/connection-ticket': 1 });
  assert.equal(report.websocket.connectionsObserved, 0);
  assert.doesNotMatch(JSON.stringify(report), /private-document-id|fixture-private-token|synthetic|setup|hidden/);
});

test('passive observation counts upgrade bytes and compute attempts using only fixed labels', async t => {
  const server = createServer((incoming, response) => { incoming.resume(); response.writeHead(204).end(); });
  server.on('upgrade', (_request, socket) => {
    socket.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  const observer = createNetworkObserver();
  observer.attach(server, 'websocket');
  const port = await listen(t, server);
  observer.start();
  const socket = net.connect(port, '127.0.0.1');
  socket.resume();
  const upgraded = once(socket, 'close');
  socket.end('GET /collaboration/ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  await upgraded;
  for (const path of ['/API/PUBLICATION/RENDER/PDF/', '/api/import/pdf', '/private-unknown?token=hidden']) {
    await post(port, path, '{}', false);
  }
  const report = observer.stop();
  assert.equal(report.complete, true);
  assert.equal(report.websocket.connectionsOpened, 4);
  assert.equal(report.websocket.connectionsObserved, 4);
  assert.ok(report.websocket.bytesRead > 0);
  assert.ok(report.websocket.bytesWritten > 0);
  assert.equal(report.websocket.requestCount, 3);
  assert.equal(report.websocket.upgradeCount, 1);
  assert.equal(report.websocket.processingRequests, 2);
  assert.deepEqual(report.websocket.requestPathCounts, { OTHER: 1, PROCESSING: 2, 'UPGRADE /collaboration/ws': 1 });
  assert.doesNotMatch(JSON.stringify(report), /private-unknown|token|hidden/);
});

test('policy GETs are controls while both validator POSTs count even on refusal', async t => {
  const server = createServer((incoming, response) => { incoming.resume(); response.writeHead(503).end(); });
  const observer = createNetworkObserver();
  observer.attach(server, 'api');
  const port = await listen(t, server);
  observer.start();
  for (const base of ['/api/publication', '/api/v1/publication']) {
    const response = await fetch('http://127.0.0.1:' + port + base + '/compute-policy');
    await response.body?.cancel();
    await post(port, base + '/validate/press-connection?private=hidden', '{}', false);
  }
  const { api } = observer.stop();
  assert.equal(api.processingRequests, 2);
  assert.deepEqual(api.requestPathCounts, {
    'GET /api/publication/compute-policy': 1, 'GET /api/v1/publication/compute-policy': 1, PROCESSING: 2,
  });
});

test('invalid child configuration exits with a sanitized IPC failure before any production import', async t => {
  const child = fork(new URL('../scripts/lcc-load/server.mjs', import.meta.url), ['seed'], {
    execArgv: [], env: { ...configuration(), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk.toString()));
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  const exit = once(child, 'exit');
  const [message] = await once(child, 'message');
  assert.deepEqual(message, { type: 'failed', code: 'LCC_SERVER_CONFIGURATION' });
  const [code] = await exit;
  assert.equal(code, 1);
  assert.equal(output.join(''), '');
});
