import { once } from 'node:events';
import { chmod } from 'node:fs/promises';
import { constants as osConstants, getPriority, setPriority } from 'node:os';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

import { createTrafficObserver, validateDirectories, validateOwnedConfig } from '../lcc-processing/server.mjs';

const REQUEST_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const LOCAL_PORT = 43871;

/** Times the real delegate once, preserving its arguments/result/error. Entry
 * is reported only after calling that delegate and obtaining its promise. The
 * notification is not awaited, so it cannot pause rendering to manufacture an
 * overlap. Duration covers the executor's validation, staging, CLI work, output
 * reading and internal cleanup; factory admission/workspace wrappers remain
 * outside this span. */
export function createExecutionObserver(notify) {
  let window = null, active = false, unconfirmed = false;
  const settle = (current, success) => {
    current.settled = 1;
    current.succeeded = success ? 1 : 0;
    current.durationMs = performance.now() - current.startedAt;
    active = false;
    if (!success) unconfirmed = true;
    notify({ type: 'execution-settled', requestId: current.id, invocation: 1, success });
  };
  return Object.freeze({
    wrap(delegate) {
      if (typeof delegate !== 'function') throw new Error('Invalid production executor.');
      return async function (...args) {
        const current = window;
        if (!current || current.started || active) {
          unconfirmed = true;
          throw new Error('Unexpected production execution.');
        }
        current.started = 1;
        current.startedAt = performance.now();
        active = true;
        try {
          const pending = Reflect.apply(delegate, this, args);
          notify({ type: 'execution-started', requestId: current.id, invocation: 1 });
          const result = await pending;
          settle(current, true);
          return result;
        } catch (error) {
          settle(current, false);
          throw error;
        }
      };
    },
    start(observationId) {
      if (window || active || !REQUEST_ID.test(observationId ?? '')) throw new Error('Invalid execution boundary.');
      window = { id: observationId, started: 0, settled: 0, succeeded: 0, activeConfirmations: 0, durationMs: null };
    },
    confirm(observationId) {
      if (!window || window.id !== observationId || window.started !== 1 || window.settled !== 0 ||
          !active || window.activeConfirmations !== 0) return false;
      window.activeConfirmations = 1;
      return true;
    },
    finish() {
      if (!window || active) throw new Error('Invalid execution boundary.');
      const { started, settled, succeeded, activeConfirmations, durationMs } = window;
      window = null;
      return Object.freeze({ started, settled, succeeded, activeConfirmations, durationMs });
    },
    shutdownConfirmed() { return !active && !unconfirmed; },
  });
}

function send(message) {
  return new Promise((resolveSent, reject) => {
    if (!process.connected || typeof process.send !== 'function') { reject(new Error('IPC unavailable.')); return; }
    process.send(message, error => error ? reject(new Error('IPC unavailable.')) : resolveSent());
  });
}

async function bounded(promise, milliseconds) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Bounded shutdown expired.')), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

async function runChild() {
  let stage = 'CONFIGURATION', requestId, config, server, traffic, execution, cleanupPromise;
  let state = 'starting', ending = false, initializing = true, startupInterrupted = false;
  const active = () => { if (startupInterrupted) throw new Error('Startup interrupted.'); };
  const cleanup = () => {
    cleanupPromise ??= (async () => {
      if (server?.listening) await bounded(new Promise((resolveClosed, reject) => {
        server.close(error => error ? reject(error) : resolveClosed());
        server.closeIdleConnections();
      }), 200000);
      if (server && (!traffic?.shutdownConfirmed() || !execution?.shutdownConfirmed())) {
        throw new Error('Renderer shutdown is unconfirmed.');
      }
      traffic?.dispose();
    })();
    return cleanupPromise;
  };
  const fail = async () => {
    if (ending) return;
    ending = true;
    process.exitCode = 1;
    await send({ type: 'failed', ...(requestId ? { requestId } : {}), code: 'LCC_COMBINED_WORKER_' + stage }).catch(() => {});
    await cleanup().catch(() => {});
    if (process.connected) process.disconnect();
  };
  const interrupted = () => {
    if (ending) return;
    stage = 'INTERRUPTED';
    if (initializing) { startupInterrupted = true; return; }
    void fail();
  };
  process.once('SIGTERM', interrupted);
  process.once('SIGINT', interrupted);
  process.once('disconnect', interrupted);
  process.once('uncaughtException', interrupted);
  process.once('unhandledRejection', interrupted);
  try {
    if (!process.connected || typeof process.send !== 'function' || process.argv.length !== 2) throw new Error('Invalid worker invocation.');
    config = validateOwnedConfig(process.env);
    if (!['worker-shared', 'worker-local'].includes(config.role)) throw new Error('Invalid worker role.');
    await validateDirectories(config);
    active();
    stage = 'STARTUP';
    const priority = osConstants.priority.PRIORITY_BELOW_NORMAL;
    if (getPriority(0) < priority) setPriority(0, priority);
    if (getPriority(0) !== priority) throw new Error('Worker priority differs from the paired policy.');
    execution = createExecutionObserver(event => { void send(event).catch(fail); });
    if (config.role === 'worker-shared') {
      const { createPdfWorkerServer, executePdfWorkerJob } = await import('../../server/dist/workers/pdfWorkerServer.js');
      active();
      server = createPdfWorkerServer(execution.wrap(executePdfWorkerJob));
      server.listen(config.socketPath);
    } else {
      const { createWorkstationProcessor, executeWorkstationJob } = await import('../../server/dist/workers/workstationPdf.js');
      active();
      server = createWorkstationProcessor(config.origin, process.env.LCC_PAIRING_TOKEN,
        undefined, undefined, execution.wrap(executeWorkstationJob));
      server.listen(LOCAL_PORT, '127.0.0.1');
    }
    traffic = createTrafficObserver(server, config.role);
    await once(server, 'listening');
    if (config.role === 'worker-shared') await chmod(config.socketPath, 0o600);
    active();
    server.on('error', interrupted);
    state = 'ready';
    let handling = false;
    process.on('message', message => {
      void (async () => {
        stage = 'IPC';
        if (ending || handling || !message || typeof message !== 'object' || Array.isArray(message) ||
            !REQUEST_ID.test(message.requestId ?? '')) throw new Error('Invalid worker request.');
        const allowed = message.type === 'confirm-active' ? ['type', 'requestId', 'observationId'] : ['type', 'requestId'];
        if (Object.keys(message).some(key => !allowed.includes(key))) throw new Error('Invalid worker request.');
        handling = true;
        requestId = message.requestId;
        if (message.type === 'observe-start' && state === 'ready') {
          stage = 'OBSERVATION';
          traffic.start();
          execution.start(requestId);
          state = 'observing';
          await send({ type: 'observation-started', requestId });
        } else if (message.type === 'confirm-active' && state === 'observing' && REQUEST_ID.test(message.observationId ?? '')) {
          stage = 'EXECUTION';
          await send({ type: 'execution-confirmed', requestId, observationId: message.observationId,
            invocation: 1, active: execution.confirm(message.observationId) });
        } else if (message.type === 'observe-finish' && state === 'observing') {
          stage = 'OBSERVATION';
          const proof = execution.finish();
          const observation = traffic.finish();
          state = 'ready';
          await send({ type: 'observation-finished', requestId, observation, execution: proof });
        } else if (message.type === 'shutdown' && state === 'ready') {
          state = 'stopping'; stage = 'SHUTDOWN';
          await cleanup();
          await send({ type: 'stopped', requestId, runId: config.runId, role: config.role, confirmed: true });
          state = 'stopped'; ending = true;
          process.disconnect();
        } else throw new Error('Invalid worker transition.');
        handling = false;
      })().catch(fail);
    });
    initializing = false;
    await send({ type: 'ready', runId: config.runId, role: config.role, pid: process.pid,
      origin: config.role === 'worker-shared' ? null : `http://127.0.0.1:${server.address().port}`, priority: getPriority(0) });
  } catch { initializing = false; await fail(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runChild();
