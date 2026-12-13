import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, arch, platform, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { managedChild, migrateDatabases, parseArguments as parseOutputArguments,
  safeFailure, sourceIdentity } from './benchmark-coordination-load.mjs';
import { childEnvironment as processingEnvironment } from './benchmark-processing-placement.mjs';
import { fixture, validateClientResult, validateLoopbackOrigin } from './lcc-load/contract.mjs';
import { checkPostgresBinaries, databaseDelta, isolatedEnvironment, startOwnedPostgres,
  unusedLoopbackPort } from './lcc-load/postgres.mjs';
import { validateDriverResult } from './lcc-processing/contract.mjs';
import { jsonDriver } from './lcc-processing/driver-process.mjs';
import { processingWorkspace } from './lcc-processing/server.mjs';
import { processingTools } from './lcc-processing/tools.mjs';
import { ARMS, PROFILE, SCOPE, renderSummary, summarizeReceipt, validateProcessorResult,
  validateReceipt, validateServerResult } from './lcc-combined/contract.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const serverScript = fileURLToPath(new URL('./lcc-combined/server.mjs', import.meta.url));
const workerScript = fileURLToPath(new URL('./lcc-combined/worker.mjs', import.meta.url));
const clientScript = fileURLToPath(new URL('./lcc-combined/clients.mjs', import.meta.url));
const driverScript = fileURLToPath(new URL('./lcc-processing/driver.py', import.meta.url));
const ORIGIN = 'http://127.0.0.1';
const WHOLE_TIMEOUT_MS = 20 * 60 * 1000;

export function parseArguments(args) {
  return parseOutputArguments(args.length ? args : ['--output', 'benchmark-results/lcc-combined']);
}

export function combinedEnvironment({ runId, role, root, clientCount, mode, documentId, wsPort, databases, key }) {
  if (!/^[a-f0-9]{24}$/.test(runId) || !['seed', 'api'].includes(role) ||
      !ARMS.some(arm => arm.clientCount === clientCount && arm.mode === mode)) {
    throw new Error('LCC_INVALID_COMBINED_ROLE');
  }
  const workspace = join(root, role === 'seed' ? 's' : 'a');
  const environment = isolatedEnvironment({ LCC_COMBINED_RUN_ID: runId, LCC_COMBINED_ROLE: role,
    LCC_COMBINED_ROOT: root, LCC_COMBINED_WORKSPACE: workspace,
    LCC_COMBINED_COHORT: String(clientCount), LCC_COMBINED_MODE: mode, LCC_COMBINED_DOCUMENT_ID: documentId,
    NODE_ENV: 'test', TMPDIR: workspace, FRONTEND_ORIGIN: ORIGIN,
    DATABASE_URL: databases.mainUrl, IDENTITY_DATABASE_URL: databases.identityUrl,
    INTEGRATION_MASTER_KEY: key, MANUSCRIPT_COLLABORATION_ENABLED: 'true',
    COLLABORATION_WS_HOST: '127.0.0.1', COLLABORATION_WS_PORT: String(wsPort),
    STUDIO_COMPUTE_MODE: role === 'api' && mode === 'shared' ? 'shared' : 'coordination-only' });
  if (role === 'api' && mode === 'shared') {
    Object.assign(environment, { PDF_WORKER_REQUIRED: 'true', PDF_WORKER_SOCKET: join(root, 'w.sock') });
  }
  return environment;
}

/** Confirmation must follow both independent observations. A missed overlap
 * fails the arm; it never schedules another render or delays the real executor.
 */
export async function confirmExecutionOverlap(accepted, converged, confirm) {
  await Promise.all([accepted, converged]);
  const proof = await confirm();
  if (proof.invocation !== 1 || proof.active !== true) throw new Error('LCC_COMBINED_OVERLAP_MISSED');
  return proof;
}

export function abortable(promise, signal) {
  if (signal.aborted) {
    // The operation may have been created immediately before cancellation.
    // Its eventual child-exit rejection still needs an attached consumer.
    void promise.catch(() => {});
    return Promise.reject(new Error('LCC_COMBINED_INTERRUPTED'));
  }
  let abort;
  const interrupted = new Promise((_, reject) => {
    abort = () => reject(new Error('LCC_COMBINED_INTERRUPTED'));
    signal.addEventListener('abort', abort, { once: true });
  });
  return Promise.race([promise, interrupted]).finally(() => signal.removeEventListener('abort', abort));
}

async function removeOwnedDirectories(directories) {
  for (const { root, identity } of directories) {
    const current = await lstat(root);
    if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev || current.ino !== identity.ino) {
      throw new Error('LCC_DIRECTORY_IDENTITY_CHANGED');
    }
  }
  for (const { root } of directories) await rm(root, { recursive: true });
}

export async function runBenchmark(output) {
  const source = await sourceIdentity();
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output, { mode: 0o700 });
  const receipt = {
    protocol: 'omi-combined-load-evidence/1', status: 'failed', source,
    environment: { platform: platform(), architecture: arch(), availableParallelism: availableParallelism(),
      totalMemoryBytes: totalmem(), postgres: null, tools: null },
    scope: SCOPE, profile: PROFILE, startedAt: new Date().toISOString(), completedAt: null,
    trials: [], failure: null,
    cleanup: { serverStopped: true, processorStopped: true, clientStopped: true,
      pdfDriverStopped: true, postgresStopped: true, temporaryDirectoryRemoved: true },
  };
  const cancellation = new AbortController();
  const children = [], drivers = [], directories = [];
  const runId = randomBytes(12).toString('hex');
  let phase = 'preflight', stopPostgres, deadlineExceeded = false;
  const interrupt = () => cancellation.abort();
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const timer = setTimeout(() => { deadlineExceeded = true; interrupt(); }, WHOLE_TIMEOUT_MS);
  const failure = (error, stage) => safeFailure(deadlineExceeded ? new Error('LCC_COMBINED_DEADLINE') :
    cancellation.signal.aborted ? new Error('LCC_INTERRUPTED') : error, stage);
  const active = () => {
    if (deadlineExceeded) throw new Error('LCC_COMBINED_DEADLINE');
    if (cancellation.signal.aborted) throw new Error('LCC_INTERRUPTED');
  };
  const ownedDirectory = async prefix => {
    const root = await mkdtemp(join(tmpdir(), prefix));
    await chmod(root, 0o700);
    directories.push({ root, identity: await lstat(root) });
    receipt.cleanup.temporaryDirectoryRemoved = false;
    return root;
  };
  const ownChild = (kind, script, args, cwd, environment) => {
    const value = { kind, child: managedChild(script, args, { cwd, env: environment }),
      ready: false, confirmed: false, workspace: cwd };
    children.push(value);
    receipt.cleanup[kind === 'processor' ? 'processorStopped' : kind === 'client' ? 'clientStopped' : 'serverStopped'] = false;
    return value;
  };
  const next = (service, type, options = {}, signal = cancellation.signal) => signal.aborted
    ? Promise.reject(new Error('LCC_COMBINED_INTERRUPTED'))
    : abortable(service.child.next(type, options), signal);
  const closeDirect = async service => {
    if (!service || service.confirmed) return;
    await service.child.stop();
    service.confirmed = true;
  };
  const closeService = async service => {
    if (!service || service.confirmed) return;
    try {
      if (service.ready) {
        const requestId = randomUUID();
        await service.child.send({ type: 'shutdown', requestId });
        const stopped = await service.child.next('stopped', { requestId, timeoutMs: 205000 });
        if (stopped.runId !== runId || stopped.confirmed !== true ||
            (service.kind === 'processor' && stopped.role !== service.role) ||
            (service.kind === 'server' && (stopped.cohort !== service.clientCount || stopped.mode !== service.mode))) {
          throw new Error('LCC_COMBINED_SHUTDOWN_UNCONFIRMED');
        }
        await service.child.waitExit(15000);
        service.confirmed = true;
      }
    } finally {
      await service.child.stop();
      // The API and seeder cannot spawn renderers in this harness. A direct
      // worker exit, however, never proves its renderer descendants were reaped.
      if (service.kind !== 'processor') service.confirmed = true;
    }
  };
  const stopDrivers = async () => {
    for (const driver of drivers) if (!driver.confirmed) {
      const result = await driver.stop();
      if (result?.confirmed !== true) throw new Error('LCC_DRIVER_SHUTDOWN_UNCONFIRMED');
      driver.confirmed = true;
    }
    receipt.cleanup.pdfDriverStopped = true;
  };
  try {
    if (source.dirty) throw new Error('LCC_SOURCE_NOT_COMMITTED');
    await checkPostgresBinaries();
    const tools = await processingTools(repository);
    receipt.environment.tools = tools.identity;
    active();
    const postgresRoot = await ownedDirectory('omc-');
    phase = 'provisioning';
    receipt.cleanup.postgresStopped = false;
    const postgres = await startOwnedPostgres(postgresRoot, runId, {
      signal: cancellation.signal, onProcessOwned: ({ stop }) => { stopPostgres = stop; },
    });
    receipt.environment.postgres = postgres.identity;
    for (const arm of ARMS) {
      active();
      const row = { ...arm, status: 'failed', fixture: fixture(arm.clientCount), priorities: null,
        warmup: null, client: null, server: null, database: null, processing: null, overlap: null, failure: null };
      receipt.trials.push(row);
      let seed, api, processor, client, pdfTask;
      const armCancellation = new AbortController();
      const armSignal = AbortSignal.any([cancellation.signal, armCancellation.signal]);
      try {
        const root = await ownedDirectory('oc-');
        const databases = await postgres.createDatabases(`combined_${arm.clientCount}_${arm.mode}`);
        const context = { ...arm, runId, root, databases, key: randomBytes(32).toString('hex'),
          pair: randomBytes(32).toString('hex'), documentId: randomUUID(), wsPort: await unusedLoopbackPort(), tools };
        for (const label of ['s', 'a', 'c']) await mkdir(join(root, label), { mode: 0o700 });
        phase = 'migration';
        await migrateDatabases(combinedEnvironment({ ...context, role: 'seed' }), join(root, 's'), cancellation.signal);
        phase = 'seeding';
        seed = ownChild('server', serverScript, [], join(root, 's'), combinedEnvironment({ ...context, role: 'seed' }));
        const seeded = await next(seed, 'seeded', { timeoutMs: 180000 });
        await seed.child.waitExit(); seed.confirmed = true;
        if (seeded.runId !== runId || seeded.cohort !== arm.clientCount || seeded.mode !== arm.mode ||
            seeded.documentId !== context.documentId || seeded.actors?.length !== arm.clientCount ||
            JSON.stringify(seeded.fixture) !== JSON.stringify(row.fixture)) throw new Error('LCC_INVALID_COMBINED_SEED');

        const startApi = async () => {
          const service = ownChild('server', serverScript, [], join(root, 'a'), combinedEnvironment({ ...context, role: 'api' }));
          Object.assign(service, arm);
          const ready = await next(service, 'ready', { timeoutMs: 60000 });
          validateLoopbackOrigin(ready.apiOrigin); validateLoopbackOrigin(ready.wsUrl, 'ws:');
          if (ready.runId !== runId || ready.cohort !== arm.clientCount || ready.mode !== arm.mode ||
              ready.pid !== service.child.pid || new URL(ready.wsUrl).port !== String(context.wsPort) ||
              !Number.isSafeInteger(ready.priority) || ready.priority < -20 || ready.priority > 19) {
            throw new Error('LCC_INVALID_COMBINED_API');
          }
          Object.assign(service, { ready: true, origin: ready.apiOrigin, wsUrl: ready.wsUrl, priority: ready.priority });
          return service;
        };
        const beginProcessorObservation = async () => {
          const requestId = randomUUID();
          await processor.child.send({ type: 'observe-start', requestId });
          await next(processor, 'observation-started', { requestId, timeoutMs: 5000 }, armSignal);
          return requestId;
        };
        const finishProcessorObservation = async requestId => {
          await processor.child.send({ type: 'observe-finish', requestId });
          const finished = await next(processor, 'observation-finished', { requestId, timeoutMs: 5000 }, armSignal);
          const result = { observation: finished.observation, execution: finished.execution };
          try { validateProcessorResult(result); } catch { throw new Error('LCC_INVALID_COMBINED_PROCESSOR'); }
          return result;
        };
        const render = async (holder, kind) => {
          const verificationDirectory = join(root, kind);
          await mkdir(verificationDirectory, { mode: 0o700 });
          const result = await jsonDriver('/usr/bin/python3', [driverScript], {
            protocol: 'omi-processing-driver/1', mode: arm.mode, apiOrigin: api.origin,
            processorOrigin: arm.mode === 'shared' ? api.origin : processor.origin, origin: ORIGIN,
            token: arm.mode === 'shared' ? seeded.actors[0].token : context.pair,
            roots: { api: { pid: api.child.pid, workspace: api.workspace },
              processor: { pid: processor.child.pid, workspace: processor.workspace } },
            verificationDirectory, parentPid: process.pid,
          }, { cwd: root, signal: armSignal, timeoutMs: PROFILE.pdfDriverTimeoutMs + 5000,
            onOwned: ({ stop }) => { drivers.push({ stop, confirmed: false }); receipt.cleanup.pdfDriverStopped = false; } });
          await stopDrivers();
          try { validateDriverResult(result); } catch { throw new Error('LCC_INVALID_PROCESSING_DRIVER_RESULT'); }
          if (result.mode !== arm.mode) throw new Error('LCC_PROCESSING_MODE_MISMATCH');
          holder.driver = result;
          if (result.status !== 'completed') throw new Error('LCC_PROCESSING_WORKLOAD_FAILED');
          return result;
        };

        phase = 'startup';
        if (arm.mode !== 'baseline') {
          const role = 'worker-' + arm.mode;
          const workspace = processingWorkspace(root, role);
          await mkdir(workspace, { mode: 0o700 });
          await mkdir(join(workspace, 'cache'), { mode: 0o700 });
          processor = ownChild('processor', workerScript, [], workspace, processingEnvironment({ ...context, role }));
          processor.role = role;
          const ready = await next(processor, 'ready', { timeoutMs: 60000 });
          if (ready.runId !== runId || ready.role !== role || ready.pid !== processor.child.pid || ready.priority !== 10 ||
              (arm.mode === 'shared' ? ready.origin !== null : ready.origin !== 'http://127.0.0.1:43871')) {
            throw new Error('LCC_INVALID_COMBINED_PROCESSOR');
          }
          Object.assign(processor, { ready: true, origin: ready.origin, priority: ready.priority });
          api = await startApi();
          row.priorities = { api: api.priority, processor: processor.priority };
          phase = 'warmup';
          row.warmup = { driver: null, processor: null };
          const observationId = await beginProcessorObservation();
          await render(row.warmup, 'warmup');
          row.warmup.processor = await finishProcessorObservation(observationId);
          // Warmup authenticates only the shared API. Restart both placements'
          // APIs before the disconnected database baseline and real cohort.
          await closeService(api); api = null;
        }
        phase = 'database-baseline';
        const before = await postgres.snapshot(databases.names);
        phase = 'startup';
        api = await startApi();
        row.priorities = { api: api.priority, processor: processor?.priority ?? null };
        client = ownChild('client', clientScript, [], join(root, 'c'), isolatedEnvironment({ LCC_RUN_ID: runId }));
        const clientReady = await next(client, 'ready');
        if (clientReady.runId !== runId) throw new Error('LCC_INVALID_COMBINED_CLIENT');
        const measurementId = randomUUID();
        await api.child.send({ type: 'measure-start', requestId: measurementId });
        await next(api, 'measurement-started', { requestId: measurementId, timeoutMs: 5000 });

        phase = 'measuring';
        let ordinal = 0;
        const order = {};
        const mark = name => {
          if (Object.hasOwn(order, name)) throw new Error('LCC_DUPLICATE_COMBINED_EVENT');
          order[name] = ++ordinal;
        };
        const cohort = next(client, 'cohort-ready', { timeoutMs: PROFILE.coordinationTimeoutMs }, armSignal).then(message => {
          if (message.runId !== runId || message.cohort !== arm.clientCount || message.mode !== arm.mode ||
              message.readyActors !== arm.clientCount || message.maxConnected !== arm.clientCount ||
              message.connectionAttempts !== arm.clientCount) throw new Error('LCC_INVALID_COMBINED_COHORT');
          mark('cohortReady'); return message;
        });
        const converged = next(client, 'round-complete', { timeoutMs: PROFILE.coordinationTimeoutMs }, armSignal).then(message => {
          if (message.runId !== runId || message.cohort !== arm.clientCount || message.mode !== arm.mode ||
              message.round !== 0 || message.completedActors !== arm.clientCount ||
              !Number.isFinite(message.elapsedMs) || message.elapsedMs < 0) throw new Error('LCC_INVALID_COMBINED_ROUND');
          mark('clientConverged'); return message;
        });
        const result = next(client, 'result', { timeoutMs: PROFILE.coordinationTimeoutMs + 10000 }, armSignal).then(message => {
          if (message.runId !== runId || message.cohort !== arm.clientCount || message.mode !== arm.mode) {
            throw new Error('LCC_INVALID_COMBINED_CLIENT_RESULT');
          }
          try { validateClientResult(message.result, arm.clientCount); }
          catch { throw new Error('LCC_INVALID_COMBINED_CLIENT_RESULT'); }
          row.client = message.result;
          if (message.result.status !== 'completed') throw new Error('LCC_CLIENT_WORKLOAD_FAILED');
          return message.result;
        }).catch(error => { armCancellation.abort(); throw error; });
        for (const promise of [cohort, converged, result]) void promise.catch(() => {});
        await client.child.send({ type: 'run', runId, cohort: arm.clientCount, mode: arm.mode,
          apiOrigin: api.origin, wsUrl: api.wsUrl, frontendOrigin: ORIGIN,
          documentId: context.documentId, actors: seeded.actors, fixture: row.fixture });
        await cohort;
        const watchId = randomUUID();
        const accepted = next(api, 'accepted', { requestId: watchId, timeoutMs: PROFILE.coordinationTimeoutMs }, armSignal).then(message => {
          if (message.accepted?.complete !== true || message.accepted.round !== 0 ||
              message.accepted.expectedActors !== arm.clientCount || message.accepted.acceptedActors !== arm.clientCount ||
              message.accepted.connectionsAtWatch !== arm.clientCount || message.accepted.connectionsAtAcceptance !== arm.clientCount) {
            throw new Error('LCC_INVALID_COMBINED_ACCEPTANCE');
          }
          mark('serverAccepted'); return message.accepted;
        });
        void accepted.catch(() => {});
        await api.child.send({ type: 'watch-round', requestId: watchId });
        await next(api, 'round-watched', { requestId: watchId, timeoutMs: 5000 }, armSignal);
        const release = async type => {
          mark(type === 'release' ? 'roundReleased' : 'recoveryReleased');
          await client.child.send({ type, runId, cohort: arm.clientCount, mode: arm.mode });
        };
        if (processor) {
          row.processing = { driver: null, processor: null };
          const observationId = await beginProcessorObservation();
          const started = next(processor, 'execution-started', { requestId: observationId, timeoutMs: 30000 }, armSignal).then(message => {
            if (message.invocation !== 1) throw new Error('LCC_INVALID_COMBINED_EXECUTION');
            mark('executionStarted'); return message;
          });
          const settled = next(processor, 'execution-settled', { requestId: observationId, timeoutMs: PROFILE.pdfDriverTimeoutMs }, armSignal).then(message => {
            if (message.invocation !== 1 || message.success !== true) throw new Error('LCC_COMBINED_EXECUTION_FAILED');
            mark('executionSettled'); return message;
          });
          for (const promise of [started, settled]) void promise.catch(() => {});
          pdfTask = render(row.processing, 'measured').then(value => { mark('pdfVerified'); return value; });
          void pdfTask.catch(() => {});
          // A render failure before dispatch must not leave the ready cohort
          // waiting for an event that can no longer occur.
          await Promise.race([started, pdfTask.then(() => started)]);
          await release('release');
          await confirmExecutionOverlap(accepted, converged, async () => {
            const requestId = randomUUID();
            // Observe arrival before sending: the executor may settle as soon
            // as it confirms, before the send callback has resumed this task.
            const confirmation = next(processor, 'execution-confirmed', { requestId, timeoutMs: 5000 }, armSignal).then(confirmed => {
              if (confirmed.observationId !== observationId) throw new Error('LCC_INVALID_COMBINED_CONFIRMATION');
              mark('executionActiveConfirmed'); return confirmed;
            });
            void confirmation.catch(() => {});
            await processor.child.send({ type: 'confirm-active', requestId, observationId });
            return confirmation;
          });
          await Promise.all([pdfTask, settled]);
          row.processing.processor = await finishProcessorObservation(observationId);
          await release('resume');
          row.overlap = { protocol: 'omi-combined-overlap/1', readyActors: arm.clientCount,
            acceptedActors: arm.clientCount, convergedActors: arm.clientCount, order };
        } else {
          await release('release');
          await Promise.all([accepted, converged]);
          await release('resume');
        }
        await result;
        await client.child.waitExit(); client.confirmed = true;
        phase = 'persistence';
        const finishId = randomUUID();
        await api.child.send({ type: 'measure-finish', requestId: finishId, expected: {
          textSha256: row.client.final.textSha256, stateVectorSha256: row.client.final.stateVectorSha256,
        } });
        const finished = await next(api, 'finished', { requestId: finishId, timeoutMs: 30000 });
        const serverResult = { metrics: finished.metrics, persistence: finished.persistence,
          network: finished.network, accepted: finished.accepted };
        try { validateServerResult(serverResult, arm.clientCount); }
        catch { throw new Error('LCC_INVALID_COMBINED_SERVER_RESULT'); }
        row.server = serverResult;
        await api.child.waitExit(); api.confirmed = true;
        phase = 'database';
        const after = await postgres.snapshot(databases.names);
        row.database = { main: databaseDelta(before.main, after.main), identity: databaseDelta(before.identity, after.identity) };
        if (processor) await closeService(processor);
        row.status = 'completed';
        phase = 'validation';
        validateReceipt({ ...receipt, status: 'failed', completedAt: new Date().toISOString(),
          failure: { code: 'LCC_IN_PROGRESS', phase } });
      } catch (error) {
        row.status = 'failed'; row.failure = failure(error, phase); throw error;
      } finally {
        armCancellation.abort();
        await stopDrivers();
        if (pdfTask) await pdfTask.catch(() => {});
        for (const service of [client, seed]) await closeDirect(service);
        for (const service of [api, processor]) await closeService(service);
      }
    }
    receipt.status = 'completed';
  } catch (error) { receipt.failure = failure(error, phase); }
  finally {
    phase = 'cleanup';
    try { await stopDrivers(); }
    catch { receipt.failure ??= { code: 'LCC_DRIVER_SHUTDOWN_UNCONFIRMED', phase }; }
    await Promise.allSettled(children.filter(service => !service.confirmed).map(service =>
      service.kind === 'processor' ? closeService(service) : closeDirect(service)));
    for (const [kind, key] of [['server', 'serverStopped'], ['processor', 'processorStopped'], ['client', 'clientStopped']]) {
      receipt.cleanup[key] = children.filter(service => service.kind === kind).every(service => service.confirmed);
    }
    receipt.cleanup.pdfDriverStopped = drivers.every(driver => driver.confirmed);
    if (!receipt.cleanup.serverStopped || !receipt.cleanup.processorStopped || !receipt.cleanup.clientStopped ||
        !receipt.cleanup.pdfDriverStopped) receipt.failure ??= { code: 'LCC_COMBINED_SHUTDOWN_UNCONFIRMED', phase };
    try { if (stopPostgres) { await stopPostgres(); receipt.cleanup.postgresStopped = true; } }
    catch { receipt.failure ??= { code: 'LCC_POSTGRES_SHUTDOWN_UNCONFIRMED', phase }; }
    if (Object.entries(receipt.cleanup).every(([key, value]) => key === 'temporaryDirectoryRemoved' || value)) {
      try {
        await removeOwnedDirectories(directories);
        receipt.cleanup.temporaryDirectoryRemoved = true;
      } catch { receipt.failure ??= { code: 'LCC_TEMPORARY_CLEANUP_FAILED', phase }; }
    }
    process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); clearTimeout(timer);
  }
  if (receipt.failure || cancellation.signal.aborted) {
    receipt.status = 'failed'; receipt.failure ??= { code: 'LCC_INTERRUPTED', phase: 'cleanup' };
  }
  receipt.completedAt = new Date().toISOString();
  validateReceipt(receipt);
  for (const [name, value] of [['evidence.json', receipt], ['comparison.json', summarizeReceipt(receipt)]]) {
    const text = JSON.stringify(value, null, 2) + '\n';
    if (Buffer.byteLength(text) > 1024 * 1024) throw new Error('LCC_EVIDENCE_TOO_LARGE');
    await writeFile(join(output, name), text, { flag: 'wx', mode: 0o600 });
  }
  await writeFile(join(output, 'summary.md'), renderSummary(receipt), { flag: 'wx', mode: 0o600 });
  return receipt;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const receipt = await runBenchmark(parseArguments(process.argv.slice(2)).output);
    console.log(renderSummary(receipt));
    if (receipt.status !== 'completed') process.exitCode = 1;
  } catch (error) { console.error(safeFailure(error, 'controller').code); process.exitCode = 1; }
}
