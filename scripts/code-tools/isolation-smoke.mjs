// Trusted fixtures for the real Linux bridge. No HTTP listener or host mounts.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { checkTerminal } from './terminal-check.mjs';
import { container, localRunner, resolveImage } from './bridge.mjs';

const imageId = await resolveImage(AbortSignal.timeout(5000));
const shell = source => ({ action: 'run', language: 'shell', files: [{ name: 'check.sh', source }] });

async function request(job, status) {
  const ms = job.action === 'run' ? 30000 : 45000;
  const result = await container(Buffer.from(JSON.stringify(job)), AbortSignal.timeout(ms), undefined, imageId);
  assert.equal(result.status, status, result.output?.slice(0, 1000));
  assert.equal(result.imageId, imageId);
  return result;
}

test('kernel enforces the offline non-root sandbox and private tmpfs mounts', async () => {
  const result = await request(shell(String.raw`set -eu
trap 'echo failed at line $LINENO >&2' ERR
test "$(id -u):$(id -g)" = 10001:10001
for cap in CapEff CapPrm CapBnd; do
  grep -Eq "^$cap:[[:space:]]+0+$" /proc/self/status
done
grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status
test "$(ls /sys/class/net)" = lo
test ! -e /var/run/docker.sock
awk '$2 == "/" && $4 ~ /(^|,)ro(,|$)/ {ok=1} END {exit !ok}' /proc/mounts
for dir in /work /tmp; do
  awk -v dir="$dir" '$2 == dir && $3 == "tmpfs" && $4 ~ /nosuid/ && $4 ~ /nodev/ &&
    (($4 ~ /noexec/) == (dir == "/tmp")) {ok=1} END {exit !ok}' /proc/mounts
  stat -fc '%b %S' "$dir" | awk '$1*$2 == 134217728 {ok=1} END {exit !ok}'
  touch "$dir/omi-smoke"
done
test "$(cat /sys/fs/cgroup/memory.max)" = 1073741824
test "$(cat /sys/fs/cgroup/memory.swap.max)" = 0
test "$(cat /sys/fs/cgroup/pids.max)" = 128
awk '$1 == 2*$2 {ok=1} END {exit !ok}' /sys/fs/cgroup/cpu.max
echo isolated`), 'done');
  assert.equal(result.output, 'isolated\n');
  await request(shell('test ! -e /work/omi-smoke && test ! -e /tmp/omi-smoke'), 'done');
});

test('rejects invalid projects, private archives and unsupported LaTeX inputs', async () => {
  const tex = { action: 'latex', engine: 'pdflatex', files: [
    { name: 'main.tex', source: '\\documentclass{article}\\begin{document}OK\\end{document}' },
  ] };
  await request({ ...tex, engine: 'other' }, 'unsupported');
  await request({ ...tex, figures: [{ name: '../figure.pdf', data: 'JVBERi0=' }] }, 'unsupported');
  for (const [name, source] of [['../outside.tex', tex.files[0].source], ['renamed.tex', '% OMI-ARCHIVE/1\n' + tex.files[0].source],
    ['large.tex', tex.files[0].source + ' '.repeat(262144)]]) {
    const result = await request({ ...tex, files: [{ name, source }] }, 'failed');
    assert.equal(result.output, 'Invalid project or unavailable tool');
  }
});

test('64 KiB output is accepted and one extra byte is rejected', async () => {
  const exact = await request(shell("printf '%065536d' 0"), 'done');
  assert.equal(exact.output.length, 65536);
  const large = await request(shell("printf '%065537d' 0"), 'overflow');
  assert.equal(large.output.length, 65536);
});

test('cancelling a running job removes its exact container', async () => {
  const stop = new AbortController();
  let name, daemon;
  function launch(program, args, options) {
    if (args.includes('--name')) {
      name = args[args.indexOf('--name') + 1];
      daemon = args.slice(0, args.indexOf('run'));
    }
    return spawn(program, args, options);
  }
  const task = container(Buffer.from(JSON.stringify(shell('sleep 25'))),
    AbortSignal.any([stop.signal, AbortSignal.timeout(30000)]), launch, imageId);
  async function listed(all) {
    const args = [...daemon, 'ps', ...(all ? ['-a'] : []), '--filter', 'name=^/' + name + '$', '--format', '{{.Names}}'];
    const { stdout } = await promisify(execFile)('docker', args, { timeout: 5000 });
    return stdout.trim() === name;
  }
  try {
    assert.match(name, /^omi-job-[a-f0-9]{32}$/);
    for (let i = 0; i < 50 && !await listed(false); i++) await delay(100);
    assert.ok(await listed(false), 'The job must be running before cancellation');
    const { stdout } = await promisify(execFile)('docker', [...daemon, 'inspect', '--type=container', name], { timeout: 5000 });
    const [info] = JSON.parse(stdout);
    assert.equal(info.Image, imageId);
    assert.equal(info.HostConfig.Privileged, false);
    assert.equal(info.HostConfig.MemorySwap, 1073741824);
    assert.equal(info.HostConfig.NetworkMode, 'none');
    assert.equal(info.HostConfig.AutoRemove, true);
    assert.ok(info.Mounts.every(m => m.Type === 'tmpfs' && ['/work', '/tmp'].includes(m.Destination)));
  } finally {
    stop.abort();
  }
  assert.deepEqual(await task, { status: 'timeout' });
  for (let i = 0; i < 70 && await listed(true); i++) await delay(100);
  assert.equal(await listed(true), false, 'Cancelled container was left behind');
});

test('workspace terminal, offline packages and task build run in a disposable guest', async () => {
  const files = [{ name: 'package.json', source: '{"dependencies":{"local-calc":"1.0.0"}}' },
    { name: 'vendor/npm/local-calc/1.0.0/package.json', source: '{"name":"local-calc","version":"1.0.0","main":"index.cjs"}' },
    { name: 'vendor/npm/local-calc/1.0.0/index.cjs', source: 'exports.value = 42;' },
    { name: 'main.cjs', source: "console.log(require('local-calc').value)" },
    { name: 'omi.tasks.json', source: '{"version":1,"tasks":[{"id":"build","packages":true,"commands":["node main.cjs > out","cat out"]}]}' }];
  assert.match((await request({ action: 'packages', files }, 'done')).output, /local-calc@1.0.0/);
  assert.match((await request({ action: 'task', task: 'build', files }, 'done')).output, /42/);
  assert.match((await request({ action: 'terminal', command: 'test ! -e out && echo fresh', packages: false, files }, 'done')).output, /fresh/);
});

test('native Python DAP fixture reaches a breakpoint and one step', async () => {
  const files = [{ name: 'main.py', source: 'x = 41\nx += 1\nprint(x)\n' }];
  const result = await request({ action: 'debug', language: 'python', files, line: 2, steps: 1 }, 'done');
  const snapshots = JSON.parse(result.output);
  assert.equal(snapshots[0].frames[0].line, 2);
  assert.ok(snapshots[0].locals.some(v => v.name === 'x' && v.value === '41'));
  assert.ok(snapshots[1].locals.some(v => v.name === 'x' && v.value === '42'));
});

test('project diagnostics include syntax errors in selected sibling sources', async () => {
  const files = [{ name: 'main.py', source: 'x = 42\n' }, { name: 'helper.py', source: 'def broken(:\n' }];
  const result = await request({ action: 'diagnose', language: 'python', files, position: 0 }, 'done');
  assert.equal(result.reports.length, 2);
  assert.equal(result.reports[1].received, true);
  assert.ok(result.reports[1].diagnostics.length);
});

test('selected extension task and real Python Jupyter kernel run inside disposable guest', async () => {
  const extension = [{ name: 'extensions/demo/omi.extension.json', source: '{"apiVersion":1,"id":"demo","title":"Demo","version":"1.0.0","tasks":[{"id":"run","commands":["printf 42"]}]}' }];
  assert.match((await request({ action: 'extension', extension: 'demo', task: 'run', files: extension }, 'done')).output, /42/);
  const files = [{ name: 'main.ipynb', source: JSON.stringify({ nbformat: 4, metadata: { kernelspec: { language: 'python' } },
    cells: [{ cell_type: 'code', source: 'n=41' }, { cell_type: 'markdown', source: 'raise Exception("never")' },
      { cell_type: 'code', source: 'print(n+1)' }] }) }];
  assert.match((await request({ action: 'notebook', files }, 'done')).output, /--- Cell 3 ---\s+42/);
});

test('interactive Docker PTY preserves the shell, staged files, TTY size and interrupts', async t => {
  const run = localRunner(async () => imageId);
  t.after(run.close);
  await checkTerminal(run, imageId);
});

test('interactive DAP keeps one isolated process across files, inspection and stepping', async t => {
  const { checkDebugger } = await import('./dap-check.mjs');
  const run = localRunner(async () => imageId);
  t.after(() => run.close());
  await checkDebugger(run, imageId);
});

test('interactive DAP probe, sandbox and explicit stop remove the paused container', async t => {
  let name, daemon;
  const run = localRunner(async () => imageId, (program, args, options) => {
    if (args.includes('--name')) {
      name = args[args.indexOf('--name') + 1];
      daemon = args.slice(0, args.indexOf('run'));
    }
    return spawn(program, args, options);
  });
  t.after(run.close);
  const post = body => run(Buffer.from(JSON.stringify(body)), AbortSignal.timeout(30000));
  assert.equal((await post({ action: 'probe' })).interactivePython, true);
  const files = [{ name: 'main.py', source: 'import time\nfor i in range(3000):\n    time.sleep(0.01)\n' }];
  const dap = body => post({ action: 'dap', imageId, ...body });
  let { session, state } = await dap({ operation: 'open', language: 'python', files, points: [] });
  assert.match(name, /^omi-dap-[a-f0-9]{32}$/);
  let sequence = 1;
  async function send(op) {
    const reply = await dap({ session, operation: 'sync', sequence: sequence++, op, stop: state.stop });
    state = reply.state;
  }
  async function paused() {
    for (let i = 0; i < 200 && state.status === 'running'; i++) { await delay(50); await send('poll'); }
    assert.equal(state.status, 'stopped');
  }
  await paused();
  await send('continue');
  await delay(300);
  await send('pause');
  await paused();
  assert.ok(state.stop > 1);
  const docker = async (...args) => (await promisify(execFile)('docker', [...daemon, ...args], { timeout: 5000 })).stdout.trim();
  const [info] = JSON.parse(await docker('inspect', '--type=container', name));
  assert.equal(info.Image, imageId);
  assert.equal(info.Config.User, '10001:10001');
  assert.equal(info.HostConfig.NetworkMode, 'none');
  assert.equal(info.HostConfig.ReadonlyRootfs, true);
  assert.equal(info.HostConfig.Privileged, false);
  assert.ok(info.HostConfig.CapDrop.includes('ALL'));
  assert.ok(info.Mounts.every(m => m.Type === 'tmpfs' && ['/work', '/tmp'].includes(m.Destination)));
  await dap({ operation: 'close', session });
  const listed = () => docker('ps', '-a', '--filter', 'name=^/' + name + '$', '--format', '{{.Names}}');
  for (let i = 0; i < 70 && await listed(); i++) await delay(100);
  assert.equal(await listed(), '');
});

for (const language of (await import('./debug-modes.mjs')).debugModes.filter(id => id !== 'python')) {
  test('live source breakpoint, variable, step and resume: ' + language, async t => {
    const { checkSourceDebugger } = await import('./debug-check.mjs');
    // Only the fixed smoke fixtures emit guest diagnostics to CI. Production
    // sessions keep Docker stderr private to the disposable container.
    const run = localRunner(async () => imageId, (program, args, options) => {
      if (!args.includes('/opt/omi/dap-guest.mjs')) return spawn(program, args, options);
      const child = spawn(program, args, { ...options, stdio: ['pipe', 'pipe', 'inherit'] });
      child.once('exit', (code, signal) => {
        if (code && !child.killed) t.diagnostic(language + ' guest exit ' + (signal || code));
      });
      return child;
    });
    t.after(run.close);
    await checkSourceDebugger(run, imageId, language);
  });
}
