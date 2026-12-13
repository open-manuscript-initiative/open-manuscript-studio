import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ClientLoadError, runClients, validateRunMessage } from '../lcc-load/clients.mjs';
import { COHORTS, PROFILE } from '../lcc-load/contract.mjs';

const RUN_ID = /^[a-f0-9]{24}$/;
const MODES = ['baseline', 'shared', 'local'];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value, key));
const failure = () => new ClientLoadError('combined-control-invalid', 'barrier');

/** Mode belongs to the combined wrapper; the unchanged cohort validator still
 * checks every destination, credential, actor and fixture before any traffic.
 */
export function validateCombinedRunMessage(value, runId) {
  if (!record(value) || !Object.hasOwn(value, 'mode') || !MODES.includes(value.mode)) throw failure();
  const { mode, ...instruction } = value;
  return Object.freeze({ mode, instruction: validateRunMessage(instruction, runId) });
}

/** Two one-shot gates. A control message is accepted only in the exact state
 * advertised to this controller, and cannot choose a workload or destination.
 */
export function createCombinedGates(identity, emit) {
  if (!exact(identity, ['runId', 'cohort', 'mode']) || typeof identity.runId !== 'string' || !RUN_ID.test(identity.runId) ||
      !COHORTS.includes(identity.cohort) || !MODES.includes(identity.mode) || typeof emit !== 'function') throw failure();
  const bound = Object.freeze({ ...identity });
  let state = 'connecting', pending, failed, lastRound = -1;

  function stop(reason = failure()) {
    if (state === 'finished' || failed) return;
    failed = reason instanceof ClientLoadError ? reason : failure();
    state = 'failed';
    if (pending) {
      const current = pending; pending = undefined;
      current.signal.removeEventListener('abort', current.abort);
      current.reject(failed);
    }
  }
  function invalid() { const error = failure(); stop(error); throw error; }
  function wait(type, event, signal) {
    if (failed) return Promise.reject(failed);
    signal.throwIfAborted();
    const promise = new Promise((resolveWait, reject) => {
      const abort = () => stop(signal.reason);
      pending = { type, signal, abort, resolve: resolveWait, reject };
      signal.addEventListener('abort', abort, { once: true });
    });
    // Install the pending transition before sending; an immediate reply from
    // the controller must never race creation of its own gate.
    try { Promise.resolve(emit(Object.freeze({ ...event, ...bound }))).catch(() => {
      stop(new ClientLoadError('combined-ipc-failed', 'barrier'));
    }); }
    catch { stop(new ClientLoadError('combined-ipc-failed', 'barrier')); }
    return promise;
  }

  return Object.freeze({
    async afterReady(observation, signal) {
      if (state !== 'connecting' || !exact(observation, ['readyActors', 'maxConnected', 'connectionAttempts']) ||
          Object.values(observation).some(value => value !== bound.cohort)) invalid();
      state = 'waiting-release';
      await wait('release', { type: 'cohort-ready', ...observation }, signal);
    },
    async afterRound(observation, signal) {
      if (!exact(observation, ['round', 'completedActors', 'elapsedMs']) ||
          observation.round !== lastRound + 1 || observation.round >= PROFILE.rounds ||
          observation.completedActors !== bound.cohort || !Number.isSafeInteger(observation.elapsedMs) ||
          observation.elapsedMs < 0 || observation.elapsedMs > PROFILE.trialTimeoutMs ||
          state !== (observation.round === 0 ? 'running-first' : 'running-rest')) invalid();
      lastRound = observation.round;
      if (observation.round === 0) {
        state = 'waiting-resume';
        await wait('resume', { type: 'round-complete', ...observation }, signal);
      }
    },
    receive(message) {
      if (!exact(message, ['type', 'runId', 'cohort', 'mode']) ||
          Object.keys(bound).some(key => message[key] !== bound[key]) ||
          !pending || message.type !== pending.type ||
          state !== (message.type === 'release' ? 'waiting-release' : 'waiting-resume')) invalid();
      const current = pending; pending = undefined;
      current.signal.removeEventListener('abort', current.abort);
      state = message.type === 'release' ? 'running-first' : 'running-rest';
      current.resolve();
    },
    finish() {
      if (state !== 'running-rest' || lastRound !== PROFILE.rounds - 1 || pending) invalid();
      state = 'finished';
    },
    stop,
  });
}

async function send(message) {
  if (!process.connected || typeof process.send !== 'function') throw new ClientLoadError('combined-ipc-failed', 'barrier');
  await new Promise((resolveSent, reject) => {
    process.send(message, error => error ? reject(new ClientLoadError('combined-ipc-failed', 'barrier')) : resolveSent());
  });
}

async function main() {
  const runId = process.env.LCC_RUN_ID;
  if (!RUN_ID.test(runId ?? '') || typeof process.send !== 'function' || !process.connected) { process.exitCode = 1; return; }
  const controller = new AbortController();
  let accepted = false, ended = false, gates;
  const stop = reason => {
    if (ended) return;
    const error = reason instanceof ClientLoadError ? reason : new ClientLoadError('controller-disconnected', 'trial');
    gates?.stop(error);
    controller.abort(error);
    if (!accepted) {
      ended = true;
      clearTimeout(waiting);
      process.exitCode = 1;
      if (process.connected) process.disconnect();
    }
  };
  const waiting = setTimeout(() => stop(new ClientLoadError('controller-timeout', 'input')), PROFILE.trialTimeoutMs);
  process.once('disconnect', stop);
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.on('message', message => {
    if (ended) return;
    if (accepted) {
      try { gates.receive(message); } catch (error) { stop(error); }
      return;
    }
    let config;
    try { config = validateCombinedRunMessage(message, runId); }
    catch (error) { stop(error); return; }
    accepted = true;
    clearTimeout(waiting);
    gates = createCombinedGates({ runId, cohort: config.instruction.cohort, mode: config.mode }, send);
    void runClients(config.instruction, controller.signal, {
      afterReady: gates.afterReady, afterRound: gates.afterRound,
    }).then(async result => {
      if (result.status === 'completed') gates.finish();
      else gates.stop();
      ended = true;
      process.exitCode = result.status === 'completed' ? 0 : 1;
      await send({ type: 'result', runId, cohort: config.instruction.cohort, mode: config.mode, result });
    }).catch(() => { ended = true; process.exitCode = 1; }).finally(() => {
      if (process.connected) process.disconnect();
    });
  });
  try { await send({ type: 'ready', runId }); }
  catch { stop(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
