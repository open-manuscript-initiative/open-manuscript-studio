import { isTauri } from '@tauri-apps/api/core';
import { getStudioApiBaseUrl } from './studioServer';
import { readBoundedResponseBlob } from './boundedResponseBlob';
import { PDF_COMPUTE_PROFILE, workstationPdfProvider, type PdfComputeProvider, type PdfJobBinding } from './pdfComputeProvider';
import { readValidationResponse } from './validationResponse';
import { captureServerComputeIdentity, requireServerComputeOperation, serverOperationForPublicationPath } from './serverComputePolicy';
import { parseWorkstationCapabilities, type WorkstationCapabilities, parseWorkstationResources, type WorkstationResourceReport } from './workstationCapabilities';

import { localWorkstationQueue, localOperation, localQueueBody, holdLocalResponse } from './localWorkstationQueue';

const endpoint = 'http://127.0.0.1:43871';
const destinationChanged = () => new Error('PDF processing destination changed. Prepare the PDF again with the selected processor.');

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

export class WorkstationCleanupUnverifiedError extends Error {
  constructor() {
    super('Local cleanup could not be verified. Stop the local processor and verify recovery before restarting. No server fallback.');
    this.name = 'WorkstationCleanupUnverifiedError';
  }
}

// Only interpret the fixed status on a response from the paired local
// workstation. Do not parse arbitrary diagnostics or change destinations.
function requireLocalResources(response: Response) {
  if (response.status !== 503) return;
  const status = response.headers.get('X-OMI-Workstation-Status');
  if (status === 'cleanup-unverified') {
    void response.body?.cancel().catch(() => {});
    throw new WorkstationCleanupUnverifiedError();
  }
  if (status === 'low-memory' || status === 'cpu-pressure') {
    void response.body?.cancel().catch(() => {});
    throw status === 'low-memory' ? new WorkstationLowMemoryError() : new WorkstationCpuPressureError();
  }
}
const remoteKey = 'omi.publication.processor.server';
type Processor = {
  kind: 'workstation'; code: string; queueSupported: boolean; batchSliceSupported: boolean;
  pdfProfile: PdfComputeProvider['profile'] | 'legacy';
} | { kind: 'server' };
let workstation: Processor | undefined;
let selectionEpoch = 0;
let renderReuseScope: { api: string; key: object } | undefined;
const reuseInvalidationListeners = new Set<() => void>();

/** Invalidate volatile local artifact reuse independently of the choice UI. */
export function subscribeRenderReuseInvalidation(listener: () => void): () => void {
  reuseInvalidationListeners.add(listener);
  return () => { reuseInvalidationListeners.delete(listener); };
}
function invalidateRenderReuse() {
  renderReuseScope = undefined;
  reuseInvalidationListeners.forEach(listener => listener());
}
function currentRenderReuseScope(api: string): object {
  const existing = renderReuseScope;
  if (existing?.api === api) return existing.key;
  invalidateRenderReuse();
  const key = Object.freeze({});
  renderReuseScope = { api, key };
  return key;
}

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
  const epoch = selectionEpoch;
  const response = await fetch(endpoint + '/capability', {
    headers: { Authorization: 'Bearer ' + code }, credentials: 'omit', redirect: 'error',
    referrerPolicy: 'no-referrer', cache: 'no-store', signal,
  });
  if (response.status !== 200 || response.redirected) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Connection failed');
  }
  const handshake = await readBoundedResponseBlob(response, 64, signal);
  if (await handshake.text() !== 'omi-workstation-pdf/1') throw new Error('Connection failed');
  const profile = response.headers.get('X-OMI-Compute-Profile');
  signal.throwIfAborted();
  if (epoch !== selectionEpoch) throw destinationChanged();
  selectProcessor({ kind: 'workstation', code, queueSupported: response.headers.get('X-OMI-Workstation-Queue') === '1',
    pdfProfile: profile === null ? 'legacy' : profile === PDF_COMPUTE_PROFILE ? profile : 'unsupported',
    batchSliceSupported: response.headers.get('X-OMI-Workstation-Pdf-Batch') === '1' });
}
export const pairedPdfProfile = () => workstation?.kind === 'workstation' ? workstation.pdfProfile : undefined;
export const hasPairedWorkstation = () => workstation?.kind === 'workstation';

// Body-free negotiation with the exact paired loopback worker. Older workers
// advertise no support and retain immediate/per-tab scheduling.
async function reserveWorkstation(code: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(endpoint + '/queue/reserve', {
    method: 'POST', headers: { Authorization: 'Bearer ' + code, Accept: 'application/json' },
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
  });
  requireLocalResources(response);
  const result = await readValidationResponse(response, 1024, signal);
  if (!result || typeof result !== 'object' ||
      (result as { protocol?: unknown }).protocol !== 'omi-workstation-admission/1') {
    throw new Error('Invalid local admission permit.');
  }
  const permit = (result as { permit?: unknown }).permit;
  if (typeof permit !== 'string' || !/^[a-f0-9]{64}$/.test(permit)) {
    throw new Error('Invalid local admission permit.');
  }
  return permit;
}

async function releaseWorkstationPermit(code: string, permit: string): Promise<void> {
  try {
    const response = await fetch(endpoint + '/queue/release', {
      method: 'POST', headers: { Authorization: 'Bearer ' + code, 'X-OMI-Workstation-Permit': permit },
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    await response.body?.cancel().catch(() => {});
  } catch { /* The unconsumed grant expires on the workstation. */ }
}

/** A stopped/replaced local process must not retain an obsolete in-memory code
 * or a captured PDF processing lease. Do not select or authorize the server. */
export function invalidatePairedWorkstation() {
  if (workstation?.kind === 'workstation') {
    workstation = undefined;
    selectionEpoch++;
    invalidateRenderReuse();
    localWorkstationQueue.cancelWaiting(destinationChanged());
    notify();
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
  invalidateRenderReuse();
  workstation = undefined;
  localWorkstationQueue.cancelWaiting(destinationChanged());
  globalThis.sessionStorage?.removeItem(remoteKey);
  notify();
}
function selectProcessor(processor: Processor) {
  selectionEpoch++;
  invalidateRenderReuse();
  workstation = processor.kind === 'workstation' ? processor : undefined;
  localWorkstationQueue.cancelWaiting(destinationChanged());
  if (processor.kind === 'server') sessionStorage.setItem(remoteKey, getStudioApiBaseUrl());
  else sessionStorage.removeItem(remoteKey);
  [...waiting].forEach(finish => finish(processor));
}

/** An in-memory processing lease; provider credentials never enter build manifests. */
export interface PublicationProcessorSession {
  readonly kind: Processor['kind'];
  readonly batchSliceSupported?: boolean;
  readonly pdfProvider?: PdfComputeProvider;
  /** Opaque identity of this local pairing and API base, never a credential. */
  readonly renderReuseScope?: object;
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
  const identityCurrent = captureServerComputeIdentity();
  const native = isTauri();
  const nativeToken = native ? globalThis.localStorage?.getItem('omi_native_session_token') ?? null : null;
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
        (processor.kind === 'server' && (!identityCurrent() || native !== isTauri() ||
          (native && nativeToken !== (globalThis.localStorage?.getItem('omi_native_session_token') ?? null)))) ||
        (processor.kind === 'workstation' && current !== processor)) {
      throw destinationChanged();
    }
  }
  assertCurrent();
  async function send(path: string, contentType: string, accept: string, body: BodyInit,
      jobSignal?: AbortSignal, binding?: PdfJobBinding) {
    jobSignal?.throwIfAborted();
    assertCurrent();
    // This extension is intentionally unavailable through the shared API.
    if (path.split('?')[0] === '/slice/pdf-batch' && (processor.kind !== 'workstation' || !processor.batchSliceSupported)) {
      throw new Error('Local PDF batch capability unavailable. No document was transmitted.');
    }
    const headers = new Headers({ Accept: accept, 'Content-Type': contentType });
    if (processor.kind === 'workstation') {
      const operation = localOperation(path);
      if (operation === 'other' || (operation === 'render' && processor.pdfProfile !== 'legacy' && !binding)) {
        throw new Error('Unsupported or unbound workstation request. No document was sent.');
      }
      if (binding) {
        headers.set('X-OMI-Compute-Profile', PDF_COMPUTE_PROFILE);
        headers.set('X-OMI-Compute-Job', binding.job);
        headers.set('X-OMI-Compute-Input', binding.input);
      }
      const captured = localQueueBody(body);
      const release = await localWorkstationQueue.acquire(operation, captured.bytes, jobSignal);
      let response: Response | undefined;
      let permit: string | undefined;
      try {
        // A queued job is bound to the exact original selection epoch,
        // including a re-pair to the same code. Never upload after a change.
        jobSignal?.throwIfAborted();
        assertCurrent();
        headers.set('Authorization', 'Bearer ' + processor.code);
        if (processor.queueSupported && localWorkstationQueue.getSnapshot().enabled) {
          const wait = localWorkstationQueue.beginAdmission();
          try {
            const signal = AbortSignal.any([wait.signal, AbortSignal.timeout(95_000), ...(jobSignal ? [jobSignal] : [])]);
            permit = await reserveWorkstation(processor.code, signal);
            signal.throwIfAborted();
            assertCurrent();
            headers.set('X-OMI-Workstation-Permit', permit);
          } finally { wait.finish(); }
        }
        jobSignal?.throwIfAborted();
        assertCurrent();
        const ownSignal = localWorkstationQueue.beginTransfer();
        const transferSignal = jobSignal ? AbortSignal.any([ownSignal, jobSignal]) : ownSignal;
        transferSignal.throwIfAborted();
        response = await fetch(endpoint + path, { method: 'POST', credentials: 'omit', redirect: 'error',
          referrerPolicy: 'no-referrer', cache: 'no-store', headers, body: captured.body, signal: transferSignal });
        transferSignal.throwIfAborted();
        assertCurrent();
        if (response.redirected) throw new Error('Unexpected workstation redirect.');
        requireLocalResources(response);
        return holdLocalResponse(response, release, transferSignal);
      } catch (error) {
        void response?.body?.cancel().catch(() => {});
        release();
        throw error;
      } finally {
        if (permit) void releaseWorkstationPermit(processor.code, permit);
      }
    }
    // Recheck each upload independently. Policy discovery carries no document
    // data and must not authorize a lease invalidated while discovery awaits.
    await requireServerComputeOperation(serverOperationForPublicationPath(path), api, jobSignal);
    jobSignal?.throwIfAborted();
    assertCurrent();
    if (native) {
      headers.set('X-OMI-Native-Client', '1');
      if (nativeToken) headers.set('Authorization', 'Bearer ' + nativeToken);
    }
    // Only the validator connection has a v1 POST. Never replay a specimen
    // check against the legacy alias, even if the v1 route is unavailable.
    const base = path.split('?')[0] === '/validate/press-connection' ? '/api/v1/publication' : '/api/publication';
    const response = await fetch(api + base + path, { method: 'POST', credentials: 'include',
      cache: 'no-store', redirect: 'error', headers, body, signal: jobSignal });
    try {
      jobSignal?.throwIfAborted();
      assertCurrent();
    } catch (error) {
      void response.body?.cancel().catch(() => {});
      throw error;
    }
    return response;
  }

  const pdfProvider = processor.kind === 'workstation' && processor.pdfProfile !== 'legacy'
    ? workstationPdfProvider(processor.pdfProfile, assertCurrent, (body, binding, signal) =>
      send('/render/pdf', 'application/json', 'application/pdf', body, signal, binding))
    : undefined;
  return Object.freeze({
    kind: processor.kind,
    batchSliceSupported: processor.kind === 'workstation' && processor.batchSliceSupported,
    ...(processor.kind === 'workstation' ? { renderReuseScope: currentRenderReuseScope(api) } : {}),
    assertCurrent,
    pdfProvider,
    post(path: string, contentType: string, accept: string, body: BodyInit, jobSignal?: AbortSignal) {
      return send(path, contentType, accept, body, jobSignal);
    },
  });
}

/** Binary publication operations use one explicit destination. Preview never calls this transport. */
export async function postPublicationJob(path: string, contentType: string, accept: string, body: BodyInit, signal?: AbortSignal) {
  const processor = await capturePublicationProcessor(signal);
  return processor.post(path, contentType, accept, body, signal);
}
