import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { request as requestTLS } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createInstitutionalPdfHandler } from '../scripts/institutional-pdf-provider.mjs';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_PATH, INSTITUTIONAL_PROTOCOL, institutionalCapabilities,
} from '../src/services/institutionalPdfProtocol.ts';

const digest = value => createHash('sha256').update(value).digest('hex');
const keys = generateKeyPairSync('ed25519');
const verifyKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const origin = 'https://studio.example.test', region = 'HU', host = 'pdf.example.test:8443';
const html = '<!doctype html><html lang="hu"><head><meta charset="utf-8"><style>h2{break-before:page}</style></head>' +
  '<body><h1>Intézményi kiadvány</h1><p>Árvíztűrő tükörfúrógép</p><h2>Második fejezet</h2></body></html>';
const body = JSON.stringify({ html, fileName: INSTITUTIONAL_FILE });
const input = digest(body);
const pdf = Buffer.from('%PDF-1.7\n\x80\xff\n%%EOF\n', 'latin1');
const config = { origin, host, region, verifyKey, render: () => pdf };
const now = () => Math.floor(Date.now() / 1000);

function grant({ job = randomBytes(16).toString('hex'), hash = input, dest = host, country = region,
  issued = now(), key = keys.privateKey, nonce = randomBytes(32), policy } = {}) {
  const proof = digest(nonce);
  const commitment = JSON.stringify([INSTITUTIONAL_PROTOCOL, 'https://' + dest, country, job, hash, proof, issued]);
  const permit = policy ? policy.issue(job, hash, proof) : issued + '.' + sign(null, Buffer.from(commitment), key).toString('base64url');
  assert.ok(permit);
  const authorization = 'Bearer omipdf2_' + permit + '.' + nonce.toString('hex');
  return { job, path: '/jobs/' + job, headers: { authorization, 'x-omi-compute-input': hash } };
}

// Use real loopback requests throughout. The CLI test also authenticates the
// certificate and DNS name, without requiring public DNS or a Studio session.
function client(port, authority = host, tls) {
  return (method, grant, { route = grant?.path || '/capabilities', source = method === 'PUT' ? body : undefined,
    headers = {}, finishAfter } = {}) => new Promise((resolve, reject) => {
    const req = (tls ? requestTLS : request)({
      ...tls, hostname: '127.0.0.1', port, agent: false, method, path: INSTITUTIONAL_PATH + route,
      headers: { host: authority, origin, ...grant?.headers,
        ...(source === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(source) }),
        ...headers },
    }, async res => {
      try {
        const parts = [];
        for await (const chunk of res) parts.push(chunk);
        const bytes = Buffer.concat(parts);
        assert.ok(!bytes.includes('omipdf2_') && !JSON.stringify(res.headers).includes('omipdf2_'));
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

async function fixture(t, options = {}, onRequest) {
  const handler = createInstitutionalPdfHandler({ ...config, ...options });
  const server = createServer(handler).listen(0, '127.0.0.1');
  if (onRequest) server.on('request', onRequest);
  await once(server, 'listening');
  t.after(() => { handler.close(); server.closeAllConnections(); server.close(); });
  return client(server.address().port);
}

test('discovery and CORS accept only the designated web origin, routes and request fields', async t => {
  for (const override of [{ host: '127.0.0.1' }, { host: 'studio.example.test:8080' }, { origin: 'https://*.example.test' },
    { origin: 'http://studio.example.test' }, { origin: 'tauri://localhost' }, { region: 'US' }, { verifyKey: verifyKey + ' ' },
    { verifyKey: generateKeyPairSync('x25519').publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }]) {
    assert.throws(() => createInstitutionalPdfHandler({ ...config, ...override }));
  }
  const send = await fixture(t);
  const discovery = await send('GET');
  assert.deepEqual(discovery.json(), institutionalCapabilities(region));
  assert.equal(discovery.headers['access-control-allow-origin'], origin);
  assert.equal(discovery.headers['access-control-allow-credentials'], undefined);
  for (const headers of [{ origin: 'null' }, { origin: 'https://other.example.test' }, { host: 'other.example.test' }]) {
    const response = await send('GET', null, { headers });
    assert.equal(response.status, 403);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
  }
  const auth = grant();
  for (const headers of [{ cookie: 'private' }, { 'x-omi-native-client': '1' }, auth.headers]) {
    assert.equal((await send('GET', null, { headers })).status, 400);
  }
  for (const method of ['GET', 'HEAD', 'PUT', 'DELETE']) {
    const headers = { 'access-control-request-method': method,
      'access-control-request-headers': 'authorization,x-omi-compute-input,content-type' };
    const response = await send('OPTIONS', null, { route: auth.path, headers });
    assert.equal(response.status, 204);
    assert.ok(response.headers['access-control-allow-methods'].includes(method));
    headers['access-control-request-headers'] = 'x-omi-native-client';
    assert.equal((await send('OPTIONS', null, { route: auth.path, headers })).status, 403);
  }
  assert.equal((await send('GET', auth, { route: auth.path + '?extra' })).status, 404);
});

test('each request verifies the signature, exact destination, region, input, nonce, job and bearer owner', async t => {
  const send = await fixture(t);
  const first = grant();
  const { job } = first;
  const auth = first.headers.authorization;
  const bad = [
    grant({ job, dest: 'different.example.test' }), grant({ job, country: 'DE' }),
    grant({ job, key: generateKeyPairSync('ed25519').privateKey }), grant({ job, issued: now() + 60 }),
    grant({ job, issued: now() - 300 }), { ...grant(), path: first.path },
    ...[{ 'x-omi-compute-input': '0'.repeat(64) }, { authorization: [auth, auth] },
      { authorization: auth.slice(0, -64) + 'b'.repeat(64) }, { authorization: 'Bearer omipdf1_' + 'a'.repeat(64) }]
      .map(headers => ({ ...first, headers: { ...first.headers, ...headers } })),
  ];
  for (const invalid of bad) assert.equal((await send('HEAD', invalid)).status, 401);
  assert.equal((await send('PUT', first)).status, 202);
  // A second legitimately signed request with the same job ID cannot take over.
  for (const invalid of [grant({ job }), ...bad]) {
    for (const method of ['PUT', 'GET', 'DELETE']) assert.equal((await send(method, invalid)).status, 401);
    assert.equal((await send('GET', invalid, { route: first.path + '/artifact' })).status, 401);
  }
  assert.equal((await send('GET', first)).json().status, 'completed');
});

test('signed input must still be byte-exact, bounded, offline and use the fixed file name', async t => {
  let calls = 0;
  const send = await fixture(t, { render: () => { calls++; return pdf; } });
  const auth = grant();
  for (const headers of [{ 'content-type': 'text/html' }, { cookie: 'session' }, { 'content-encoding': 'gzip' },
    { 'content-length': institutionalCapabilities(region).maxInputBytes + 1 }]) {
    assert.equal((await send('PUT', auth, { headers })).status, 400);
  }
  assert.equal((await send('PUT', auth, { source: body + ' ' })).status, 422);
  const wrongFileName = JSON.stringify({ html, fileName: 'other.pdf' });
  // An ordinary JSON parser keeps the last value and hides the duplicate.
  const duplicateHtml = '{"html":"other",' + body.slice(1);
  assert.equal(JSON.stringify(JSON.parse(duplicateHtml)), body);
  for (const source of [body + ' ', wrongFileName, duplicateHtml,
    ...['', '<script>private</script>', '<img src="https://private.example.test">', '\ud800']
      .map(html => JSON.stringify({ html, fileName: INSTITUTIONAL_FILE }))]) {
    const response = await send('PUT', grant({ hash: digest(source) }), { source });
    assert.equal(response.status, 422);
    assert.ok(!response.bytes.includes('private'));
  }
  assert.equal(calls, 0);
});

test('HEAD authorizes without admission, duplicate PUT renders once, DELETE leaves a tombstone', async t => {
  let calls = 0;
  const send = await fixture(t, { render: source => { calls++; assert.equal(source, html); return pdf; } });
  const auth = grant();
  assert.equal((await send('HEAD', auth)).status, 204);
  assert.equal((await send('GET', auth)).status, 404);
  assert.equal(calls, 0);
  assert.equal((await send('PUT', auth)).status, 202);
  assert.equal((await send('HEAD', auth)).status, 409);
  assert.deepEqual((await send('PUT', auth)).json(), {
    protocol: INSTITUTIONAL_PROTOCOL, job: auth.job, input, status: 'completed', progress: 100, output: digest(pdf),
  });
  const artifact = await send('GET', auth, { route: auth.path + '/artifact' });
  assert.deepEqual(artifact.bytes, pdf);
  assert.match(artifact.headers['cache-control'], /no-store/);
  for (const [name, value] of Object.entries({
    'content-type': 'application/pdf', 'content-length': String(pdf.length),
    'x-omi-compute-profile': 'render-pdf/1', 'x-omi-compute-job': auth.job, 'x-omi-compute-input': input,
    'x-omi-compute-output': digest(pdf), 'x-omi-pdf-renderer': 'vivliostyle-cli', 'x-omi-pdf-renderer-version': '11.0.4',
  })) {
    assert.equal(artifact.headers[name], value);
    if (name.startsWith('x-')) assert.ok(artifact.headers['access-control-expose-headers'].toLowerCase().includes(name));
  }
  assert.equal((await send('DELETE', auth)).status, 204);
  for (const method of ['GET', 'PUT', 'HEAD']) assert.equal((await send(method, auth)).status, 410);
  assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 410);
  assert.equal(calls, 1);
});

test('DELETE wins before admission and during rendering, retaining the slot until the worker drains', { timeout: 10_000 }, async t => {
  const started = Promise.withResolvers(), gate = Promise.withResolvers();
  const send = await fixture(t, { render: (_, signal) => { started.resolve(signal); return gate.promise; } });
  const early = grant(), auth = grant(), next = grant();
  assert.equal((await send('DELETE', early)).status, 204);
  assert.equal((await send('PUT', early)).status, 410);
  assert.equal((await send('PUT', auth)).status, 202);
  const signal = await started.promise;
  assert.equal((await send('GET', auth)).json().status, 'running');
  assert.equal((await send('DELETE', auth)).status, 204);
  assert.equal(signal.aborted, true);
  assert.equal((await send('DELETE', auth)).status, 204);
  for (const method of ['HEAD', 'PUT']) assert.equal((await send(method, next)).status, 429);
  gate.resolve(pdf);
  assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 410);
  assert.equal((await send('PUT', next)).status, 202);
});

test('cancellation and expired permits both win over an unfinished upload', { timeout: 10_000 }, async t => {
  t.mock.timers.enable({ apis: ['Date'], now: now() * 1000 });
  for (const cancelled of [true, false]) {
    const started = Promise.withResolvers(), finish = Promise.withResolvers();
    let calls = 0;
    const send = await fixture(t, { render: () => { calls++; return pdf; } }, req => {
      if (req.method === 'PUT') started.resolve();
    });
    const auth = grant();
    const response = send('PUT', auth, { finishAfter: finish.promise });
    await started.promise;
    if (cancelled) assert.equal((await send('DELETE', auth)).status, 204);
    else t.mock.timers.tick(30_000);
    finish.resolve();
    assert.equal((await response).status, cancelled ? 410 : 401);
    assert.equal((await send('GET', auth)).status, cancelled ? 410 : 404);
    assert.equal(calls, 0);
  }
});

test('admission, rendering, retention and restart cutoffs are independent and cannot be extended by polling', async t => {
  const issued = now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: issued * 1000 });
  const gate = Promise.withResolvers();
  const send = await fixture(t, { render: () => gate.promise, notBefore: issued });
  assert.equal((await send('HEAD', grant({ issued: issued - 1 }))).status, 401);
  const auth = grant(), other = grant();
  assert.equal((await send('HEAD', other)).status, 204);
  assert.equal((await send('PUT', auth)).status, 202);
  assert.equal((await send('GET', auth)).json().status, 'running');
  t.mock.timers.tick(30_000);
  for (const method of ['PUT', 'HEAD']) assert.equal((await send(method, other)).status, 401);
  t.mock.timers.tick(150_000);
  gate.resolve(pdf);
  assert.equal((await send('GET', auth)).json().status, 'failed');
  assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 409);
  t.mock.timers.tick(120_000);
  assert.equal((await send('GET', auth)).status, 401);
  assert.equal((await send('GET', grant({ job: auth.job }))).status, 404);
});

test('bad output is withheld, worker failures stay private and admission is bounded', async t => {
  const outputs = [Buffer.from('%PDF-1.7\ntruncated'), new Error('private worker diagnostics'),
    Buffer.alloc(institutionalCapabilities(region).maxOutputBytes + 1)];
  const send = await fixture(t, { render: () => {
    const result = outputs.shift();
    if (result instanceof Error) throw result;
    return result;
  } });
  const jobs = [grant(), grant(), grant()];
  for (const auth of jobs) {
    if (auth === jobs[2]) {
      assert.equal((await send('PUT', auth)).status, 429);
      assert.equal((await send('DELETE', jobs[0])).status, 204);
    }
    assert.equal((await send('PUT', auth)).status, 202);
    const receipt = await send('GET', auth);
    assert.equal(receipt.json().status, 'failed');
    assert.equal(receipt.json().output, null);
    assert.ok(!receipt.bytes.includes('private'));
    assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 409);
  }
});

test('real Studio grant, independent HTTPS process and dedicated Unix socket render and delete a two-page publication', {
  skip: process.platform !== 'linux' || process.env.OMI_RUN_VIVLIOSTYLE_SMOKE !== '1',
  timeout: 200_000,
}, async t => {
  const { readInstitutionalPdfPolicy } = await import('../server/dist/config/institutionalPdf.js');
  const { createPdfWorkerServer, executePdfWorkerJob } = await import('../server/dist/workers/pdfWorkerServer.js');
  const signal = AbortSignal.any([t.signal, AbortSignal.timeout(170_000)]);
  const directory = await mkdtemp(join(tmpdir(), 'omi-inst-'));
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
  const policy = readInstitutionalPdfPolicy({
    DEPLOYMENT_MODE: 'institutional', FRONTEND_ORIGIN: origin,
    STUDIO_INSTITUTIONAL_PDF_MEMBERSHIPS: '1c2a4728-9d0f-40c8-8ee2-7cf77483cc47',
    STUDIO_INSTITUTIONAL_PDF_INSTITUTION_ID: '947888b7-948c-4c8f-9b99-376302d3009a',
    STUDIO_INSTITUTIONAL_PDF_REGION: region, STUDIO_INSTITUTIONAL_PDF_ORIGIN: 'https://' + authority,
    STUDIO_INSTITUTIONAL_PDF_APPROVED_INPUTS: input,
    STUDIO_INSTITUTIONAL_PDF_SIGNING_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  });
  assert.ok(policy);
  const old = grant({ policy });
  const cli = fileURLToPath(new URL('../scripts/institutional-pdf-provider.mjs', import.meta.url));
  const child = spawn(process.execPath, [cli], {
    cwd: directory, stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH, HOME: directory, TMPDIR: directory, LANG: 'C.UTF-8', PDF_WORKER_SOCKET: socket,
      OMI_INSTITUTIONAL_PDF_ORIGIN: origin, OMI_INSTITUTIONAL_PDF_REGION: region, OMI_INSTITUTIONAL_PDF_HOST: authority,
      OMI_INSTITUTIONAL_PDF_VERIFY_KEY: verifyKey, OMI_INSTITUTIONAL_PDF_CERT: cert, OMI_INSTITUTIONAL_PDF_KEY: key,
    },
  });
  const exited = once(child, 'exit');
  stop = async () => {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
    try { await exited; } finally { clearTimeout(force); }
  };
  const [ready] = await Promise.race([once(child.stdout, 'data', { signal }), exited]);
  assert.ok(Buffer.isBuffer(ready) && ready.toString().startsWith('Institutional PDF provider listening.'));
  const send = client(port, authority, { servername, ca: await readFile(cert), signal });
  assert.deepEqual((await send('GET')).json(), institutionalCapabilities(region));
  assert.equal((await send('HEAD', old)).status, 401);
  const auth = grant({ policy });
  assert.equal((await send('HEAD', auth)).status, 204);
  assert.equal((await send('PUT', auth)).status, 202);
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
  const next = grant({ policy });
  assert.equal((await send('HEAD', next)).status, 503);
  assert.equal((await send('PUT', next)).status, 503);
  assert.equal((await send('GET', next)).status, 404);
});
