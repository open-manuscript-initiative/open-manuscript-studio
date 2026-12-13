import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { Agent, createServer, request } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';

import { createTrafficObserver, processingWorkspace, validateOwnedConfig } from '../scripts/lcc-processing/server.mjs';

function configuration(role = 'api-shared') {
  const runId = 'a'.repeat(24);
  const root = '/tmp/omi-processing-unit';
  const common = { LCC_PROCESSING_RUN_ID: runId, LCC_PROCESSING_ROLE: role,
    LCC_PROCESSING_ROOT: root, LCC_PROCESSING_WORKSPACE: processingWorkspace(root, role),
    LCC_PROCESSING_ORIGIN: 'http://127.0.0.1', NODE_ENV: 'test' };
  if (role.startsWith('worker-')) return { ...common,
    STUDIO_COMPUTE_MODE: role === 'worker-shared' ? 'shared' : 'coordination-only',
    VIVLIOSTYLE_CLI_JS: '/isolated/node_modules/@vivliostyle/cli/dist/cli.js',
    VIVLIOSTYLE_EXECUTABLE_BROWSER: '/isolated/chromium/chrome', VIVLIOSTYLE_TIMEOUT_SECONDS: '120',
    TMPDIR: common.LCC_PROCESSING_WORKSPACE,
    ...(role === 'worker-local' ? { LCC_PAIRING_TOKEN: 'c'.repeat(64),
      OMI_WORKSTATION_CPU_BUSY_PERCENT: '100', OMI_WORKSTATION_MIN_AVAILABLE_MIB: '256' } : {}) };
  const database = `omi_lcc_${runId}_processing`;
  return { ...common, FRONTEND_ORIGIN: 'http://127.0.0.1', INTEGRATION_MASTER_KEY: 'b'.repeat(64),
    DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/${database}`,
    IDENTITY_DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/${database}_id`,
    STUDIO_COMPUTE_MODE: role === 'api-shared' ? 'shared' : 'coordination-only',
    ...(role === 'api-shared' ? { PDF_WORKER_REQUIRED: 'true', PDF_WORKER_SOCKET: join(root, 'w.sock') } : {}) };
}

test('processing child accepts only its fixed role, owned paths and processing database pair', () => {
  for (const role of ['seed', 'api-shared', 'api-local', 'worker-shared', 'worker-local']) {
    const config = validateOwnedConfig(configuration(role));
    assert.equal(config.role, role);
    assert.equal(config.workspace, processingWorkspace(config.root, role));
    assert.equal(config.socketPath, join(config.root, 'w.sock'));
    assert.doesNotMatch(JSON.stringify(config), /private-secret|Bearer/);
  }
  assert.deepEqual(['seed', 'api-shared', 'api-local', 'worker-shared', 'worker-local']
    .map(role => processingWorkspace('/tmp/op-abcdef', role)),
  ['/tmp/op-abcdef/s', '/tmp/op-abcdef/a', '/tmp/op-abcdef/b', '/tmp/op-abcdef/w', '/tmp/op-abcdef/l']);
  assert.throws(() => processingWorkspace('/tmp/op-abcdef', 'other'));
  const environment = configuration();
  for (const [name, value] of [
    ['LCC_PROCESSING_RUN_ID', 'invalid'], ['LCC_PROCESSING_ROLE', 'other'],
    ['LCC_PROCESSING_ROOT', 'relative'], ['LCC_PROCESSING_ROOT', '/tmp/own/../other'],
    ['LCC_PROCESSING_WORKSPACE', '/tmp/other/api-shared'], ['LCC_PROCESSING_ORIGIN', 'https://live.example'],
    ['NODE_ENV', 'production'], ['FRONTEND_ORIGIN', 'https://live.example'],
    ['STUDIO_COMPUTE_MODE', 'coordination-only'], ['PDF_WORKER_REQUIRED', 'false'],
    ['PDF_WORKER_SOCKET', '/run/live-worker.sock'], ['INTEGRATION_MASTER_KEY', 'short'],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', 'localhost')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', '127.1')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('_processing', '_20')],
    ['DATABASE_URL', environment.DATABASE_URL + '?host=remote.example'],
    ['IDENTITY_DATABASE_URL', environment.DATABASE_URL],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('54321', '54322')],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('private-secret', 'different')],
    ['MANUSCRIPT_COLLABORATION_ENABLED', 'true'], ['STUDIO_REMOTE_RENDER_ENABLED', 'true'],
    ['PGOPTIONS', ''], ['NODE_OPTIONS', '--inspect'], ['DOTENV_CONFIG_PATH', '/private/.env'],
  ]) assert.throws(() => validateOwnedConfig({ ...environment, [name]: value }),
    { message: 'Invalid isolated processing configuration.' }, name);
});

test('workers cannot inherit API credentials and local API cannot receive a renderer or socket', () => {
  for (const role of ['worker-shared', 'worker-local']) {
    const environment = configuration(role);
    for (const [name, value] of [['DATABASE_URL', 'private'], ['IDENTITY_DATABASE_URL', 'private'],
      ['INTEGRATION_MASTER_KEY', 'a'.repeat(64)], ['VIVLIOSTYLE_CLI_JS', 'relative-cli.js'],
      ['VIVLIOSTYLE_EXECUTABLE_BROWSER', 'relative-browser'], ['VIVLIOSTYLE_TIMEOUT_SECONDS', '600'],
      ['TMPDIR', '/tmp'], ['VIVLIOSTYLE_BIN', '/unmatched/vivliostyle'], ['PDF_WORKER_SOCKET', '/run/live.sock']]) {
      assert.throws(() => validateOwnedConfig({ ...environment, [name]: value }),
        { message: 'Invalid isolated processing configuration.' }, role + ':' + name);
    }
  }
  for (const [name, value] of [['PDF_WORKER_SOCKET', '/tmp/omi-processing-unit/w.sock'],
    ['VIVLIOSTYLE_CLI_JS', '/isolated/cli.js'], ['VIVLIOSTYLE_EXECUTABLE_BROWSER', '/isolated/chrome'],
    ['STUDIO_COMPUTE_MODE', 'shared']]) {
    assert.throws(() => validateOwnedConfig({ ...configuration('api-local'), [name]: value }));
  }
  for (const [name, value] of [['LCC_PAIRING_TOKEN', 'short'], ['OMI_WORKSTATION_CPU_BUSY_PERCENT', '90'],
    ['OMI_WORKSTATION_MIN_AVAILABLE_MIB', '128']]) {
    assert.throws(() => validateOwnedConfig({ ...configuration('worker-local'), [name]: value }));
  }
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolveClosed => { server.close(resolveClosed); server.closeAllConnections(); }));
  return { host: '127.0.0.1', port: server.address().port };
}

function send(destination, method, path, body, agent, { chunked = false } = {}) {
  return new Promise((resolveResponse, reject) => {
    const outgoing = request({ ...destination, method, path, agent, headers: {
      ...(body !== undefined && !chunked ? { 'Content-Length': Buffer.byteLength(body) } : {}),
      'Content-Type': 'application/octet-stream', Authorization: 'Bearer private-test-token',
    } }, response => {
      const parts = [];
      response.on('data', chunk => parts.push(chunk));
      response.once('end', () => resolveResponse(Buffer.concat(parts).toString()));
    });
    outgoing.once('error', reject);
    if (chunked) outgoing.write(body);
    outgoing.end(chunked ? undefined : body);
  });
}

test('repeated passive TCP windows exclude setup bytes and preserve complete bodies and closed-socket deltas', async t => {
  const bodies = [];
  let observedSocket;
  const server = createServer((incoming, response) => {
    const parts = [];
    incoming.on('data', chunk => parts.push(chunk));
    incoming.once('end', () => { bodies.push(Buffer.concat(parts).toString()); response.end('complete-response'); });
  });
  server.on('connection', socket => { observedSocket = socket; });
  const observer = createTrafficObserver(server, 'api-shared');
  const destination = await listen(t, server);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  await send(destination, 'POST', '/setup?secret=hidden', 'setup-body', agent);
  const before = { read: observedSocket.bytesRead, written: observedSocket.bytesWritten };
  observer.start();
  assert.equal(await send(destination, 'GET', '/api/v1/publication/compute-policy', undefined, agent), 'complete-response');
  assert.equal(await send(destination, 'POST', '/api/publication/render/pdf', '{"html":"synthetic"}', agent), 'complete-response');
  const first = observer.finish();
  assert.deepEqual(first, { requests: 2, renderRequests: 1, controlRequests: 1, otherRequests: 0,
    requestBodyBytesDeclared: Buffer.byteLength('{"html":"synthetic"}'), connections: 1,
    bytesRead: observedSocket.bytesRead - before.read, bytesWritten: observedSocket.bytesWritten - before.written,
    complete: true });
  assert.ok(first.bytesRead > first.requestBodyBytesDeclared);
  assert.ok(first.bytesWritten > 0);
  const secondBefore = { read: observedSocket.bytesRead, written: observedSocket.bytesWritten };
  observer.start();
  await send(destination, 'POST', '/api/publication/render/pdf?private=hidden', 'other-body', agent);
  const closed = once(observedSocket, 'close');
  agent.destroy();
  await closed;
  const second = observer.finish();
  assert.equal(second.requests, 1);
  assert.equal(second.renderRequests, 0);
  assert.equal(second.otherRequests, 1);
  assert.equal(second.requestBodyBytesDeclared, 10);
  assert.equal(second.bytesRead, observedSocket.bytesRead - secondBefore.read);
  assert.equal(second.bytesWritten, observedSocket.bytesWritten - secondBefore.written);
  assert.equal(second.complete, true);
  assert.deepEqual(bodies, ['setup-body', '', '{"html":"synthetic"}', 'other-body']);
  assert.equal(observer.shutdownConfirmed(), true);
  assert.doesNotMatch(JSON.stringify([first, second]), /private-test-token|hidden|synthetic|setup-body/);
});

test('shared worker HTTP path records raw HTML declared bytes and actual transport framing', async t => {
  let received, socket;
  const server = createServer((incoming, response) => {
    const parts = [];
    incoming.on('data', chunk => parts.push(chunk));
    incoming.once('end', () => { received = Buffer.concat(parts).toString(); response.end('synthetic-response'); });
  });
  server.on('connection', value => { socket = value; });
  const observer = createTrafficObserver(server, 'worker-shared');
  const destination = await listen(t, server);
  observer.start();
  const html = '<html><body>Exact synthetic bytes.</body></html>';
  await send(destination, 'POST', '/v1/render', html, false);
  if (!socket.destroyed) await once(socket, 'close');
  const result = observer.finish();
  assert.equal(received, html);
  assert.equal(result.requests, 1);
  assert.equal(result.renderRequests, 1);
  assert.equal(result.controlRequests, 0);
  assert.equal(result.requestBodyBytesDeclared, Buffer.byteLength(html));
  assert.equal(result.bytesRead, socket.bytesRead);
  assert.equal(result.bytesWritten, socket.bytesWritten);
  assert.ok(result.bytesRead > result.requestBodyBytesDeclared);
  assert.equal(result.complete, true);
});

test('local control is exactly the pairing capability and chunked data never becomes declared-length evidence', async t => {
  const server = createServer((incoming, response) => {
    incoming.resume();
    incoming.once('end', () => response.end('complete'));
  });
  const observer = createTrafficObserver(server, 'worker-local');
  const destination = await listen(t, server);
  observer.start();
  await send(destination, 'GET', '/capability', undefined, false);
  await send(destination, 'GET', '/resources', undefined, false);
  await send(destination, 'POST', '/render/pdf', 'chunked-body', false, { chunked: true });
  const result = observer.finish();
  assert.equal(result.controlRequests, 1);
  assert.equal(result.otherRequests, 1);
  assert.equal(result.renderRequests, 1);
  assert.equal(result.requests, 3);
  assert.equal(result.requestBodyBytesDeclared, 0);
  assert.equal(result.complete, false);
});

test('failed or disconnected renders never confirm worker cleanup from listener closure alone', async t => {
  let pendingResponse;
  const server = createServer((incoming, response) => {
    incoming.resume();
    pendingResponse = response;
    if (incoming.url === '/v1/render') response.writeHead(422).end('failure');
  });
  const observer = createTrafficObserver(server, 'worker-shared');
  const destination = await listen(t, server);
  await send(destination, 'POST', '/v1/render', 'invalid', false);
  assert.equal(observer.shutdownConfirmed(), false);

  const hanging = createServer((incoming, response) => { incoming.resume(); pendingResponse = response; });
  const hangingObserver = createTrafficObserver(hanging, 'worker-local');
  const hangingDestination = await listen(t, hanging);
  const accepted = once(hanging, 'request');
  const client = request({ ...hangingDestination, method: 'POST', path: '/render/pdf', headers: { 'Content-Length': 2 } });
  client.on('error', () => {});
  client.end('{}');
  await accepted;
  assert.throws(() => hangingObserver.start(), /observation boundary/);
  const closed = once(pendingResponse, 'close');
  client.destroy();
  await closed;
  assert.equal(hangingObserver.shutdownConfirmed(), false);
});

test('invalid child configuration fails before production imports without exposing raw errors', async t => {
  const child = fork(new URL('../scripts/lcc-processing/server.mjs', import.meta.url), [], {
    execArgv: [], env: { ...configuration(), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk.toString()));
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  const exit = once(child, 'exit');
  const [message] = await once(child, 'message');
  assert.deepEqual(message, { type: 'failed', code: 'LCC_PROCESSING_CONFIGURATION' });
  const [code] = await exit;
  assert.equal(code, 1);
  assert.equal(output.join(''), '');
});
