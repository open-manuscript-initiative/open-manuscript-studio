import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import test from 'node:test';
import * as Y from 'yjs';

import { digest } from '../scripts/lcc-load/contract.mjs';
import { ACCEPTED_MARKER, BLOCK_ID, FINAL_TEXT, INITIAL_TEXT, KEPT_MARKER, REMOVED_MARKER, SECTION_ID } from '../scripts/lcc-collaborative/fixture.mjs';
import { collaborativeWorkspace, createProcessingObserver, inspectPersistedSnapshot,
  validateOwnedConfig } from '../scripts/lcc-collaborative/server.mjs';

function configuration(mode = 'local', role = 'api') {
  const runId = 'a'.repeat(24), root = '/tmp/or-unit';
  const common = { LCC_COLLABORATIVE_RUN_ID: runId, LCC_COLLABORATIVE_ROLE: role,
    LCC_COLLABORATIVE_MODE: mode, LCC_COLLABORATIVE_ROOT: root,
    LCC_COLLABORATIVE_WORKSPACE: collaborativeWorkspace(root, role),
    LCC_COLLABORATIVE_ORIGIN: 'http://127.0.0.1:5317', NODE_ENV: 'test' };
  if (role !== 'api') return { ...common, VIVLIOSTYLE_CLI_JS: '/isolated/cli.js',
    VIVLIOSTYLE_EXECUTABLE_BROWSER: '/isolated/chrome', VIVLIOSTYLE_TIMEOUT_SECONDS: '120',
    TMPDIR: common.LCC_COLLABORATIVE_WORKSPACE,
    ...(mode === 'local' ? { LCC_PAIRING_TOKEN: 'c'.repeat(64),
      OMI_WORKSTATION_CPU_BUSY_PERCENT: '100', OMI_WORKSTATION_MIN_AVAILABLE_MIB: '256' } : {}) };
  const database = `omi_lcc_${runId}_collaborative_${mode}`;
  return { ...common, LCC_COLLABORATIVE_DOCUMENT_ID: 'd8cd9d62-aac0-42e5-bad0-04b25a82fa9d',
    DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/${database}`,
    IDENTITY_DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/${database}_id`,
    FRONTEND_ORIGIN: 'http://127.0.0.1:5317', INTEGRATION_MASTER_KEY: 'b'.repeat(64),
    MANUSCRIPT_COLLABORATION_ENABLED: 'true', COLLABORATION_WS_HOST: '127.0.0.1', COLLABORATION_WS_PORT: '54322',
    STUDIO_COMPUTE_MODE: mode === 'shared' ? 'shared' : 'coordination-only',
    ...(mode === 'shared' ? { PDF_WORKER_REQUIRED: 'true', PDF_WORKER_SOCKET: root + '/w.sock' } : {}) };
}

test('collaborative configuration binds the fixed browser origin, arm, document and owned database pair', () => {
  for (const mode of ['local', 'shared']) for (const role of ['api', 'worker-' + mode]) {
    const config = validateOwnedConfig(configuration(mode, role));
    assert.equal(config.role, role);
    assert.equal(config.mode, mode);
    assert.equal(config.origin, 'http://127.0.0.1:5317');
    assert.equal(config.workspace, collaborativeWorkspace(config.root, role));
    assert.doesNotMatch(JSON.stringify(config), /private-secret|postgresql|Bearer/);
  }
  assert.throws(() => collaborativeWorkspace('/tmp/or-unit', 'seed'));
  const environment = configuration('shared');
  for (const [name, value] of [
    ['LCC_COLLABORATIVE_RUN_ID', 'invalid'], ['LCC_COLLABORATIVE_ROLE', 'other'], ['LCC_COLLABORATIVE_MODE', 'baseline'],
    ['LCC_COLLABORATIVE_ROOT', 'relative'], ['LCC_COLLABORATIVE_ROOT', '/tmp/owned/../other'],
    ['LCC_COLLABORATIVE_WORKSPACE', '/tmp/or-unit/l'], ['LCC_COLLABORATIVE_DOCUMENT_ID', 'invalid'],
    ['LCC_COLLABORATIVE_ORIGIN', 'http://127.0.0.1'], ['LCC_COLLABORATIVE_ORIGIN', 'http://127.0.0.1:5318'],
    ['NODE_ENV', 'production'], ['FRONTEND_ORIGIN', 'https://live.example'], ['INTEGRATION_MASTER_KEY', 'short'],
    ['MANUSCRIPT_COLLABORATION_ENABLED', 'false'], ['COLLABORATION_WS_HOST', '0.0.0.0'],
    ['COLLABORATION_WS_PORT', '0'], ['COLLABORATION_WS_PORT', '65536'],
    ['STUDIO_COMPUTE_MODE', 'coordination-only'], ['PDF_WORKER_REQUIRED', 'false'], ['PDF_WORKER_SOCKET', '/run/live.sock'],
    ['PGOPTIONS', ''], ['NODE_OPTIONS', '--inspect'], ['DOTENV_CONFIG_PATH', '/private/.env'],
    ['STUDIO_REMOTE_RENDER_ENABLED', 'true'], ['VIVLIOSTYLE_CLI_JS', '/isolated/cli.js'],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', 'localhost')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', '127.1')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('_collaborative_shared', '_collaborative_local')],
    ['DATABASE_URL', environment.DATABASE_URL + '?host=remote.example'],
    ['IDENTITY_DATABASE_URL', environment.DATABASE_URL],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('54321', '54323')],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('private-secret', 'different')],
  ]) assert.throws(() => validateOwnedConfig({ ...environment, [name]: value }),
    { message: 'Invalid isolated collaborative configuration.' }, name);
});

test('workstation roles cannot inherit database credentials and local API cannot receive a renderer', () => {
  for (const mode of ['local', 'shared']) {
    const environment = configuration(mode, 'worker-' + mode);
    for (const [name, value] of [['DATABASE_URL', 'private'], ['IDENTITY_DATABASE_URL', 'private'],
      ['INTEGRATION_MASTER_KEY', 'b'.repeat(64)], ['LCC_COLLABORATIVE_MODE', mode === 'local' ? 'shared' : 'local'],
      ['VIVLIOSTYLE_CLI_JS', 'relative'], ['VIVLIOSTYLE_EXECUTABLE_BROWSER', 'relative'],
      ['VIVLIOSTYLE_TIMEOUT_SECONDS', '600'], ['TMPDIR', '/tmp'], ['MANUSCRIPT_COLLABORATION_ENABLED', 'true']]) {
      assert.throws(() => validateOwnedConfig({ ...environment, [name]: value }), undefined, name);
    }
  }
  for (const [name, value] of [['STUDIO_COMPUTE_MODE', 'shared'], ['PDF_WORKER_SOCKET', '/tmp/or-unit/w.sock'],
    ['PDF_WORKER_REQUIRED', 'true'], ['LCC_PAIRING_TOKEN', 'c'.repeat(64)]]) {
    assert.throws(() => validateOwnedConfig({ ...configuration(), [name]: value }));
  }
  for (const [name, value] of [['LCC_PAIRING_TOKEN', 'short'], ['OMI_WORKSTATION_CPU_BUSY_PERCENT', '90'],
    ['OMI_WORKSTATION_MIN_AVAILABLE_MIB', '128']]) {
    assert.throws(() => validateOwnedConfig({ ...configuration('local', 'worker-local'), [name]: value }));
  }
});

function fixtureDocument(t, { root = SECTION_ID, block = BLOCK_ID, text = INITIAL_TEXT } = {}) {
  const document = new Y.Doc();
  t.after(() => document.destroy());
  const paragraph = new Y.XmlElement('paragraph');
  paragraph.setAttribute('omiSectionId', root);
  paragraph.setAttribute('omiBlockId', block);
  const content = new Y.XmlText();
  content.insert(0, text);
  paragraph.insert(0, [content]);
  document.getXmlFragment(root).insert(0, [paragraph]);
  return { document, paragraph, content };
}

test('fresh persisted-state proof detects deletion-only edits that do not alter the state vector', async t => {
  const { document, content } = fixtureDocument(t);
  const before = Y.encodeStateAsUpdate(document);
  const vector = Y.encodeStateVector(document);
  await assert.rejects(inspectPersistedSnapshot(before), /fixed final fixture/);
  content.delete(0, REMOVED_MARKER.length + 1);
  assert.equal(content.toString(), FINAL_TEXT);
  assert.deepEqual(Y.encodeStateVector(document), vector);
  const update = Y.encodeStateAsUpdate(document);
  assert.notEqual(digest(Buffer.from(update)), digest(Buffer.from(before)));
  const proof = await inspectPersistedSnapshot(update);
  assert.deepEqual(proof, { valid: true, snapshotBytes: update.byteLength,
    updateSha256: digest(Buffer.from(update)), stateVectorSha256: digest(Buffer.from(vector)),
    textSha256: digest(FINAL_TEXT), rootIds: [SECTION_ID], blockIds: [BLOCK_ID],
    markerCounts: { OMIKP: 1, OMIAC: 1, OMIRM: 0 } });
  assert.doesNotMatch(JSON.stringify(proof), /Synthetic collaborative publication proof/);
});

test('persistence inspection rejects unrelated roots, block identities, marks and extra/missing text', async t => {
  for (const [name, options] of [['root', { root: 'other' }], ['block', { block: 'other' }],
    ['missing', { text: 'Synthetic collaborative publication proof ' + KEPT_MARKER }],
    ['extra', { text: FINAL_TEXT + ' ' + ACCEPTED_MARKER }]]) {
    const { document } = fixtureDocument(t, { text: FINAL_TEXT, ...options });
    await assert.rejects(inspectPersistedSnapshot(Y.encodeStateAsUpdate(document)), undefined, name);
  }
  const extra = fixtureDocument(t, { text: FINAL_TEXT });
  extra.document.getText('unexpected-root').insert(0, 'unrelated');
  await assert.rejects(inspectPersistedSnapshot(Y.encodeStateAsUpdate(extra.document)), /roots/);
  const formatted = fixtureDocument(t, { text: FINAL_TEXT });
  formatted.content.format(0, 3, { bold: {} });
  await assert.rejects(inspectPersistedSnapshot(Y.encodeStateAsUpdate(formatted.document)), /block structure/);
  await assert.rejects(inspectPersistedSnapshot(new Uint8Array()), /Invalid collaborative snapshot/);
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolveClosed => { server.close(resolveClosed); server.closeAllConnections(); }));
  return server.address().port;
}

function send(port, method, path, body = '') {
  return new Promise((resolveResponse, reject) => {
    const outgoing = request({ host: '127.0.0.1', port, method, path,
      headers: { 'Content-Length': Buffer.byteLength(body) } }, response => {
      response.resume(); response.once('end', resolveResponse);
    });
    outgoing.once('error', reject);
    outgoing.end(body);
  });
}

test('passive real HTTP counts distinguish PDF submissions from CORS and workstation queue controls', async t => {
  const received = [];
  const server = createServer((incoming, response) => {
    const parts = [];
    incoming.on('data', chunk => parts.push(chunk));
    incoming.once('end', () => { received.push(Buffer.concat(parts).toString()); response.end('complete'); });
  });
  const observer = createProcessingObserver(server, 'worker-local');
  const port = await listen(t, server);
  for (const [method, path, body] of [['OPTIONS', '/render/pdf', ''], ['GET', '/capability', ''],
    ['POST', '/queue/reserve', ''], ['POST', '/render/pdf', 'actual complete request'],
    ['POST', '/queue/release', '']]) await send(port, method, path, body);
  assert.deepEqual(received, ['', '', '', 'actual complete request', '']);
  assert.deepEqual(observer.result(), { processingRequests: 1, renderRequests: 1 });
  assert.equal(observer.shutdownConfirmed(), true);
  observer.dispose();
});

test('worker-side validator checks count as processing, not as renders or queue controls', async t => {
  for (const [role, path] of [['worker-local', '/validate/press-connection'], ['worker-shared', '/v1/press-validation']]) {
    const server = createServer((incoming, response) => { incoming.resume(); response.end('complete'); });
    const observer = createProcessingObserver(server, role);
    const port = await listen(t, server);
    await send(port, 'POST', path, '{}');
    assert.deepEqual(observer.result(), { processingRequests: 1, renderRequests: 0 });
    observer.dispose();
  }
});

test('API counts all remote processing attempts and failed workers cannot confirm cleanup', async t => {
  const server = createServer((incoming, response) => { incoming.resume(); response.end('complete'); });
  const observer = createProcessingObserver(server, 'api');
  const port = await listen(t, server);
  await send(port, 'POST', '/api/collaboration/documents/private/connection-ticket', '{}');
  await send(port, 'GET', '/api/publication/compute-policy');
  await send(port, 'GET', '/api/v1/publication/compute-policy');
  await send(port, 'OPTIONS', '/api/publication/render/pdf');
  for (const path of ['/API/PUBLICATION/RENDER/PDF/', '/api/import/pdf?fileName=private',
    '/api/publication/validate/jats', '/api/publication/slice/pdf', '/api/publication/validate/press-connection',
    '/api/v1/publication/validate/press-connection']) await send(port, 'POST', path, '{}');
  assert.deepEqual(observer.result(), { processingRequests: 6, renderRequests: 1 });
  assert.doesNotMatch(JSON.stringify(observer.result()), /private/);
  const failed = createServer((incoming, response) => { incoming.resume(); response.writeHead(503).end(); });
  const failedObserver = createProcessingObserver(failed, 'worker-shared');
  const failedPort = await listen(t, failed);
  await send(failedPort, 'POST', '/v1/render', 'failed request');
  assert.deepEqual(failedObserver.result(), { processingRequests: 1, renderRequests: 1 });
  assert.equal(failedObserver.shutdownConfirmed(), false);
});

test('invalid child configuration fails before production startup without publishing credentials', async t => {
  const child = fork(new URL('../scripts/lcc-collaborative/server.mjs', import.meta.url), [], {
    execArgv: [], env: { ...configuration(), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk.toString()));
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  const exit = once(child, 'exit');
  const [message] = await once(child, 'message');
  assert.deepEqual(message, { type: 'failed', code: 'LCC_COLLABORATIVE_CONFIGURATION' });
  const [code] = await exit;
  assert.equal(code, 1);
  assert.equal(output.join(''), '');
});
