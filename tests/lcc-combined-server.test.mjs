import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import * as Y from 'yjs';

import { SEED, marker } from '../scripts/lcc-load/contract.mjs';
import { combinedWorkspace, validateOwnedConfig, watchAcceptedRound } from '../scripts/lcc-combined/server.mjs';

function configuration(mode = 'baseline', role = 'api', cohort = 20) {
  const runId = 'a'.repeat(24), root = '/tmp/oc-unit';
  const database = `omi_lcc_${runId}_combined_${cohort}_${mode}`;
  return { LCC_COMBINED_RUN_ID: runId, LCC_COMBINED_ROLE: role, LCC_COMBINED_COHORT: String(cohort),
    LCC_COMBINED_MODE: mode, LCC_COMBINED_ROOT: root, LCC_COMBINED_WORKSPACE: combinedWorkspace(root, role),
    LCC_COMBINED_DOCUMENT_ID: 'd8cd9d62-aac0-42e5-bad0-04b25a82fa9d',
    DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/${database}`,
    IDENTITY_DATABASE_URL: `postgresql://synthetic:private-secret@127.0.0.1:54321/${database}_id`,
    NODE_ENV: 'test', FRONTEND_ORIGIN: 'http://127.0.0.1', MANUSCRIPT_COLLABORATION_ENABLED: 'true',
    COLLABORATION_WS_HOST: '127.0.0.1', COLLABORATION_WS_PORT: '54322', INTEGRATION_MASTER_KEY: 'b'.repeat(64),
    STUDIO_COMPUTE_MODE: role === 'api' && mode === 'shared' ? 'shared' : 'coordination-only',
    ...(role === 'api' && mode === 'shared' ? { PDF_WORKER_REQUIRED: 'true', PDF_WORKER_SOCKET: root + '/w.sock' } : {}) };
}

test('combined child binds each arm/cohort to its owned database pair and exact policy', () => {
  for (const mode of ['baseline', 'shared', 'local']) for (const cohort of [20, 50, 100]) for (const role of ['api', 'seed']) {
    const config = validateOwnedConfig(configuration(mode, role, cohort));
    assert.equal(config.mode, mode);
    assert.equal(config.cohort, cohort);
    assert.equal(config.workspace, '/tmp/oc-unit/' + (role === 'api' ? 'a' : 's'));
    assert.doesNotMatch(JSON.stringify(config), /private-secret|postgresql|Bearer/);
  }
  assert.throws(() => combinedWorkspace('/tmp/oc-unit', 'worker'));
  const environment = configuration('shared');
  for (const [name, value] of [
    ['LCC_COMBINED_RUN_ID', 'invalid'], ['LCC_COMBINED_ROLE', 'worker-local'], ['LCC_COMBINED_MODE', 'remote'],
    ['LCC_COMBINED_COHORT', '020'], ['LCC_COMBINED_COHORT', '21'], ['LCC_COMBINED_DOCUMENT_ID', 'invalid'],
    ['LCC_COMBINED_ROOT', '/tmp/own/../other'], ['LCC_COMBINED_WORKSPACE', '/tmp/oc-unit/s'],
    ['NODE_ENV', 'production'], ['FRONTEND_ORIGIN', 'https://live.example'], ['MANUSCRIPT_COLLABORATION_ENABLED', 'false'],
    ['COLLABORATION_WS_HOST', '0.0.0.0'], ['COLLABORATION_WS_PORT', '0'], ['COLLABORATION_WS_PORT', '65536'],
    ['INTEGRATION_MASTER_KEY', 'short'], ['STUDIO_COMPUTE_MODE', 'coordination-only'], ['PDF_WORKER_REQUIRED', 'false'],
    ['PDF_WORKER_SOCKET', '/run/live-worker.sock'], ['LCC_PAIRING_TOKEN', 'c'.repeat(64)],
    ['VIVLIOSTYLE_CLI_JS', '/isolated/cli.js'], ['OMI_WORKSTATION_CPU_BUSY_PERCENT', '100'],
    ['PGOPTIONS', ''], ['NODE_OPTIONS', '--inspect'], ['DOTENV_CONFIG_PATH', '/private/.env'],
    ['STUDIO_REMOTE_RENDER_ENABLED', 'true'],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', 'localhost')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('127.0.0.1', '127.1')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('_20_shared', '_50_shared')],
    ['DATABASE_URL', environment.DATABASE_URL.replace('_20_shared', '_20_local')],
    ['DATABASE_URL', environment.DATABASE_URL + '?host=remote.example'],
    ['IDENTITY_DATABASE_URL', environment.DATABASE_URL],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('54321', '54323')],
    ['IDENTITY_DATABASE_URL', environment.IDENTITY_DATABASE_URL.replace('private-secret', 'different')],
  ]) assert.throws(() => validateOwnedConfig({ ...environment, [name]: value }),
    { message: 'Invalid isolated combined configuration.' }, name);
  for (const mode of ['baseline', 'local']) for (const [name, value] of [
    ['STUDIO_COMPUTE_MODE', 'shared'], ['PDF_WORKER_SOCKET', '/tmp/oc-unit/w.sock'], ['PDF_WORKER_REQUIRED', 'true'],
  ]) assert.throws(() => validateOwnedConfig({ ...configuration(mode), [name]: value }));
});

function document(t) {
  const doc = new Y.Doc();
  t.after(() => doc.destroy());
  const text = doc.getText('synthetic-content');
  text.insert(0, SEED);
  return { doc, text };
}

test('passive real Yjs observer accepts all unique first-round edits only after integration', t => {
  const { doc, text } = document(t);
  const accepted = [], errors = [];
  const watcher = watchAcceptedRound({ text, cohort: 20, connectionCount: () => 20,
    onAccepted: value => accepted.push(value), onError: error => errors.push(error) });
  t.after(() => watcher.dispose());
  const seed = Y.encodeStateAsUpdate(doc);
  const changes = Array.from({ length: 20 }, (_, index) => {
    const actor = new Y.Doc();
    try {
      Y.applyUpdate(actor, seed);
      const before = Y.encodeStateVector(actor);
      actor.getText('synthetic-content').insert(SEED.length, marker(0, index));
      return Y.encodeStateAsUpdate(actor, before);
    } finally { actor.destroy(); }
  });
  for (const change of changes.slice(0, -1)) Y.applyUpdate(doc, change);
  assert.equal(watcher.result(), null);
  assert.equal(accepted.length, 0);
  Y.applyUpdate(doc, changes.at(-1));
  assert.equal(errors.length, 0);
  assert.equal(accepted.length, 1);
  const proof = watcher.result();
  assert.equal(proof, accepted[0]);
  assert.deepEqual({ ...proof, firstAcceptanceMs: 0, lastAcceptanceMs: 0 }, {
    round: 0, expectedActors: 20, acceptedActors: 20, connectionsAtWatch: 20, connectionsAtAcceptance: 20,
    firstAcceptanceMs: 0, lastAcceptanceMs: 0, complete: true,
  });
  assert.ok(proof.firstAcceptanceMs >= 0 && proof.lastAcceptanceMs >= proof.firstAcceptanceMs);
  Y.applyUpdate(doc, changes[0]);
  text.insert(text.length, marker(1, 0));
  assert.equal(accepted.length, 1);
  assert.equal(errors.length, 0);
});

test('round watcher rejects altered seed, incomplete cohort, duplicates, missing edits and disconnects', t => {
  const initial = document(t);
  const callbacks = { onAccepted: () => assert.fail('Unexpected round proof'), onError: () => {} };
  assert.throws(() => watchAcceptedRound({ ...initial, cohort: 20, connectionCount: () => 19, ...callbacks }));
  initial.text.insert(initial.text.length, marker(0, 0));
  assert.throws(() => watchAcceptedRound({ ...initial, cohort: 20, connectionCount: () => 20, ...callbacks }));
  for (const kind of ['duplicate', 'unexpected', 'seed-change', 'removed', 'disconnected']) {
    const { text } = document(t);
    const errors = [];
    let connections = 20;
    const watcher = watchAcceptedRound({ text, cohort: 20, connectionCount: () => connections,
      onAccepted: () => assert.fail('Invalid edits became accepted proof'), onError: error => errors.push(error) });
    t.after(() => watcher.dispose());
    text.insert(text.length, marker(0, 0));
    if (kind === 'duplicate') text.insert(text.length, marker(0, 0));
    else if (kind === 'unexpected') text.insert(text.length, marker(1, 1));
    else if (kind === 'seed-change') text.delete(0, 1);
    else if (kind === 'removed') text.delete(SEED.length, marker(0, 0).length);
    else { connections = 19; text.insert(text.length, marker(0, 1)); }
    assert.equal(errors.length, 1, kind);
    assert.equal(watcher.result(), null, kind);
  }
});

test('invalid combined child fails before production imports without exposing configuration', async t => {
  const child = fork(new URL('../scripts/lcc-combined/server.mjs', import.meta.url), [], {
    execArgv: [], env: { ...configuration(), NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  const output = [];
  child.stdout.on('data', chunk => output.push(chunk.toString()));
  child.stderr.on('data', chunk => output.push(chunk.toString()));
  const exit = once(child, 'exit');
  const [message] = await once(child, 'message');
  assert.deepEqual(message, { type: 'failed', code: 'LCC_COMBINED_SERVER_CONFIGURATION' });
  const [code] = await exit;
  assert.equal(code, 1);
  assert.equal(output.join(''), '');
});
