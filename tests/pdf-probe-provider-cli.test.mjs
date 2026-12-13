import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { PROBE_BODY, PROBE_CAPABILITIES, PROBE_PATH } from '../src/services/pdfProviderProtocol.ts';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const cli = fileURLToPath(new URL('../scripts/pdf-probe-provider.mjs', import.meta.url));

test('independent HTTPS probe renders, binds and purges the fixed two-page PDF', {
  skip: process.platform !== 'linux' || process.env.OMI_RUN_VIVLIOSTYLE_SMOKE !== '1',
  timeout: 200_000,
}, async t => {
  const signal = AbortSignal.any([t.signal, AbortSignal.timeout(170_000)]);
  const directory = await mkdtemp(join(tmpdir(), 'omi-probe-'));
  let stop;
  t.after(async () => {
    try { await stop?.(); }
    finally { await rm(directory, { recursive: true, force: true }); }
  });
  const cert = join(directory, 'cert.pem'), key = join(directory, 'key.pem');
  const servername = 'provider.example.test', origin = 'https://studio.example.test';
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-keyout', key, '-out', cert, '-subj', '/CN=' + servername, '-addext', 'subjectAltName=DNS:' + servername],
  { cwd: directory, timeout: 10_000, stdio: 'ignore' });
  const ca = await readFile(cert);
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening', { signal });
  const { port } = reservation.address();
  await new Promise(resolve => { reservation.close(resolve); });
  const host = servername + ':' + port;
  const token = 'omipdf1_' + randomBytes(32).toString('hex');
  const child = spawn(process.execPath, [cli], {
    cwd: directory, stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH: process.env.PATH, HOME: directory, TMPDIR: directory, LANG: 'C.UTF-8',
      VIVLIOSTYLE_EXECUTABLE_BROWSER: process.env.VIVLIOSTYLE_EXECUTABLE_BROWSER,
      VIVLIOSTYLE_CLI_JS: process.env.VIVLIOSTYLE_CLI_JS, VIVLIOSTYLE_BIN: process.env.VIVLIOSTYLE_BIN,
      OMI_PROBE_CERT: cert, OMI_PROBE_KEY: key, OMI_PROBE_HOST: host,
      OMI_PROBE_TOKEN: token, OMI_PROBE_ORIGIN: origin, OMI_PROBE_BIND: '127.0.0.1',
    },
  });
  const exited = once(child, 'exit');
  stop = async () => {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 10_000);
    try { await exited; } finally { clearTimeout(force); }
  };
  const [ready] = await Promise.race([once(child.stdout, 'data', { signal }), exited]);
  assert.ok(Buffer.isBuffer(ready) && ready.toString().startsWith('PDF probe provider listening.'));

  const input = digest(PROBE_BODY);
  const job = randomBytes(16).toString('hex');
  const path = '/jobs/' + job;
  function send(method, route = path) {
    // Connect directly to loopback. Verify both the test CA and the DNS
    // identity in the certificate without ever resolving a public hostname.
    return new Promise((resolve, reject) => {
      const client = request({
        hostname: '127.0.0.1', port, servername, ca, agent: false, signal, method,
        path: PROBE_PATH + route,
        headers: {
          host, origin,
          ...(route === '/capabilities' ? {} : { Authorization: 'Bearer ' + token, 'X-OMI-Compute-Input': input }),
          ...(method === 'PUT' ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(PROBE_BODY) } : {}),
        },
      }, async response => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          const bytes = Buffer.concat(chunks);
          resolve({ status: response.statusCode, headers: response.headers, bytes, json: () => JSON.parse(bytes) });
        } catch (error) { reject(error); }
      });
      client.on('error', reject);
      client.end(method === 'PUT' ? PROBE_BODY : undefined);
    });
  }

  assert.deepEqual((await send('GET', '/capabilities')).json(), PROBE_CAPABILITIES);
  assert.equal((await send('PUT')).status, 202);
  let receipt;
  do {
    await delay(250, undefined, { signal });
    const report = await send('GET');
    assert.equal(report.status, 200);
    receipt = report.json();
    assert.equal(receipt.job, job);
    assert.equal(receipt.input, input);
  } while (receipt.status === 'queued' || receipt.status === 'running');
  assert.equal(receipt.status, 'completed');
  const { status, bytes, headers } = await send('GET', path + '/artifact');
  assert.equal(status, 200);
  assert.equal(headers['x-omi-compute-job'], job);
  assert.equal(headers['x-omi-compute-input'], input);
  assert.equal(headers['x-omi-compute-output'], receipt.output);
  assert.equal(headers['x-omi-pdf-renderer-version'], PROBE_CAPABILITIES.rendererVersion);
  assert.equal(digest(bytes), receipt.output);
  const pages = execFileSync('pdftotext', ['-enc', 'UTF-8', '-', '-'], {
    input: bytes, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024, cwd: directory,
  }).split('\f').filter(page => page.trim());
  assert.equal(pages.length, 2);
  assert.match(pages[0], /OMI PDF 1[\s\S]*Árvíztűrő tükörfúrógép/);
  assert.match(pages[1], /OMI PDF 2[\s\S]*End of sample/);
  assert.equal((await send('DELETE')).status, 204);
  assert.equal((await send('GET', path + '/artifact')).status, 410);
  assert.equal((await send('PUT')).status, 410);
});
