/**
 * Independent HTTPS reference endpoint for one operator-issued probe token.
 * The only render input is the compiled-in specimen. No Studio API, database,
 * document storage, external URL or client-supplied renderer options.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { once } from 'node:events';
import { isIP } from 'node:net';
import {
  PROBE_BODY, PROBE_CAPABILITIES, PROBE_DOCUMENT, PROBE_MAX_BYTES, PROBE_PATH, PROBE_PROTOCOL, PROBE_TOKEN,
} from '../src/services/pdfProviderProtocol.ts';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const specimen = Buffer.from(PROBE_BODY);
const input = digest(specimen);
const lifetime = 1000 * PROBE_CAPABILITIES.retentionSeconds;
const jobRoute = new RegExp('^' + PROBE_PATH + '/jobs/([0-9a-f]{32})(/artifact)?$');
const exposed = ['X-OMI-Compute-Profile', 'X-OMI-Compute-Job', 'X-OMI-Compute-Input',
  'X-OMI-Compute-Output', 'X-OMI-PDF-Renderer', 'X-OMI-PDF-Renderer-Version', 'Content-Length'];

function json(res, status, value) {
  const bytes = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': bytes.length });
  res.end(bytes);
}

function reject(res, status, code) {
  res.setHeader('Connection', 'close');
  json(res, status, { error: { code } });
}

async function matchesSpecimen(req) {
  let offset = 0;
  let valid = true;
  for await (const chunk of req) {
    if (!specimen.subarray(offset, offset + chunk.length).equals(chunk)) valid = false;
    offset += chunk.length;
  }
  return valid && offset === specimen.length && req.complete;
}

function preflight(req, res, methods, discovery) {
  const allowed = discovery ? [] : ['authorization', 'x-omi-compute-input', 'content-type'];
  const requested = req.headers['access-control-request-headers']?.toLowerCase().split(',') ?? [];
  if (!methods.includes(req.headers['access-control-request-method']) ||
      requested.some(field => !allowed.includes(field.trim()))) return reject(res, 403, 'PREFLIGHT_DENIED');
  res.setHeader('Access-Control-Allow-Methods', methods.join(', '));
  if (allowed.length) res.setHeader('Access-Control-Allow-Headers', allowed.join(', '));
  res.writeHead(204).end();
}

function checkConfig(origin, host, token) {
  const caller = new URL(origin);
  const provider = new URL('https://' + host);
  const native = origin === 'tauri://localhost' || origin === 'http://tauri.localhost';
  const localDev = caller.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(caller.hostname);
  if ((!native && (origin !== caller.origin || !(caller.protocol === 'https:' || localDev))) ||
      provider.host !== host || host.includes('*') || origin.includes('*') ||
      provider.hostname.replace(/\.$/, '') === caller.hostname.replace(/\.$/, '') ||
      typeof token !== 'string' || !PROBE_TOKEN.test(token)) throw new Error('Invalid PDF probe configuration.');
}

/** One handler owns one principal's isolated, volatile idempotency ledger. */
export function createProbeHandler({ origin, host, token, render }) {
  checkConfig(origin, host, token);
  const authorization = Buffer.from('Bearer ' + token);
  const jobs = new Map();
  let active = false;
  let closed = false;
  let blockedUntil = 0;

  // Keep a small tombstone even for a DELETE that races ahead of an upload.
  // Never evict another job to make room. If the ledger fills, temporarily
  // block new admissions rather than lose the no-replay guarantee.
  function remember(job, entry) {
    clearTimeout(jobs.get(job)?.expiry);
    entry.expiry = setTimeout(() => {
      jobs.delete(job);
      entry.controller?.abort();
    }, lifetime).unref();
    jobs.set(job, entry);
  }

  function purge(job) {
    if (jobs.has(job) || jobs.size < 64) {
      jobs.get(job)?.controller?.abort();
      remember(job, {});
    } else blockedUntil = performance.now() + lifetime;
  }

  async function execute(entry) {
    const { controller, receipt } = entry;
    const timeout = setTimeout(() => {
      receipt.status = 'failed';
      controller.abort();
    }, 180_000).unref();
    try {
      controller.signal.throwIfAborted();
      receipt.status = 'running';
      receipt.progress = 10;
      const result = await render(controller.signal);
      controller.signal.throwIfAborted();
      if (!(result instanceof Uint8Array) || result.length < 10 || result.length > PROBE_MAX_BYTES) {
        throw new Error('Invalid artifact size.');
      }
      const pdf = Buffer.from(result);
      if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-' ||
          !/%%EOF[\t\n\f\r ]*$/.test(pdf.subarray(-1024).toString('latin1'))) throw new Error('Invalid PDF.');
      receipt.output = digest(pdf);
      entry.pdf = pdf;
      receipt.status = 'completed';
      receipt.progress = 100;
    } catch {
      receipt.status = 'failed';
    } finally {
      clearTimeout(timeout);
      // A detached render must drain through cleanup before admission resumes.
      active = false;
    }
  }

  async function serve(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const headers = req.headers;
    if (headers.host !== host || headers.origin !== origin || req.headersDistinct.host?.length !== 1) {
      return reject(res, 403, 'ORIGIN_DENIED');
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers', exposed.join(', '));
    if (closed) return reject(res, 503, 'UNAVAILABLE');
    const discovery = req.url === PROBE_PATH + '/capabilities';
    const match = jobRoute.exec(req.url);
    if (!discovery && !match) return reject(res, 404, 'UNKNOWN_ROUTE');
    const methods = discovery || match[2] ? ['GET'] : ['GET', 'PUT', 'DELETE'];
    if (headers.cookie !== undefined || headers['proxy-authorization'] !== undefined ||
        Object.keys(headers).some(key => key.startsWith('x-omi-') && key !== 'x-omi-compute-input') ||
        headers['content-encoding'] !== undefined || headers['transfer-encoding'] !== undefined ||
        (req.method !== 'PUT' && Number(headers['content-length'] ?? 0) !== 0)) {
      return reject(res, 400, 'INVALID_REQUEST');
    }
    if ((discovery || req.method === 'OPTIONS') &&
        (headers.authorization !== undefined || headers['x-omi-compute-input'] !== undefined)) {
      return reject(res, 400, 'INVALID_REQUEST');
    }
    if (req.method === 'OPTIONS') return preflight(req, res, methods, discovery);
    if (!methods.includes(req.method)) return reject(res, 405, 'METHOD_DENIED');
    if (discovery) return json(res, 200, PROBE_CAPABILITIES);
    const supplied = Buffer.from(headers.authorization ?? '');
    if (req.headersDistinct.authorization?.length !== 1 || supplied.length !== authorization.length ||
        !timingSafeEqual(supplied, authorization)) return reject(res, 401, 'DENIED');
    if (headers['x-omi-compute-input'] !== input) return reject(res, 422, 'INPUT_MISMATCH');
    const job = match[1];
    if (req.method === 'DELETE') {
      purge(job);
      return res.writeHead(204).end();
    }
    if (req.method === 'PUT') {
      if (req.headersDistinct['content-type']?.length !== 1 || headers['content-type'] !== 'application/json' ||
          headers['content-length'] !== String(specimen.length)) {
        return reject(res, 400, 'INVALID_REQUEST');
      }
      if (!await matchesSpecimen(req)) return reject(res, 422, 'INPUT_MISMATCH');
      if (closed || res.destroyed) return reject(res, 503, 'UNAVAILABLE');
    }
    // Look up after the asynchronous read so competing PUTs and a racing
    // DELETE observe a single admission decision for this exact id.
    const entry = jobs.get(job);
    if (!entry) {
      if (req.method !== 'PUT') return reject(res, 404, 'UNKNOWN_JOB');
      if (active || jobs.size >= 64 || performance.now() < blockedUntil ||
          [...jobs.values()].filter(item => item.receipt).length >= 8) return reject(res, 429, 'BUSY');
      const receipt = { protocol: PROBE_PROTOCOL, job, input, status: 'queued', progress: 0, output: null };
      const next = { receipt, controller: new AbortController() };
      remember(job, next);
      active = true;
      setImmediate(() => { void execute(next); });
      return json(res, 202, receipt);
    }
    if (!entry.receipt) return reject(res, 410, 'JOB_REMOVED');
    if (!match[2]) return json(res, 200, entry.receipt);
    if (!entry.pdf) return reject(res, 409, 'ARTIFACT_UNAVAILABLE');
    res.writeHead(200, {
      'Content-Type': 'application/pdf', 'Content-Length': entry.pdf.length,
      'X-OMI-Compute-Profile': PROBE_CAPABILITIES.profile, 'X-OMI-Compute-Job': job,
      'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': entry.receipt.output,
      'X-OMI-PDF-Renderer': PROBE_CAPABILITIES.renderer, 'X-OMI-PDF-Renderer-Version': PROBE_CAPABILITIES.rendererVersion,
    });
    res.end(entry.pdf);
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

async function main() {
  const { OMI_PROBE_ORIGIN: origin, OMI_PROBE_HOST: host, OMI_PROBE_TOKEN: token,
    OMI_PROBE_BIND: bind = '127.0.0.1', OMI_PROBE_CERT: certPath, OMI_PROBE_KEY: keyPath } = process.env;
  delete process.env.OMI_PROBE_TOKEN;
  checkConfig(origin, host, token);
  if (!certPath || !keyPath || !isIP(bind)) throw new Error('Invalid TLS settings.');
  const port = Number(new URL('https://' + host).port || '443');
  if (!port) throw new Error('Invalid port.');
  const { renderVivliostylePdfLocally, resolveRendererVersion } = await import('../server/dist/services/vivliostylePdfRenderer.js');
  const { withWorkstationCancellation } = await import('../server/dist/security/workstationCancellation.js');
  const { withWorkstationWorkspace } = await import('../server/dist/security/workstationWorkspace.js');
  process.env.VIVLIOSTYLE_TIMEOUT_SECONDS = '120';
  if (await resolveRendererVersion() !== PROBE_CAPABILITIES.rendererVersion) throw new Error('Renderer unavailable.');
  const handle = createProbeHandler({ origin, host, token, render: signal =>
    withWorkstationCancellation(signal, () => withWorkstationWorkspace(async () => {
      const pdf = await renderVivliostylePdfLocally(PROBE_DOCUMENT.html, { canAllocate: size => size <= PROBE_MAX_BYTES });
      if (pdf.renderer !== PROBE_CAPABILITIES.renderer || pdf.rendererVersion !== PROBE_CAPABILITIES.rendererVersion) {
        throw new Error('Renderer mismatch.');
      }
      return pdf.bytes;
    }), () => handle.close()),
  });
  const server = createServer({
    cert: await readFile(certPath), key: await readFile(keyPath), minVersion: 'TLSv1.2',
    maxHeaderSize: 8192, headersTimeout: 10_000, requestTimeout: 15_000, keepAliveTimeout: 5000,
  }, handle);
  server.maxConnections = 32;
  server.setTimeout(20_000);
  const stop = () => { handle.close(); server.close(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.listen(port, bind);
  await once(server, 'listening');
  console.log('PDF probe provider listening.');
}

if (import.meta.main) {
  main().catch(() => {
    console.error('PDF probe provider unavailable. Check HTTPS, configuration and the pinned renderer.');
    process.exitCode = 1;
  });
}
