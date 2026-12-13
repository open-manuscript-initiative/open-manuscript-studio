/** Independent institutional renderer. The Studio API signs a job commitment.
 * Only this process receives the source, client nonce and isolated worker result.
 */
import { createHash, createPublicKey, verify } from 'node:crypto';
import { once } from 'node:events';
import { lstat, readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { configuredPdfWorkerSocket } from '../server/dist/security/pdfWorkerTransport.js';
import { renderVivliostylePdf, validateVivliostyleHtmlInput } from '../server/dist/services/vivliostylePdfRenderer.js';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_PATH, INSTITUTIONAL_PROTOCOL,
  institutionalCapabilities, validInstitutionalRegion,
} from '../src/services/institutionalPdfProtocol.ts';

const digest = value => createHash('sha256').update(value).digest('hex');
const jobRoute = new RegExp('^' + INSTITUTIONAL_PATH + '/jobs/([0-9a-f]{32})(/artifact)?$');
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

function preflight(req, res, methods, discovery) {
  const allowed = discovery ? [] : ['authorization', 'x-omi-compute-input', 'content-type'];
  const requested = req.headers['access-control-request-headers']?.toLowerCase().split(',') ?? [];
  if (!methods.includes(req.headers['access-control-request-method']) ||
      requested.some(field => !allowed.includes(field.trim()))) return reject(res, 403, 'PREFLIGHT_DENIED');
  res.setHeader('Access-Control-Allow-Methods', methods.join(', '));
  if (allowed.length) res.setHeader('Access-Control-Allow-Headers', allowed.join(', '));
  res.writeHead(204).end();
}

function checkConfig(origin, host, region, verifyKey) {
  const caller = new URL(origin);
  const localDev = caller.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(caller.hostname);
  const provider = new URL('https://' + host);
  const labels = provider.hostname.split('.');
  if (caller.origin !== origin || origin.includes('*') || (caller.protocol !== 'https:' && !localDev) ||
      provider.host !== host || provider.port === '0' || provider.hostname.length > 253 ||
      provider.hostname === 'studio.openmanuscript.org' || provider.hostname === caller.hostname.replace(/\.$/, '') ||
      labels.length < 2 || !/^[a-z]{2,63}$/.test(labels.at(-1)) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith('xn--')) ||
      /\.(localhost|local|localdomain|internal|lan|home|arpa)$/.test(provider.hostname) ||
      !validInstitutionalRegion(region) || typeof verifyKey !== 'string' || verifyKey.length !== 60) {
    throw new Error('Invalid institutional PDF configuration.');
  }
  const key = createPublicKey({ format: 'der', type: 'spki', key: Buffer.from(verifyKey, 'base64') });
  if (key.asymmetricKeyType !== 'ed25519' || key.export({ type: 'spki', format: 'der' }).toString('base64') !== verifyKey) {
    throw new Error('Invalid verification key.');
  }
  return key;
}

function readPermit(req, job, audience, region, key) {
  const input = req.headers['x-omi-compute-input'];
  const auth = req.headers.authorization;
  const match = /^Bearer omipdf2_([1-9]\d{9})\.([A-Za-z0-9_-]{86})\.([a-f0-9]{64})$/.exec(auth);
  if (!match || req.headersDistinct.authorization?.length !== 1 || !/^[a-f0-9]{64}$/.test(input)) return;
  const issued = Number(match[1]);
  const signature = Buffer.from(match[2], 'base64url');
  const proof = digest(Buffer.from(match[3], 'hex'));
  const message = JSON.stringify([INSTITUTIONAL_PROTOCOL, audience, region, job, input, proof, issued]);
  if (signature.toString('base64url') !== match[2] || !verify(null, Buffer.from(message), key, signature)) return;
  return { input, issued, owner: digest(auth) };
}

// Reserve space for only one authenticated upload. The approved hash covers
// the exact UTF-8 bytes including the fixed file name, not a parsed equivalent.
async function readSource(req, length, input) {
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
      body !== JSON.stringify({ html, fileName: INSTITUTIONAL_FILE }) || validateVivliostyleHtmlInput(html)) return;
  return html;
}

export function createInstitutionalPdfHandler({ origin, host, region, verifyKey, render, notBefore = 0, workerSocket }) {
  const key = checkConfig(origin, host, region, verifyKey);
  const capabilities = institutionalCapabilities(region);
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
    const { receipt, controller } = entry;
    const timeout = setTimeout(() => {
      receipt.status = 'failed';
      controller.abort();
    }, 180_000).unref();
    try {
      controller.signal.throwIfAborted();
      receipt.status = 'running';
      receipt.progress = 10;
      const result = await render(html, controller.signal);
      controller.signal.throwIfAborted();
      if (!(result instanceof Uint8Array) || result.length < 10 || result.length > capabilities.maxOutputBytes) {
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
    if (headers.host !== host || headers.origin !== origin || req.headersDistinct.host?.length !== 1) {
      return reject(res, 403, 'ORIGIN_DENIED');
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Expose-Headers', exposed.join(', '));
    if (closed) return reject(res, 503, 'UNAVAILABLE');
    const discovery = req.url === INSTITUTIONAL_PATH + '/capabilities';
    const match = jobRoute.exec(req.url);
    if (!discovery && !match) return reject(res, 404, 'UNKNOWN_ROUTE');
    const methods = discovery || match[2] ? ['GET'] : ['GET', 'HEAD', 'PUT', 'DELETE'];
    if (headers.cookie !== undefined || headers['proxy-authorization'] !== undefined ||
        Object.keys(headers).some(name => name.startsWith('x-omi-') && name !== 'x-omi-compute-input') ||
        headers['content-encoding'] !== undefined || headers['transfer-encoding'] !== undefined ||
        (req.method !== 'PUT' && Number(headers['content-length'] ?? 0) !== 0) ||
        ((discovery || req.method === 'OPTIONS') &&
          (headers.authorization !== undefined || headers['x-omi-compute-input'] !== undefined))) {
      return reject(res, 400, 'INVALID_REQUEST');
    }
    if (req.method === 'OPTIONS') return preflight(req, res, methods, discovery);
    if (!methods.includes(req.method)) return reject(res, 405, 'METHOD_DENIED');
    if (discovery) return json(res, 200, capabilities);
    const job = match[1];
    const permit = readPermit(req, job, 'https://' + host, region, key);
    if (!permit) return reject(res, 401, 'DENIED');
    const { owner, input, issued } = permit;
    const expires = (issued + capabilities.retentionSeconds) * 1000;
    const admissionDeadline = (issued + 30) * 1000;
    if (issued < notBefore || issued * 1000 > Date.now() || Date.now() >= expires) return reject(res, 401, 'DENIED');
    // Avoid a manuscript transfer when the dedicated socket has disappeared
    // since startup. Its presence does not guarantee future worker capacity.
    if (workerSocket && (req.method === 'HEAD' || req.method === 'PUT')) {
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
    if (req.method === 'PUT' || req.method === 'HEAD') {
      if (Date.now() >= admissionDeadline) return reject(res, 401, 'DENIED');
      if (existing && !existing.receipt) return reject(res, 410, 'JOB_REMOVED');
      if (existing && req.method === 'HEAD') return reject(res, 409, 'JOB_EXISTS');
      if (uploading || (!existing && (active || jobs.size >= 64 || Date.now() < blockedUntil ||
          [...jobs.values()].filter(item => item.receipt).length >= 2))) return reject(res, 429, 'BUSY');
      // A pre-upload check cannot reserve resources or replace reauthorization on PUT.
      if (req.method === 'HEAD') return res.writeHead(204).end();
      const length = Number(headers['content-length']);
      if (req.headersDistinct['content-type']?.length !== 1 || headers['content-type'] !== 'application/json' ||
          !Number.isSafeInteger(length) || length < 1 || length > capabilities.maxInputBytes ||
          headers['content-length'] !== String(length)) return reject(res, 400, 'INVALID_REQUEST');
      uploading = true;
      let html;
      try { html = await readSource(req, length, input); }
      finally { uploading = false; }
      if (!html) return reject(res, 422, 'INPUT_REJECTED');
      if (closed || res.destroyed) return reject(res, 503, 'UNAVAILABLE');
      if (Date.now() >= admissionDeadline) return reject(res, 401, 'DENIED');
      if (existing !== jobs.get(job)) return reject(res, 410, 'JOB_REMOVED');
      if (!existing) {
        if (jobs.size >= 64 || Date.now() < blockedUntil) return reject(res, 429, 'BUSY');
        const receipt = { protocol: INSTITUTIONAL_PROTOCOL, job, input, status: 'queued', progress: 0, output: null };
        const entry = { owner, receipt, controller: new AbortController() };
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

async function main() {
  const { OMI_INSTITUTIONAL_PDF_ORIGIN: origin, OMI_INSTITUTIONAL_PDF_HOST: host,
    OMI_INSTITUTIONAL_PDF_REGION: region, OMI_INSTITUTIONAL_PDF_VERIFY_KEY: verifyKey,
    OMI_INSTITUTIONAL_PDF_BIND: bind = '127.0.0.1', OMI_INSTITUTIONAL_PDF_CERT: certPath,
    OMI_INSTITUTIONAL_PDF_KEY: keyPath } = process.env;
  process.env.PDF_WORKER_REQUIRED = 'true';
  const socket = configuredPdfWorkerSocket();
  if (!socket || !(await lstat(socket)).isSocket() || !certPath || !keyPath || !isIP(bind)) {
    throw new Error('Invalid worker or TLS settings.');
  }
  // An empty ledger after a restart must reject previously issued permits.
  // Wait for a new timestamp before accepting connections.
  const notBefore = Math.floor(Date.now() / 1000) + 1;
  const handle = createInstitutionalPdfHandler({ origin, host, region, verifyKey, notBefore, workerSocket: socket, render: async html => {
    const pdf = await renderVivliostylePdf(html, 'institutional-pdf');
    const caps = institutionalCapabilities(region);
    if (pdf.renderer !== caps.renderer || pdf.rendererVersion !== caps.rendererVersion) throw new Error('Renderer mismatch.');
    return pdf.bytes;
  } });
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
  console.log('Institutional PDF provider listening.');
}

if (import.meta.main) {
  main().catch(() => {
    console.error('Institutional PDF provider unavailable. Check HTTPS, configuration and isolated worker.');
    process.exitCode = 1;
  });
}
