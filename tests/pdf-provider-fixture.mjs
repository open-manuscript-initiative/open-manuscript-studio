import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { request as requestTLS } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const digest = value => createHash('sha256').update(value).digest('hex');
export const origin = 'https://studio.example.test';
export const host = 'pdf.example.test:8443';
export const html = '<!doctype html><html lang="hu"><head><meta charset="utf-8"><style>h2{break-before:page}</style></head>' +
  '<body><h1>Intézményi kiadvány</h1><p>Árvíztűrő tükörfúrógép</p><h2>Második fejezet</h2></body></html>';
export const pdf = Buffer.from('%PDF-1.7\n\x80\xff\n%%EOF\n', 'latin1');
export const now = () => Math.floor(Date.now() / 1000);

// Use real loopback requests throughout. The CLI test also authenticates the
// certificate and DNS name, without requiring public DNS or a Studio session.
function client(port, path, body, authority = host, tls) {
  return (method, grant, { route = grant?.path || '/capabilities', source = method === 'PUT' ? body : undefined,
    headers = {}, finishAfter, base = path } = {}) => new Promise((resolve, reject) => {
    const req = (tls ? requestTLS : request)({
      ...tls, hostname: '127.0.0.1', port, agent: false, method, path: base + route,
      headers: { host: authority, origin, ...grant?.headers,
        ...(source === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(source) }),
        ...headers },
    }, async res => {
      try {
        const parts = [];
        for await (const chunk of res) parts.push(chunk);
        const bytes = Buffer.concat(parts);
        assert.ok(!bytes.includes('omipdf') && !JSON.stringify(res.headers).includes('omipdf'));
        resolve({ status: res.statusCode, headers: res.headers, bytes, json: () => JSON.parse(bytes) });
      } catch (error) { reject(error); }
    });
    req.on('error', reject);
    if (finishAfter) {
      req.write(source.slice(0, 5));
      finishAfter.then(() => { req.end(source.slice(5)); }, reject);
    } else req.end(source);
  });
}

export function providerFixture(createHandler, config, path, body) {
  return async (t, options = {}, onRequest) => {
    const handler = createHandler({ ...config, ...options });
    const server = createServer(handler).listen(0, '127.0.0.1');
    if (onRequest) server.on('request', onRequest);
    await once(server, 'listening');
    t.after(() => { handler.close(); server.closeAllConnections(); server.close(); });
    return client(server.address().port, path, body);
  };
}

export const smokeOptions = {
  skip: process.platform !== 'linux' || process.env.OMI_RUN_VIVLIOSTYLE_SMOKE !== '1',
  timeout: 200_000,
};

export async function assertProviderCli(t, {
  provider, path, body, capabilities, environment, createGrant, checkAdmission, environmentBytes,
}) {
  const input = digest(body);
  const { createPdfWorkerServer, executePdfWorkerJob } = await import('../server/dist/workers/pdfWorkerServer.js');
  const signal = AbortSignal.any([t.signal, AbortSignal.timeout(170_000)]);
  const directory = await mkdtemp(join(tmpdir(), 'omi-provider-'));
  const socket = join(directory, 'worker.sock');
  let stop, calls = 0;
  const worker = createPdfWorkerServer((kind, bytes) => {
    calls++;
    assert.equal(kind, 'render');
    assert.equal(bytes.toString('utf8'), html);
    return executePdfWorkerJob(kind, bytes);
  });
  t.after(async () => {
    try { await stop?.(); }
    finally {
      if (worker.listening) await new Promise(resolve => { worker.close(resolve); });
      await rm(directory, { recursive: true, force: true });
    }
  });
  worker.listen(socket);
  await once(worker, 'listening', { signal });
  const cert = join(directory, 'cert.pem'), key = join(directory, 'key.pem');
  const servername = 'pdf.example.test';
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', cert, '-subj', '/CN=' + servername, '-addext', 'subjectAltName=DNS:' + servername],
  { cwd: directory, timeout: 10_000, stdio: 'ignore' });
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening', { signal });
  const { port } = reservation.address();
  await new Promise(resolve => { reservation.close(resolve); });
  const authority = servername + ':' + port;
  const grant = await createGrant(authority);
  const old = grant();
  const cli = fileURLToPath(new URL('../scripts/' + provider.toLowerCase() + '-pdf-provider.mjs', import.meta.url));
  const prefix = 'OMI_' + provider.toUpperCase() + '_PDF_';
  const manifest = join(directory, 'environment.json');
  if (environmentBytes) await writeFile(manifest, environmentBytes);
  const child = spawn(process.execPath, [cli], {
    cwd: directory, stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH, HOME: directory, TMPDIR: directory, LANG: 'C.UTF-8', PDF_WORKER_SOCKET: socket,
      [prefix + 'ORIGIN']: origin, [prefix + 'REGION']: capabilities.region, [prefix + 'HOST']: authority,
      [prefix + 'CERT']: cert, [prefix + 'KEY']: key, ...environment,
      ...(environmentBytes && { [prefix + 'ENVIRONMENT_FILE']: manifest }),
    },
  });
  const exited = once(child, 'exit');
  stop = async () => {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
    try { await exited; } finally { clearTimeout(force); }
  };
  const [ready] = await Promise.race([once(child.stdout, 'data', { signal }), exited]);
  assert.ok(Buffer.isBuffer(ready) && ready.toString().startsWith(provider + ' PDF provider listening.'));
  const send = client(port, path, body, authority, { servername, ca: await readFile(cert), signal });
  const header = 'x-omi-compute-environment';
  const pin = environmentBytes && digest(environmentBytes);
  const admissionOptions = pin ? { headers: { [header]: pin } } : {};
  if (pin) {
    // The running process must retain its startup snapshot.
    await rm(manifest);
    const snapshot = await send('GET', null, { route: '/environment' });
    assert.deepEqual(snapshot.bytes, environmentBytes);
    assert.equal(snapshot.headers[header], pin);
  }
  const advertised = await send('GET');
  assert.deepEqual(advertised.json(), capabilities);
  assert.equal(advertised.headers[header], pin);
  assert.equal((await send('HEAD', old, admissionOptions)).status, 401);
  const auth = grant();
  const admission = await send('HEAD', auth, admissionOptions);
  assert.equal(admission.status, 204);
  assert.equal(admission.headers[header], pin);
  checkAdmission?.(admission, auth);
  assert.equal((await send('PUT', auth, admissionOptions)).status, 202);
  let receipt;
  do {
    await delay(250, undefined, { signal });
    const report = await send('GET', auth);
    assert.equal(report.status, 200);
    receipt = report.json();
    assert.equal(receipt.job, auth.job);
    assert.equal(receipt.input, input);
  } while (receipt.status === 'queued' || receipt.status === 'running');
  assert.equal(calls, 1);
  assert.equal(receipt.status, 'completed');
  const { status, bytes, headers } = await send('GET', auth, { route: auth.path + '/artifact' });
  assert.equal(status, 200);
  assert.equal(headers['x-omi-compute-input'], input);
  assert.equal(headers['x-omi-compute-output'], receipt.output);
  assert.equal(digest(bytes), receipt.output);
  const pages = execFileSync('pdftotext', ['-enc', 'UTF-8', '-', '-'], {
    input: bytes, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024, cwd: directory,
  }).split('\f').filter(page => page.trim());
  assert.equal(pages.length, 2);
  assert.match(pages[0], /Intézményi kiadvány[\s\S]*Árvíztűrő tükörfúrógép/);
  assert.match(pages[1], /Második fejezet/);
  assert.equal((await send('DELETE', auth)).status, 204);
  assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 410);

  // Losing the worker must never invoke a renderer inside the HTTPS service.
  await new Promise(resolve => { worker.close(resolve); });
  const next = grant();
  assert.equal((await send('HEAD', next, admissionOptions)).status, 503);
  assert.equal((await send('PUT', next, admissionOptions)).status, 503);
  assert.equal((await send('GET', next)).status, 404);
}
