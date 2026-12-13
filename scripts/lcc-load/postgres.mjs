import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import pg from '../../server/node_modules/pg/lib/index.js';
import { COHORTS, digest } from './contract.mjs';

const { Client } = pg;
export const POSTGRES_BIN = '/usr/lib/postgresql/16/bin';
const DATABASE_SCOPES = Object.freeze([...COHORTS, 'processing',
  ...COHORTS.flatMap(count => ['baseline', 'shared', 'local'].map(mode => `combined_${count}_${mode}`)),
  'collaborative_local', 'collaborative_shared',
]);
export const COUNTERS = Object.freeze({
  xactCommit: 'xact_commit', xactRollback: 'xact_rollback', blocksRead: 'blks_read', blocksHit: 'blks_hit',
  tuplesReturned: 'tup_returned', tuplesFetched: 'tup_fetched', tuplesInserted: 'tup_inserted',
  tuplesUpdated: 'tup_updated', tuplesDeleted: 'tup_deleted', tempFiles: 'temp_files',
  tempBytes: 'temp_bytes', deadlocks: 'deadlocks',
});

// Deliberately do not spread process.env. In particular, no inherited database,
// proxy, Node loader, dotenv, mail, registry or authentication settings survive.
export function isolatedEnvironment(extra = {}) {
  return { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', ...extra };
}

// The observer runs in the controller, not in an isolated child. node-postgres
// falls back to PG* variables for several missing or falsy client options.
export function assertNoPostgresEnvironment(environment = process.env) {
  if (Object.keys(environment).some(key => /^PG/.test(key) && environment[key] !== undefined)) {
    throw new Error('LCC_INHERITED_POSTGRES_ENVIRONMENT');
  }
}

export function ownsReadyPostmaster(pidFile, { pid, dataDirectory, port }) {
  if (typeof pidFile !== 'string' || pidFile.length > 4096 || !Number.isSafeInteger(pid) || pid <= 0 ||
      !Number.isSafeInteger(port) || port <= 0 || port > 65535) return false;
  const fields = pidFile.split('\n');
  return fields[0] === String(pid) && fields[1] === dataDirectory && fields[3] === String(port) &&
    fields[7]?.trim() === 'ready';
}

function abortIfRequested(signal, code) {
  if (signal?.aborted) throw new Error(code);
}

function trackProcess(child) {
  const state = { ended: false, code: null, signal: null, startFailed: false };
  state.done = new Promise(resolve => {
    child.once('error', () => {
      state.startFailed = true;
      state.ended = true;
      resolve();
    });
    child.once('exit', (code, signal) => {
      state.code = code;
      state.signal = signal;
      state.ended = true;
      resolve();
    });
  });
  return state;
}

function processGroupGone(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try { process.kill(-pid, 0); return false; }
  catch (error) { return error.code === 'ESRCH'; }
}

function signalProcessGroup(pid, signal) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return;
  try { process.kill(-pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw new Error('LCC_PROCESS_SIGNAL_FAILED', { cause: error }); }
}

async function waitFor(predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) return false;
    await delay(Math.min(25, Math.max(1, deadline - Date.now())));
  }
  return true;
}

async function stopCommandGroup(child, state) {
  const confirmed = () => state.ended && processGroupGone(child.pid);
  if (confirmed()) return true;
  try {
    signalProcessGroup(child.pid, 'SIGTERM');
    if (await waitFor(confirmed, 2000)) return true;
    signalProcessGroup(child.pid, 'SIGKILL');
    return await waitFor(confirmed, 2000);
  } catch { return false; }
}

export async function unusedLoopbackPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve, reject) => { listener.close(error => error ? reject(error) : resolve()); });
  // The actual child must successfully bind and acknowledge its own listener.
  // A collision is a failed trial, never permission to use an existing service.
  return port;
}

export async function runCommand(file, args, { cwd, env, timeoutMs = 90000, signal } = {}) {
  abortIfRequested(signal, 'LCC_COMMAND_ABORTED');
  if (process.platform !== 'linux') throw new Error('LCC_COMMAND_REQUIRES_LINUX');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('LCC_INVALID_COMMAND_TIMEOUT');
  // A Prisma/initdb child can own descendants. Its private Linux process group
  // is the termination boundary, not just the command's direct PID.
  let child;
  try { child = spawn(file, args, { cwd, env, stdio: 'ignore', detached: true }); }
  catch { throw new Error('LCC_COMMAND_START_FAILED'); }
  const state = trackProcess(child);
  let timer;
  let onAbort;
  const interruption = new Promise(resolve => {
    timer = setTimeout(() => resolve('LCC_COMMAND_TIMEOUT'), timeoutMs);
    onAbort = () => resolve('LCC_COMMAND_ABORTED');
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
  const reason = await Promise.race([state.done.then(() => null), interruption]);
  clearTimeout(timer);
  signal?.removeEventListener('abort', onAbort);
  if (!await stopCommandGroup(child, state)) throw new Error('LCC_COMMAND_SHUTDOWN_UNCONFIRMED');
  if (reason || signal?.aborted) throw new Error(reason || 'LCC_COMMAND_ABORTED');
  if (state.startFailed) throw new Error('LCC_COMMAND_START_FAILED');
  if (state.code !== 0 || state.signal !== null) throw new Error('LCC_COMMAND_FAILED');
}

export function ownedDatabaseNames(runId, cohort) {
  if (!/^[a-f0-9]{24}$/.test(runId) || !DATABASE_SCOPES.includes(cohort)) throw new Error('LCC_INVALID_DATABASE_SCOPE');
  const main = `omi_lcc_${runId}_${cohort}`;
  return { main, identity: main + '_id' };
}

function safeCounter(value) {
  if (!/^[0-9]+$/.test(String(value))) throw new Error('LCC_INVALID_DATABASE_COUNTER');
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new Error('LCC_INVALID_DATABASE_COUNTER');
  return result;
}

export function databaseDelta(before, after) {
  if (!before || !after || before.statsReset !== after.statsReset) throw new Error('LCC_DATABASE_STATS_RESET');
  const delta = {};
  for (const key of Object.keys(COUNTERS)) {
    const first = safeCounter(before.counters[key]);
    const last = safeCounter(after.counters[key]);
    if (last < first) throw new Error('LCC_DATABASE_COUNTER_REVERSED');
    delta[key] = last - first;
  }
  return {
    status: 'observed', statsResetBefore: before.statsReset, statsResetAfter: after.statsReset,
    before: before.counters, after: after.counters, delta,
  };
}

export async function checkPostgresBinaries() {
  if (process.platform !== 'linux' || process.getuid?.() === 0) throw new Error('LCC_POSTGRES_REQUIRES_UNPRIVILEGED_LINUX');
  for (const name of ['initdb', 'postgres']) {
    try { await access(join(POSTGRES_BIN, name), constants.X_OK); }
    catch { throw new Error('LCC_POSTGRES_16_NOT_INSTALLED'); }
  }
}

async function boundedOperation(action, { signal, timeoutMs, failureCode }) {
  abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
  let timer;
  let onAbort;
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
        return action();
      }).catch(() => {
        abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
        throw new Error(failureCode);
      }),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(failureCode)), timeoutMs);
        onAbort = () => reject(new Error('LCC_POSTGRES_ABORTED'));
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) onAbort();
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function settlesWithin(promise, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      promise.then(() => true, () => false),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), timeoutMs); }),
    ]);
  } finally { clearTimeout(timer); }
}

const observerClosures = new WeakMap();
function closeObserver(client) {
  // pg.end() normally resolves on the connection's end event. Keep teardown
  // bounded even if connection setup, a socket, or an active query is stuck.
  if (!observerClosures.has(client)) observerClosures.set(client, (async () => {
    const ending = Promise.resolve().then(() => client.end());
    if (await settlesWithin(ending, 1500)) return true;
    try { client.connection?.stream?.destroy(); } catch { return false; }
    return settlesWithin(ending, 1000);
  })());
  return observerClosures.get(client);
}

async function postgresDelay(ms, signal) {
  try { await delay(ms, undefined, { signal }); }
  catch { throw new Error('LCC_POSTGRES_ABORTED'); }
}

/** Own a fresh cluster, rather than trusting a loopback URL or an existing DB.
 * No endpoint, credentials, database name or PostgreSQL options are caller input.
 */
export async function startOwnedPostgres(rootDirectory, runId, { signal, onProcessOwned } = {}) {
  if (!/^[a-f0-9]{24}$/.test(runId)) throw new Error('LCC_INVALID_RUN_ID');
  abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
  assertNoPostgresEnvironment();
  if (onProcessOwned !== undefined && typeof onProcessOwned !== 'function') throw new Error('LCC_INVALID_PROCESS_OWNER');
  await checkPostgresBinaries();
  abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
  const root = await lstat(rootDirectory);
  if (!root.isDirectory() || root.isSymbolicLink() || root.uid !== process.getuid() || (root.mode & 0o077)) {
    throw new Error('LCC_DATABASE_DIRECTORY_NOT_PRIVATE');
  }
  const data = join(rootDirectory, 'postgres-data');
  const passwordFile = join(rootDirectory, 'postgres-password');
  const username = 'omi_lcc_' + runId;
  const password = randomBytes(32).toString('hex');
  abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
  await mkdir(data, { mode: 0o700 });
  await writeFile(passwordFile, password + '\n', { flag: 'wx', mode: 0o600, signal });
  try {
    await runCommand(join(POSTGRES_BIN, 'initdb'), [
      '-D', data, '--no-locale', '--encoding=UTF8', '--auth-local=reject', '--auth-host=scram-sha-256',
      '--username=' + username, '--pwfile=' + passwordFile,
    ], { cwd: rootDirectory, env: isolatedEnvironment(), timeoutMs: 30000, signal });
  } finally { await rm(passwordFile, { force: true }); }

  abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
  const port = await unusedLoopbackPort();
  abortIfRequested(signal, 'LCC_POSTGRES_ABORTED');
  const connectionString = database => `postgresql://${username}:${password}@127.0.0.1:${port}/${database}`;
  const postgres = spawn(join(POSTGRES_BIN, 'postgres'), [
    '-D', data, '-h', '127.0.0.1', '-p', String(port), '-k', '',
    '-c', 'logging_collector=off', '-c', 'log_statement=none', '-c', 'log_min_messages=error',
  ], { cwd: rootDirectory, env: isolatedEnvironment(), stdio: 'ignore', detached: true });
  const state = trackProcess(postgres);
  const localAbort = new AbortController();
  const lifecycleSignal = signal ? AbortSignal.any([signal, localAbort.signal]) : localAbort.signal;
  const clients = new Set();
  let observer;
  let observerFailed = false;
  let stopping;
  const onAbort = () => { void stop().catch(() => {}); };
  function stop() {
    if (stopping) return stopping;
    // Install the shared promise before aborting pending operations: an abort
    // listener or startup catch can safely call stop() again.
    stopping = Promise.resolve().then(async () => {
      localAbort.abort();
      signal?.removeEventListener('abort', onAbort);
      let signalFailed = false;
      if (!state.ended) {
        try { postgres.kill('SIGINT'); } // PostgreSQL fast, owned-cluster shutdown.
        catch { signalFailed = true; }
      }
      const closing = Promise.all([...clients].map(closeObserver));
      const endedNormally = await waitFor(() => state.ended, 10000);
      let forced = false;
      if (!endedNormally || state.code !== 0 || state.signal !== null) {
        forced = true;
        try { signalProcessGroup(postgres.pid, 'SIGKILL'); } catch { signalFailed = true; }
        await waitFor(() => state.ended && processGroupGone(postgres.pid), 2500);
      }
      const observerClosed = (await closing).every(Boolean);
      if (state.startFailed && !Number.isSafeInteger(postgres.pid) && observerClosed) {
        return { confirmed: true, method: 'not-started' };
      }
      // Some PostgreSQL descendants can use their own process groups. A killed
      // postmaster is therefore not proof that its cluster has stopped. Only
      // PostgreSQL's normal exit acknowledges that it waited for its backends.
      if (forced || signalFailed || !observerClosed || !state.ended || state.code !== 0 ||
          state.signal !== null || !await waitFor(() => processGroupGone(postgres.pid), 500)) {
        throw new Error('LCC_POSTGRES_SHUTDOWN_UNCONFIRMED');
      }
      return { confirmed: true, method: 'postgres-fast-shutdown' };
    });
    return stopping;
  }
  signal?.addEventListener('abort', onAbort, { once: true });
  async function query(text, values) {
    if (!observer || observerFailed) throw new Error('LCC_POSTGRES_OBSERVER_UNAVAILABLE');
    return boundedOperation(() => observer.query(text, values), {
      signal: lifecycleSignal, timeoutMs: 11000, failureCode: 'LCC_POSTGRES_QUERY_FAILED',
    });
  }
  try {
    // Keep ownership outside this async function before the first readiness
    // await, so the controller can still stop startup failures or interruptions.
    onProcessOwned?.({ stop });
    if (signal?.aborted) onAbort();
    abortIfRequested(lifecycleSignal, 'LCC_POSTGRES_ABORTED');
    const deadline = Date.now() + 20000;
    while (!observer && !state.ended && Date.now() < deadline) {
      abortIfRequested(lifecycleSignal, 'LCC_POSTGRES_ABORTED');
      // Check the owned postmaster's startup identity before making even a
      // health connection. A random free port is not service ownership.
      const pidFile = await readFile(join(data, 'postmaster.pid'), { encoding: 'utf8', signal: lifecycleSignal }).catch(() => '');
      if (!ownsReadyPostmaster(pidFile, { pid: postgres.pid, dataDirectory: data, port })) {
        await postgresDelay(50, lifecycleSignal);
        continue;
      }
      abortIfRequested(lifecycleSignal, 'LCC_POSTGRES_ABORTED');
      assertNoPostgresEnvironment();
      const candidate = new Client({ connectionString: connectionString('postgres'), connectionTimeoutMillis: 1000,
        application_name: 'omi_lcc_owned_observer', statement_timeout: 10000, query_timeout: 10000,
        ssl: false, options: '-c search_path=pg_catalog' });
      clients.add(candidate);
      candidate.on('error', () => {
        if (observer === candidate) { observerFailed = true; localAbort.abort(); }
      });
      try {
        await boundedOperation(() => candidate.connect(), {
          signal: lifecycleSignal, timeoutMs: 1500, failureCode: 'LCC_POSTGRES_CONNECT_FAILED',
        });
        await boundedOperation(() => candidate.query('SELECT 1'), {
          signal: lifecycleSignal, timeoutMs: 1500, failureCode: 'LCC_POSTGRES_QUERY_FAILED',
        });
        observer = candidate;
      } catch {
        if (!await closeObserver(candidate)) throw new Error('LCC_POSTGRES_OBSERVER_CLOSE_UNCONFIRMED');
        clients.delete(candidate);
        await postgresDelay(100, lifecycleSignal);
      }
    }
    if (!observer || state.ended) throw new Error('LCC_POSTGRES_START_FAILED');
    const version = (await query('SHOW server_version')).rows[0].server_version;
    if (!/^16(?:\.|$)/.test(version)) throw new Error('LCC_POSTGRES_VERSION_MISMATCH');
    const identity = {
      version,
      binarySha256: digest(await readFile(join(POSTGRES_BIN, 'postgres'), { signal: lifecycleSignal })),
      initdbBinarySha256: digest(await readFile(join(POSTGRES_BIN, 'initdb'), { signal: lifecycleSignal })),
    };
    return {
      identity, stop,
      async createDatabases(cohort) {
        const names = ownedDatabaseNames(runId, cohort);
        for (const name of Object.values(names)) await query(`CREATE DATABASE "${name}"`);
        return { names, mainUrl: connectionString(names.main), identityUrl: connectionString(names.identity) };
      },
      async snapshot(names) {
        const expected = Object.values(names);
        if (expected.length !== 2 || !DATABASE_SCOPES.some(count => {
          const own = ownedDatabaseNames(runId, count);
          return names.main === own.main && names.identity === own.identity;
        })) throw new Error('LCC_UNOWNED_DATABASE');
        // A separate admin database observes fully disconnected target pools.
        // Backend exit flushes their statistics; never reset global counters.
        const deadline = Date.now() + 5000;
        while (true) {
          const active = await query('SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = ANY($1::text[])', [expected]);
          if (active.rows[0].count === 0) break;
          if (Date.now() >= deadline) throw new Error('LCC_DATABASE_NOT_QUIESCENT');
          await postgresDelay(50, lifecycleSignal);
        }
        await query('SELECT pg_stat_clear_snapshot()');
        const rows = (await query(`SELECT datname, stats_reset, ${Object.values(COUNTERS).join(', ')}
          FROM pg_stat_database WHERE datname = ANY($1::text[])`, [expected])).rows;
        if (rows.length !== 2) throw new Error('LCC_DATABASE_STATS_MISSING');
        return Object.fromEntries(Object.entries(names).map(([role, name]) => {
          const row = rows.find(row => row.datname === name);
          return [role, { statsReset: row.stats_reset?.toISOString() ?? null,
            counters: Object.fromEntries(Object.entries(COUNTERS).map(([key, column]) => [key, safeCounter(row[column])])) }];
        }));
      },
    };
  } catch (error) { await stop(); throw error; }
}
