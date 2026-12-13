import { execFile, fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, arch, platform, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { COHORTS, PROFILE, digest, fixture, validateClientResult, validateLoopbackOrigin,
  validateReceipt, validateServerResult } from './lcc-load/contract.mjs';
import { checkPostgresBinaries, databaseDelta, isolatedEnvironment, runCommand,
  startOwnedPostgres, unusedLoopbackPort } from './lcc-load/postgres.mjs';

const execute = promisify(execFile);
const repository = fileURLToPath(new URL('../', import.meta.url));
const serverScript = fileURLToPath(new URL('./lcc-load/server.mjs', import.meta.url));
const clientScript = fileURLToPath(new URL('./lcc-load/clients.mjs', import.meta.url));
const MAX_IPC_BYTES = 128 * 1024;

export function parseArguments(args) {
  if (args.length === 0) return { output: resolve('benchmark-results/lcc-coordination') };
  if (args.length !== 2 || args[0] !== '--output' || !args[1] || args[1].startsWith('-') || args[1].includes('\0')) {
    throw new Error('LCC_INVALID_ARGUMENTS');
  }
  return { output: resolve(args[1]) };
}

export function safeFailure(error, phase) {
  return { code: /^LCC_[A-Z0-9_]{1,70}$/.test(error?.message ?? '') ? error.message : 'LCC_BENCHMARK_FAILED', phase };
}

/** Messages stay private to owned child processes. No token, document text,
 * raw SQL, stderr or arbitrary child property is copied into an evidence file.
 */
export function managedChild(script, args, { cwd, env }) {
  const child = fork(script, args, { cwd, env, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const messages = [], waiters = new Set();
  let exited = false, exitCode, failed, stopPromise;
  const rejectAll = error => {
    failed = error;
    for (const waiter of waiters) { clearTimeout(waiter.timer); waiter.reject(error); }
    waiters.clear();
  };
  const exit = new Promise(resolveExit => {
    child.once('error', () => {
      exited = true; exitCode = 1;
      rejectAll(new Error('LCC_CHILD_START_FAILED')); resolveExit();
    });
    child.once('exit', code => {
      exited = true; exitCode = code;
      for (const waiter of waiters) { clearTimeout(waiter.timer); waiter.reject(new Error('LCC_CHILD_EXITED')); }
      waiters.clear(); resolveExit();
    });
  });
  child.on('message', message => {
    if (!message || typeof message !== 'object' || Array.isArray(message) ||
        Buffer.byteLength(JSON.stringify(message)) > MAX_IPC_BYTES || typeof message.type !== 'string') {
      rejectAll(new Error('LCC_INVALID_CHILD_MESSAGE')); return;
    }
    if (message.type === 'failed') {
      rejectAll(new Error(/^LCC_[A-Z0-9_]{1,70}$/.test(message.code ?? '') ? message.code : 'LCC_CHILD_FAILED'));
      return;
    }
    const waiter = [...waiters].find(item => item.matches(message));
    if (waiter) { waiters.delete(waiter); clearTimeout(waiter.timer); waiter.resolve(message); }
    else {
      if (messages.length >= 16) { rejectAll(new Error('LCC_TOO_MANY_CHILD_MESSAGES')); return; }
      messages.push(message);
    }
  });
  async function waitExit(timeoutMs = 10000) {
    if (!exited) {
      let timeout;
      try {
        await Promise.race([exit, new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('LCC_CHILD_EXIT_TIMEOUT')), timeoutMs);
        })]);
      } finally { clearTimeout(timeout); }
    }
    if (exitCode !== 0) throw new Error('LCC_CHILD_FAILED');
  }
  return {
    pid: child.pid,
    next(type, { requestId, timeoutMs = 90000 } = {}) {
      if (failed) return Promise.reject(failed);
      const matches = message => message.type === type && (!requestId || message.requestId === requestId);
      const position = messages.findIndex(matches);
      if (position !== -1) return Promise.resolve(messages.splice(position, 1)[0]);
      if (exited) return Promise.reject(new Error('LCC_CHILD_EXITED'));
      return new Promise((resolveMessage, reject) => {
        const waiter = { matches, resolve: resolveMessage, reject };
        waiter.timer = setTimeout(() => { waiters.delete(waiter); reject(new Error('LCC_CHILD_PHASE_TIMEOUT')); }, timeoutMs);
        waiters.add(waiter);
      });
    },
    send(message) {
      if (failed || exited || !child.connected) return Promise.reject(failed ?? new Error('LCC_CHILD_UNAVAILABLE'));
      return new Promise((resolveSent, reject) => {
        child.send(message, error => error ? reject(new Error('LCC_CHILD_SEND_FAILED')) : resolveSent());
      });
    },
    waitExit,
    stop() {
      if (stopPromise) return stopPromise;
      stopPromise = (async () => {
        if (!exited) child.kill('SIGTERM');
        let timeout;
        await Promise.race([exit, new Promise(resolveStopped => { timeout = setTimeout(resolveStopped, 5000); })]);
        clearTimeout(timeout);
        if (!exited) {
          child.kill('SIGKILL');
          let forced;
          await Promise.race([exit, new Promise(resolveStopped => { forced = setTimeout(resolveStopped, 5000); })]);
          clearTimeout(forced);
        }
        if (!exited) throw new Error('LCC_CHILD_SHUTDOWN_FAILED');
      })();
      return stopPromise;
    },
  };
}

export async function sourceIdentity() {
  const options = { cwd: repository, env: isolatedEnvironment(), maxBuffer: 1024 * 1024, timeout: 10000 };
  const commit = (await execute('/usr/bin/git', ['rev-parse', 'HEAD'], options)).stdout.trim();
  const dirty = Boolean((await execute('/usr/bin/git', ['status', '--porcelain'], options)).stdout.trim());
  return { commit, dirty, node: process.version,
    lockfiles: { frontendSha256: digest(await readFile(join(repository, 'package-lock.json'))),
      serverSha256: digest(await readFile(join(repository, 'server/package-lock.json'))) } };
}

export async function migrateDatabases(environment, cwd, signal) {
  const cli = join(repository, 'server/node_modules/prisma/build/index.js');
  for (const config of ['prisma.config.ts', 'prisma.identity.config.ts']) {
    await runCommand(process.execPath, [cli, 'migrate', 'deploy', '--config', join(repository, 'server', config)],
      { cwd, env: environment, timeoutMs: 120000, signal });
  }
}

export function renderSummary(receipt) {
  const rows = receipt.trials.map(trial => {
    if (trial.status !== 'completed') return `| ${trial.clientCount} | Failed | — | — | — | — |`;
    const server = trial.server.metrics;
    const bytes = trial.server.network.api.bytesRead + trial.server.network.api.bytesWritten +
      trial.server.network.websocket.bytesRead + trial.server.network.websocket.bytesWritten;
    const round = Math.max(...trial.client.rounds.map(item => item.elapsedMs));
    return `| ${trial.clientCount} | ${trial.client.readyActors} | ${((server.cpuUserMicros + server.cpuSystemMicros) / 1000).toFixed(1)} | ${(server.sampledRssPeakBytes / 1048576).toFixed(1)} | ${bytes} | ${round.toFixed(1)} |`;
  });
  return [
    '# LCC-12a coordination load evidence', '', `Status: **${receipt.status}**. Source: \`${receipt.source.commit}\`.`, '',
    'These are co-located synthetic Node protocol actors, with real Studio authentication, Hocuspocus and an owned PostgreSQL cluster.',
    'Server and client-driver CPU/RSS are measured in separate processes. The table shows server-process observations.', '',
    '| Requested actors | Ready actors | Server CPU ms | Sampled server RSS MiB | Server TCP payload bytes | Slowest round ms |',
    '| ---: | ---: | ---: | ---: | ---: | ---: |', ...rows, '',
    'TCP payload counts include HTTP/WebSocket framing and omit IP/TCP headers. WebSocket message payload counters are separate in JSON.',
    'PostgreSQL counters cover the disconnected measured databases; observation runs in the separate admin database. They are not query counts or database CPU.',
    'The measured server window includes ticket requests, synchronization, three edit rounds, persistence verification and connection drain.',
    'RSS is a sampled maximum. Client RSS belongs to the whole Node driver, not one browser or physical user.',
    'This workload does not measure document rendering, browser responsiveness, physical devices, production VPS capacity or the complete LCC-12 acceptance.',
    ...(receipt.failure ? ['', `Failure: \`${receipt.failure.code}\` during \`${receipt.failure.phase}\`.`] : []), '',
  ].join('\n');
}

export async function runBenchmark(output) {
  const source = await sourceIdentity();
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output, { mode: 0o700 }); // Refuse to replace any existing evidence directory.
  const receipt = {
    protocol: 'omi-coordination-load-evidence/1', status: 'failed', source,
    environment: { platform: platform(), architecture: arch(), availableParallelism: availableParallelism(),
      totalMemoryBytes: totalmem(), postgres: null },
    scope: { workload: 'coordination-only', computeMode: 'coordination-only',
      topology: 'single-host-loopback-server-and-client-driver', realAuthentication: true, realPostgresql: true,
      browserMeasured: false, publicationProcessingMeasured: false, perDeviceClientMemoryMeasured: false,
      releaseAcceptance: false, egressSandbox: false },
    profile: PROFILE, requestedCohorts: [...COHORTS], startedAt: new Date().toISOString(), completedAt: null,
    trials: [], failure: null,
    cleanup: { serverStopped: true, clientStopped: true, postgresStopped: true, temporaryDirectoryRemoved: true },
  };
  const runId = randomBytes(12).toString('hex');
  const children = new Set();
  const cancellation = new AbortController();
  let phase = 'preflight', ownedDirectory, directoryIdentity, postgres, stopPostgres,
    interrupted = false, deadlineExceeded = false;
  const interrupt = () => {
    interrupted = true;
    cancellation.abort();
    void Promise.allSettled([...children].map(child => child.stop()));
    if (stopPostgres) void stopPostgres().catch(() => {});
  };
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const deadline = setTimeout(() => { deadlineExceeded = true; interrupt(); }, 600000);
  const assertActive = () => {
    if (deadlineExceeded) throw new Error('LCC_BENCHMARK_DEADLINE');
    if (interrupted) throw new Error('LCC_INTERRUPTED');
  };
  const failure = (error, failurePhase) => safeFailure(deadlineExceeded ? new Error('LCC_BENCHMARK_DEADLINE') :
    interrupted ? new Error('LCC_INTERRUPTED') : error, failurePhase);
  try {
    if (source.dirty) throw new Error('LCC_SOURCE_NOT_COMMITTED');
    await checkPostgresBinaries();
    ownedDirectory = await mkdtemp(join(tmpdir(), 'omi-lcc-coordination-'));
    await chmod(ownedDirectory, 0o700);
    directoryIdentity = await lstat(ownedDirectory);
    receipt.cleanup.temporaryDirectoryRemoved = false;
    phase = 'provisioning';
    receipt.cleanup.postgresStopped = false;
    postgres = await startOwnedPostgres(ownedDirectory, runId, {
      signal: cancellation.signal,
      onProcessOwned: ({ stop }) => {
        stopPostgres = stop;
        if (cancellation.signal.aborted) void stop().catch(() => {});
      },
    });
    receipt.environment.postgres = postgres.identity;
    for (const cohort of COHORTS) {
      assertActive();
      const trial = { clientCount: cohort, fixture: fixture(cohort), status: 'failed', client: null,
        server: null, database: null, failure: null };
      receipt.trials.push(trial);
      let seed, server, client;
      try {
        phase = 'migration';
        const databases = await postgres.createDatabases(cohort);
        const documentId = randomUUID();
        const wsPort = await unusedLoopbackPort();
        const environment = isolatedEnvironment({ LCC_RUN_ID: runId, LCC_COHORT: String(cohort),
          LCC_DOCUMENT_ID: documentId, NODE_ENV: 'test', STUDIO_COMPUTE_MODE: 'coordination-only',
          DATABASE_URL: databases.mainUrl, IDENTITY_DATABASE_URL: databases.identityUrl,
          FRONTEND_ORIGIN: 'http://127.0.0.1', MANUSCRIPT_COLLABORATION_ENABLED: 'true',
          COLLABORATION_WS_HOST: '127.0.0.1', COLLABORATION_WS_PORT: String(wsPort),
          INTEGRATION_MASTER_KEY: randomBytes(32).toString('hex') });
        await migrateDatabases(environment, ownedDirectory, cancellation.signal);
        assertActive();
        phase = 'seeding';
        seed = managedChild(serverScript, ['seed'], { cwd: ownedDirectory, env: environment });
        children.add(seed); receipt.cleanup.serverStopped = false;
        const seeded = await seed.next('seeded', { timeoutMs: 180000 });
        await seed.waitExit(); children.delete(seed);
        if (seeded.runId !== runId || seeded.cohort !== cohort || seeded.documentId !== documentId ||
            JSON.stringify(seeded.fixture) !== JSON.stringify(trial.fixture) || seeded.actors?.length !== cohort) {
          throw new Error('LCC_INVALID_SEED_RESULT');
        }
        const before = await postgres.snapshot(databases.names);
        assertActive();
        phase = 'startup';
        server = managedChild(serverScript, ['serve'], { cwd: ownedDirectory, env: environment });
        children.add(server);
        const ready = await server.next('ready');
        validateLoopbackOrigin(ready.apiOrigin); validateLoopbackOrigin(ready.wsUrl, 'ws:');
        if (ready.pid !== server.pid || ready.runId !== runId || ready.cohort !== cohort ||
            new URL(ready.wsUrl).port !== String(wsPort)) throw new Error('LCC_INVALID_SERVER_IDENTITY');
        client = managedChild(clientScript, [], { cwd: ownedDirectory, env: isolatedEnvironment({ LCC_RUN_ID: runId }) });
        children.add(client); receipt.cleanup.clientStopped = false;
        const clientReady = await client.next('ready');
        if (clientReady.runId !== runId) throw new Error('LCC_INVALID_CLIENT_IDENTITY');
        phase = 'measuring';
        const startId = randomUUID();
        await server.send({ type: 'measure-start', requestId: startId });
        await server.next('measurement-started', { requestId: startId, timeoutMs: 5000 });
        const clientResult = client.next('result', { timeoutMs: PROFILE.trialTimeoutMs + 10000 });
        void clientResult.catch(() => {});
        await client.send({ type: 'run', runId, cohort, apiOrigin: ready.apiOrigin, wsUrl: ready.wsUrl,
          frontendOrigin: 'http://127.0.0.1', documentId, actors: seeded.actors, fixture: trial.fixture });
        const result = await clientResult;
        if (result.runId !== runId || result.cohort !== cohort) throw new Error('LCC_INVALID_CLIENT_RESULT');
        // The driver only returns the documented numerical/digest result. Its
        // private actors, session material and initialization message stay here.
        try { validateClientResult(result.result, cohort); }
        catch { throw new Error('LCC_INVALID_CLIENT_RESULT'); }
        trial.client = result.result;
        if (trial.client?.status !== 'completed' || !trial.client.final) throw new Error('LCC_CLIENT_WORKLOAD_FAILED');
        await client.waitExit(); children.delete(client); receipt.cleanup.clientStopped = true;
        assertActive();
        phase = 'persistence';
        const finishId = randomUUID();
        await server.send({ type: 'measure-finish', requestId: finishId, expected: {
          textSha256: trial.client.final.textSha256, stateVectorSha256: trial.client.final.stateVectorSha256,
        } });
        const finished = await server.next('finished', { requestId: finishId, timeoutMs: 30000 });
        const serverResult = { metrics: finished.metrics, persistence: finished.persistence, network: finished.network };
        try { validateServerResult(serverResult); }
        catch { throw new Error('LCC_INVALID_SERVER_RESULT'); }
        trial.server = serverResult;
        await server.waitExit(); children.delete(server); receipt.cleanup.serverStopped = true;
        phase = 'database';
        const after = await postgres.snapshot(databases.names);
        trial.database = { main: databaseDelta(before.main, after.main), identity: databaseDelta(before.identity, after.identity) };
        trial.status = 'completed';
        // Check cross-process invariants before accepting this cohort. This
        // in-progress view is never written as an evidence receipt.
        phase = 'validation';
        validateReceipt({ ...receipt, status: 'failed', completedAt: new Date().toISOString(),
          failure: { code: 'LCC_IN_PROGRESS', phase } });
      } catch (error) { trial.status = 'failed'; trial.failure = failure(error, phase); throw error; }
      finally {
        for (const child of [client, server, seed]) {
          if (!child) continue;
          await child.stop(); children.delete(child);
        }
        receipt.cleanup.serverStopped = true; receipt.cleanup.clientStopped = true;
      }
    }
    receipt.status = 'completed';
  } catch (error) { receipt.failure = failure(error, phase); }
  finally {
    phase = 'cleanup';
    const stopped = await Promise.allSettled([...children].map(child => child.stop()));
    if (stopped.some(result => result.status === 'rejected')) {
      receipt.failure ??= { code: 'LCC_CHILD_SHUTDOWN_FAILED', phase };
    } else { receipt.cleanup.serverStopped = true; receipt.cleanup.clientStopped = true; }
    try {
      if (stopPostgres) {
        await stopPostgres(); receipt.cleanup.postgresStopped = true;
      }
    }
    catch { receipt.failure ??= { code: 'LCC_POSTGRES_SHUTDOWN_FAILED', phase }; }
    if (ownedDirectory && receipt.cleanup.postgresStopped && receipt.cleanup.serverStopped && receipt.cleanup.clientStopped) {
      try {
        const current = await lstat(ownedDirectory);
        if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== directoryIdentity.dev ||
            current.ino !== directoryIdentity.ino) {
          receipt.failure ??= { code: 'LCC_DIRECTORY_IDENTITY_CHANGED', phase };
        } else {
          await rm(ownedDirectory, { recursive: true }); receipt.cleanup.temporaryDirectoryRemoved = true;
        }
      } catch { receipt.failure ??= { code: 'LCC_TEMPORARY_CLEANUP_FAILED', phase }; }
    }
    process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt);
    clearTimeout(deadline);
  }
  if (receipt.failure || interrupted) {
    receipt.status = 'failed'; receipt.failure ??= { code: 'LCC_INTERRUPTED', phase: 'cleanup' };
  }
  receipt.completedAt = new Date().toISOString();
  validateReceipt(receipt);
  const json = JSON.stringify(receipt, null, 2) + '\n';
  if (Buffer.byteLength(json) > 1024 * 1024) throw new Error('LCC_EVIDENCE_TOO_LARGE');
  await writeFile(join(output, 'evidence.json'), json, { flag: 'wx', mode: 0o600 });
  await writeFile(join(output, 'summary.md'), renderSummary(receipt), { flag: 'wx', mode: 0o600 });
  return receipt;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const receipt = await runBenchmark(options.output);
    console.log(renderSummary(receipt));
    if (receipt.status !== 'completed') process.exitCode = 1;
  } catch (error) {
    console.error(safeFailure(error, 'controller').code);
    process.exitCode = 1;
  }
}
