import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { childEnvironment, parseArguments, runBenchmark } from '../scripts/benchmark-processing-placement.mjs';
import { ownedDatabaseNames } from '../scripts/lcc-load/postgres.mjs';
import { jsonDriver } from '../scripts/lcc-processing/driver-process.mjs';

test('placement CLI cannot select an endpoint, credential, mode, workload or reduced trial count', () => {
  assert.ok(parseArguments([]).output.endsWith('benchmark-results/lcc-processing'));
  for (const args of [['--url', 'https://example.test'], ['--token', 'secret'], ['--mode', 'local'],
    ['--runs', '1'], ['--fixture', 'other'], ['--output', 'one', '--output', 'two']]) {
    assert.throws(() => parseArguments(args), /LCC_INVALID_ARGUMENTS/);
  }
});

test('the processing database scope is fixed and cannot select another database', () => {
  assert.deepEqual(ownedDatabaseNames('a'.repeat(24), 'processing'), {
    main: 'omi_lcc_' + 'a'.repeat(24) + '_processing', identity: 'omi_lcc_' + 'a'.repeat(24) + '_processing_id',
  });
  for (const scope of ['postgres', 'processing_id', 'processing;DROP', '20', '']) {
    assert.throws(() => ownedDatabaseNames('a'.repeat(24), scope), /LCC_INVALID_DATABASE_SCOPE/);
  }
});

test('rendering children receive no Studio session or database credentials, and local API cannot render', () => {
  const context = { runId: 'a'.repeat(24), root: '/tmp/owned', key: 'b'.repeat(64), pair: 'c'.repeat(64),
    databases: { mainUrl: 'private-main', identityUrl: 'private-identity' },
    tools: { cli: '/owned/cli.js', browser: '/owned/chrome' } };
  for (const role of ['worker-shared', 'worker-local']) {
    const env = childEnvironment({ ...context, role });
    for (const key of ['DATABASE_URL', 'IDENTITY_DATABASE_URL', 'INTEGRATION_MASTER_KEY', 'HTTP_PROXY', 'NODE_OPTIONS']) {
      assert.equal(env[key], undefined);
    }
    assert.equal(env.LCC_PAIRING_TOKEN, role === 'worker-local' ? context.pair : undefined);
  }
  const local = childEnvironment({ ...context, role: 'api-local' });
  assert.equal(local.STUDIO_COMPUTE_MODE, 'coordination-only');
  assert.equal(local.PDF_WORKER_SOCKET, undefined);
  assert.equal(local.VIVLIOSTYLE_CLI_JS, undefined);
  const shared = childEnvironment({ ...context, role: 'api-shared' });
  assert.equal(shared.STUDIO_COMPUTE_MODE, 'shared');
  assert.equal(shared.PDF_WORKER_REQUIRED, 'true');
  assert.equal(shared.PDF_WORKER_SOCKET, '/tmp/owned/w.sock');
});

async function temporary(t) {
  const directory = await mkdtemp(join(tmpdir(), 'omi-lcc-driver-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('bounded private JSON transport retains failed receipts but refuses malformed or oversized output', async t => {
  const cwd = await temporary(t);
  const failed = await jsonDriver('/usr/bin/python3', ['-c',
    'import sys,json;json.load(sys.stdin);print(json.dumps({"status":"failed"}));sys.exit(1)'], {}, { cwd, timeoutMs: 2000 });
  assert.deepEqual(failed, { status: 'failed' });
  await assert.rejects(jsonDriver('/usr/bin/python3', ['-c',
    'import sys;sys.stdin.read();print("private-invalid-result")'], {}, { cwd, timeoutMs: 2000 }), /LCC_DRIVER_INVALID_JSON/);
  await assert.rejects(jsonDriver('/usr/bin/python3', ['-c',
    'import sys;sys.stdin.read();print("x"*140000)'], {}, { cwd, timeoutMs: 2000 }), /LCC_DRIVER_OUTPUT_TOO_LARGE/);
});

test('driver cancellation reaps its owned verifier subprocess before confirming shutdown', async t => {
  const cwd = await temporary(t);
  const readyPath = join(cwd, 'ready.json');
  const abort = new AbortController();
  let stop;
  const script = `import json,os,signal,subprocess,sys,time
config=json.load(sys.stdin)
child=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'],stdout=subprocess.DEVNULL)
def finish(*args):
    child.terminate()
    child.wait(timeout=2)
    sys.exit(0)
signal.signal(signal.SIGTERM,finish)
with open(config['ready'],'x') as out: json.dump({'pid':os.getpid(),'child':child.pid},out)
time.sleep(30)
`;
  const pending = jsonDriver('/usr/bin/python3', ['-c', script], { ready: readyPath }, {
    cwd, signal: abort.signal, timeoutMs: 10000, onOwned: value => { stop = value.stop; },
  });
  void pending.catch(() => {});
  t.after(async () => { abort.abort(); await pending.catch(() => {}); await stop?.(); });
  let owned;
  const deadline = Date.now() + 3000;
  while (!owned && Date.now() < deadline) {
    try { owned = JSON.parse(await readFile(readyPath, 'utf8')); } catch { await delay(10); }
  }
  assert.ok(owned);
  abort.abort();
  await assert.rejects(pending, /LCC_DRIVER_ABORTED/);
  for (const pid of [owned.pid, owned.child, -owned.pid]) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('a fresh processing invocation never overwrites existing evidence', async t => {
  const directory = await temporary(t);
  await writeFile(join(directory, 'evidence.json'), 'baseline\n', { flag: 'wx' });
  await assert.rejects(runBenchmark(directory), { code: 'EEXIST' });
  assert.equal(await readFile(join(directory, 'evidence.json'), 'utf8'), 'baseline\n');
});
