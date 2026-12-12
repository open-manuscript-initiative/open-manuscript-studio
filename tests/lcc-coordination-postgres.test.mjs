import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { assertNoPostgresEnvironment, isolatedEnvironment, ownsReadyPostmaster,
  runCommand, startOwnedPostgres } from '../scripts/lcc-load/postgres.mjs';

test('the in-process observer rejects all inherited PG settings, including empty values', async t => {
  assert.doesNotThrow(() => assertNoPostgresEnvironment({ PATH: '/usr/bin', LANG: 'C.UTF-8' }));
  for (const key of ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGOPTIONS',
    'PGSSLMODE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGTZ', 'PG_FUTURE_SETTING']) {
    for (const value of ['', 'private-value-must-not-be-in-error']) {
      assert.throws(() => assertNoPostgresEnvironment({ [key]: value }),
        { message: 'LCC_INHERITED_POSTGRES_ENVIRONMENT' });
    }
  }
  const saved = process.env.PGOPTIONS;
  process.env.PGOPTIONS = '';
  t.after(() => { if (saved === undefined) delete process.env.PGOPTIONS; else process.env.PGOPTIONS = saved; });
  await assert.rejects(startOwnedPostgres('/not-an-owned-cluster', 'a'.repeat(24)),
    { message: 'LCC_INHERITED_POSTGRES_ENVIRONMENT' });
});

test('health probes require the owned PID, exact data directory and port, and ready status', () => {
  const identity = { pid: 12345, dataDirectory: '/tmp/owned-lcc/postgres-data', port: 43210 };
  const fields = ['12345', identity.dataDirectory, '1700000000', '43210', '', '127.0.0.1', '123 456', 'ready   '];
  assert.equal(ownsReadyPostmaster(fields.join('\n') + '\n', identity), true);
  for (const [index, replacement] of [[0, '12346'], [0, '12345garbage'], [1, '/tmp/another-cluster'],
    [1, identity.dataDirectory + '/..'], [3, '43211'], [3, '043210'], [7, 'starting'], [7, 'stopping'], [7, '']]) {
    const changed = [...fields];
    changed[index] = replacement;
    assert.equal(ownsReadyPostmaster(changed.join('\n'), identity), false, String(index) + ':' + replacement);
  }
  assert.equal(ownsReadyPostmaster(fields.slice(0, 7).join('\n'), identity), false);
  assert.equal(ownsReadyPostmaster('x'.repeat(4097), identity), false);
  assert.equal(ownsReadyPostmaster(fields.join('\n'), { ...identity, pid: undefined }), false);
});

async function fixture(t, source) {
  const directory = await mkdtemp(join(tmpdir(), 'omi-lcc-postgres-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = join(directory, 'owned-command.cjs');
  await writeFile(script, source, { flag: 'wx' });
  return { directory, script, readyFile: join(directory, 'ready.json') };
}

async function readReady(path) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    try { return JSON.parse(await readFile(path, 'utf8')); } catch {}
    await delay(10);
  }
  throw new Error('fixture did not become ready');
}

function absent(pid) {
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
}

test('an aborted provision cannot start a setup process or inspect database binaries', async t => {
  const { directory, script, readyFile } = await fixture(t,
    "require('node:fs').writeFileSync('ready.json', '{}');");
  const abort = new AbortController();
  abort.abort(new Error('private-abort-reason'));
  await assert.rejects(runCommand(process.execPath, [script], {
    cwd: directory, env: isolatedEnvironment(), signal: abort.signal,
  }), { message: 'LCC_COMMAND_ABORTED' });
  await assert.rejects(access(readyFile), { code: 'ENOENT' });
  await assert.rejects(startOwnedPostgres(directory, 'a'.repeat(24), { signal: abort.signal }),
    { message: 'LCC_POSTGRES_ABORTED' });
});

test('setup abort terminates a real owned process group and its child before rejecting', async t => {
  const { directory, script, readyFile } = await fixture(t, `
    const { spawn } = require('node:child_process');
    const { writeFileSync } = require('node:fs');
    const child = spawn(process.execPath, ['-e', 'process.send({ready:true});setInterval(()=>{},1000);'],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    let stopping = false;
    let childExited = false;
    child.on('exit', () => { childExited = true; if (stopping) process.exit(0); });
    process.on('SIGTERM', () => {
      stopping = true;
      if (childExited) process.exit(0);
      child.kill('SIGTERM');
    });
    child.once('message', () => writeFileSync('ready.json', JSON.stringify({pid:process.pid, childPid:child.pid})));
    setInterval(() => {}, 1000);
  `);
  const abort = new AbortController();
  const result = runCommand(process.execPath, [script], {
    cwd: directory, env: isolatedEnvironment(), signal: abort.signal, timeoutMs: 10000,
  });
  void result.catch(() => {});
  t.after(async () => { abort.abort(); await result.catch(() => {}); });
  const ready = await readReady(readyFile);
  abort.abort();
  await assert.rejects(result, { message: 'LCC_COMMAND_ABORTED' });
  absent(ready.pid);
  absent(ready.childPid);
  absent(-ready.pid);
});

test('a command that ignores graceful termination is reaped after bounded forced cleanup', async t => {
  const { directory, script, readyFile } = await fixture(t, `
    process.on('SIGTERM', () => {});
    require('node:fs').writeFileSync('ready.json', JSON.stringify({pid:process.pid}));
    setInterval(() => {}, 1000);
  `);
  const abort = new AbortController();
  const result = runCommand(process.execPath, [script], {
    cwd: directory, env: isolatedEnvironment(), signal: abort.signal, timeoutMs: 10000,
  });
  void result.catch(() => {});
  t.after(async () => { abort.abort(); await result.catch(() => {}); });
  const ready = await readReady(readyFile);
  abort.abort();
  await assert.rejects(result, { message: 'LCC_COMMAND_ABORTED' });
  absent(ready.pid);
  absent(-ready.pid);
});

test('setup start failures and failures containing private output remain sanitized', async t => {
  const { directory, script } = await fixture(t,
    "process.stderr.write('postgresql://private:secret@remote/db');process.exit(3);");
  await assert.rejects(runCommand(join(directory, 'missing-executable'), [], {
    cwd: directory, env: isolatedEnvironment(), timeoutMs: 1000,
  }), { message: 'LCC_COMMAND_START_FAILED' });
  await assert.rejects(runCommand(process.execPath, [script], {
    cwd: directory, env: isolatedEnvironment(), timeoutMs: 1000,
  }), { message: 'LCC_COMMAND_FAILED' });
});
