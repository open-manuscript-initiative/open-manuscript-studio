import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { managedChild, parseArguments, runBenchmark, safeFailure } from '../scripts/benchmark-coordination-load.mjs';
import { COUNTERS, databaseDelta, isolatedEnvironment, ownedDatabaseNames, runCommand } from '../scripts/lcc-load/postgres.mjs';

test('benchmark CLI has no endpoint, credential, mode or reduced-cohort input', () => {
  assert.ok(parseArguments([]).output.endsWith('benchmark-results/lcc-coordination'));
  assert.ok(parseArguments(['--output', 'synthetic-evidence']).output.endsWith('synthetic-evidence'));
  for (const args of [
    ['--api-url', 'https://example.test'], ['--database-url', 'postgresql://localhost/live'],
    ['--cohort', '100'], ['--rounds', '1'], ['--mode', 'shared'], ['--output'],
    ['--output', 'one', '--output', 'two'], ['--output', '--another-option'], ['--output', 'bad\0path'],
  ]) assert.throws(() => parseArguments(args), /LCC_INVALID_ARGUMENTS/);
});

test('owned database identity cannot name another run, cohort or existing database', () => {
  assert.deepEqual(ownedDatabaseNames('a'.repeat(24), 100), {
    main: 'omi_lcc_' + 'a'.repeat(24) + '_100', identity: 'omi_lcc_' + 'a'.repeat(24) + '_100_id',
  });
  for (const [run, cohort] of [['existing-db', 20], ['a'.repeat(24), 2], ['a'.repeat(24), 1000], ['a'.repeat(24), '20']]) {
    assert.throws(() => ownedDatabaseNames(run, cohort), /LCC_INVALID_DATABASE_SCOPE/);
  }
});

test('database deltas reconcile actual named counters and refuse resets, overflow or reversal', () => {
  const before = { statsReset: null, counters: Object.fromEntries(Object.keys(COUNTERS).map(key => [key, 13])) };
  const after = { statsReset: null, counters: Object.fromEntries(Object.keys(COUNTERS).map(key => [key, 21])) };
  const result = databaseDelta(before, after);
  assert.equal(result.status, 'observed');
  assert.deepEqual(result.delta, Object.fromEntries(Object.keys(COUNTERS).map(key => [key, 8])));
  assert.throws(() => databaseDelta(before, { ...after, statsReset: '2026-01-01T00:00:00.000Z' }), /STATS_RESET/);
  for (const value of [12, -1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, '12garbage', null]) {
    assert.throws(() => databaseDelta(before, { ...after, counters: { ...after.counters, xactCommit: value } }));
  }
});

async function fixture(t, source) {
  const directory = await mkdtemp(join(tmpdir(), 'omi-lcc-controller-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = join(directory, 'owned-child.cjs');
  await writeFile(script, source, { flag: 'wx' });
  return { directory, script };
}

test('parent database, proxy, loader and mail settings cannot reach a child or its cwd', async t => {
  const forbidden = ['DATABASE_URL', 'IDENTITY_DATABASE_URL', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY',
    'NODE_OPTIONS', 'DOTENV_CONFIG_PATH', 'PGHOST', 'PGOPTIONS', 'SMTP_PASSWORD'];
  const saved = new Map(forbidden.map(key => [key, process.env[key]]));
  for (const key of forbidden) process.env[key] = 'private-parent-sentinel';
  t.after(() => {
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  });
  const { directory, script } = await fixture(t,
    "process.send({type:'ready',keys:Object.keys(process.env),cwd:process.cwd()},()=>process.disconnect());");
  const child = managedChild(script, [], { cwd: directory, env: isolatedEnvironment({ LCC_RUN_ID: 'a'.repeat(24) }) });
  t.after(() => child.stop());
  const message = await child.next('ready');
  await child.waitExit();
  for (const key of forbidden) assert.ok(!message.keys.includes(key), key);
  assert.equal(message.cwd, directory);
  assert.ok(message.keys.includes('LCC_RUN_ID'));
});

test('owned child phase timeout and cleanup do not leave a running process', async t => {
  const { directory, script } = await fixture(t, "process.send({type:'ready'});setInterval(()=>{},1000);");
  const child = managedChild(script, [], { cwd: directory, env: isolatedEnvironment() });
  t.after(() => child.stop());
  await child.next('ready');
  await assert.rejects(child.next('result', { timeoutMs: 30 }), /LCC_CHILD_PHASE_TIMEOUT/);
  await child.stop();
  assert.throws(() => process.kill(child.pid, 0), { code: 'ESRCH' });
});

test('raw child errors and oversized IPC cannot leak into public failure evidence', async t => {
  for (const source of [
    "process.stderr.write('private database-url and token');process.send({type:'failed',code:'private-token'});setInterval(()=>{},1000);",
    "process.send({type:'result',payload:'x'.repeat(128*1024)});setInterval(()=>{},1000);",
  ]) {
    const { directory, script } = await fixture(t, source);
    const child = managedChild(script, [], { cwd: directory, env: isolatedEnvironment() });
    t.after(() => child.stop());
    await assert.rejects(child.next('result'), /LCC_(CHILD_FAILED|INVALID_CHILD_MESSAGE)/);
    await child.stop();
  }
  assert.deepEqual(safeFailure(new Error('postgresql://private:secret@remote/db'), 'seeding'),
    { code: 'LCC_BENCHMARK_FAILED', phase: 'seeding' });
});

test('a bounded setup command is killed and reported as failure when its deadline expires', async t => {
  const { directory, script } = await fixture(t, 'setInterval(()=>{},1000);');
  await assert.rejects(runCommand(process.execPath, [script], { cwd: directory, env: isolatedEnvironment(), timeoutMs: 50 }),
    /LCC_COMMAND_TIMEOUT/);
});

test('an existing evidence directory is never overwritten or reused for a benchmark', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'omi-lcc-existing-evidence-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'evidence.json'), 'existing baseline\n', { flag: 'wx' });
  await assert.rejects(runBenchmark(directory), { code: 'EEXIST' });
  assert.equal(await readFile(join(directory, 'evidence.json'), 'utf8'), 'existing baseline\n');
});
