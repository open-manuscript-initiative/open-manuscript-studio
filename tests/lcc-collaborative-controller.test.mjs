import assert from 'node:assert/strict';
import test from 'node:test';
import { childEnvironment, exchangeBrowserResult, parseArguments } from '../scripts/verify-collaborative-export.mjs';
import { ownedDatabaseNames } from '../scripts/lcc-load/postgres.mjs';
import { validateOwnedConfig } from '../scripts/lcc-collaborative/server.mjs';

const runId = 'a'.repeat(24);
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }

test('only fixed invocation-owned database scopes and local/shared roles are allowed', () => {
  for (const mode of ['local', 'shared']) {
    const names = ownedDatabaseNames(runId, 'collaborative_' + mode);
    const context = { runId, mode, root: '/tmp/or-test',
      databases: { mainUrl: `postgresql://owned:private@127.0.0.1:5323/${names.main}`,
        identityUrl: `postgresql://owned:private@127.0.0.1:5323/${names.identity}` },
      key: 'b'.repeat(64), pair: 'c'.repeat(64), tools: { cli: '/owned/cli.js', browser: '/owned/chrome' },
      documentId: '00000000-0000-4000-8000-000000000001', wsPort: 5322 };
    for (const role of ['api', 'worker-' + mode]) {
      const environment = childEnvironment({ ...context, role });
      assert.equal(validateOwnedConfig(environment).mode, mode);
      if (role.startsWith('worker-')) assert.equal(environment.DATABASE_URL, undefined);
      else if (mode === 'local') assert.equal(environment.PDF_WORKER_SOCKET, undefined);
    }
  }
  assert.throws(() => ownedDatabaseNames(runId, 'collaborative_production'));
  assert.throws(() => parseArguments(['--endpoint', 'https://example.test']));
  assert.throws(() => parseArguments(['--mode', 'local']));
});

test('early scenario failure retains its result and requires a normal exit', async () => {
  const result = deferred(), membership = deferred(); let exitObserved = false, membershipRequested = false;
  const value = { type: 'result', runId, result: null, failure: 'LCC_BROWSER_SCENARIO_FAILED',
    cleanup: { browserStopped: true, frontendStopped: true } };
  const child = { next: type => type === 'result' ? result.promise : membership.promise,
    async send() { result.resolve(value); },
    async waitExit() { exitObserved = true; membership.reject(new Error('late exit')); } };
  const received = await exchangeBrowserResult(child, { type: 'run', runId }, async () => { membershipRequested = true; });
  assert.equal(received, value); assert.equal(exitObserved, true); assert.equal(membershipRequested, false);
});

test('membership acknowledgement precedes final result and cleanup is not accepted before exit', async () => {
  const result = deferred(), membership = deferred(), exit = deferred(); const calls = [];
  const value = { type: 'result', runId, result: {}, failure: null, cleanup: { browserStopped: true, frontendStopped: true } };
  const child = { next: type => type === 'result' ? result.promise : membership.promise,
    async send(message) {
      calls.push(message.type);
      if (message.type === 'run') membership.resolve({ type: 'add-editor', runId, requestId: 'owned-membership' });
      else result.resolve(value);
    },
    async waitExit() { calls.push('wait-exit'); await exit.promise; } };
  let completed = false;
  const pending = exchangeBrowserResult(child, { type: 'run', runId }, async id => { calls.push(id); }).then(value => { completed = true; return value; });
  await new Promise(resolve => { setImmediate(resolve); });
  assert.deepEqual(calls, ['run', 'owned-membership', 'editor-added', 'wait-exit']);
  assert.equal(completed, false);
  exit.resolve(); assert.equal(await pending, value);
});

test('a cleanup claim followed by failed or forced exit cannot become an accepted result', async () => {
  const result = deferred(), membership = deferred();
  const child = { next: type => type === 'result' ? result.promise : membership.promise,
    async send() { result.resolve({ type: 'result', runId, failure: 'LCC_BROWSER_SCENARIO_FAILED',
      cleanup: { browserStopped: true, frontendStopped: true } }); },
    async waitExit() { membership.reject(new Error('late exit')); throw new Error('LCC_CHILD_EXIT_TIMEOUT'); } };
  await assert.rejects(exchangeBrowserResult(child, { type: 'run', runId }, async () => {}), /LCC_CHILD_EXIT_TIMEOUT/);
});
