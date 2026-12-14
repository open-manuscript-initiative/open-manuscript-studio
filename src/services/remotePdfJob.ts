import { readBoundedResponseBlob } from './boundedResponseBlob';
import { PDF_COMPUTE_PROFILE, PdfComputeError, verifiedPdfProvider, type PdfJobBinding, type PdfRenderResult } from './pdfComputeProvider';
import { PROBE_BODY, PROBE_CAPABILITIES, PROBE_DOCUMENT, PROBE_PATH, PROBE_TOKEN,
  type ProbeReceipt } from './pdfProviderProtocol';
import { PublicationProvenanceBudgetError, utf8ByteLength } from './publicationProvenanceBudget';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_PATH,
  institutionalCapabilities,
} from './institutionalPdfProtocol';
import {
  PERSONAL_FILE, PERSONAL_PATH, PERSONAL_PROTOCOL, personalCapabilities, type PersonalPdfCapabilities, type PersonalPdfTerms,
} from './personalPdfProtocol';
import {
  parsePdfEnvironment, PDF_ENVIRONMENT_HEADER, PDF_ENVIRONMENT_MAX_BYTES, type ReviewedEnvironment,
} from './pdfEnvironmentProtocol';
import { validationSha256 } from './validationResponse';
import { DEFAULT_STUDIO_API_ORIGIN, getStudioApiBaseUrl } from './studioServer';

export type RemotePdfProgress = {
  status: 'submitting' | 'queued' | 'running' | 'verifying' | 'cleaning';
  progress: number;
};
type Reason = 'origin' | 'capability' | 'authorization' | 'busy' | 'unavailable' | 'timeout'
  | 'cancelled' | 'integrity' | 'failed' | 'consent' | 'removed' | 'rejected';
/** Messages, URLs and bodies from the provider must never enter the UI or logs. */
export class RemotePdfError extends Error {
  readonly reason: Reason;
  readonly cleanupConfirmed: boolean | null;
  constructor(reason: Reason, cleanupConfirmed: boolean | null = null) {
    super('PDF provider: ' + reason);
    this.name = 'RemotePdfError';
    this.reason = reason;
    this.cleanupConfirmed = cleanupConfirmed;
  }
}

export class PdfEnvironmentError extends RemotePdfError {
  constructor(cleanup: boolean | null = null) { super('capability', cleanup); }
}

// Require an explicit, unambiguous HTTPS DNS origin. Never accept a URL path,
// numeric IP spelling, user information, local name or the Studio host itself.
export function providerOrigin(input: string): string {
  const value = input.trim();
  const match = /^https:\/\/([a-z0-9.-]{3,253})(?::[1-9]\d{0,4})?\/?$/i.exec(value);
  if (!match) throw new RemotePdfError('origin');
  let url: URL;
  try { url = new URL(value); } catch { throw new RemotePdfError('origin'); }
  const host = url.hostname;
  const labels = host.split('.');
  if (host !== match[1].toLowerCase() || labels.length < 2 ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith('xn--')) ||
      !/^[a-z]{2,63}$/.test(labels[labels.length - 1]) ||
      /\.(localhost|local|localdomain|internal|lan|home|arpa)$/.test(host)) throw new RemotePdfError('origin');
  const studio = [globalThis.location?.hostname, new URL(DEFAULT_STUDIO_API_ORIGIN).hostname];
  const api = getStudioApiBaseUrl();
  if (api) {
    try { studio.push(new URL(api, globalThis.location?.href ?? DEFAULT_STUDIO_API_ORIGIN).hostname); }
    catch { throw new RemotePdfError('origin'); }
  }
  if (studio.some(name => name?.toLowerCase().replace(/\.$/, '') === host)) throw new RemotePdfError('origin');
  return url.origin;
}

// Only an explicit temporary HTTP response can qualify for status recovery.
// A failed fetch can also mean a blocked redirect or a CORS refusal.
class TemporaryProviderError extends RemotePdfError {
  constructor() { super('unavailable'); }
}

function stop(response: Response) {
  void response.body?.cancel().catch(() => {});
}

// No generic Studio request helper, native bridge, credentials, URL from a
// response or redirect. Only the protocol's closed set of paths reaches fetch.
async function request(url: string, method: 'GET' | 'PUT' | 'DELETE' | 'HEAD', signal: AbortSignal,
    auth?: { token: string; input: string }, body?: string, environmentDigest?: string): Promise<Response> {
  signal.throwIfAborted();
  const headers = new Headers({ Accept: url.endsWith('/artifact') ? 'application/pdf' : 'application/json' });
  if (auth) {
    headers.set('Authorization', 'Bearer ' + auth.token);
    headers.set('X-OMI-Compute-Input', auth.input);
  }
  if (environmentDigest) headers.set(PDF_ENVIRONMENT_HEADER, environmentDigest);
  if (method === 'PUT') headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(url, {
      method, signal, headers, body,
      credentials: 'omit', cache: 'no-store', mode: 'cors', redirect: 'error', referrerPolicy: 'no-referrer',
    });
  } catch { throw new RemotePdfError('unavailable'); }
  if (signal.aborted || response.redirected || (response.url && response.url !== url)) {
    stop(response);
    throw new RemotePdfError('integrity');
  }
  if (!response.ok) {
    stop(response);
    if (response.status === 401 || response.status === 403) throw new RemotePdfError('authorization');
    if (auth && response.status === 410) throw new RemotePdfError('removed');
    if (method === 'PUT' && response.status === 422) throw new RemotePdfError('rejected');
    if (response.status === 412) throw new PdfEnvironmentError();
    if (response.status === 429) throw new RemotePdfError('busy');
    if ([502, 503, 504].includes(response.status)) {
      if (response.headers.has('Retry-After')) throw new RemotePdfError('unavailable');
      throw new TemporaryProviderError();
    }
    throw new RemotePdfError('failed');
  }
  return response;
}

async function json(response: Response, signal: AbortSignal, reason: 'capability' | 'integrity') {
  try {
    if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new RemotePdfError(reason);
    }
    const blob = await readBoundedResponseBlob(response, 4096, signal);
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer());
    const data: unknown = JSON.parse(raw);
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      // All capability and job records use comma-free scalar fields. An
      // additional separator would let JSON.parse silently hide a duplicate.
      if (raw.split(',').length !== Object.keys(data).length) throw new RemotePdfError(reason);
      return data as Record<string, unknown>;
    }
  } catch { stop(response); }
  throw new RemotePdfError(reason);
}

async function receipt(response: Response, signal: AbortSignal, binding: PdfJobBinding, expected: string, previous?: Omit<ProbeReceipt, 'protocol'>) {
  if (response.status !== 200 && (previous || response.status !== 202)) {
    stop(response);
    throw new RemotePdfError('integrity');
  }
  const data = await json(response, signal, 'integrity');
  const { protocol, job, input, status, progress, output } = data;
  if (Object.keys(data).length !== 6 || protocol !== expected || job !== binding.job || input !== binding.input ||
      typeof status !== 'string' || !['queued', 'running', 'completed', 'failed', 'cancelled'].includes(status) ||
      typeof progress !== 'number' || !Number.isInteger(progress) || progress < 0 || progress > 100 ||
      (status === 'completed' ? progress !== 100 || typeof output !== 'string' || !/^[a-f0-9]{64}$/.test(output)
        : output !== null || progress === 100) ||
      (previous?.status === 'running' && status === 'queued') ||
      (previous && progress < previous.progress && status !== 'failed' && status !== 'cancelled')) {
    throw new RemotePdfError('integrity');
  }
  if (status === 'failed' || status === 'cancelled') throw new RemotePdfError(status);
  return data as unknown as Omit<ProbeReceipt, 'protocol'>;
}

function pause(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(new RemotePdfError('cancelled')); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function failure(error: unknown, signal: AbortSignal): Reason {
  if (signal.aborted) return signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled';
  if (error instanceof RemotePdfError) return error.reason;
  if (error instanceof PublicationProvenanceBudgetError) return 'busy';
  if (error instanceof PdfComputeError) return error.reason === 'integrity' ? 'integrity' : 'failed';
  return 'failed';
}

type Profile = typeof PROBE_CAPABILITIES | ReturnType<typeof institutionalCapabilities> | PersonalPdfCapabilities;

async function capabilities(origin: string, path: string, signal: AbortSignal, nativeCaller?: string) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  try {
    if (providerOrigin(origin) !== origin) throw new RemotePdfError('origin');
    const response = await request(origin + path + '/capabilities', 'GET', bounded);
    if (response.status !== 200) { stop(response); throw new RemotePdfError('capability'); }
    if (nativeCaller && response.headers.get('X-OMI-Native-Export') !== nativeCaller) {
      stop(response);
      throw new RemotePdfError('authorization');
    }
    const advertised = await json(response, bounded, 'capability');
    bounded.throwIfAborted();
    const digest = path === PROBE_PATH ? null : response.headers.get(PDF_ENVIRONMENT_HEADER);
    if (digest !== null && !/^[a-f0-9]{64}$/.test(digest)) throw new PdfEnvironmentError();
    return { advertised, digest };
  } catch (e) {
    if (e instanceof PdfEnvironmentError) throw e;
    throw new RemotePdfError(failure(e, bounded));
  }
}

// A fixed, public resource. The provider receives no family names, press
// settings, hash of the manuscript, credentials or other selection data.
// Retain the bounded, immutable response only with the reviewed session.
// Re-serializing the parsed fields can change key order and the optional final LF.
type ArchivedEnvironment = (NonNullable<ReviewedEnvironment> & { readonly declaration: Blob }) | null;

export async function readPdfEnvironment(origin: string, profile: Exclude<Profile, typeof PROBE_CAPABILITIES>,
    digest: string | null, signal: AbortSignal): Promise<ArchivedEnvironment> {
  if (digest === null) return null;
  if (providerOrigin(origin) !== origin) throw new RemotePdfError('origin');
  const path = profile.protocol === PERSONAL_PROTOCOL ? PERSONAL_PATH : INSTITUTIONAL_PATH;
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  let response: Response | undefined;
  try {
    response = await request(origin + path + '/environment', 'GET', bounded);
    if (response.status !== 200 || response.headers.get(PDF_ENVIRONMENT_HEADER) !== digest ||
        response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new PdfEnvironmentError();
    }
    const blob = await readBoundedResponseBlob(response, PDF_ENVIRONMENT_MAX_BYTES, bounded);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (await validationSha256(bytes) !== digest) throw new PdfEnvironmentError();
    const manifest = parsePdfEnvironment(bytes);
    if (manifest.renderer !== profile.renderer || manifest.rendererVersion !== profile.rendererVersion) {
      throw new PdfEnvironmentError();
    }
    bounded.throwIfAborted();
    return Object.freeze({ digest, manifest, declaration: blob });
  } catch (error) {
    if (response) stop(response);
    if (bounded.aborted) throw new RemotePdfError(failure(error, bounded));
    throw new PdfEnvironmentError();
  }
}

function exactProfile(advertised: Record<string, unknown>, profile: Profile) {
  const fields = Object.entries(profile);
  if (Object.keys(advertised).length !== fields.length || fields.some(([key, value]) => advertised[key] !== value)) {
    throw new RemotePdfError('capability');
  }
}

export async function checkPdfCapabilities(origin: string, profile: Profile, signal: AbortSignal, nativeCaller?: string) {
  const path = profile.specimenOnly ? PROBE_PATH : profile.protocol === PERSONAL_PROTOCOL ? PERSONAL_PATH : INSTITUTIONAL_PATH;
  const { advertised, digest } = await capabilities(origin, path, signal, nativeCaller);
  exactProfile(advertised, profile);
  return digest;
}

export async function discoverPersonalPdf(origin: string, signal: AbortSignal, nativeCaller?: string) {
  const { advertised, digest } = await capabilities(origin, PERSONAL_PATH, signal, nativeCaller);
  try {
    // Validate all variable terms, then require exactly the canonical profile.
    const profile = personalCapabilities(advertised as unknown as PersonalPdfTerms);
    exactProfile(advertised, profile);
    return { profile, digest };
  } catch { throw new RemotePdfError('capability'); }
}

type Manuscript = { html: string; approvedInput: string; expiresAt: number; environment: ReviewedEnvironment };
type Job = { kind: 'sample'; token: string } | (Manuscript & ({
  kind: 'institutional';
  region: string;
  authorize(binding: PdfJobBinding, signal: AbortSignal): Promise<string>;
} | {
  kind: 'personal';
  capabilities: PersonalPdfCapabilities;
  authorize(binding: PdfJobBinding, signal: AbortSignal): Promise<{
    token: string; verifyAdmission(header: string | null): Promise<boolean>;
  }>;
}));

/** Keep the destinations, credentials and request bodies disjoint. Only
 * the lifecycle and PDF verification are shared. */
export async function renderRemotePdf(job: Job, origin: string, options: {
  signal: AbortSignal; onProgress: (state: RemotePdfProgress) => void;
}, current: () => void) {
  if (providerOrigin(origin) !== origin) throw new RemotePdfError('origin');
  const { onProgress } = options;
  const profile = job.kind === 'sample' ? PROBE_CAPABILITIES :
    job.kind === 'personal' ? job.capabilities : institutionalCapabilities(job.region);
  const path = job.kind === 'sample' ? PROBE_PATH : job.kind === 'personal' ? PERSONAL_PATH : INSTITUTIONAL_PATH;
  const document = job.kind === 'sample' ? PROBE_DOCUMENT :
    { html: job.html, fileName: job.kind === 'personal' ? PERSONAL_FILE : INSTITUTIONAL_FILE };
  let token = '';
  const timeout = job.kind === 'personal' ? job.capabilities.maxRenderSeconds * 1000 : 120_000;
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(timeout)]);
  let submitted: { url: string; input: string } | undefined;
  let output = '';
  let artifact: PdfRenderResult | undefined;
  let error: Reason | PdfEnvironmentError | undefined;
  let cleanup: boolean | null = null;
  const report = (status: RemotePdfProgress['status'], progress: number) => {
    try { onProgress({ status, progress }); } catch { /* A view cannot interrupt cleanup. */ }
  };
  const submit = async (body: string, binding: PdfJobBinding, active: AbortSignal) => {
    let verifyAdmission: ((header: string | null) => Promise<boolean>) | undefined;
    if (job.kind === 'sample') {
      if (body !== PROBE_BODY) throw new RemotePdfError('integrity');
      if (typeof job.token !== 'string' || !PROBE_TOKEN.test(job.token)) throw new RemotePdfError('authorization');
      token = job.token;
    } else {
      if (binding.input !== job.approvedInput || utf8ByteLength(body) > profile.maxInputBytes) throw new RemotePdfError('consent');
      if (job.kind === 'personal') {
        ({ token, verifyAdmission } = await job.authorize(binding, active));
        if (!/^omipdf3_[1-9]\d{9}\.[a-f0-9]{64}$/.test(token) || !verifyAdmission) throw new RemotePdfError('authorization');
      } else {
        token = await job.authorize(binding, active);
        if (!/^omipdf2_[1-9]\d{9}\.[A-Za-z0-9_-]{86}\.[a-f0-9]{64}$/.test(token)) throw new RemotePdfError('authorization');
      }
    }
    const url = origin + path + '/jobs/' + binding.job;
    const auth = { token, input: binding.input };
    const digest = job.kind === 'sample' ? undefined : job.environment?.digest;
    current();
    active.throwIfAborted();
    if (job.kind !== 'sample') {
      // Prove the provider accepts this permit before releasing any bytes.
      const admission = await request(url, 'HEAD', active, auth, undefined, digest);
      stop(admission);
      if (admission.headers.get(PDF_ENVIRONMENT_HEADER) !== (digest ?? null)) throw new PdfEnvironmentError();
      if (admission.status !== 204 || (verifyAdmission && !await verifyAdmission(admission.headers.get('X-OMI-Compute-Admission')))) {
        throw new RemotePdfError('authorization');
      }
      current();
      active.throwIfAborted();
      if (Date.now() >= job.expiresAt) throw new RemotePdfError('consent');
      const issued = Number(token.slice(token.indexOf('_') + 1, token.indexOf('.')));
      if (Date.now() >= (issued + 30) * 1000) throw new RemotePdfError('authorization');
    }
    submitted = { url, input: binding.input };
    let response: Response;
    try { response = await request(url, 'PUT', active, auth, body, digest); }
    catch (e) {
      // The service may already have the job. Resolve one uncertain submission
      // by the same ID. Never re-send the body or switch processors.
      if (!(e instanceof RemotePdfError) || e.reason !== 'unavailable') {
        if (e instanceof RemotePdfError && (e.reason === 'authorization' || e.reason === 'busy')) submitted = undefined;
        throw e;
      }
      active.throwIfAborted();
      current();
      response = await request(url, 'GET', active, auth);
    }
    let state = await receipt(response, active, binding, profile.protocol);
    // Count every status GET against the original deadline and poll limit.
    // The retry allowance is shared across the job, even after a good poll.
    const maxPolls = 160;
    let retries = 0;
    let delay = 0;
    let recovering = false;
    for (let poll = 0; state.status !== 'completed'; poll++) {
      if (poll >= maxPolls) throw new RemotePdfError('timeout');
      if (!recovering) report(state.status === 'queued' ? 'queued' : 'running', state.progress);
      if (delay) await pause(active, delay);
      current();
      try {
        response = await request(url, 'GET', active, auth);
      } catch (error) {
        if (!(error instanceof TemporaryProviderError) || retries >= 2 || poll + 1 >= maxPolls) throw error;
        retries++;
        delay = retries * 1000;
        recovering = true;
        continue;
      }
      state = await receipt(response, active, binding, profile.protocol, state);
      delay = 750;
      recovering = false;
    }
    current();
    report('verifying', 100);
    output = state.output!;
    const responsePdf = await request(url + '/artifact', 'GET', active, auth);
    if (responsePdf.headers.get('X-OMI-Compute-Output') !== output ||
        Number(responsePdf.headers.get('Content-Length')) > profile.maxOutputBytes) {
      stop(responsePdf);
      throw new RemotePdfError('integrity');
    }
    return responsePdf;
  };
  try {
    signal.throwIfAborted();
    current();
    report('submitting', 0);
    const provider = verifiedPdfProvider(PDF_COMPUTE_PROFILE, current, submit);
    artifact = await provider.renderPdf(document.html, document.fileName, signal);
    signal.throwIfAborted();
  } catch (e) {
    error = e instanceof PdfEnvironmentError && !signal.aborted ? e : failure(e, signal);
  } finally {
    if (submitted) {
      report('cleaning', artifact ? 100 : 0);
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
    // A verified result met its deadline. DELETE has its own budget, while
    // caller cancellation and document changes still invalidate delivery.
    try { options.signal.throwIfAborted(); current(); } catch (e) { error = failure(e, options.signal); }
  }
  if (error instanceof PdfEnvironmentError) throw new PdfEnvironmentError(cleanup);
  if (error || !artifact) throw new RemotePdfError(error ?? 'failed', cleanup);
  return Object.freeze({ artifact, sha256: output, cleanupConfirmed: cleanup === true });
}
