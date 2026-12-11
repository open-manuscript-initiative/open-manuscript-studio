import { isTauri } from '@tauri-apps/api/core';
import { getStudioApiBaseUrl } from './studioServer';
import { readValidationResponse } from './validationResponse';
import { parseWorkstationCapabilities, type WorkstationCapabilities, parseWorkstationResources, type WorkstationResourceReport } from './workstationCapabilities';

const endpoint = 'http://127.0.0.1:43871';

export class WorkstationLowMemoryError extends Error {
  constructor() {
    super('Not enough available memory for local processing. Close other applications or retry with a smaller document. No server fallback.');
    this.name = 'WorkstationLowMemoryError';
  }
}

export class WorkstationCpuPressureError extends Error {
  constructor() {
    super('Local CPU is busy. Retry when the computer is less busy. No server fallback.');
    this.name = 'WorkstationCpuPressureError';
  }
}

// Only interpret the fixed status on a response from the paired local
// workstation. Do not parse arbitrary diagnostics or change destinations.
function requireLocalResources(response: Response) {
  if (response.status !== 503) return;
  const status = response.headers.get('X-OMI-Workstation-Status');
  if (status === 'low-memory' || status === 'cpu-pressure') {
    void response.body?.cancel().catch(() => {});
    throw status === 'low-memory' ? new WorkstationLowMemoryError() : new WorkstationCpuPressureError();
  }
}
const remoteKey = 'omi.publication.processor.server';
type Processor = { kind: 'workstation'; code: string } | { kind: 'server' };
let workstation: Processor | undefined;
let selectionEpoch = 0;
const listeners = new Set<() => void>();
const waiting = new Set<(value: Processor | null) => void>();

export function subscribeProcessorChoice(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const needsProcessorChoice = () => waiting.size > 0;
const notify = () => listeners.forEach(listener => listener());
function choose(signal?: AbortSignal): Promise<Processor> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => finish(null);
    const finish = (processor: Processor | null) => {
      signal?.removeEventListener('abort', cancel);
      waiting.delete(finish);
      notify();
      if (processor) resolve(processor);
      else reject(new DOMException('PDF processing cancelled.', 'AbortError'));
    };
    waiting.add(finish);
    signal?.addEventListener('abort', cancel, { once: true });
    notify();
  });
}
export function configureProcessor() { void choose().catch(() => {}); }
export function cancelProcessorChoice() { [...waiting].forEach(finish => finish(null)); }
export async function connectWorkstation(code: string, signal: AbortSignal) {
  if (!/^[0-9a-f]{64}$/.test(code)) throw new Error('Invalid code');
  const response = await fetch(endpoint + '/capability', {
    headers: { Authorization: 'Bearer ' + code }, credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', cache: 'no-store', signal,
  });
  if (!response.ok || await response.text() !== 'omi-workstation-pdf/1') throw new Error('Connection failed');
  signal.throwIfAborted();
  selectProcessor({ kind: 'workstation', code });
}
export const hasPairedWorkstation = () => workstation?.kind === 'workstation';

/** A stopped/replaced local process must not retain an obsolete in-memory code
 * or a captured PDF processing lease. Do not select or authorize the server. */
export function invalidatePairedWorkstation() {
  if (workstation?.kind === 'workstation') {
    workstation = undefined;
    selectionEpoch++;
  }
}

/** Explicit content-free discovery; an older processor may not implement it.
 * Do not change the selected processor, transmit a manuscript or retry remotely.
 */
export async function inspectWorkstationCapabilities(code: string, signal: AbortSignal): Promise<WorkstationCapabilities> {
  const current = workstation;
  const epoch = selectionEpoch;
  const credential = code || (current?.kind === 'workstation' ? current.code : '');
  if (!/^[0-9a-f]{64}$/.test(credential)) throw new Error('Local workstation code required.');
  signal.throwIfAborted();
  const response = await fetch(endpoint + '/capabilities', {
    headers: { Authorization: 'Bearer ' + credential, Accept: 'application/json' },
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
  });
  signal.throwIfAborted();
  requireLocalResources(response);
  const result = parseWorkstationCapabilities(await readValidationResponse(response, 4096, signal));
  if (!code && epoch !== selectionEpoch) throw new Error('Workstation selection changed.');
  return result;
}
/** Explicit local-only snapshot. No background polling or server fallback. */
export async function inspectWorkstationResources(code: string, signal: AbortSignal): Promise<WorkstationResourceReport> {
  const current = workstation;
  const epoch = selectionEpoch;
  const credential = code || (current?.kind === 'workstation' ? current.code : '');
  if (!/^[0-9a-f]{64}$/.test(credential)) throw new Error('Local workstation code required.');
  signal.throwIfAborted();
  const response = await fetch(endpoint + '/resources', {
    headers: { Authorization: 'Bearer ' + credential, Accept: 'application/json' },
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
  });
  const result = parseWorkstationResources(await readValidationResponse(response, 4096, signal));
  if (epoch !== selectionEpoch) throw new Error('Workstation selection changed.');
  return result;
}
export function selectServerProcessor() { selectProcessor({ kind: 'server' }); }
/** A confirmed local package change invalidates every prior job lease and
 * shared-server consent. Pending requests still require an explicit choice. */
export function clearPublicationProcessorSelection() {
  selectionEpoch++;
  workstation = undefined;
  globalThis.sessionStorage?.removeItem(remoteKey);
}
function selectProcessor(processor: Processor) {
  selectionEpoch++;
  workstation = processor.kind === 'workstation' ? processor : undefined;
  if (processor.kind === 'server') sessionStorage.setItem(remoteKey, getStudioApiBaseUrl());
  else sessionStorage.removeItem(remoteKey);
  [...waiting].forEach(finish => finish(processor));
}

/** An in-memory processing lease; provider credentials never enter build manifests. */
export interface PublicationProcessorSession {
  readonly kind: Processor['kind'];
  assertCurrent(): void;
  post(path: string, contentType: string, accept: string, body: BodyInit, signal?: AbortSignal): Promise<Response>;
}

function selectedProcessor(api: string): Processor | undefined {
  return workstation ?? (typeof window === 'undefined' || sessionStorage.getItem(remoteKey) === api
    ? { kind: 'server' } : undefined);
}

/** Capture one explicit processing destination for an entire multi-step PDF job.
 * Reconfiguration invalidates existing leases instead of uploading an existing
 * local PDF to a newly selected server. No lease retries on a different provider.
 */
export async function capturePublicationProcessor(signal?: AbortSignal, requiredKind?: Processor['kind']): Promise<PublicationProcessorSession> {
  const api = getStudioApiBaseUrl();
  const selected = selectedProcessor(api);
  // A local-only import must never inherit an earlier shared-server choice.
  const processor = selected && (!requiredKind || selected.kind === requiredKind)
    ? selected : await choose(signal);
  signal?.throwIfAborted();
  if (requiredKind && processor.kind !== requiredKind) throw new Error('This operation requires the selected local workstation. No file was uploaded.');
  const epoch = selectionEpoch;
  function assertCurrent() {
    const current = selectedProcessor(api);
    if (api !== getStudioApiBaseUrl() || epoch !== selectionEpoch || !current || current.kind !== processor.kind ||
        (processor.kind === 'workstation' && (current.kind !== 'workstation' || current.code !== processor.code))) {
      throw new Error('PDF processing destination changed. Prepare the PDF again with the selected processor.');
    }
  }
  assertCurrent();
  return Object.freeze({
    kind: processor.kind,
    assertCurrent,
    async post(path: string, contentType: string, accept: string, body: BodyInit, jobSignal?: AbortSignal) {
      jobSignal?.throwIfAborted();
      assertCurrent();
      const headers = new Headers({ Accept: accept, 'Content-Type': contentType });
      let response: Response;
      if (processor.kind === 'workstation') {
        headers.set('Authorization', 'Bearer ' + processor.code);
        response = await fetch(endpoint + path, { method: 'POST', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', cache: 'no-store', headers, body, signal: jobSignal });
      } else {
        if (isTauri()) {
          headers.set('X-OMI-Native-Client', '1');
          const token = globalThis.localStorage?.getItem('omi_native_session_token');
          if (token) headers.set('Authorization', 'Bearer ' + token);
        }
        response = await fetch(api + '/api/publication' + path, { method: 'POST', credentials: 'include',
          cache: 'no-store', redirect: 'error', headers, body, signal: jobSignal });
      }
      try {
        jobSignal?.throwIfAborted();
        assertCurrent();
      } catch (error) {
        void response.body?.cancel().catch(() => {});
        throw error;
      }
      if (processor.kind === 'workstation') requireLocalResources(response);
      return response;
    },
  });
}

/** Binary publication operations use one explicit destination. Preview never calls this transport. */
export async function postPublicationJob(path: string, contentType: string, accept: string, body: BodyInit, signal?: AbortSignal) {
  const processor = await capturePublicationProcessor(signal);
  return processor.post(path, contentType, accept, body, signal);
}
