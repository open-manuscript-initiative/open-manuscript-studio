import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import test from 'node:test';
import { createProbeHandler } from '../scripts/pdf-probe-provider.mjs';
import {
  PROBE_BODY, PROBE_CAPABILITIES, PROBE_MAX_BYTES, PROBE_PATH, PROBE_PROTOCOL,
} from '../src/services/pdfProviderProtocol.ts';

const origin = 'https://studio.example.test', host = 'probe.example.test:8443';
const token = 'omipdf1_' + 'a'.repeat(64);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const input = sha256(PROBE_BODY);
const auth = { authorization: 'Bearer ' + token, 'x-omi-compute-input': input };
const job = 'ab'.repeat(16), path = '/jobs/' + job, other = '/jobs/' + 'c'.repeat(32);
const pdf = Buffer.from('%PDF-1.7\n\x80\xff\n%%EOF\n', 'latin1');

// Drive the HTTPS service's request listener on an ephemeral test-only loopback socket.
async function fixture(t, render, allowedOrigin = origin) {
  const handler = createProbeHandler({ origin: allowedOrigin, host, token, render });
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    handler.close();
    server.closeAllConnections();
    server.close();
  });
  return (method, route = path, extra = {}, body = method === 'PUT' ? PROBE_BODY : undefined) => {
    const headers = { host, origin,
      ...(method !== 'OPTIONS' && route.startsWith('/jobs/') ? auth : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }),
      ...extra };
    return new Promise((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: server.address().port, method, path: PROBE_PATH + route, headers },
        async res => {
          try {
            const parts = [];
            for await (const chunk of res) parts.push(chunk);
            const bytes = Buffer.concat(parts);
            assert.ok(!bytes.includes(token) && !JSON.stringify(res.headers).includes(token));
            resolve({ status: res.statusCode, headers: res.headers, bytes, json: () => JSON.parse(bytes.toString()) });
          } catch (error) { reject(error); }
        });
      req.on('error', reject);
      req.end(body);
    });
  };
}

test('only an explicitly configured native origin is allowed and the provider must use its own hostname', async t => {
  for (const native of ['tauri://localhost', 'http://tauri.localhost']) {
    const send = await fixture(t, () => pdf, native);
    assert.equal((await send('GET', '/capabilities', { origin: native })).status, 200);
    assert.equal((await send('GET', '/capabilities', { origin: native + '.example.test' })).status, 403);
    assert.equal((await send('GET', '/capabilities')).status, 403);
  }
  for (const forbidden of ['null', '*', 'https://*.example.test', 'https://probe.example.test:9876', 'https://probe.example.test.']) {
    assert.throws(() => createProbeHandler({ origin: forbidden, host, token, render: () => pdf }));
  }
});

test('discovery and preflight are restricted to the configured site and provider', async t => {
  const send = await fixture(t, () => assert.fail('Unexpected render'));
  const info = await send('GET', '/capabilities');
  assert.equal(info.status, 200);
  assert.deepEqual(info.json(), PROBE_CAPABILITIES);
  assert.equal(info.headers['access-control-allow-origin'], origin);
  assert.equal(info.headers['access-control-allow-credentials'], undefined);
  for (const extra of [{ cookie: 'studio_session=private' }, auth, { 'x-omi-native-client': '1' }]) {
    assert.equal((await send('GET', '/capabilities', extra)).status, 400);
  }
  const preflight = await send('OPTIONS', path, {
    'access-control-request-method': 'PUT',
    'access-control-request-headers': 'authorization,content-type,x-omi-compute-input',
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers['access-control-allow-headers'], /x-omi-compute-input/i);
  assert.ok((await send('OPTIONS', path, {
    'access-control-request-method': 'PUT', 'access-control-request-headers': 'x-omi-native-client',
  })).status >= 400);
  for (const extra of [{ host: 'other.example.test' }, { origin: 'https://other.example.test' }, { origin: 'null' }]) {
    const denied = await send('GET', '/capabilities', extra);
    assert.ok(denied.status >= 400);
    assert.equal(denied.headers['access-control-allow-origin'], undefined);
  }
});

test('each job route requires the dedicated token and digest, and only the exact specimen may render', async t => {
  let calls = 0;
  const send = await fixture(t, () => { calls++; return pdf; });
  for (const [method, route] of [['PUT', path], ['GET', path], ['GET', path + '/artifact'], ['DELETE', path]]) {
    assert.equal((await send(method, route, { authorization: auth.authorization.slice(0, -1) + 'b' })).status, 401);
    assert.equal((await send(method, route, { 'x-omi-compute-input': '0'.repeat(64) })).status, 422);
  }
  assert.equal((await send('GET')).status, 404);
  const altered = PROBE_BODY.replace('OMI PDF 1', 'UNTRUSTED');
  for (const response of [
    await send('PUT', path, { authorization: [auth.authorization, auth.authorization] }),
    await send('PUT', path, { authorization: 'Bearer ' + 'a'.repeat(64) }),
    await send('PUT', path, { cookie: 'studio_session=private' }),
    await send('PUT', path, { 'x-omi-workstation-permit': 'e'.repeat(64) }),
    await send('PUT', path, { 'x-omi-compute-input': [input, input] }),
    await send('PUT', path, { 'content-type': 'text/plain' }),
    await send('PUT', path, { 'content-type': ['application/json', 'text/plain'] }),
    await send('PUT', path + '?override=1'),
    await send('PUT', '/jobs/' + job.toUpperCase()),
    await send('PUT', path, {}, altered),
    await send('PUT', path, { 'x-omi-compute-input': sha256(altered) }, altered),
    await send('PUT', path, {}, 'x'.repeat(PROBE_CAPABILITIES.maxInputBytes + 1)),
  ]) {
    assert.ok(response.status >= 400);
    assert.ok(!response.bytes.includes('UNTRUSTED'));
  }
  assert.equal(calls, 0);
});

test('repeating a PUT preserves one job and returns its verified binary artifact', async t => {
  const gate = Promise.withResolvers();
  let calls = 0;
  const send = await fixture(t, () => { calls++; return gate.promise; });
  const accepted = await send('PUT');
  assert.equal(accepted.status, 202);
  assert.ok(['queued', 'running'].includes(accepted.json().status));
  const pending = (await send('PUT')).json();
  assert.equal(pending.output, null);
  assert.ok(pending.progress >= 0 && pending.progress < 100);
  assert.equal((await send('GET', path + '/artifact')).status, 409);
  assert.equal((await send('PUT', other)).status, 429);
  gate.resolve(pdf);
  const expected = { protocol: PROBE_PROTOCOL, job, input, status: 'completed', progress: 100, output: sha256(pdf) };
  assert.deepEqual((await send('GET')).json(), expected);
  assert.deepEqual((await send('PUT')).json(), expected);
  assert.equal(calls, 1);
  const result = await send('GET', path + '/artifact');
  assert.equal(result.status, 200);
  assert.deepEqual(result.bytes, pdf);
  assert.equal(result.headers['content-type'], 'application/pdf');
  assert.equal(result.headers['content-length'], String(pdf.length));
  assert.match(result.headers['cache-control'], /no-store/);
  for (const [field, value] of Object.entries({
    'x-omi-compute-profile': 'render-pdf/1', 'x-omi-compute-job': job, 'x-omi-compute-input': input,
    'x-omi-compute-output': sha256(pdf), 'x-omi-pdf-renderer': 'vivliostyle-cli', 'x-omi-pdf-renderer-version': '11.0.4',
  })) {
    assert.equal(result.headers[field], value);
    assert.ok(result.headers['access-control-expose-headers'].toLowerCase().includes(field));
  }
  assert.equal((await send('DELETE')).status, 204);
  assert.equal((await send('GET', path + '/artifact')).status, 410);
  assert.equal((await send('PUT')).status, 410);
  assert.equal(calls, 1);
});

test('cancellation wins over a late result, retains admission until drain and blocks a delayed PUT', { timeout: 10_000 }, async t => {
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const send = await fixture(t, signal => { started.resolve(signal); return gate.promise; });
  assert.equal((await send('DELETE', other)).status, 204);
  assert.equal((await send('PUT', other)).status, 410);
  assert.equal((await send('PUT')).status, 202);
  const signal = await started.promise;
  assert.equal((await send('DELETE')).status, 204);
  assert.equal(signal.aborted, true);
  assert.equal((await send('DELETE')).status, 204);
  const next = '/jobs/' + 'd'.repeat(32);
  assert.equal((await send('PUT', next)).status, 429);
  gate.resolve(pdf);
  assert.equal((await send('GET')).status, 410);
  assert.equal((await send('GET', path + '/artifact')).status, 410);
  assert.equal((await send('PUT', next)).status, 202);
});

test('malformed, oversized and failed renders never disclose an artifact or private error text', async t => {
  const outputs = [Buffer.from('%PDF-1.7\ntruncated'), Buffer.alloc(PROBE_MAX_BYTES + 1), new Error('private renderer path')];
  const send = await fixture(t, () => {
    const value = outputs.shift();
    if (value instanceof Error) throw value;
    return value;
  });
  for (const id of ['a', 'b', 'c']) {
    const route = '/jobs/' + id.repeat(32);
    await send('PUT', route);
    const status = await send('GET', route);
    assert.equal(status.json().status, 'failed');
    assert.equal(status.json().output, null);
    assert.ok(!status.bytes.includes('private renderer path'));
    const artifact = await send('GET', route + '/artifact');
    assert.ok(artifact.status >= 400 && !artifact.bytes.includes('private renderer path'));
  }
});

test('completion and cancellation records expire without polling extending their lifetime', { timeout: 10_000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const send = await fixture(t, () => pdf);
  assert.equal((await send('PUT')).status, 202);
  assert.equal((await send('DELETE', other)).status, 204);
  t.mock.timers.tick(PROBE_CAPABILITIES.retentionSeconds * 1000 - 1);
  assert.equal((await send('GET', path + '/artifact')).status, 200);
  assert.equal((await send('GET', other)).status, 410);
  t.mock.timers.tick(1);
  assert.equal((await send('GET', path + '/artifact')).status, 404);
  assert.equal((await send('GET', other)).status, 404);
});

test('a full artifact ledger retains existing receipts and frees capacity on purge', async t => {
  const send = await fixture(t, () => pdf);
  const routes = Array.from({ length: 8 }, (_, i) => '/jobs/' + String(i).repeat(32));
  for (const route of routes) {
    assert.equal((await send('PUT', route)).status, 202);
    assert.equal((await send('GET', route)).json().status, 'completed');
  }
  assert.equal((await send('PUT')).status, 429);
  assert.equal((await send('PUT', routes[0])).json().status, 'completed');
  assert.equal((await send('DELETE', routes[0])).status, 204);
  assert.equal((await send('PUT', routes[0])).status, 410);
  assert.equal((await send('PUT')).status, 202);
});

test('a timed-out render cannot publish late bytes', { timeout: 10_000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const send = await fixture(t, signal => { started.resolve(signal); return gate.promise; });
  assert.equal((await send('PUT')).status, 202);
  const signal = await started.promise;
  t.mock.timers.tick(180_000);
  assert.equal(signal.aborted, true);
  assert.equal((await send('GET')).json().status, 'failed');
  gate.resolve(pdf);
  assert.equal((await send('GET', path + '/artifact')).status, 409);
  assert.equal((await send('GET')).json().output, null);
});
