import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createInstitutionalPdfHandler } from '../scripts/institutional-pdf-provider.mjs';
import { createPersonalPdfHandler } from '../scripts/personal-pdf-provider.mjs';
import { readPdfEnvironmentFile } from '../scripts/private-pdf-provider.mjs';
import { INSTITUTIONAL_PATH, INSTITUTIONAL_PROTOCOL, institutionalCapabilities } from '../src/services/institutionalPdfProtocol.ts';
import { PERSONAL_PATH, PERSONAL_LIMITS, personalCapabilities, personalProofMessage } from '../src/services/personalPdfProtocol.ts';
import { PDF_ENVIRONMENT_MAX_BYTES } from '../src/services/pdfEnvironmentProtocol.ts';
import { digest, host, html, now, origin, pdf, providerFixture } from './pdf-provider-fixture.mjs';

const header = 'x-omi-compute-environment';
const manifest = {
  protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
  fonts: [{ family: 'Árvíztűrő', versions: [65536] }],
  iccProfiles: [{ condition: 'fogra51', version: '4.3.0', sha256: 'a'.repeat(64) }],
};
// The optional final LF and the exact UTF-8 bytes must survive discovery.
const bytes = Buffer.from(JSON.stringify(manifest) + '\n');
const pin = digest(bytes);
const pinned = { headers: { [header]: pin } };
const region = 'HU';
const terms = { ...PERSONAL_LIMITS, region };
const body = JSON.stringify({ html, fileName: 'manuscript.pdf' });
const input = digest(body);
const keys = generateKeyPairSync('ed25519');
const key = randomBytes(32);

const providers = [
  {
    name: 'institutional', handler: createInstitutionalPdfHandler, path: INSTITUTIONAL_PATH,
    config: { region, verifyKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') },
    capabilities: institutionalCapabilities(region),
    token(job, issued) {
      const nonce = randomBytes(32);
      const message = JSON.stringify([INSTITUTIONAL_PROTOCOL, 'https://' + host, region, job, input, digest(nonce), issued]);
      const proof = sign(null, Buffer.from(message), keys.privateKey).toString('base64url');
      return 'omipdf2_' + issued + '.' + proof + '.' + nonce.toString('hex');
    },
  },
  {
    name: 'personal', handler: createPersonalPdfHandler, path: PERSONAL_PATH,
    config: { secret: 'omipdf3_' + key.toString('hex'), terms },
    capabilities: personalCapabilities(terms),
    token(job, issued) {
      const message = personalProofMessage('job', origin, 'https://' + host, this.capabilities, job, input, issued);
      return 'omipdf3_' + issued + '.' + createHmac('sha256', key).update(message).digest('hex');
    },
  },
];

test('the startup file reader rejects aliases, non-regular files and oversized declarations', { timeout: 5000 }, async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'omi-pdf-env-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'manifest.json');
  assert.equal(await readPdfEnvironmentFile(undefined), undefined);
  for (const invalid of ['', 'relative.json', dir, file]) await assert.rejects(readPdfEnvironmentFile(invalid));
  await writeFile(file, bytes);
  assert.deepEqual(await readPdfEnvironmentFile(file), bytes);
  if (process.platform !== 'win32') {
    await symlink(file, join(dir, 'alias'));
    await symlink(dir, join(dir, 'parent'));
    for (const path of ['alias', 'parent/manifest.json']) await assert.rejects(readPdfEnvironmentFile(join(dir, path)));
    const fifo = join(dir, 'pipe');
    execFileSync('mkfifo', [fifo]);
    await assert.rejects(readPdfEnvironmentFile(fifo));
  }
  for (const length of [0, PDF_ENVIRONMENT_MAX_BYTES + 1]) {
    await writeFile(file, Buffer.alloc(length));
    await assert.rejects(readPdfEnvironmentFile(file));
  }
  await writeFile(file, Buffer.alloc(PDF_ENVIRONMENT_MAX_BYTES));
  assert.equal((await readPdfEnvironmentFile(file)).length, PDF_ENVIRONMENT_MAX_BYTES);
});

for (const provider of providers) {
  const config = { ...provider.config, host, origin, render: () => pdf };
  const fixture = providerFixture(provider.handler, config, provider.path, body);
  function grant() {
    const job = randomBytes(16).toString('hex');
    return { path: '/jobs/' + job, headers: {
      authorization: 'Bearer ' + provider.token(job, now()), 'x-omi-compute-input': input,
    } };
  }

  test(provider.name + ' snapshots a validated renderer declaration and serves only its original bytes', async t => {
    for (const environmentBytes of [null, '{}', Buffer.alloc(0), Buffer.alloc(PDF_ENVIRONMENT_MAX_BYTES + 1),
      Buffer.from([255]), Buffer.from('{}'), Buffer.from(JSON.stringify({ ...manifest, rendererVersion: '11.0.5' })),
      Buffer.from(JSON.stringify({ ...manifest, path: '/private/font.ttf' }))]) {
      assert.throws(() => provider.handler({ ...config, environmentBytes }));
    }
    const environmentBytes = new Uint8Array(bytes);
    const send = await fixture(t, { environmentBytes });
    environmentBytes.fill(0);
    for (const route of ['/capabilities', '/environment']) {
      const response = await send('GET', null, { route });
      assert.equal(response.status, 200);
      assert.equal(response.headers[header], pin);
      assert.ok(response.headers['access-control-expose-headers'].toLowerCase().split(', ').includes(header));
      assert.equal(response.headers['access-control-allow-origin'], origin);
      assert.equal(response.headers['content-type'], 'application/json');
      assert.equal(response.headers['cache-control'], 'no-store');
      if (route === '/environment') assert.deepEqual(response.bytes, bytes);
      else assert.deepEqual(response.json(), provider.capabilities);
      for (const headers of [grant().headers, { cookie: 'secret' }, pinned.headers]) {
        assert.equal((await send('GET', null, { route, headers })).status, 400);
      }
    }
    assert.equal((await send('GET', null, { route: '/environment?font=Georgia' })).status, 404);
    assert.equal((await send('GET', null, { route: '/environment', headers: { origin: 'null' } })).status, 403);
  });

  test(provider.name + ' restricts preflight and rejects missing, stale and duplicate pins before admission or upload', async t => {
    let calls = 0;
    const send = await fixture(t, { environmentBytes: bytes, render: () => { calls++; return pdf; } });
    const auth = grant();
    for (const method of ['GET', 'DELETE', 'HEAD', 'PUT']) {
      const headers = { 'access-control-request-method': method,
        'access-control-request-headers': 'Authorization, X-OMI-Compute-Input, X-OMI-Compute-Environment' };
      const preflight = await send('OPTIONS', null, { route: auth.path, headers });
      if (method === 'GET' || method === 'DELETE') {
        assert.equal(preflight.status, 403);
        continue;
      }
      assert.equal(preflight.status, 204);
      assert.ok(preflight.headers['access-control-allow-headers'].split(', ').includes(header));
      // OPTIONS only describes what may be sent. Admission checks the pin.
      headers['access-control-request-headers'] = 'Authorization, X-OMI-Compute-Input';
      assert.equal((await send('OPTIONS', null, { route: auth.path, headers })).status, 204);
      for (const value of [undefined, digest(JSON.stringify(manifest)), pin.toUpperCase(), [pin, pin]]) {
        const response = await send(method, auth, { headers: value === undefined ? {} : { [header]: value } });
        assert.equal(response.status, Array.isArray(value) ? 400 : 412);
        assert.equal(response.headers[header], undefined);
        assert.equal(response.headers['x-omi-compute-admission'], undefined);
      }
      if (method === 'HEAD') {
        const response = await send('HEAD', auth, pinned);
        assert.equal(response.status, 204);
        assert.equal(response.headers[header], pin);
      }
    }
    assert.equal(calls, 0);
    assert.equal((await send('PUT', auth, pinned)).status, 202);
    for (const method of ['GET', 'DELETE']) assert.equal((await send(method, auth, pinned)).status, 400);
    assert.equal((await send('GET', auth)).json().status, 'completed');
    const route = auth.path + '/artifact';
    assert.equal((await send('GET', auth, { ...pinned, route })).status, 400);
    assert.deepEqual((await send('GET', auth, { route })).bytes, pdf);
    assert.equal((await send('DELETE', auth)).status, 204);
    assert.equal(calls, 1);
  });

  test(provider.name + ' without a snapshot preserves the original lifecycle and refuses unexpected pins', async t => {
    const send = await fixture(t);
    const auth = grant();
    assert.equal((await send('GET')).headers[header], undefined);
    assert.equal((await send('GET', null, { route: '/environment' })).status, 404);
    for (const method of ['HEAD', 'PUT']) {
      const headers = { 'access-control-request-method': method, 'access-control-request-headers': header };
      assert.equal((await send('OPTIONS', null, { route: auth.path, headers })).status, 403);
      assert.equal((await send(method, auth, pinned)).status, 400);
    }
    const admission = await send('HEAD', auth);
    assert.equal(admission.status, 204);
    assert.equal(admission.headers[header], undefined);
    assert.equal((await send('PUT', auth)).status, 202);
    assert.equal((await send('DELETE', auth)).status, 204);
  });
}
