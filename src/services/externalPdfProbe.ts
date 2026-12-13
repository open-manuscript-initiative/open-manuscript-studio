import { readBoundedResponseBlob } from './boundedResponseBlob';
import { PDF_COMPUTE_PROFILE, PdfComputeError, verifiedPdfProvider, type PdfJobBinding } from './pdfComputeProvider';
import { PROBE_BODY, PROBE_CAPABILITIES, PROBE_DOCUMENT, PROBE_MAX_BYTES, PROBE_PATH, PROBE_PROTOCOL, PROBE_TOKEN,
  type ProbeCapabilities, type ProbeReceipt } from './pdfProviderProtocol';
import { PublicationProvenanceBudgetError } from './publicationProvenanceBudget';
import { captureServerComputeIdentity } from './serverComputePolicy';
import { DEFAULT_STUDIO_API_ORIGIN, getStudioApiBaseUrl } from './studioServer';

export type ProbeProgress = {
  status: 'submitting' | 'queued' | 'running' | 'verifying' | 'cleaning';
  progress: number;
};
export type ProbeResult = { bytes: number; sha256: string; cleanupConfirmed: boolean };
type Reason = 'origin' | 'capability' | 'authorization' | 'busy' | 'unavailable' | 'timeout'
  | 'cancelled' | 'integrity' | 'failed' | 'consent';
interface ProbeOptions {
  token: string;
  approvedOrigin: string;
  signal: AbortSignal;
  onProgress: (state: ProbeProgress) => void;
}
export interface PdfProbeSession {
  readonly origin: string;
  readonly capabilities: ProbeCapabilities;
  readonly expiresAt: number;
  run(options: ProbeOptions): Promise<ProbeResult>;
}

/** Messages, URLs and bodies from the provider must never enter the UI or logs. */
export class PdfProbeError extends Error {
  readonly reason: Reason;
  readonly cleanupConfirmed: boolean | null;
  constructor(reason: Reason, cleanupConfirmed: boolean | null = null) {
    super('PDF provider check: ' + reason);
    this.name = 'PdfProbeError';
    this.reason = reason;
    this.cleanupConfirmed = cleanupConfirmed;
  }
}

// Require an explicit, unambiguous HTTPS DNS origin. Never accept a URL path,
// numeric IP spelling, user information, local name or the Studio host itself.
function providerOrigin(input: string): string {
  const value = input.trim();
  const match = /^https:\/\/([a-z0-9.-]{3,253})(?::[1-9]\d{0,4})?\/?$/i.exec(value);
  if (!match) throw new PdfProbeError('origin');
  let url: URL;
  try { url = new URL(value); } catch { throw new PdfProbeError('origin'); }
  const host = url.hostname;
  const labels = host.split('.');
  if (host !== match[1].toLowerCase() || labels.length < 2 ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith('xn--')) ||
      !/^[a-z]{2,63}$/.test(labels[labels.length - 1]) ||
      /\.(localhost|local|localdomain|internal|lan|home|arpa)$/.test(host)) throw new PdfProbeError('origin');
  const studio = [globalThis.location?.hostname, new URL(DEFAULT_STUDIO_API_ORIGIN).hostname];
  const api = getStudioApiBaseUrl();
  if (api) {
    try { studio.push(new URL(api, globalThis.location?.href ?? DEFAULT_STUDIO_API_ORIGIN).hostname); }
    catch { throw new PdfProbeError('origin'); }
  }
  if (studio.some(name => name?.toLowerCase().replace(/\.$/, '') === host)) throw new PdfProbeError('origin');
  return url.origin;
}

function stop(response: Response) {
  void response.body?.cancel().catch(() => {});
}

// No generic Studio request helper, native bridge, credentials, URL from a
// response or redirect. Only the probe's closed set of paths reaches fetch.
async function request(url: string, method: 'GET' | 'PUT' | 'DELETE', signal: AbortSignal,
    auth?: { token: string; input: string }): Promise<Response> {
  signal.throwIfAborted();
  const headers = new Headers({ Accept: url.endsWith('/artifact') ? 'application/pdf' : 'application/json' });
  if (auth) {
    headers.set('Authorization', 'Bearer ' + auth.token);
    headers.set('X-OMI-Compute-Input', auth.input);
  }
  if (method === 'PUT') headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(url, {
      method, signal, headers, body: method === 'PUT' ? PROBE_BODY : undefined,
      credentials: 'omit', cache: 'no-store', mode: 'cors', redirect: 'error', referrerPolicy: 'no-referrer',
    });
  } catch { throw new PdfProbeError('unavailable'); }
  if (signal.aborted || response.redirected || (response.url && response.url !== url)) {
    stop(response);
    throw new PdfProbeError('integrity');
  }
  if (!response.ok) {
    stop(response);
    if (response.status === 401 || response.status === 403) throw new PdfProbeError('authorization');
    if (response.status === 429) throw new PdfProbeError('busy');
    if ([502, 503, 504].includes(response.status)) throw new PdfProbeError('unavailable');
    throw new PdfProbeError('failed');
  }
  return response;
}

async function json(response: Response, signal: AbortSignal, reason: 'capability' | 'integrity') {
  try {
    if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new PdfProbeError(reason);
    }
    const blob = await readBoundedResponseBlob(response, 4096, signal);
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer()));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch { stop(response); }
  throw new PdfProbeError(reason);
}

async function receipt(response: Response, signal: AbortSignal, binding: PdfJobBinding, previous?: ProbeReceipt) {
  if (response.status !== 200 && (previous || response.status !== 202)) {
    stop(response);
    throw new PdfProbeError('integrity');
  }
  const data = await json(response, signal, 'integrity');
  const { protocol, job, input, status, progress, output } = data;
  if (Object.keys(data).length !== 6 || protocol !== PROBE_PROTOCOL || job !== binding.job || input !== binding.input ||
      typeof status !== 'string' || !['queued', 'running', 'completed', 'failed', 'cancelled'].includes(status) ||
      typeof progress !== 'number' || !Number.isInteger(progress) || progress < 0 || progress > 100 ||
      (status === 'completed' ? progress !== 100 || typeof output !== 'string' || !/^[a-f0-9]{64}$/.test(output)
        : output !== null || progress === 100) ||
      (previous?.status === 'running' && status === 'queued') ||
      (previous && progress < previous.progress && status !== 'failed' && status !== 'cancelled')) {
    throw new PdfProbeError('integrity');
  }
  if (status === 'failed' || status === 'cancelled') throw new PdfProbeError(status);
  return data as unknown as ProbeReceipt;
}

function pause(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new PdfProbeError('cancelled')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 750);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function failure(error: unknown, signal: AbortSignal): Reason {
  if (signal.aborted) return signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
  if (error instanceof PdfProbeError) return error.reason;
  if (error instanceof PublicationProvenanceBudgetError) return 'busy';
  if (error instanceof PdfComputeError) return error.reason === 'integrity' ? 'integrity' : 'failed';
  return 'failed';
}

/** The only public operation has no HTML, file, endpoint override or document
 * parameter. The verified PDF is discarded. A probe cannot select a processor. */
async function runSample(origin: string, options: ProbeOptions, current: () => void): Promise<ProbeResult> {
  const { token, approvedOrigin, onProgress } = options;
  if (approvedOrigin !== origin) throw new PdfProbeError('consent');
  if (typeof token !== 'string' || !PROBE_TOKEN.test(token)) throw new PdfProbeError('authorization');
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(120_000)]);
  let submitted: { url: string; input: string } | undefined;
  let output = '';
  let bytes = 0;
  let error: Reason | undefined;
  let cleanup: boolean | null = null;
  const report = (status: ProbeProgress['status'], progress: number) => {
    try { onProgress({ status, progress }); } catch { /* A view cannot interrupt cleanup. */ }
  };
  const submit = async (body: string, binding: PdfJobBinding, active: AbortSignal) => {
    if (body !== PROBE_BODY) throw new PdfProbeError('integrity');
    const url = origin + PROBE_PATH + '/jobs/' + binding.job;
    const auth = { token, input: binding.input };
    current();
    active.throwIfAborted();
    submitted = { url, input: binding.input };
    let response: Response;
    try { response = await request(url, 'PUT', active, auth); }
    catch (e) {
      // The service may already have the job. Resolve one uncertain submission
      // by the same ID. Never re-send the body or switch processors.
      if (!(e instanceof PdfProbeError) || e.reason !== 'unavailable') {
        if (e instanceof PdfProbeError && (e.reason === 'authorization' || e.reason === 'busy')) submitted = undefined;
        throw e;
      }
      active.throwIfAborted();
      current();
      response = await request(url, 'GET', active, auth);
    }
    let state = await receipt(response, active, binding);
    for (let poll = 0; state.status !== 'completed'; poll++) {
      if (poll >= 160) throw new PdfProbeError('timeout');
      report(state.status === 'queued' ? 'queued' : 'running', state.progress);
      if (poll) await pause(active);
      current();
      state = await receipt(await request(url, 'GET', active, auth), active, binding, state);
    }
    current();
    report('verifying', 100);
    output = state.output!;
    const artifact = await request(url + '/artifact', 'GET', active, auth);
    if (artifact.headers.get('X-OMI-Compute-Output') !== output ||
        Number(artifact.headers.get('Content-Length')) > PROBE_MAX_BYTES) {
      stop(artifact);
      throw new PdfProbeError('integrity');
    }
    return artifact;
  };
  try {
    signal.throwIfAborted();
    current();
    report('submitting', 0);
    const provider = verifiedPdfProvider(PDF_COMPUTE_PROFILE, current, submit);
    const artifact = await provider.renderPdf(PROBE_DOCUMENT.html, PROBE_DOCUMENT.fileName, signal);
    bytes = artifact.blob.size;
  } catch (e) { error = failure(e, signal); }
  finally {
    if (submitted) {
      report('cleaning', bytes ? 100 : 0);
      // A caller abort must still allow one short, independently bounded DELETE.
      cleanup = false;
      try {
        const response = await request(submitted.url, 'DELETE', AbortSignal.timeout(5000), { token, input: submitted.input });
        cleanup = response.status === 204;
        stop(response);
      } catch { /* A missing acknowledgement is visible to the caller. */ }
    }
  }
  if (!error) {
    try { signal.throwIfAborted(); current(); } catch (e) { error = failure(e, signal); }
  }
  if (error) throw new PdfProbeError(error, cleanup);
  return Object.freeze({ bytes, sha256: output, cleanupConfirmed: cleanup === true });
}

export async function discoverPdfProbe(input: string, signal: AbortSignal): Promise<PdfProbeSession> {
  const origin = providerOrigin(input);
  const api = getStudioApiBaseUrl();
  const identity = captureServerComputeIdentity();
  const current = () => {
    if (api !== getStudioApiBaseUrl() || !identity() || providerOrigin(origin) !== origin) throw new PdfProbeError('consent');
  };
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  try {
    const response = await request(origin + PROBE_PATH + '/capabilities', 'GET', bounded);
    if (response.status !== 200) { stop(response); throw new PdfProbeError('capability'); }
    const advertised = await json(response, bounded, 'capability');
    bounded.throwIfAborted();
    current();
    const fields = Object.entries(PROBE_CAPABILITIES);
    if (Object.keys(advertised).length !== fields.length || fields.some(([key, value]) => advertised[key] !== value)) {
      throw new PdfProbeError('capability');
    }
  } catch (e) { throw new PdfProbeError(failure(e, bounded)); }
  const expires = Date.now() + 120_000;
  let used = false;
  return Object.freeze({
    origin, capabilities: PROBE_CAPABILITIES, expiresAt: expires,
    async run(options: ProbeOptions) {
      if (used || signal.aborted || Date.now() >= expires) throw new PdfProbeError('consent');
      used = true;
      return runSample(origin, options, current);
    },
  });
}
