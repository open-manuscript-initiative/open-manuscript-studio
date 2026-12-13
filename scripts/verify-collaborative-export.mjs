import { randomBytes, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { arch, platform, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { managedChild, migrateDatabases, parseArguments as parseOutputArguments,
  safeFailure, sourceIdentity } from './benchmark-coordination-load.mjs';
import { checkPostgresBinaries, isolatedEnvironment, startOwnedPostgres, unusedLoopbackPort } from './lcc-load/postgres.mjs';
import { validateLoopbackOrigin } from './lcc-load/contract.mjs';
import { processingTools } from './lcc-processing/tools.mjs';
import { collaborativeWorkspace } from './lcc-collaborative/server.mjs';
import { MODES, SCOPE, renderSummary, validateBrowserResult, validatePersistence, validateReceipt, validateTraffic } from './lcc-collaborative/contract.mjs';

const repository = fileURLToPath(new URL('../', import.meta.url));
const serverScript = fileURLToPath(new URL('./lcc-collaborative/server.mjs', import.meta.url));
const browserScript = fileURLToPath(new URL('./lcc-collaborative/runner.mjs', import.meta.url));
const ORIGIN = 'http://127.0.0.1:5317';

export function parseArguments(args) {
  return parseOutputArguments(args.length ? args : ['--output', 'benchmark-results/lcc-collaborative']);
}

export function childEnvironment({ runId, role, mode, root, databases, key, pair, tools, documentId, wsPort }) {
  if (!/^[a-f0-9]{24}$/.test(runId) || !MODES.includes(mode) || !['api', 'worker-' + mode].includes(role)) {
    throw new Error('LCC_COLLABORATIVE_ROLE_INVALID');
  }
  const workspace = collaborativeWorkspace(root, role);
  const environment = isolatedEnvironment({
    LCC_COLLABORATIVE_RUN_ID: runId, LCC_COLLABORATIVE_ROLE: role, LCC_COLLABORATIVE_MODE: mode,
    LCC_COLLABORATIVE_ROOT: root, LCC_COLLABORATIVE_WORKSPACE: workspace,
    LCC_COLLABORATIVE_DOCUMENT_ID: documentId, LCC_COLLABORATIVE_ORIGIN: ORIGIN,
    NODE_ENV: 'test', TMPDIR: workspace,
  });
  if (role === 'api') {
    Object.assign(environment, { DATABASE_URL: databases.mainUrl, IDENTITY_DATABASE_URL: databases.identityUrl,
      INTEGRATION_MASTER_KEY: key, FRONTEND_ORIGIN: ORIGIN, MANUSCRIPT_COLLABORATION_ENABLED: 'true',
      COLLABORATION_WS_HOST: '127.0.0.1', COLLABORATION_WS_PORT: String(wsPort),
      STUDIO_COMPUTE_MODE: mode === 'shared' ? 'shared' : 'coordination-only' });
    if (mode === 'shared') Object.assign(environment, { PDF_WORKER_REQUIRED: 'true', PDF_WORKER_SOCKET: join(root, 'w.sock') });
  } else {
    Object.assign(environment, { VIVLIOSTYLE_CLI_JS: tools.cli, VIVLIOSTYLE_EXECUTABLE_BROWSER: tools.browser,
      VIVLIOSTYLE_TIMEOUT_SECONDS: '120', XDG_CACHE_HOME: join(workspace, 'cache') });
    if (mode === 'local') Object.assign(environment, { LCC_PAIRING_TOKEN: pair,
      OMI_WORKSTATION_CPU_BUSY_PERCENT: '100', OMI_WORKSTATION_MIN_AVAILABLE_MIB: '256' });
  }
  return environment;
}

async function shutdownService(service) {
  if (!service) return { confirmed: true, traffic: null };
  let confirmed = false, traffic = null;
  try {
    if (service.ready) {
      const requestId = randomUUID();
      await service.child.send({ type: 'shutdown', requestId });
      const stopped = await service.child.next('stopped', { requestId, timeoutMs: 205000 });
      if (stopped.runId !== service.runId || stopped.role !== service.role || stopped.mode !== service.mode ||
          stopped.confirmed !== true) throw new Error('LCC_COLLABORATIVE_SHUTDOWN_UNCONFIRMED');
      validateTraffic(stopped.traffic);
      await service.child.waitExit(15000);
      confirmed = true; traffic = stopped.traffic;
    }
  } catch { /* Direct-child termination cannot certify renderer descendants. */ }
  await service.child.stop();
  return { confirmed, traffic };
}

/** Observe both outcomes before starting the browser. Startup/sign-in failures
 * can finish before membership is requested and still carry bounded failure
 * and cleanup evidence. A reported cleanup is accepted only after normal exit. */
export async function exchangeBrowserResult(child, instruction, addEditor) {
  const resultPromise = child.next('result', { timeoutMs: 8 * 60 * 1000 + 30000 });
  const membershipPromise = child.next('add-editor', { timeoutMs: 120000 });
  // Both waiters may reject during caller cleanup, including after this helper
  // has returned the other outcome. Always consume those late rejections.
  void resultPromise.catch(() => {}); void membershipPromise.catch(() => {});
  await child.send(instruction);
  const first = await Promise.race([
    resultPromise.then(value => ({ kind: 'result', value })),
    membershipPromise.then(value => ({ kind: 'membership', value })),
  ]);
  if (first.kind === 'membership') {
    if (first.value.runId !== instruction.runId || !/^[A-Za-z0-9._:-]{1,80}$/.test(first.value.requestId ?? '')) {
      throw new Error('LCC_BROWSER_MEMBERSHIP_INVALID');
    }
    await addEditor(first.value.requestId);
    await child.send({ type: 'editor-added', requestId: first.value.requestId });
  } else if (!first.value.failure) throw new Error('LCC_BROWSER_MEMBERSHIP_MISSING');
  const result = await resultPromise;
  if (result.runId !== instruction.runId ||
      (result.failure !== null && !/^LCC_[A-Z0-9_]{1,70}$/.test(result.failure ?? '')) ||
      !result.cleanup || Object.keys(result.cleanup).length !== 2 ||
      typeof result.cleanup.browserStopped !== 'boolean' || typeof result.cleanup.frontendStopped !== 'boolean') {
    throw new Error('LCC_BROWSER_RESULT_INVALID');
  }
  await child.waitExit(15000);
  return result;
}

async function removeOwnedDirectory(path, identity) {
  const current = await lstat(path);
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev || current.ino !== identity.ino) {
    throw new Error('LCC_DIRECTORY_IDENTITY_CHANGED');
  }
  await rm(path, { recursive: true });
}

export async function runAcceptance(output) {
  const source = await sourceIdentity();
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output, { mode: 0o700 });
  const receipt = {
    protocol: 'omi-collaborative-export-evidence/1', status: 'failed', source,
    environment: { platform: platform(), architecture: arch(), postgres: null, tools: null },
    scope: SCOPE, startedAt: new Date().toISOString(), completedAt: null,
    trials: [], failure: null,
    cleanup: { browserStopped: true, frontendStopped: true, apiStopped: true, workerStopped: true,
      postgresStopped: true, temporaryDirectoryRemoved: true },
  };
  const runId = randomBytes(12).toString('hex'), cancellation = new AbortController();
  let phase = 'preflight', clusterRoot, clusterIdentity, stopPostgres, browserChild,
    interrupted = false, deadlineExceeded = false;
  const roots = [];
  const interrupt = () => {
    interrupted = true; cancellation.abort();
    void browserChild?.stop().catch(() => {});
  };
  const active = () => {
    if (deadlineExceeded) throw new Error('LCC_COLLABORATIVE_DEADLINE');
    if (interrupted) throw new Error('LCC_INTERRUPTED');
  };
  const failure = (error, stage) => safeFailure(deadlineExceeded ? new Error('LCC_COLLABORATIVE_DEADLINE') :
    interrupted ? new Error('LCC_INTERRUPTED') : error, stage);
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  const timer = setTimeout(() => { deadlineExceeded = true; interrupt(); }, 20 * 60 * 1000);
  try {
    if (source.dirty) throw new Error('LCC_SOURCE_NOT_COMMITTED');
    await checkPostgresBinaries();
    const tools = await processingTools(repository); receipt.environment.tools = tools.identity;
    clusterRoot = await mkdtemp(join(tmpdir(), 'omi-lcc-revision-')); await chmod(clusterRoot, 0o700);
    clusterIdentity = await lstat(clusterRoot); receipt.cleanup.temporaryDirectoryRemoved = false;
    receipt.cleanup.postgresStopped = false; phase = 'provisioning';
    const postgres = await startOwnedPostgres(clusterRoot, runId, { signal: cancellation.signal,
      onProcessOwned: ({ stop }) => { stopPostgres = stop; } });
    receipt.environment.postgres = postgres.identity;
    for (const mode of MODES) {
      active();
      const row = { mode, status: 'failed', browser: null, persistence: null, apiTraffic: null, workerTraffic: null, failure: null };
      receipt.trials.push(row);
      let api, worker, browserConfirmed = true, frontendConfirmed = true;
      try {
        const root = await mkdtemp(join(tmpdir(), 'or-')); await chmod(root, 0o700);
        roots.push({ path: root, identity: await lstat(root) });
        const databases = await postgres.createDatabases('collaborative_' + mode);
        const context = { runId, mode, root, databases, key: randomBytes(32).toString('hex'),
          pair: randomBytes(32).toString('hex'), tools, documentId: randomUUID(), wsPort: await unusedLoopbackPort() };
        for (const role of ['api', 'worker-' + mode]) {
          const workspace = collaborativeWorkspace(root, role);
          await mkdir(workspace, { mode: 0o700 });
          if (role.startsWith('worker-')) await mkdir(join(workspace, 'cache'), { mode: 0o700 });
        }
        const browserWorkspace = join(root, 'b'); await mkdir(browserWorkspace, { mode: 0o700 });
        phase = 'migration';
        await migrateDatabases(childEnvironment({ ...context, role: 'api' }), collaborativeWorkspace(root, 'api'), cancellation.signal);
        active(); phase = 'startup';
        for (const role of ['worker-' + mode, 'api']) {
          const child = managedChild(serverScript, [], { cwd: collaborativeWorkspace(root, role),
            env: childEnvironment({ ...context, role }) });
          const service = { role, mode, runId, child, ready: false };
          if (role === 'api') api = service; else worker = service;
          const ready = await child.next('ready', { timeoutMs: 60000 });
          if (ready.runId !== runId || ready.role !== role || ready.mode !== mode || ready.pid !== child.pid) {
            throw new Error('LCC_COLLABORATIVE_SERVICE_INVALID');
          }
          if (role === 'api') validateLoopbackOrigin(ready.apiOrigin);
          else if (ready.priority !== 10 || ready.origin !== (mode === 'local' ? 'http://127.0.0.1:43871' : null)) {
            throw new Error('LCC_COLLABORATIVE_WORKER_INVALID');
          }
          service.ready = true; service.info = ready; active();
        }
        phase = 'browser'; browserConfirmed = false; frontendConfirmed = false;
        browserChild = managedChild(browserScript, [], { cwd: browserWorkspace,
          env: isolatedEnvironment({ NODE_ENV: 'test', TMPDIR: browserWorkspace, LCC_COLLABORATIVE_RUN_ID: runId }) });
        const ready = await browserChild.next('ready', { timeoutMs: 30000 });
        if (ready.runId !== runId || ready.pid !== browserChild.pid) throw new Error('LCC_BROWSER_RUN_MISMATCH');
        const result = await exchangeBrowserResult(browserChild, { type: 'run', runId, mode, origin: ORIGIN, documentId: context.documentId,
          sourceCommit: source.commit, apiOrigin: api.info.apiOrigin, wsUrl: api.info.wsUrl, accounts: api.info.accounts,
          pairingCode: mode === 'local' ? context.pair : null, browserExecutable: tools.browser, verificationDirectory: browserWorkspace },
        async requestId => {
          await api.child.send({ type: 'add-editor', requestId });
          await api.child.next('editor-added', { requestId, timeoutMs: 15000 });
        });
        browserConfirmed = result.cleanup?.browserStopped === true;
        frontendConfirmed = result.cleanup?.frontendStopped === true;
        if (result.failure) throw new Error(result.failure);
        validateBrowserResult(result.result, mode); row.browser = result.result;
        active(); phase = 'persistence';
        const requestId = randomUUID(); await api.child.send({ type: 'verify-persisted', requestId });
        const persisted = await api.child.next('persisted', { requestId, timeoutMs: 205000 });
        validatePersistence(persisted.persistence); row.persistence = persisted.persistence;
      } catch (error) { row.failure = failure(error, phase); }
      finally {
        phase = 'cleanup';
        try { if (browserChild) await browserChild.stop(); }
        catch { browserConfirmed = false; frontendConfirmed = false; }
        browserChild = undefined;
        receipt.cleanup.browserStopped &&= browserConfirmed;
        receipt.cleanup.frontendStopped &&= frontendConfirmed;
        const results = await Promise.allSettled([shutdownService(api), shutdownService(worker)]);
        for (const [index, result] of results.entries()) {
          const confirmed = result.status === 'fulfilled' && result.value.confirmed;
          receipt.cleanup[index === 0 ? 'apiStopped' : 'workerStopped'] &&= confirmed;
          if (confirmed) row[index === 0 ? 'apiTraffic' : 'workerTraffic'] = result.value.traffic;
          else row.failure ??= { code: 'LCC_COLLABORATIVE_SHUTDOWN_UNCONFIRMED', phase };
        }
        if (!browserConfirmed || !frontendConfirmed) row.failure ??= { code: 'LCC_BROWSER_SHUTDOWN_UNCONFIRMED', phase };
      }
      if (row.failure) throw new Error(row.failure.code);
      row.status = 'completed'; phase = 'validation';
      validateReceipt({ ...receipt, status: 'failed', completedAt: new Date().toISOString(), failure: { code: 'LCC_IN_PROGRESS', phase } });
    }
    receipt.status = 'completed';
  } catch (error) {
    receipt.failure = receipt.trials.at(-1)?.failure ?? failure(error, phase);
    if (receipt.trials.at(-1)) {
      receipt.trials.at(-1).status = 'failed'; receipt.trials.at(-1).failure ??= receipt.failure;
    }
  } finally {
    phase = 'cleanup';
    try { if (stopPostgres) { await stopPostgres(); receipt.cleanup.postgresStopped = true; } }
    catch { receipt.failure ??= { code: 'LCC_POSTGRES_SHUTDOWN_UNCONFIRMED', phase }; }
    if (clusterRoot && Object.entries(receipt.cleanup).filter(([key]) => key !== 'temporaryDirectoryRemoved').every(([, value]) => value)) {
      try {
        for (const root of roots) await removeOwnedDirectory(root.path, root.identity);
        await removeOwnedDirectory(clusterRoot, clusterIdentity); receipt.cleanup.temporaryDirectoryRemoved = true;
      } catch { receipt.failure ??= { code: 'LCC_TEMPORARY_CLEANUP_FAILED', phase }; }
    }
    process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); clearTimeout(timer);
  }
  if (receipt.failure || interrupted) {
    receipt.status = 'failed'; receipt.failure ??= { code: 'LCC_INTERRUPTED', phase: 'cleanup' };
  }
  receipt.completedAt = new Date().toISOString(); validateReceipt(receipt);
  const evidence = JSON.stringify(receipt, null, 2) + '\n';
  if (Buffer.byteLength(evidence) > 1024 * 1024) throw new Error('LCC_EVIDENCE_TOO_LARGE');
  await writeFile(join(output, 'evidence.json'), evidence, { mode: 0o600, flag: 'wx' });
  await writeFile(join(output, 'summary.md'), renderSummary(receipt), { mode: 0o600, flag: 'wx' });
  return receipt;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = await runAcceptance(parseArguments(process.argv.slice(2)).output);
    process.stdout.write(renderSummary(result));
    if (result.status !== 'completed') process.exitCode = 1;
  } catch (error) {
    process.stderr.write(safeFailure(error, 'controller').code + '\n'); process.exitCode = 1;
  }
}
