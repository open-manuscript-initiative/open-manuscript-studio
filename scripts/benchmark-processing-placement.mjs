import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, arch, platform, tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { managedChild, migrateDatabases, parseArguments as parseOutputArguments,
  safeFailure, sourceIdentity } from './benchmark-coordination-load.mjs';
import { checkPostgresBinaries, isolatedEnvironment, startOwnedPostgres } from './lcc-load/postgres.mjs';
import { validateLoopbackOrigin } from './lcc-load/contract.mjs';
import { PROFILE, renderSummary, summarizeReceipt, validateDriverResult,
  validateObservation, validateReceipt } from './lcc-processing/contract.mjs';
import { jsonDriver } from './lcc-processing/driver-process.mjs';
import { processingTools } from './lcc-processing/tools.mjs';
import { processingWorkspace } from './lcc-processing/server.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const childScript = fileURLToPath(new URL('./lcc-processing/server.mjs', import.meta.url));
const driverScript = fileURLToPath(new URL('./lcc-processing/driver.py', import.meta.url));
const ORIGIN = 'http://127.0.0.1';
const ROLES = ['worker-shared', 'api-shared', 'worker-local', 'api-local'];
const WHOLE_TIMEOUT_MS = 15 * 60 * 1000;

export function parseArguments(args) {
  return parseOutputArguments(args.length ? args : ['--output', 'benchmark-results/lcc-processing']);
}

export function childEnvironment({ runId, role, root, databases, key, pair, tools }) {
  if (!/^[a-f0-9]{24}$/.test(runId) || !['seed', ...ROLES].includes(role)) throw new Error('LCC_INVALID_PROCESSING_ROLE');
  const workspace = processingWorkspace(root, role);
  const environment = isolatedEnvironment({
    LCC_PROCESSING_RUN_ID: runId, LCC_PROCESSING_ROLE: role,
    LCC_PROCESSING_ROOT: root, LCC_PROCESSING_WORKSPACE: workspace,
    LCC_PROCESSING_ORIGIN: ORIGIN, NODE_ENV: 'test', TMPDIR: workspace,
  });
  if (role === 'seed' || role.startsWith('api-')) {
    Object.assign(environment, { DATABASE_URL: databases.mainUrl, IDENTITY_DATABASE_URL: databases.identityUrl,
      INTEGRATION_MASTER_KEY: key, FRONTEND_ORIGIN: ORIGIN,
      STUDIO_COMPUTE_MODE: role === 'api-shared' ? 'shared' : 'coordination-only',
      MANUSCRIPT_COLLABORATION_ENABLED: 'false' });
    if (role === 'api-shared') Object.assign(environment, { PDF_WORKER_REQUIRED: 'true', PDF_WORKER_SOCKET: join(root, 'w.sock') });
  } else {
    Object.assign(environment, { VIVLIOSTYLE_CLI_JS: tools.cli,
      VIVLIOSTYLE_EXECUTABLE_BROWSER: tools.browser, VIVLIOSTYLE_TIMEOUT_SECONDS: '120',
      XDG_CACHE_HOME: join(workspace, 'cache') });
    if (role === 'worker-local') Object.assign(environment, {
      LCC_PAIRING_TOKEN: pair, OMI_WORKSTATION_CPU_BUSY_PERCENT: '100', OMI_WORKSTATION_MIN_AVAILABLE_MIB: '256',
    });
  }
  return environment;
}

async function observeStart(service, requestId) {
  await service.child.send({ type: 'observe-start', requestId });
  await service.child.next('observation-started', { requestId, timeoutMs: 5000 });
}

async function observeFinish(service, requestId) {
  await service.child.send({ type: 'observe-finish', requestId });
  const message = await service.child.next('observation-finished', { requestId, timeoutMs: 5000 });
  try { validateObservation(message.observation); }
  catch { throw new Error('LCC_INVALID_PROCESSING_OBSERVATION'); }
  return message.observation;
}

async function shutdownService(service) {
  let confirmed = false;
  try {
    if (service.ready) {
      const requestId = randomUUID();
      await service.child.send({ type: 'shutdown', requestId });
      const result = await service.child.next('stopped', { requestId, timeoutMs: 205000 });
      if (result.runId !== service.runId || result.role !== service.role || result.confirmed !== true) {
        throw new Error('LCC_PROCESSING_SHUTDOWN_UNCONFIRMED');
      }
      await service.child.waitExit(15000);
      confirmed = true;
    }
  } catch { /* A forced direct-child exit is not proof of renderer-tree cleanup. */ }
  await service.child.stop();
  return confirmed;
}

export async function runBenchmark(output) {
  const source = await sourceIdentity();
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output, { mode: 0o700 });
  const receipt = {
    protocol: 'omi-processing-placement-evidence/1', status: 'failed', source,
    environment: { platform: platform(), architecture: arch(), availableParallelism: availableParallelism(),
      totalMemoryBytes: totalmem(), postgres: null, tools: null, priorities: null },
    scope: { topology: 'single-host-loopback-separate-processes', workload: '74-page-render-only',
      realAuthentication: true, realPostgresql: true, browserUiMeasured: false,
      physicalDeviceMeasured: false, concurrentCapacityMeasured: false, releaseAcceptance: false, egressSandbox: false },
    profile: PROFILE, startedAt: new Date().toISOString(), completedAt: null,
    warmups: [], trials: [], failure: null,
    cleanup: { servicesStopped: true, postgresStopped: true, driverStopped: true, temporaryDirectoryRemoved: true },
  };
  const cancellation = new AbortController();
  const services = new Map();
  let phase = 'preflight', root, directoryIdentity, stopPostgres, seed, seedExited = true,
    stopDriver, interrupted = false, deadlineExceeded = false;
  const interrupt = () => { interrupted = true; cancellation.abort(); };
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const timer = setTimeout(() => { deadlineExceeded = true; interrupt(); }, WHOLE_TIMEOUT_MS);
  const active = () => {
    if (deadlineExceeded) throw new Error('LCC_PROCESSING_DEADLINE');
    if (interrupted) throw new Error('LCC_INTERRUPTED');
  };
  const failure = (error, stage) => safeFailure(deadlineExceeded ? new Error('LCC_PROCESSING_DEADLINE') :
    interrupted ? new Error('LCC_INTERRUPTED') : error, stage);
  try {
    if (source.dirty) throw new Error('LCC_SOURCE_NOT_COMMITTED');
    await checkPostgresBinaries();
    const tools = await processingTools(repository);
    receipt.environment.tools = tools.identity;
    active();
    // Chromium adds nested profile/socket names beneath the local worker's
    // per-attempt workspace. Keep its parent as short as the native smoke.
    root = await mkdtemp(join(tmpdir(), 'op-'));
    await chmod(root, 0o700);
    directoryIdentity = await lstat(root);
    receipt.cleanup.temporaryDirectoryRemoved = false;
    phase = 'provisioning';
    receipt.cleanup.postgresStopped = false;
    const postgres = await startOwnedPostgres(root, randomBytes(12).toString('hex'), {
      signal: cancellation.signal,
      onProcessOwned: ({ stop }) => { stopPostgres = stop; },
    });
    receipt.environment.postgres = postgres.identity;
    const databases = await postgres.createDatabases('processing');
    // The database owner name is generated by the same invocation-owned cluster.
    const runId = new URL(databases.mainUrl).pathname.match(/^\/omi_lcc_([a-f0-9]{24})_processing$/)?.[1];
    if (!runId) throw new Error('LCC_INVALID_DATABASE_SCOPE');
    const key = randomBytes(32).toString('hex'), pair = randomBytes(32).toString('hex');
    for (const role of ['seed', ...ROLES]) {
      await mkdir(processingWorkspace(root, role), { mode: 0o700 });
      if (role.startsWith('worker-')) await mkdir(join(processingWorkspace(root, role), 'cache'), { mode: 0o700 });
    }
    const context = { runId, root, databases, key, pair, tools };
    phase = 'migration';
    await migrateDatabases(childEnvironment({ ...context, role: 'seed' }), processingWorkspace(root, 'seed'), cancellation.signal);
    active();
    phase = 'seeding';
    seedExited = false; receipt.cleanup.servicesStopped = false;
    seed = managedChild(childScript, [], { cwd: processingWorkspace(root, 'seed'), env: childEnvironment({ ...context, role: 'seed' }) });
    const seeded = await seed.next('seeded', { timeoutMs: 60000 });
    await seed.waitExit(); seedExited = true;
    if (seeded.runId !== runId || !/^[A-Za-z0-9_-]{32,128}$/.test(seeded.token ?? '')) throw new Error('LCC_INVALID_PROCESSING_SESSION');
    active();
    phase = 'startup';
    const priorities = {};
    for (const role of ROLES) {
      const workspace = processingWorkspace(root, role);
      const child = managedChild(childScript, [], { cwd: workspace, env: childEnvironment({ ...context, role }) });
      const service = { role, runId, workspace, child, ready: false, origin: null };
      services.set(role, service);
      const ready = await child.next('ready', { timeoutMs: 60000 });
      if (ready.runId !== runId || ready.role !== role || ready.pid !== child.pid ||
          !Number.isSafeInteger(ready.priority) || ready.priority < -20 || ready.priority > 19) {
        throw new Error('LCC_INVALID_PROCESSING_SERVICE');
      }
      if (role === 'worker-shared') {
        if (ready.origin !== null) throw new Error('LCC_SHARED_WORKER_TCP_FORBIDDEN');
      } else {
        validateLoopbackOrigin(ready.origin);
        if (role === 'worker-local' && ready.origin !== 'http://127.0.0.1:43871') throw new Error('LCC_INVALID_LOCAL_PROCESSOR_ORIGIN');
      }
      service.origin = ready.origin; service.ready = true; priorities[role] = ready.priority;
      active();
    }
    receipt.environment.priorities = priorities;
    for (const [kind, order] of [['warmups', PROFILE.warmupOrder], ['trials', PROFILE.measuredOrder]]) {
      for (const mode of order) {
        active();
        const row = { mode, status: 'failed', driver: null, api: null, processor: null, failure: null };
        receipt[kind].push(row);
        try {
          const api = services.get('api-' + mode), processor = services.get('worker-' + mode);
          const apiObservation = randomUUID(), processorObservation = randomUUID();
          phase = kind === 'warmups' ? 'warmup' : 'measurement';
          await observeStart(api, apiObservation);
          await observeStart(processor, processorObservation);
          const verificationDirectory = join(root, kind + '-' + receipt[kind].length);
          await mkdir(verificationDirectory, { mode: 0o700 });
          const result = await jsonDriver('/usr/bin/python3', [driverScript], {
            protocol: 'omi-processing-driver/1', mode, apiOrigin: api.origin,
            processorOrigin: mode === 'shared' ? api.origin : processor.origin, origin: ORIGIN,
            token: mode === 'shared' ? seeded.token : pair,
            roots: { api: { pid: api.child.pid, workspace: api.workspace },
              processor: { pid: processor.child.pid, workspace: processor.workspace } },
            verificationDirectory, parentPid: process.pid,
          }, { cwd: root, signal: cancellation.signal, timeoutMs: PROFILE.trialTimeoutMs + 5000,
            onOwned: ({ stop }) => { stopDriver = stop; receipt.cleanup.driverStopped = false; } });
          receipt.cleanup.driverStopped = true; stopDriver = undefined;
          try { validateDriverResult(result); }
          catch { throw new Error('LCC_INVALID_PROCESSING_DRIVER_RESULT'); }
          if (result.mode !== mode) throw new Error('LCC_PROCESSING_MODE_MISMATCH');
          row.driver = result;
          row.api = await observeFinish(api, apiObservation);
          row.processor = await observeFinish(processor, processorObservation);
          if (result.status !== 'completed') throw new Error('LCC_PROCESSING_WORKLOAD_FAILED');
          row.status = 'completed';
          phase = 'validation';
          validateReceipt({ ...receipt, status: 'failed', completedAt: new Date().toISOString(),
            failure: { code: 'LCC_IN_PROGRESS', phase } });
        } catch (error) { row.status = 'failed'; row.failure = failure(error, phase); throw error; }
      }
    }
    receipt.status = 'completed';
  } catch (error) { receipt.failure = failure(error, phase); }
  finally {
    phase = 'cleanup';
    try { if (stopDriver) { await stopDriver(); receipt.cleanup.driverStopped = true; } }
    catch { receipt.failure ??= { code: 'LCC_DRIVER_SHUTDOWN_UNCONFIRMED', phase }; }
    const stopped = await Promise.allSettled([...services.values()].map(shutdownService));
    if (seed) {
      try { await seed.stop(); }
      catch { seedExited = false; }
    }
    receipt.cleanup.servicesStopped = seedExited && stopped.every(value => value.status === 'fulfilled' && value.value === true);
    if (!receipt.cleanup.servicesStopped) receipt.failure ??= { code: 'LCC_PROCESSING_SHUTDOWN_UNCONFIRMED', phase };
    try { if (stopPostgres) { await stopPostgres(); receipt.cleanup.postgresStopped = true; } }
    catch { receipt.failure ??= { code: 'LCC_POSTGRES_SHUTDOWN_UNCONFIRMED', phase }; }
    if (root && receipt.cleanup.servicesStopped && receipt.cleanup.driverStopped && receipt.cleanup.postgresStopped) {
      try {
        const current = await lstat(root);
        if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== directoryIdentity.dev || current.ino !== directoryIdentity.ino) {
          receipt.failure ??= { code: 'LCC_DIRECTORY_IDENTITY_CHANGED', phase };
        } else {
          await rm(root, { recursive: true }); receipt.cleanup.temporaryDirectoryRemoved = true;
        }
      } catch { receipt.failure ??= { code: 'LCC_TEMPORARY_CLEANUP_FAILED', phase }; }
    }
    process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); clearTimeout(timer);
  }
  if (receipt.failure || interrupted) {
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
  } catch (error) {
    console.error(safeFailure(error, 'controller').code); process.exitCode = 1;
  }
}
