import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { availableParallelism, cpus, getPriority, setPriority, constants as osConstants } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { finished } from 'node:stream/promises';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  renderVivliostylePdfLocally, MAX_VIVLIOSTYLE_HTML_BYTES, MAX_VIVLIOSTYLE_PDF_BYTES,
  VIVLIOSTYLE_PDF_RENDERER, VIVLIOSTYLE_PDF_RENDERER_VERSION, VivliostylePdfError,
  PdfOutputMemoryUnavailableError, type VivliostyleRenderTiming,
} from '../services/vivliostylePdfRenderer.js';
import { executeIssuePdfSliceRange, executeIssuePdfSliceBatch, ISSUE_BATCH_MEDIA_TYPE, executeIssuePdfPageText, MAX_ISSUE_PDF_BYTES } from '../services/issuePdfSlice.js';
import { MAX_PRESS_PROOF_INPUT_BYTES, PressStageError, MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES } from '../security/pdfWorkerTransport.js';
import { collectWorkstationCapabilities } from '../services/workstationCapabilities.js';
import { WorkstationAdmissionQueue } from './workstationAdmissionQueue.js';
import { withWorkstationCancellation, workstationCancellationCheckpoint, workstationCancelled } from '../security/workstationCancellation.js';
import { withWorkstationWorkspace } from '../security/workstationWorkspace.js';

const MIB = 1024 * 1024;
const DEFAULT_RESERVE_MIB = 256;
const PROFILE_RESERVE = { conservative: 512, balanced: DEFAULT_RESERVE_MIB, compact: 128 } as const;
type ResourceProfile = keyof typeof PROFILE_RESERVE | 'custom';

export function workstationResourceProfile(profile: string | undefined, override: string | undefined):
    { profile: ResourceProfile; reserveBytes: number } {
  const name = profile ?? 'balanced';
  if (name !== 'conservative' && name !== 'balanced' && name !== 'compact') {
    throw new Error('Invalid OMI_WORKSTATION_RESOURCE_PROFILE.');
  }
  return override === undefined
    ? { profile: name, reserveBytes: PROFILE_RESERVE[name] * MIB }
    : { profile: 'custom', reserveBytes: workstationMemoryReserve(override) };
}
const RESPONSE_DEADLINE_MS = 120_000;

/** Local operator policy, not a document-controlled setting or a hard RSS cap. */
export function workstationMemoryReserve(value: string | undefined): number {
  if (value === undefined) return DEFAULT_RESERVE_MIB * MIB;
  if (!/^[0-9]{1,5}$/.test(value) || Number(value) < 128 || Number(value) > 16384) {
    throw new Error('Invalid OMI_WORKSTATION_MIN_AVAILABLE_MIB (128–16384).');
  }
  return Number(value) * MIB;
}

export function workstationCpuThreshold(profile: ResourceProfile, override: string | undefined): number {
  if (override === undefined) return profile === 'conservative' ? 75 : profile === 'compact' ? 95 : 90;
  if (!/^[0-9]{2,3}$/.test(override) || Number(override) < 50 || Number(override) > 100) {
    throw new Error('Invalid OMI_WORKSTATION_CPU_BUSY_PERCENT (50–100).');
  }
  return Number(override);
}

interface ResourcePolicy {
  profile?: ResourceProfile;
  reserveBytes: number;
  availableBytes(): number;
  cpuBusyPercent?: number;
  sampleCpu?: () => Promise<number | null>;
  priority?: 'lowered' | 'unavailable';
}

type CpuSample = { total: number; idle: number; count: number };
function cpuSample(): CpuSample {
  const values = cpus();
  let total = 0, idle = 0;
  for (const { times } of values) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  return { total, idle, count: values.length };
}

export function workstationCpuBusy(before: CpuSample, after: CpuSample): number | null {
  const total = after.total - before.total, idle = after.idle - before.idle;
  if (before.count <= 0 || before.count !== after.count || !Number.isFinite(total) ||
      !Number.isFinite(idle) || total <= 0 || idle < 0 || idle > total) return null;
  return 100 * (total - idle) / total;
}

async function sampleCpu(): Promise<number | null> {
  const first = cpuSample();
  await sleep(250);
  return workstationCpuBusy(first, cpuSample());
}

// Two consecutive high samples prevent short spikes from rejecting work.
// No background monitor; no OS CPU quota, and no new work is queued.
async function cpuPressure(policy: ResourcePolicy): Promise<boolean> {
  const threshold = policy.cpuBusyPercent ?? 100;
  if (!policy.sampleCpu || threshold === 100) return false;
  try {
    for (let i = 0; i < 2; i++) {
      const sample = await policy.sampleCpu();
      if (sample === null || !Number.isFinite(sample) || sample < threshold || sample > 100) return false;
    }
    return true;
  } catch { return false; } // CPU sampling is advisory; memory remains mandatory.
}

function lowerOwnPriority(profile: ResourceProfile): 'lowered' | 'unavailable' {
  try {
    const target = profile === 'conservative'
      ? osConstants.priority.PRIORITY_LOW : osConstants.priority.PRIORITY_BELOW_NORMAL;
    if (getPriority(0) < target) setPriority(0, target);
    return getPriority(0) >= target ? 'lowered' : 'unavailable';
  } catch { return 'unavailable'; }
}

function localResourcePolicy(): ResourcePolicy {
  const settings = workstationResourceProfile(process.env.OMI_WORKSTATION_RESOURCE_PROFILE,
    process.env.OMI_WORKSTATION_MIN_AVAILABLE_MIB);
  return {
    ...settings,
    // Use the OS-aware amount available to this process, including
    // reclaimable memory where the runtime supports it (not just free pages).
    availableBytes: () => process.availableMemory(),
    cpuBusyPercent: workstationCpuThreshold(settings.profile, process.env.OMI_WORKSTATION_CPU_BUSY_PERCENT),
    sampleCpu,
  };
}

function admits(policy: ResourcePolicy, additionalBytes: number): boolean {
  try {
    const available = policy.availableBytes();
    return Number.isSafeInteger(available) && available >= policy.reserveBytes + additionalBytes;
  } catch { return false; }
}

type AttemptKind = 'document' | 'dependency-check';
interface AttemptMeasurement {
  kind: AttemptKind;
  elapsedMs: number;
  nodeCpuMs: number;
  nodeRssMiB: number;
}

// Only one completed attempt in volatile memory. CPU/RSS belong to this
// Node process, never its Chromium/Java/native tool descendants.
function measureAttempt(kind: AttemptKind): () => AttemptMeasurement {
  const start = performance.now();
  const cpu = process.cpuUsage();
  return () => {
    const delta = process.cpuUsage(cpu);
    return { kind, elapsedMs: Math.max(0, Math.round(performance.now() - start)),
      nodeCpuMs: Math.max(0, Math.round((delta.user + delta.system) / 1000)),
      nodeRssMiB: Math.ceil(process.memoryUsage.rss() / MIB) };
  };
}

function resourceSnapshot(policy: ResourcePolicy, busy: boolean, lastAttempt: AttemptMeasurement | null) {
  const available = policy.availableBytes();
  if (!Number.isSafeInteger(available) || available < 0) throw new Error('Resource snapshot unavailable.');
  return {
    protocol: 'omi-workstation-resources/1',
    profile: policy.profile ?? 'custom',
    reserveMiB: policy.reserveBytes / MIB,
    availableMiB: Math.floor(available / MIB),
    logicalParallelism: availableParallelism(),
    nodeRssMiB: Math.ceil(process.memoryUsage.rss() / MIB),
    busy,
    lastAttempt,
    ...(policy.cpuBusyPercent !== undefined ? { cpuBusyPercent: policy.cpuBusyPercent } : {}),
    ...(policy.priority !== undefined ? { priority: policy.priority } : {}),
  };
}

function rejectCpuPressure(res: ServerResponse) {
  res.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close',
    'X-OMI-Workstation-Status': 'cpu-pressure', 'Retry-After': '2' }).end(JSON.stringify({
    error: { code: 'WORKSTATION_CPU_PRESSURE', message: 'Local CPU is busy. Retry when the computer is less busy. No server fallback.' },
  }));
}

function rejectResource(res: ServerResponse) {
  res.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close', 'X-OMI-Workstation-Status': 'low-memory' }).end(JSON.stringify({
    error: { code: 'WORKSTATION_LOW_MEMORY', message: 'Not enough available memory for this local operation. Close other applications or retry with a smaller document. No server fallback.' },
  }));
}

// Retain the single-job slot through response delivery rather than releasing
// it as soon as end() queues a potentially large output buffer. A stalled or
// disconnected reader must not hold that slot indefinitely.
async function sendResult(res: ServerResponse, body: Uint8Array | string): Promise<void> {
  if (res.destroyed) return;
  const delivery = finished(res, { cleanup: true }).catch(() => {});
  const timer = setTimeout(() => res.destroy(), RESPONSE_DEADLINE_MS);
  timer.unref();
  try {
    res.end(body);
    await delivery;
  } finally { clearTimeout(timer); }
}

const port = 43871;
const host = '127.0.0.1';
const routes = new Map<string, readonly [number, string]>([
  ['/render/pdf', [MAX_VIVLIOSTYLE_HTML_BYTES * 2, 'application/json']],
  ['/render/press', [MAX_VIVLIOSTYLE_HTML_BYTES * 2, 'application/json']],
  ['/render/press-proof', [MAX_PRESS_PROOF_INPUT_BYTES, 'application/octet-stream']],
  ['/inspect/pdf-pages', [MAX_ISSUE_PDF_BYTES, 'application/pdf']],
  ['/slice/pdf', [MAX_ISSUE_PDF_BYTES, 'application/pdf']],
  ['/slice/pdf-batch', [MAX_ISSUE_PDF_BYTES, 'application/pdf']],
  ['/import/pdf', [100 * 1024 * 1024, 'application/pdf']],
  ['/validate/jats', [6 * 1024 * 1024, 'application/xml']],
  ['/validate/epub', [32 * 1024 * 1024, 'application/epub+zip']],
  ['/validate/press-connection', [MAX_PRESS_VALIDATION_CONNECTION_INPUT_BYTES, 'application/json']],
] as const);

interface WorkstationJobResult {
  type: string;
  body: Uint8Array | string;
  renderer?: string;
  version?: string;
  timing?: VivliostyleRenderTiming;
}

const computeProfile = 'render-pdf/1';
const computeRequestHeaders = 'X-OMI-Compute-Profile, X-OMI-Compute-Job, X-OMI-Compute-Input';
const computeErrors = {
  COMPUTE_REQUEST_INVALID: [400, 'Invalid compute request headers.'],
  COMPUTE_PROFILE_UNSUPPORTED: [422, 'Unsupported compute profile or operation.'],
  COMPUTE_INPUT_MISMATCH: [422, 'Compute input digest mismatch.'],
  COMPUTE_ENVELOPE_INVALID: [400, 'Invalid compute request envelope.'],
  COMPUTE_OUTPUT_INVALID: [503, 'Invalid compute output or renderer identity.'],
} as const;

function rejectCompute(res: ServerResponse, code: keyof typeof computeErrors) {
  const [status, message] = computeErrors[code];
  res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' })
    .end(JSON.stringify({ error: { code, message } }));
}

// Absence alone selects the legacy protocol. A partial extension, a new
// version or a duplicate field must never fall through to an unbound job.
function computeBinding(req: IncomingMessage) {
  const keys = Object.keys(req.headers).filter(key => key.startsWith('x-omi-compute-'));
  if (!keys.length) return undefined;
  const profile = req.headers['x-omi-compute-profile'];
  const job = req.headers['x-omi-compute-job'];
  const input = req.headers['x-omi-compute-input'];
  if (keys.length !== 3 || keys.some(key => req.headersDistinct[key]?.length !== 1) ||
      typeof profile !== 'string' || !profile || typeof job !== 'string' || !/^[a-f0-9]{32}$/.test(job) ||
      typeof input !== 'string' || !/^[a-f0-9]{64}$/.test(input)) return 'COMPUTE_REQUEST_INVALID';
  if (req.method !== 'POST' || req.url !== '/render/pdf' || profile !== computeProfile) return 'COMPUTE_PROFILE_UNSUPPORTED';
  return { job, input };
}

// render-pdf/1 has exactly two string members in canonical wire order.
// Decode strictly, then scan each string token separately. Never parse an
// untrusted object (which would discard duplicate members). The closing
// delimiter must follow the second string immediately; no extra member,
// whitespace, BOM, or trailing data is accepted. Keep legacy requests
// separate from this negotiated contract.
function validateComputeEnvelope(input: Buffer): boolean {
  try {
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
    let at = 0;
    function consume(token: string): void {
      if (!raw.startsWith(token, at)) throw new Error('Invalid envelope');
      at += token.length;
    }
    function readString(): string {
      const start = at;
      consume('"');
      while (at < raw.length) {
        const c = raw.charCodeAt(at++);
        if (c === 92) at++; // Skip an escape; JSON.parse checks its syntax.
        else if (c === 34) {
          const literal = raw.slice(start, at);
          const value: unknown = JSON.parse(literal);
          if (typeof value !== 'string' || value.length === 0 || JSON.stringify(value) !== literal) {
            throw new Error('Invalid string');
          }
          return value;
        }
      }
      throw new Error('Unterminated string');
    }
    consume('{"html":');
    const html = readString();
    if (Buffer.byteLength(html, 'utf8') > MAX_VIVLIOSTYLE_HTML_BYTES) return false;
    consume(',"fileName":');
    readString();
    consume('}');
    return at === raw.length;
  } catch { return false; }
}

function computeOutputDigest(result: WorkstationJobResult): string | undefined {
  const { body } = result;
  if (result.type !== 'application/pdf' || result.renderer !== VIVLIOSTYLE_PDF_RENDERER ||
      result.version !== VIVLIOSTYLE_PDF_RENDERER_VERSION || !(body instanceof Uint8Array) ||
      body.byteLength < 5 || body.byteLength > MAX_VIVLIOSTYLE_PDF_BYTES ||
      Buffer.from(body.subarray(0, 5)).toString('latin1') !== '%PDF-' ||
      !/%%EOF[\t\n\f\r ]*$/.test(Buffer.from(body.subarray(-1024)).toString('latin1'))) return undefined;
  return createHash('sha256').update(body).digest('hex');
}

async function processJob(path: string, query: URLSearchParams, input: Buffer, canAllocate: (bytes: number) => boolean): Promise<WorkstationJobResult> {
  workstationCancellationCheckpoint();
  switch (path) {
    case '/validate/press-connection': {
      const { executePressValidationConnection } = await import('../services/pressValidationConnection.js');
      workstationCancellationCheckpoint();
      return { type: 'application/json', body: await executePressValidationConnection(input) };
    }
    case '/render/pdf': {
      const job = JSON.parse(input.toString());
      if (typeof job.html !== 'string') throw new Error('Invalid source');
      const profile: { timing?: VivliostyleRenderTiming } = {};
      const pdf = await renderVivliostylePdfLocally(job.html, { canAllocate, recordTiming: value => { profile.timing = value; } });
      // The artifact owns a dedicated, completed buffer; do not copy it
      // merely to change the Uint8Array view into a Buffer for transport.
      return { type: 'application/pdf', body: Buffer.from(pdf.bytes.buffer, pdf.bytes.byteOffset, pdf.bytes.byteLength),
        renderer: pdf.renderer, version: pdf.rendererVersion, ...profile };
    }
    case '/render/press': {
      const { executePressPdf } = await import('../services/pressPdf.js');
      workstationCancellationCheckpoint();
      return { type: 'application/json', body: await executePressPdf(input) };
    }
    case '/render/press-proof': {
      const { executePressProof } = await import('../services/pressPdf.js');
      workstationCancellationCheckpoint();
      return { type: 'application/octet-stream', body: await executePressProof(input) };
    }
    case '/import/pdf': {
      const fileName = query.get('fileName') ?? 'document.pdf';
      if (fileName.length > 240) throw new Error('Invalid PDF import file name.');
      const { executeWorkstationPdfImport } = await import('../import/pdf/workstationPdfImport.js');
      workstationCancellationCheckpoint();
      return { type: 'application/json', body: await executeWorkstationPdfImport(input, fileName) };
    }
    case '/validate/jats': {
      const { executeWorkstationJatsValidation } = await import('../services/workstationPublicationValidation.js');
      workstationCancellationCheckpoint();
      return { type: 'application/json', body: await executeWorkstationJatsValidation(input) };
    }
    case '/validate/epub': {
      const { executeWorkstationEpubCheck } = await import('../services/epubCheckExecutor.js');
      workstationCancellationCheckpoint();
      return { type: 'application/json', body: await executeWorkstationEpubCheck(input) };
    }
    case '/inspect/pdf-pages': return { type: 'application/json', body: await executeIssuePdfPageText(input) };
    case '/slice/pdf': return { type: 'application/pdf', body: await executeIssuePdfSliceRange(
      input, Number(query.get('firstPage')), Number(query.get('lastPage'))) };
    case '/slice/pdf-batch': return { type: ISSUE_BATCH_MEDIA_TYPE, body: await executeIssuePdfSliceBatch(input, query, canAllocate) };
    default: throw new Error('Unknown operation');
  }
}

// Reuse the production executor in isolated workload observation without
// changing the factory's admission, cancellation or workspace handling.
export { processJob as executeWorkstationJob };

// This is an opt-in, single-user workstation application. The systemd worker
// remains a separate service with a Unix socket and never listens on TCP.
export function createWorkstationProcessor(origin: string, secret: string, discover = collectWorkstationCapabilities,
  resources: ResourcePolicy = localResourcePolicy(), execute: typeof processJob = processJob) {
  const credential = Buffer.from('Bearer ' + secret);
  let busy = false;
  let recoveryRequired = false;
  const admission = new WorkstationAdmissionQueue(() => busy || recoveryRequired);
  let lastAttempt: AttemptMeasurement | null = null;
  let activeCancellation: AbortController | null = null;

  function rejectUnverifiedCleanup(res: ServerResponse) {
    if (!res.destroyed && !res.headersSent) res.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close',
      'X-OMI-Workstation-Status': 'cleanup-unverified' }).end(JSON.stringify({
        error: { code: 'WORKSTATION_CLEANUP_UNVERIFIED', message: 'Local cleanup could not be verified. Stop the local processor and verify recovery before restarting. No server fallback.' },
      }));
  }
  function requireRecovery() {
    if (recoveryRequired) return;
    recoveryRequired = true;
    // Invalidate every outstanding grant and reject waiters. The running
    // operation still owns its slot until its finally blocks settle.
    admission.close();
  }

  // A disconnected HTTP client requests cancellation, not early admission
  // release. Keep the workstation busy until the operation and its awaited
  // cleanup have settled. Never cancel a later request via an old response.
  function beginAttempt(res: ServerResponse, kind: AttemptKind) {
    busy = true;
    const controller = new AbortController();
    activeCancellation = controller;
    const disconnect = () => {
      if (!res.writableFinished) controller.abort(workstationCancelled());
    };
    res.once('close', disconnect);
    if (res.destroyed) disconnect();
    const measure = measureAttempt(kind);
    return {
      signal: controller.signal,
      requireRecovery,
      finish() {
        res.removeListener('close', disconnect);
        lastAttempt = measure();
        activeCancellation = null;
        busy = false;
        admission.pump();
      },
    };
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.host !== host + ':' + port || req.headers.origin !== origin) {
      res.writeHead(403).end(); return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Expose-Headers', 'X-OMI-PDF-Renderer, X-OMI-PDF-Renderer-Version, X-OMI-Render-Timing, X-OMI-Workstation-Status, X-OMI-Workstation-Queue, X-OMI-Workstation-Pdf-Batch, ' +
      computeRequestHeaders + ', X-OMI-Compute-Output, Content-Length');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-OMI-Workstation-Permit, ' + computeRequestHeaders);
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.writeHead(204).end(); return;
    }
    const received = Buffer.from(req.headers.authorization ?? '');
    if (received.length !== credential.length || !timingSafeEqual(received, credential)) {
      res.writeHead(401).end(); return;
    }
    const binding = computeBinding(req);
    if (typeof binding === 'string') { rejectCompute(res, binding); return; }
    if (req.method === 'GET' && req.url === '/capability') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'X-OMI-Workstation-Queue': '1',
        'X-OMI-Workstation-Pdf-Batch': '1', 'X-OMI-Compute-Profile': computeProfile }).end('omi-workstation-pdf/1'); return;
    }
    // Reserve only admission, never a document. The single-use permit is
    // valid for one subsequent publication POST on this paired processor.
    if (req.method === 'POST' && (req.url === '/queue/reserve' || req.url === '/queue/release')) {
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) {
        res.writeHead(400, { Connection: 'close' }).end(); return;
      }
      if (req.url === '/queue/release') {
        const token = req.headers['x-omi-workstation-permit'];
        if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
          res.writeHead(400).end(); return;
        }
        admission.release(token);
        res.writeHead(204).end(); return;
      }
      if (recoveryRequired) { rejectUnverifiedCleanup(res); return; }
      let granted: string | undefined;
      const cancel = admission.enqueue(token => {
        if (res.destroyed) { admission.release(token); return; }
        granted = token;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          protocol: 'omi-workstation-admission/1', permit: token,
        }));
      }, () => {
        if (recoveryRequired) rejectUnverifiedCleanup(res);
        else if (!res.destroyed && !res.headersSent) res.writeHead(408, { Connection: 'close' }).end();
      });
      if (!cancel) { res.writeHead(429, { Connection: 'close' }).end(); return; }
      res.once('close', () => {
        cancel();
        if (granted && !res.writableFinished) admission.release(granted);
      });
      admission.pump();
      return;
    }
    // An explicit authenticated, content-free snapshot works even while a
    // job is busy or memory admission is blocked. No timer or telemetry sink.
    if (req.method === 'GET' && req.url === '/resources') {
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) {
        res.writeHead(400, { Connection: 'close' }).end(); return;
      }
      try {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ...resourceSnapshot(resources, busy, lastAttempt), queueWaiting: admission.waitingCount, queueReserved: admission.reserved,
          cancellationPending: activeCancellation?.signal.aborted ?? false, recoveryRequired }));
      } catch {
        if (!res.headersSent) res.writeHead(503).end();
        else res.destroy();
      }
      return;
    }
    if (req.method === 'GET' && req.url === '/capabilities') {
      if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) {
        res.writeHead(400).end(); return;
      }
      if (recoveryRequired) { rejectUnverifiedCleanup(res); return; }
      if (busy || admission.blocksDirect) { res.writeHead(429, { Connection: 'close' }).end(); return; }
      if (!admits(resources, 0)) { rejectResource(res); return; }
      const attempt = beginAttempt(res, 'dependency-check');
      try {
        if (await cpuPressure(resources)) { if (!res.destroyed) rejectCpuPressure(res); return; }
        if (res.destroyed || attempt.signal.aborted) return;
        if (!admits(resources, 0)) { rejectResource(res); return; }
        const report = await withWorkstationCancellation(attempt.signal, () => withWorkstationWorkspace(discover), attempt.requireRecovery);
        if (!res.destroyed) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          await sendResult(res, JSON.stringify(report));
        }
      } catch {
        if (recoveryRequired) rejectUnverifiedCleanup(res);
        else if (!res.destroyed && !res.headersSent) res.writeHead(503).end();
      } finally { attempt.finish(); }
      return;
    }
    const [path = '', search = ''] = (req.url ?? '').split('?');
    const query = new URLSearchParams(search);
    const config = routes.get(path);
    if (req.method !== 'POST' || !config) { res.writeHead(404).end(); return; }
    if (path === '/validate/press-connection' && search) { res.writeHead(400).end(); return; }
    if (req.headers['content-type']?.split(';')[0] !== config[1]) { res.writeHead(415).end(); return; }
    if (recoveryRequired) { rejectUnverifiedCleanup(res); return; }
    const rawPermit = req.headers['x-omi-workstation-permit'];
    const permit = typeof rawPermit === 'string' && /^[a-f0-9]{64}$/.test(rawPermit) ? rawPermit : undefined;
    if (rawPermit !== undefined && !admission.matches(permit)) {
      res.writeHead(409, { Connection: 'close' }).end(); return;
    }
    if (busy || (admission.blocksDirect && !admission.matches(permit))) {
      res.writeHead(429, { Connection: 'close' }).end(); return;
    }
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length < 1 || length > config[0]) { res.writeHead(413, { Connection: 'close' }).end(); return; }
    // Budget the incoming buffers plus their concatenated copy, on top of
    // the local reserve. This is admission only, not a renderer memory bound.
    if (!admits(resources, length * 2)) { rejectResource(res); return; }
    const attempt = beginAttempt(res, path === '/validate/press-connection' ? 'dependency-check' : 'document');
    if (permit) admission.consume(permit);
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > length) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      if (size !== length || res.destroyed || attempt.signal.aborted) return;
      // Memory may have fallen while receiving the request. Recheck before
      // allocating the contiguous copy and invoking any publication tool.
      if (!admits(resources, size)) { rejectResource(res); return; }
      if (await cpuPressure(resources)) { if (!res.destroyed) rejectCpuPressure(res); return; }
      if (res.destroyed || attempt.signal.aborted) return;
      if (!admits(resources, size)) { rejectResource(res); return; }
      const input = Buffer.concat(chunks, size);
      chunks.length = 0;
      if (binding && createHash('sha256').update(input).digest('hex') !== binding.input) {
        rejectCompute(res, 'COMPUTE_INPUT_MISMATCH'); return;
      }
      if (binding) {
        // Strict UTF-8 decoding, token parsing and canonical comparison
        // require temporary strings. Budget them before allocating.
        if (!admits(resources, size * 8)) { rejectResource(res); return; }
        if (!validateComputeEnvelope(input)) { rejectCompute(res, 'COMPUTE_ENVELOPE_INVALID'); return; }
      }
      if (path === '/validate/press-connection') {
        const { parsePressValidationConnectionRequest } = await import('../services/pressValidationConnection.js');
        parsePressValidationConnectionRequest(input);
      }
      const result = await withWorkstationCancellation(attempt.signal, () => withWorkstationWorkspace(() => execute(path, query, input, bytes => admits(resources, bytes))), attempt.requireRecovery);
      if (res.destroyed || attempt.signal.aborted) return;
      if (binding) {
        const output = computeOutputDigest(result);
        if (!output) { rejectCompute(res, 'COMPUTE_OUTPUT_INVALID'); return; }
        res.setHeader('X-OMI-Compute-Profile', computeProfile);
        res.setHeader('X-OMI-Compute-Job', binding.job);
        res.setHeader('X-OMI-Compute-Input', binding.input);
        res.setHeader('X-OMI-Compute-Output', output);
        res.setHeader('Content-Length', result.body.length);
      }
      if (result.renderer && result.version) {
        res.setHeader('X-OMI-PDF-Renderer', result.renderer);
        res.setHeader('X-OMI-PDF-Renderer-Version', result.version);
        if (result.timing) res.setHeader('X-OMI-Render-Timing', JSON.stringify(result.timing));
      }
      res.writeHead(200, { 'Content-Type': result.type });
      await sendResult(res, result.body);
    } catch (error) {
      if (recoveryRequired) rejectUnverifiedCleanup(res);
      else if (error instanceof PdfOutputMemoryUnavailableError) { if (!res.destroyed && !res.headersSent) rejectResource(res); }
      else if (!res.destroyed && !res.headersSent) res.writeHead(503, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        error: { code: error instanceof PressStageError || error instanceof VivliostylePdfError ? error.code : 'WORKSTATION_PDF_FAILED',
          message: path === '/validate/jats'
            ? 'Local JATS validation unavailable. Install the pinned libxml2-wasm and @jats4r/dtds packages.'
            : path === '/validate/epub'
              ? 'Local EPUBCheck unavailable. Check Java, EPUBCheck 5.3.0 and EPUBCHECK_JAR.'
              : path === '/import/pdf'
            ? 'Local PDF import failed. Check qpdf, Poppler, PDF permissions and text availability. OCR is not supported.'
            : 'Local PDF processing failed. Check the workstation tools and settings.' },
      }));
    } finally { attempt.finish(); }
  });
  server.once('close', () => admission.close());
  server.requestTimeout = 120_000; // Receiving the body only. Renderers enforce their own job deadlines.
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const supplied = process.argv[2] ?? 'https://studio.openmanuscript.org';
  const address = new URL(supplied);
  const native = supplied === 'tauri://localhost';
  if (!native && (address.origin === 'null' || address.username || address.password ||
      (address.protocol !== 'https:' && !(address.protocol === 'http:' && ['localhost', '127.0.0.1', 'tauri.localhost'].includes(address.hostname))))) {
    throw new Error('Use the trusted HTTPS Studio origin or a local Studio origin.');
  }
  const origin = native ? supplied : address.origin;
  const entry = resolve('node_modules/@vivliostyle/cli/dist/cli.js');
  if (!process.env.VIVLIOSTYLE_BIN && !process.env.VIVLIOSTYLE_CLI_JS && existsSync(entry)) process.env.VIVLIOSTYLE_CLI_JS = entry;
  const secret = randomBytes(32).toString('hex');
  const resources = localResourcePolicy();
  // Only the standalone workstation entry point changes its own priority.
  // Importing the module into server tests or shared services cannot do so.
  resources.priority = lowerOwnPriority(resources.profile ?? 'balanced');
  createWorkstationProcessor(origin, secret, collectWorkstationCapabilities, resources).listen(port, host, () => {
    console.info('Workstation PDF processor for %s\nSession pairing code: %s\nStop with Ctrl+C.', origin, secret);
  });
}
