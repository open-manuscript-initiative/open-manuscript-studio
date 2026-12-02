import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, realpath, rm, readdir, readFile, readlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Linux WebKitGTK via tauri-driver; never attach to an existing application,
// driver or user profile. This runner is deliberately opt-in.
if (process.platform !== 'linux') throw new Error('Native recovery runner currently supports Linux/WebKitGTK only');
const buildRoot = await realpath(resolve('src-tauri/target/native-recovery'));
const binary = await realpath(join(buildRoot, 'release', 'open-manuscript-studio'));
assert.ok(binary.startsWith(buildRoot + sep), 'Use the isolated fixture build');
const cases = ['resume', 'discard', 'committed', 'checkpoint'];
const results = [];

async function unusedPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => {
    server.close(error => { if (error) reject(error); else resolve(); });
  });
  return port;
}
async function request(base, path, method = 'GET', body) {
  const response = await fetch(base + path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json();
  if (!response.ok || result.value?.error) throw new Error('WebDriver ' + method + ' ' + path + ': ' + (result.value?.error ?? response.status));
  return result.value;
}
async function poll(check, description, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  let last;
  do {
    last = await check();
    if (last) return last;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error('Timed out: ' + description);
}
// Check the actual fixture PID and its group, not just the intermediary
// driver. Reject if a driver implementation launches the app outside its
// owned process group; never terminate an arbitrary matching executable.
async function fixtureProcesses(group) {
  const members = [];
  for (const entry of await readdir('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    try {
      const executable = await readlink('/proc/' + pid + '/exe');
      if (executable !== binary) continue;
      const stat = await readFile('/proc/' + pid + '/stat', 'utf8');
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (Number(fields[2]) === group && fields[0] !== 'Z') members.push(pid);
    } catch { /* PID may have exited or may be inaccessible. */ }
  }
  return members;
}
async function start(profile) {
  const port = await unusedPort();
  let nativePort = await unusedPort();
  if (nativePort === port) nativePort = await unusedPort();
  assert.notEqual(port, nativePort);
  const base = 'http://127.0.0.1:' + port;
  const env = { ...process.env, XDG_DATA_HOME: join(profile, 'data'), XDG_CONFIG_HOME: join(profile, 'config'), XDG_CACHE_HOME: join(profile, 'cache'), XDG_STATE_HOME: join(profile, 'state') };
  const child = spawn('tauri-driver', ['--port', String(port), '--native-port', String(nativePort)], {
    env, detached: true, stdio: 'ignore',
  });
  let launchError;
  const exited = new Promise(resolve => {
    child.once('error', error => { launchError = error; resolve(); });
    child.once('exit', () => resolve());
  });
  async function stop() {
    // The independently launched driver's process group is the only target.
    // No PID lookup by name, no pkill, no existing application process.
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await exited;
  }
  try {
    await poll(async () => {
      if (launchError) throw launchError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('tauri-driver exited during launch');
      try { return (await request(base, '/status'))?.ready === true; }
      catch { return false; }
    }, 'driver startup');
    const session = await request(base, '/session', 'POST', { capabilities: { alwaysMatch: { browserName: 'tauri', 'tauri:options': { application: binary } } } });
    assert.ok(session?.sessionId, 'WebDriver session missing');
    const prefix = '/session/' + session.sessionId;
    const execute = (script, args = []) => request(base, prefix + '/execute/sync', 'POST', { script, args });
    const read = () => execute("return document.getElementById('status')?.textContent ?? '';");
    await poll(async () => (await execute('return document.title;')) === 'OMI Native Recovery Fixture', 'isolated fixture title');
    async function phase(expected) {
      return poll(async () => {
        let state;
        try { state = JSON.parse(await read()); } catch { return false; }
        if (state.phase === 'failed') throw new Error('Fixture failed: ' + state.error);
        return state.phase === expected ? state : false;
      }, expected);
    }
    async function click(id) {
      const clicked = await execute("const button = document.getElementById(arguments[0]); if (!button || button.disabled) return false; button.click(); return true;", [id]);
      assert.equal(clicked, true, 'Fixture operation unavailable: ' + id);
    }
    await phase('ready');
    return { phase, click, stop, async crash() {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Driver stopped before fault injection');
      assert.ok((await fixtureProcesses(child.pid)).length > 0, 'Fixture is not in the owned process group');
      await stop();
      assert.equal(child.signalCode, 'SIGKILL');
      await poll(async () => (await fixtureProcesses(child.pid)).length === 0, 'fixture process termination');
    } };
  } catch (error) {
    await stop();
    throw error;
  }
}

for (const mode of cases) {
  const profile = await mkdtemp(join(tmpdir(), 'omi-native-recovery-'));
  let active;
  try {
    for (const dir of ['data', 'config', 'cache', 'state']) await mkdir(join(profile, dir));
    active = await start(profile);
    const before = await active.phase('ready');
    assert.equal(before.title, null);
    assert.equal(before.recovery, 'empty');
    const action = mode === 'checkpoint' ? 'checkpoint' : mode === 'committed' ? 'commit' : 'prepare';
    await active.click(action);
    const boundary = await active.phase(mode === 'checkpoint' ? 'checkpointed' : mode === 'committed' ? 'committed' : 'prepared');
    await active.crash();
    active = undefined;
    active = await start(profile);
    const restored = await active.phase('ready');
    if (mode === 'checkpoint') {
      assert.ok(boundary.manuscriptId);
      assert.equal(restored.manuscriptId, boundary.manuscriptId);
      assert.equal(restored.title, 'Native save checkpoint sentinel');
      assert.equal(restored.recovery, 'empty');
      assert.equal(restored.closeTokenPresent, false);
    } else if (mode === 'committed') {
      assert.equal(restored.manuscriptId, boundary.candidateId);
      assert.equal(restored.recovery, 'empty');
      assert.equal(restored.closeTokenPresent, false);
    } else {
      assert.equal(restored.manuscriptId, boundary.priorId);
      assert.equal(restored.recovery, 'pending');
      assert.equal(restored.stale, false);
      await active.click(mode);
      const decided = await active.phase(mode === 'resume' ? 'resumed' : 'discarded');
      assert.equal(decided.manuscriptId, mode === 'resume' ? boundary.candidateId : boundary.priorId);
      assert.equal(decided.recovery, 'empty');
    }
    results.push({ case: mode, outcome: 'passed', durabilitySupported: restored.durabilitySupported });
  } finally {
    if (active) await active.stop();
    await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
console.log(JSON.stringify({ platform: 'linux', webview: 'WebKitGTK', scope: 'isolated native recovery fixture, not full production UI', results }, null, 2));
