/** Shared HTTP lifecycle for the two private PDF providers. Each launcher
 * chooses one protocol, one route and its own authorization scheme. */
import { PERSONAL_INSPECTION_ORIGINS, PERSONAL_PATH } from '../src/services/personalPdfProtocol.ts';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { lstat, open, readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:https';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { configuredPdfWorkerSocket } from '../server/dist/security/pdfWorkerTransport.js';
import { renderVivliostylePdf, validateVivliostyleHtmlInput } from '../server/dist/services/vivliostylePdfRenderer.js';
import {
  PDF_ENVIRONMENT_HEADER, PDF_ENVIRONMENT_MAX_BYTES, parsePdfEnvironment,
} from '../src/services/pdfEnvironmentProtocol.ts';

export const digest = value => createHash('sha256').update(value).digest('hex');
const exposed = ['X-OMI-Compute-Profile', 'X-OMI-Compute-Job', 'X-OMI-Compute-Input',
  'X-OMI-Compute-Output', 'X-OMI-PDF-Renderer', 'X-OMI-PDF-Renderer-Version', 'Content-Length'];
const environmentHeader = PDF_ENVIRONMENT_HEADER.toLowerCase();

// Read the operator's declaration once. Never open a symlink or wait for a
// FIFO, and bound the read even if the file grows between stat and read.
export async function readPdfEnvironmentFile(path) {
  if (path === undefined) return;
  const invalid = () => new Error('Invalid PDF environment file.');
  if (!isAbsolute(path) || await realpath(path) !== path) throw invalid();
  const before = await lstat(path);
  if (!before.isFile() || before.size < 1 || before.size > PDF_ENVIRONMENT_MAX_BYTES) throw invalid();
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const sameFile = stat => stat.isFile() && stat.dev === before.dev && stat.ino === before.ino &&
      stat.size === before.size && stat.ctimeMs === before.ctimeMs;
    if (!sameFile(await file.stat())) throw invalid();
    const bytes = Buffer.alloc(before.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw invalid();
      offset += bytesRead;
    }
    if (!sameFile(await file.stat())) throw invalid();
    return bytes;
  } finally { await file.close(); }
}

function snapshotEnvironment(source, capabilities) {
  if (source === undefined) return;
  if (!(source instanceof Uint8Array) || source.byteLength > PDF_ENVIRONMENT_MAX_BYTES) {
    throw new Error('Invalid PDF environment bytes.');
  }
  const bytes = Buffer.from(source);
  const { renderer, rendererVersion } = parsePdfEnvironment(bytes);
  if (renderer !== capabilities.renderer || rendererVersion !== capabilities.rendererVersion) {
    throw new Error('Environment renderer mismatch.');
  }
  return { bytes, sha256: digest(bytes) };
}

function jsonBytes(res, status, bytes) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': bytes.length });
  res.end(bytes);
}

function json(res, status, value) {
  jsonBytes(res, status, Buffer.from(JSON.stringify(value)));
}

function reject(res, status, code) {
  res.setHeader('Connection', 'close');
  json(res, status, { error: { code } });
}

function preflight(req, res, methods, discovery, environment) {
  const allowed = discovery ? [] : ['authorization', 'x-omi-compute-input', 'content-type'];
  const method = req.headers['access-control-request-method'];
  if (environment && (method === 'HEAD' || method === 'PUT')) allowed.push(environmentHeader);
  const requested = req.headers['access-control-request-headers']?.toLowerCase().split(',') ?? [];
  if (!methods.includes(method) ||
      requested.some(field => !allowed.includes(field.trim()))) return reject(res, 403, 'PREFLIGHT_DENIED');
  res.setHeader('Access-Control-Allow-Methods', methods.join(', '));
  if (allowed.length) res.setHeader('Access-Control-Allow-Headers', allowed.join(', '));
  res.writeHead(204).end();
}

function checkOrigins(origin, host, nativeExport) {
  const caller = new URL(origin);
  const localDev = caller.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(caller.hostname);
  const provider = new URL('https://' + host);
  const labels = provider.hostname.split('.');
  const validCaller = nativeExport ? PERSONAL_INSPECTION_ORIGINS.includes(origin) :
    caller.origin === origin && !origin.includes('*') && (caller.protocol === 'https:' || localDev);
  if (!validCaller ||
      provider.host !== host || provider.port === '0' || provider.hostname.length > 253 ||
      provider.hostname === 'studio.openmanuscript.org' || provider.hostname === caller.hostname.replace(/\.$/, '') ||
      labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1)) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith('xn--')) ||
      /\.(localhost|local|localdomain|internal|lan|home|arpa)$/.test(provider.hostname)) {
    throw new Error('Invalid PDF provider origin or host.');
  }
}

// Reserve space for only one authenticated upload. The approved hash covers
// the exact UTF-8 bytes including the fixed file name, not a parsed equivalent.
async function readSource(req, length, input, fileName) {
  const bytes = Buffer.alloc(length);
  let count = 0;
  for await (const chunk of req) {
    if (count + chunk.length > length) return;
    count += chunk.copy(bytes, count);
  }
  if (!req.complete || count !== length || digest(bytes) !== input) return;
  const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const html = JSON.parse(body)?.html;
  if (typeof html !== 'string' || !html.isWellFormed() ||
      body !== JSON.stringify({ html, fileName }) || validateVivliostyleHtmlInput(html)) return;
  return html;
}

export function createPdfProviderHandler({
  origin, host, inspectionOrigin, nativeExport = false, path, fileName, capabilities, authorize, admit, render, notBefore = 0, workerSocket, environmentBytes,
}) {
  if (nativeExport && path !== PERSONAL_PATH) throw new Error('Personal export required.');
  checkOrigins(origin, host, nativeExport);
  const environment = snapshotEnvironment(environmentBytes, capabilities);
  const jobsPath = path + '/jobs/';
  const exposedHeaders = [...exposed, ...(nativeExport ? ['X-OMI-Native-Export'] : []), ...(admit ? ['X-OMI-Compute-Admission'] : []),
    ...(environment ? [PDF_ENVIRONMENT_HEADER] : [])].join(', ');
  const renderBudgetMs = (capabilities.maxRenderSeconds ?? 180) * 1000;
  const jobs = new Map();
  let active = false;
  let uploading = false;
  let closed = false;
  let blockedUntil = 0;

  // Deletion and natural expiry never extend authorization. A tombstone also
  // covers DELETE arriving before PUT or while a source is still being read.
  function remember(job, entry, expires) {
    clearTimeout(jobs.get(job)?.expiry);
    entry.expiry = setTimeout(() => {
      jobs.delete(job);
      entry.controller?.abort();
    }, expires - Date.now()).unref();
    jobs.set(job, entry);
  }

  async function execute(entry, html) {
    const { receipt, controller, deadline } = entry;
    function checkDeadline() {
      // A late worker result may beat the timeout callback on a busy event loop.
      if (Date.now() >= deadline) controller.abort();
      controller.signal.throwIfAborted();
    }
    const timeout = setTimeout(() => {
      receipt.status = 'failed';
      controller.abort();
    }, deadline - Date.now()).unref();
    try {
      checkDeadline();
      receipt.status = 'running';
      receipt.progress = 10;
      const result = await render(html, controller.signal);
      checkDeadline();
      if (!(result instanceof Uint8Array) || result.length < 10 || result.length > capabilities.maxOutputBytes) {
        throw new Error('Invalid artifact size.');
      }
      const pdf = Buffer.from(result);
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-' ||
          !/%%EOF[\t\n\f\r ]*$/.test(pdf.subarray(-1024).toString('latin1'))) throw new Error('Invalid PDF.');
      const output = digest(pdf);
      checkDeadline();
      receipt.output = output;
      entry.pdf = pdf;
      receipt.status = 'completed';
      receipt.progress = 100;
    } catch {
      receipt.status = 'failed';
    } finally {
      clearTimeout(timeout);
      // The socket protocol cannot interrupt an already running sandbox.
      // Keep the slot occupied until it drains and discard any late result.
      active = false;
    }
  }

  async function serve(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const headers = req.headers;
    const manifest = environment !== undefined && req.url === path + '/environment';
    const discovery = manifest || req.url === path + '/capabilities';
    // The additional caller can only read the two fixed public resources.
    const inspection = inspectionOrigin !== undefined && headers.origin === inspectionOrigin &&
      discovery && (req.method === 'GET' || req.method === 'OPTIONS');
    if (headers.host !== host || (!inspection && headers.origin !== origin) ||
        req.headersDistinct.host?.length !== 1 || req.headersDistinct.origin?.length !== 1) {
      return reject(res, 403, 'ORIGIN_DENIED');
    }
    res.setHeader('Access-Control-Allow-Origin', inspection ? inspectionOrigin : origin);
    res.setHeader('Access-Control-Expose-Headers', exposedHeaders);
    if (closed) return reject(res, 503, 'UNAVAILABLE');
    const match = req.url.startsWith(jobsPath) ? /^([0-9a-f]{32})(\/artifact)?$/.exec(req.url.slice(jobsPath.length)) : null;
    if (!discovery && !match) return reject(res, 404, 'UNKNOWN_ROUTE');
    const readOnly = discovery || !!match[2];
    const methods = readOnly ? ['GET'] : ['GET', 'HEAD', 'PUT', 'DELETE'];
    const admission = !readOnly && (req.method === 'HEAD' || req.method === 'PUT');
    const pin = headers[environmentHeader];
    if (headers.cookie !== undefined || headers['proxy-authorization'] !== undefined ||
        Object.keys(headers).some(name => name.startsWith('x-omi-') && name !== 'x-omi-compute-input' && name !== environmentHeader) ||
        (pin !== undefined && (!environment || !admission || req.headersDistinct[environmentHeader]?.length !== 1)) ||
        headers['content-encoding'] !== undefined || headers['transfer-encoding'] !== undefined ||
        (req.method !== 'PUT' && Number(headers['content-length'] ?? 0) !== 0) ||
        ((discovery || req.method === 'OPTIONS') &&
          (headers.authorization !== undefined || headers['x-omi-compute-input'] !== undefined))) {
      return reject(res, 400, 'INVALID_REQUEST');
    }
    if (req.method === 'OPTIONS') return preflight(req, res, methods, discovery, environment);
    if (!methods.includes(req.method)) return reject(res, 405, 'METHOD_DENIED');
    if (discovery) {
      if (nativeExport) res.setHeader('X-OMI-Native-Export', origin);
      if (environment) res.setHeader(PDF_ENVIRONMENT_HEADER, environment.sha256);
      if (manifest) return jsonBytes(res, 200, environment.bytes);
      return json(res, 200, capabilities);
    }
    const job = match[1];
    const input = headers['x-omi-compute-input'];
    const auth = headers.authorization;
    if (req.headersDistinct.authorization?.length !== 1 || !/^[a-f0-9]{64}$/.test(input)) return reject(res, 401, 'DENIED');
    const issued = authorize(auth, job, input);
    if (!Number.isSafeInteger(issued)) return reject(res, 401, 'DENIED');
    const owner = digest(auth);
    const expires = (issued + capabilities.retentionSeconds) * 1000;
    const admissionDeadline = (issued + 30) * 1000;
    if (issued < notBefore || issued * 1000 > Date.now() || Date.now() >= expires) return reject(res, 401, 'DENIED');
    if (admission && environment && pin !== environment.sha256) return reject(res, 412, 'ENVIRONMENT_MISMATCH');
    // Avoid a manuscript transfer when the dedicated socket has disappeared
    // since startup. Its presence does not guarantee future worker capacity.
    if (workerSocket && admission) {
      const socket = await lstat(workerSocket).catch(() => null);
      if (!socket?.isSocket() || closed || res.destroyed) return reject(res, 503, 'UNAVAILABLE');
    }
    const existing = jobs.get(job);
    if (existing && existing.owner !== owner) return reject(res, 401, 'DENIED');
    if (req.method === 'DELETE') {
      existing?.controller?.abort();
      if (existing || jobs.size < 64) remember(job, { owner }, expires);
      else blockedUntil = Math.max(blockedUntil, admissionDeadline);
      return res.writeHead(204).end();
    }
    if (admission) {
      if (Date.now() >= admissionDeadline) return reject(res, 401, 'DENIED');
      if (existing && !existing.receipt) return reject(res, 410, 'JOB_REMOVED');
      if (existing && req.method === 'HEAD') return reject(res, 409, 'JOB_EXISTS');
      if (uploading || (!existing && (active || jobs.size >= 64 || Date.now() < blockedUntil ||
          [...jobs.values()].filter(item => item.receipt).length >= 2))) return reject(res, 429, 'BUSY');
      // A pre-upload check cannot reserve resources or replace reauthorization on PUT.
      if (req.method === 'HEAD') {
        if (admit) res.setHeader('X-OMI-Compute-Admission', admit(job, input, issued));
        if (environment) res.setHeader(PDF_ENVIRONMENT_HEADER, environment.sha256);
        return res.writeHead(204).end();
      }
      const length = Number(headers['content-length']);
      if (req.headersDistinct['content-type']?.length !== 1 || headers['content-type'] !== 'application/json' ||
          !Number.isSafeInteger(length) || length < 1 || length > capabilities.maxInputBytes ||
          headers['content-length'] !== String(length)) return reject(res, 400, 'INVALID_REQUEST');
      uploading = true;
      let html;
      try { html = await readSource(req, length, input, fileName); }
      finally { uploading = false; }
      if (!html) return reject(res, 422, 'INPUT_REJECTED');
      if (closed || res.destroyed) return reject(res, 503, 'UNAVAILABLE');
      if (Date.now() >= admissionDeadline) return reject(res, 401, 'DENIED');
      if (existing !== jobs.get(job)) return reject(res, 410, 'JOB_REMOVED');
      if (!existing) {
        if (jobs.size >= 64 || Date.now() < blockedUntil) return reject(res, 429, 'BUSY');
        const receipt = { protocol: capabilities.protocol, job, input, status: 'queued', progress: 0, output: null };
        const entry = { owner, receipt, controller: new AbortController(), deadline: Date.now() + renderBudgetMs };
        remember(job, entry, expires);
        active = true;
        setImmediate(() => { void execute(entry, html); });
        return json(res, 202, receipt);
      }
    }
    if (!existing) return reject(res, 404, 'UNKNOWN_JOB');
    if (!existing.receipt) return reject(res, 410, 'JOB_REMOVED');
    if (!match[2]) return json(res, 200, existing.receipt);
    if (!existing.pdf) return reject(res, 409, 'ARTIFACT_UNAVAILABLE');
    res.writeHead(200, {
      'Content-Type': 'application/pdf', 'Content-Length': existing.pdf.length,
      'X-OMI-Compute-Profile': capabilities.profile, 'X-OMI-Compute-Job': job,
      'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': existing.receipt.output,
      'X-OMI-PDF-Renderer': capabilities.renderer, 'X-OMI-PDF-Renderer-Version': capabilities.rendererVersion,
    });
    res.end(existing.pdf);
  }

  function handle(req, res) {
    void serve(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) reject(res, 400, 'INVALID_REQUEST');
      else res.destroy();
    });
  }
  handle.close = () => {
    closed = true;
    for (const entry of jobs.values()) {
      clearTimeout(entry.expiry);
      entry.controller?.abort();
    }
    jobs.clear();
  };
  return handle;
}

export async function startPdfProvider(config, { owner, bind = '127.0.0.1', certPath, keyPath, environmentFile }) {
  process.env.PDF_WORKER_REQUIRED = 'true';
  const socket = configuredPdfWorkerSocket();
  if (!socket || !(await lstat(socket)).isSocket() || !certPath || !keyPath || !isIP(bind)) {
    throw new Error('Invalid worker or TLS settings.');
  }
  // An empty ledger after a restart must reject previously issued permits.
  // Wait for a new timestamp before accepting connections.
  const notBefore = Math.floor(Date.now() / 1000) + 1;
  const { host, capabilities } = config;
  const handle = createPdfProviderHandler({
    ...config, notBefore, workerSocket: socket, environmentBytes: await readPdfEnvironmentFile(environmentFile),
    async render(html) {
      const pdf = await renderVivliostylePdf(html, owner);
      if (pdf.renderer !== capabilities.renderer || pdf.rendererVersion !== capabilities.rendererVersion) {
        throw new Error('Renderer mismatch.');
      }
      return pdf.bytes;
    },
  });
  const server = createServer({
    cert: await readFile(certPath), key: await readFile(keyPath), minVersion: 'TLSv1.2',
    maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 30_000, keepAliveTimeout: 5000,
  }, handle);
  server.maxConnections = 32;
  server.setTimeout(30_000);
  await delay(Math.max(1, notBefore * 1000 - Date.now() + 5));
  const stop = () => { handle.close(); server.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.listen(Number(new URL('https://' + host).port || '443'), bind);
  await once(server, 'listening');
}
