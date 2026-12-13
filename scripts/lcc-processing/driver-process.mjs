import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { isolatedEnvironment } from '../lcc-load/postgres.mjs';

function groupGone(pid) {
  if (!pid) return true;
  try { process.kill(-pid, 0); return false; }
  catch (error) { return error.code === 'ESRCH'; }
}

async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) return false;
    await delay(25);
  }
  return true;
}

/** A private bounded JSON pipe, never a log or an artifact stream. Python and
 * its verifier tools belong to this newly created Linux process group.
 */
export async function jsonDriver(executable, args, input, { cwd, signal, timeoutMs, onOwned }) {
  if (signal?.aborted) throw new Error('LCC_DRIVER_ABORTED');
  if (process.platform !== 'linux') throw new Error('LCC_DRIVER_REQUIRES_LINUX');
  const child = spawn(executable, args, { cwd, env: isolatedEnvironment({ PYTHONDONTWRITEBYTECODE: '1' }),
    detached: true, stdio: ['pipe', 'pipe', 'ignore'] });
  let closed = false, code, error, stopping, bytes = 0;
  const chunks = [];
  let rejectHalt;
  const halted = new Promise((_, reject) => { rejectHalt = reject; });
  void halted.catch(() => {});
  const done = new Promise(resolve => {
    child.once('error', () => { error = 'LCC_DRIVER_START_FAILED'; closed = true; resolve(); });
    child.once('close', value => { code = value; closed = true; resolve(); });
  });
  function terminate(kind) {
    if (child.pid && !groupGone(child.pid)) {
      try { process.kill(-child.pid, kind); }
      catch (failure) { if (failure.code !== 'ESRCH') throw new Error('LCC_DRIVER_SHUTDOWN_UNCONFIRMED', { cause: failure }); }
    }
  }
  function stop() {
    stopping ??= (async () => {
      if (!closed || !groupGone(child.pid)) {
        terminate('SIGTERM');
        if (!await waitFor(() => closed && groupGone(child.pid), 2000)) {
          terminate('SIGKILL');
          if (!await waitFor(() => closed && groupGone(child.pid), 2000)) throw new Error('LCC_DRIVER_SHUTDOWN_UNCONFIRMED');
        }
      }
      return { confirmed: true };
    })();
    return stopping;
  }
  const halt = reason => {
    error ??= reason;
    void stop().then(() => rejectHalt(new Error(error)), rejectHalt);
  };
  const abort = () => halt('LCC_DRIVER_ABORTED');
  const timer = setTimeout(() => halt('LCC_DRIVER_TIMEOUT'), timeoutMs);
  child.stdout.on('data', chunk => {
    bytes += chunk.length;
    if (bytes > 128 * 1024) {
      halt('LCC_DRIVER_OUTPUT_TOO_LARGE');
    } else chunks.push(chunk);
  });
  child.stdin.on('error', () => halt('LCC_DRIVER_INPUT_FAILED'));
  signal?.addEventListener('abort', abort, { once: true });
  try {
    onOwned?.({ pid: child.pid, stop });
    if (signal?.aborted) abort();
    child.stdin.end(JSON.stringify(input));
    await Promise.race([done, halted]);
    await stop();
    if (error) throw new Error(error);
    let result;
    try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new Error('LCC_DRIVER_INVALID_JSON'); }
    // A failed driver may still supply a valid partial receipt. Its strict
    // result validator decides whether that evidence can be retained.
    if (![0, 1].includes(code) || (code === 0) !== (result?.status === 'completed')) {
      throw new Error('LCC_DRIVER_EXIT_MISMATCH');
    }
    return result;
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
    await stop();
  }
}
