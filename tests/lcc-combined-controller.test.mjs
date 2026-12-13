import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { abortable, combinedEnvironment, confirmExecutionOverlap, parseArguments,
  runBenchmark } from '../scripts/benchmark-combined-load.mjs';
import { ownedDatabaseNames } from '../scripts/lcc-load/postgres.mjs';

test('combined benchmark accepts only a fresh output destination, not a smaller or remote workload', () => {
  assert.ok(parseArguments([]).output.endsWith('benchmark-results/lcc-combined'));
  for (const arguments_ of [['--url', 'https://example.test'], ['--cohort', '20'], ['--mode', 'local'],
    ['--runs', '1'], ['--skip-warmup'], ['--output', 'one', '--output', 'two']]) {
    assert.throws(() => parseArguments(arguments_), /LCC_INVALID_ARGUMENTS/);
  }
});

test('database ownership accepts only the nine fixed combined scopes', () => {
  for (const count of [20, 50, 100]) for (const mode of ['baseline', 'shared', 'local']) {
    const scope = `combined_${count}_${mode}`;
    assert.deepEqual(ownedDatabaseNames('a'.repeat(24), scope), {
      main: `omi_lcc_${'a'.repeat(24)}_${scope}`, identity: `omi_lcc_${'a'.repeat(24)}_${scope}_id`,
    });
  }
  for (const scope of ['combined_1_local', 'combined_20_remote', 'combined_100_shared_id', 'combined_20_shared;DROP']) {
    assert.throws(() => ownedDatabaseNames('a'.repeat(24), scope), /LCC_INVALID_DATABASE_SCOPE/);
  }
});

test('only the shared API receives its required owned worker socket; seed and local cannot render', () => {
  const context = { runId: 'a'.repeat(24), root: '/tmp/owned', clientCount: 20,
    documentId: '00000000-0000-4000-8000-000000000001', wsPort: 12345,
    databases: { mainUrl: 'private-main', identityUrl: 'private-identity' }, key: 'b'.repeat(64) };
  for (const mode of ['baseline', 'shared', 'local']) for (const role of ['seed', 'api']) {
    const environment = combinedEnvironment({ ...context, mode, role });
    const shared = mode === 'shared' && role === 'api';
    assert.equal(environment.STUDIO_COMPUTE_MODE, shared ? 'shared' : 'coordination-only');
    assert.equal(environment.PDF_WORKER_SOCKET, shared ? '/tmp/owned/w.sock' : undefined);
    assert.equal(environment.PDF_WORKER_REQUIRED, shared ? 'true' : undefined);
    assert.equal(environment.MANUSCRIPT_COLLABORATION_ENABLED, 'true');
    for (const key of ['HTTP_PROXY', 'NODE_OPTIONS', 'LCC_PAIRING_TOKEN', 'VIVLIOSTYLE_CLI_JS']) {
      assert.equal(environment[key], undefined);
    }
  }
});

test('execution can only be confirmed after both server acceptance and client convergence', async () => {
  let accept, converge;
  let confirmations = 0;
  const pending = confirmExecutionOverlap(new Promise(resolve => { accept = resolve; }),
    new Promise(resolve => { converge = resolve; }), async () => {
      confirmations++; return { invocation: 1, active: true };
    });
  accept(); await new Promise(resolve => { setImmediate(resolve); });
  assert.equal(confirmations, 0);
  converge(); await pending;
  assert.equal(confirmations, 1);
});

test('settled, wrong or unaccepted invocations cannot claim overlap or trigger a replacement render', async () => {
  for (const proof of [{ invocation: 1, active: false }, { invocation: 2, active: true }]) {
    let attempts = 0;
    await assert.rejects(confirmExecutionOverlap(Promise.resolve(), Promise.resolve(), async () => {
      attempts++; return proof;
    }), /LCC_COMBINED_OVERLAP_MISSED/);
    assert.equal(attempts, 1);
  }
  let called = false;
  await assert.rejects(confirmExecutionOverlap(Promise.reject(new Error('acceptance failed')), Promise.resolve(),
    async () => { called = true; return { invocation: 1, active: true }; }), /acceptance failed/);
  assert.equal(called, false);
});

test('existing combined evidence is never overwritten', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-combined-controller-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'evidence.json'), 'preserved\n', { flag: 'wx' });
  await assert.rejects(runBenchmark(directory), { code: 'EEXIST' });
  assert.equal(await readFile(join(directory, 'evidence.json'), 'utf8'), 'preserved\n');
});

test('already-cancelled waits consume a later child-exit rejection during cleanup', async () => {
  const controller = new AbortController();
  controller.abort();
  let exited;
  const childWaiter = new Promise((_, reject) => { exited = reject; });
  await assert.rejects(abortable(childWaiter, controller.signal), /LCC_COMBINED_INTERRUPTED/);
  exited(new Error('LCC_CHILD_EXITED'));
  await new Promise(resolve => { setImmediate(resolve); });
});
