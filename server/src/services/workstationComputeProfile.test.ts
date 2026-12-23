import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import test, { type TestContext } from 'node:test';
import { createWorkstationProcessor } from '../workers/workstationPdf.js';

const origin = 'https://studio.example.test';
const input = Buffer.from(JSON.stringify({ html: '<p>Árvíz 🌍</p>', fileName: 'minta.pdf' }));
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const binding = {
  'x-omi-compute-profile': 'render-pdf/1',
  'x-omi-compute-job': 'ab12'.repeat(8),
  'x-omi-compute-input': sha256(input),
};
// Transport fixture with non-text bytes, independent of installed rendering tools.
const result = {
  type: 'application/pdf', renderer: 'vivliostyle-cli', version: '11.0.4',
  body: Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 0x80, 0xff]), Buffer.from('\n%%EOF\n')]),
};

interface Reply { status: number; headers: IncomingHttpHeaders; body: Buffer }

async function workstation(t: TestContext, execute: Parameters<typeof createWorkstationProcessor>[4],
    availableBytes = () => 1024 * 1024 * 1024) {
  const code = 'a'.repeat(64);
  const server = createWorkstationProcessor(origin, code, undefined,
    { reserveBytes: 128 * 1024 * 1024, availableBytes }, execute);
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>(resolve => { server.close(() => resolve()); });
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return (headers: OutgoingHttpHeaders = {}, path = '/render/pdf', method = 'POST',
      body = method === 'POST' ? input : undefined) =>
    new Promise<Reply>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: address.port, path, method, headers: {
        host: '127.0.0.1:43871', origin, authorization: 'Bearer ' + code,
        ...(body ? { 'content-type': 'application/json', 'content-length': body.length } : {}), ...headers,
      } }, res => {
        const parts: Buffer[] = [];
        res.on('data', chunk => { parts.push(chunk); });
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }));
      });
      req.on('error', reject);
      req.end(body);
    });
}

function expectError(reply: Reply, status: number, code: string) {
  assert.equal(reply.status, status);
  assert.equal(reply.headers['content-type'], 'application/json');
  assert.equal(JSON.parse(reply.body.toString()).error.code, code);
  assert.ok(reply.body.length < 256);
  assert.doesNotMatch(reply.body.toString(), /minta|ab12|[a-f0-9]{64}/);
  assert.ok(!Object.keys(reply.headers).some(key => key.startsWith('x-omi-compute-')));
}

test('pairing exposes the profile and CORS fields while legacy requests still work', async t => {
  let calls = 0;
  const send = await workstation(t, async () => { calls++; return result; });
  const preflight = await send({ authorization: '' }, '/render/pdf', 'OPTIONS');
  assert.equal(preflight.status, 204);
  const allowed = preflight.headers['access-control-allow-headers']?.toLowerCase().split(', ');
  assert.ok(allowed && !allowed.includes('x-omi-compute-output'));
  for (const key of Object.keys(binding)) assert.ok(allowed.includes(key));
  const pairing = await send({}, '/capability', 'GET');
  assert.equal(pairing.body.toString(), 'omi-workstation-pdf/1');
  assert.equal(pairing.headers['x-omi-compute-profile'], 'render-pdf/1');
  const exposed = pairing.headers['access-control-expose-headers']?.toLowerCase().split(', ');
  for (const key of [...Object.keys(binding), 'x-omi-compute-output']) assert.ok(exposed?.includes(key));
  assert.equal((await send({ ...binding, origin: 'https://other.example.test' })).status, 403);
  assert.equal((await send({ ...binding, authorization: 'Bearer wrong' })).status, 401);
  assert.equal(calls, 0);
  const legacy = await send();
  assert.equal(legacy.status, 200);
  assert.deepEqual(legacy.body, result.body);
  assert.equal(legacy.headers['x-omi-compute-output'], undefined);
  assert.equal(calls, 1);
});

test('one permit binds the exact UTF-8 request and binary PDF to the job', async t => {
  let calls = 0;
  const send = await workstation(t, async (path, query, bytes) => {
    calls++;
    assert.equal(path, '/render/pdf');
    assert.equal(query.size, 0);
    assert.deepEqual(bytes, input);
    return result;
  });
  const reservation = await send({}, '/queue/reserve', 'POST', Buffer.alloc(0));
  const permit = JSON.parse(reservation.body.toString()).permit;
  const headers = { ...binding, 'x-omi-workstation-permit': permit };
  const rendered = await send(headers);
  assert.equal(rendered.status, 200);
  assert.deepEqual(rendered.body, result.body);
  for (const [key, value] of Object.entries(binding)) assert.equal(rendered.headers[key], value);
  assert.equal(rendered.headers['x-omi-compute-output'], sha256(result.body));
  assert.equal(rendered.headers['content-length'], String(result.body.length));
  assert.equal(rendered.headers['x-omi-pdf-renderer'], result.renderer);
  assert.equal(rendered.headers['x-omi-pdf-renderer-version'], result.version);
  assert.equal((await send(headers)).status, 409);
  assert.equal(calls, 1);
});

test('partial, duplicated, misrouted and mismatched requests cannot reach the renderer', async t => {
  let calls = 0;
  const send = await workstation(t, async () => { calls++; return result; });
  for (const [key, value] of Object.entries(binding)) {
    const partial: OutgoingHttpHeaders = { ...binding };
    delete partial[key];
    expectError(await send(partial), 400, 'COMPUTE_REQUEST_INVALID');
    expectError(await send({ ...binding, [key]: [value, value] }), 400, 'COMPUTE_REQUEST_INVALID');
  }
  for (const headers of [
    { 'x-omi-compute-job': 'A'.repeat(32) }, { 'x-omi-compute-job': '0'.repeat(31) },
    { 'x-omi-compute-input': '0'.repeat(65) }, { 'x-omi-compute-output': sha256(result.body) },
    { 'x-omi-compute-unknown': 'unsupported' },
  ]) expectError(await send({ ...binding, ...headers }), 400, 'COMPUTE_REQUEST_INVALID');
  expectError(await send({ ...binding, 'x-omi-compute-profile': 'render-pdf/2' }), 422, 'COMPUTE_PROFILE_UNSUPPORTED');
  for (const path of ['/render/pdf?', '/render/pdf?other', '/render/press', '/queue/reserve']) {
    expectError(await send(binding, path), 422, 'COMPUTE_PROFILE_UNSUPPORTED');
  }
  const altered = Buffer.concat([input, Buffer.from(' ')]);
  expectError(await send(binding, '/render/pdf', 'POST', altered), 422, 'COMPUTE_INPUT_MISMATCH');
  assert.equal(calls, 0);
  assert.equal((await send(binding)).status, 200);
  assert.equal(calls, 1);
});

test('only a bounded binary PDF from the pinned renderer receives a success receipt', async t => {
  const oversized = Buffer.alloc(96 * 1024 * 1024 + 1);
  oversized.write('%PDF-');
  const invalid = [
    { ...result, renderer: 'unknown' }, { ...result, version: '11.0.3' },
    { ...result, type: 'text/plain' }, { ...result, body: '%PDF-1.7' },
    { ...result, body: Buffer.from('wrong') }, { ...result, body: oversized },
    { ...result, body: Buffer.from('%PDF-1.7 partial') },
  ];
  let index = 0;
  const send = await workstation(t, async () => invalid[index++] ?? result);
  for (let i = 0; i < invalid.length; i++) expectError(await send(binding), 503, 'COMPUTE_OUTPUT_INVALID');
  assert.equal((await send(binding)).status, 200);
});

test('bound local render rejects invalid UTF-8 and noncanonical or ambiguous envelopes before execution', async t => {
  let calls = 0;
  let received: Buffer | undefined;
  const send = await workstation(t, async (_path, _query, bytes) => {
    calls++;
    received = bytes;
    return result;
  });
  const invalid = [
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), input]),
    Buffer.concat([Buffer.from('{"html":"'), Buffer.from([0xc3, 0x28]), Buffer.from('","fileName":"minta.pdf"}')]),
    Buffer.from('{"html":"first","html":"last","fileName":"minta.pdf"}'),
    Buffer.from('{"html":"first","h\\u0074ml":"last","fileName":"minta.pdf"}'),
    Buffer.from('{"html":"test","fileName":"minta.pdf","fileName":"other.pdf"}'),
    Buffer.from('{"html":"test","fileName":"minta.pdf","extra":1e999}'),
    Buffer.from('{"html":{"nested":1},"fileName":"minta.pdf"}'),
    Buffer.from('{"html":"test","fileName":null}'),
    Buffer.from('{"html":"test"}'),
    Buffer.from('{"html":"","fileName":"minta.pdf"}'),
    Buffer.from('{"html":"test","fileName":""}'),
    Buffer.from('{"fileName":"minta.pdf","html":"test"}'),
    Buffer.from('{"html":"test", "fileName":"minta.pdf"}'),
    Buffer.from('{"html":"\\q","fileName":"minta.pdf"}'),
    Buffer.from('{"html":"\\u0074est","fileName":"minta.pdf"}'),
    Buffer.concat([input, Buffer.from('\n')]),
    Buffer.from('[]'),
  ];
  for (const body of invalid) {
    expectError(await send({ ...binding, 'x-omi-compute-input': sha256(body) }, '/render/pdf', 'POST', body),
      400, 'COMPUTE_ENVELOPE_INVALID');
  }
  assert.equal(calls, 0);
  // A quoted member-looking sequence inside HTML is data, not a second key.
  const body = Buffer.from(JSON.stringify({ html: '<p>Árvíz 🌍 "fileName":"not a key" \\ \r\n</p>', fileName: 'minta.pdf' }));
  assert.equal((await send({ ...binding, 'x-omi-compute-input': sha256(body) }, '/render/pdf', 'POST', body)).status, 200);
  assert.equal(calls, 1);
  assert.deepEqual(received, body);
});

test('bound local render enforces decoded UTF-8 HTML bytes before invoking the renderer', async t => {
  let calls = 0;
  const send = await workstation(t, async () => { calls++; return result; });
  // Only 24 Mi characters, but more than the 48 MiB HTML UTF-8 ceiling.
  const oversized = Buffer.from(JSON.stringify({ html: 'é'.repeat(24 * 1024 * 1024 + 1), fileName: 'minta.pdf' }));
  expectError(await send({ ...binding, 'x-omi-compute-input': sha256(oversized) }, '/render/pdf', 'POST', oversized),
    400, 'COMPUTE_ENVELOPE_INVALID');
  assert.equal(calls, 0);
  assert.equal((await send(binding)).status, 200);
  assert.equal(calls, 1);
});

test('bound local render budgets strict parsing before allocating temporary strings', async t => {
  let calls = 0;
  const send = await workstation(t, async () => { calls++; return result; }, () => 133 * 1024 * 1024);
  const larger = Buffer.from(JSON.stringify({ html: 'a'.repeat(1024 * 1024), fileName: 'minta.pdf' }));
  const denied = await send({ ...binding, 'x-omi-compute-input': sha256(larger) }, '/render/pdf', 'POST', larger);
  assert.equal(denied.status, 503);
  assert.equal(JSON.parse(denied.body.toString()).error.code, 'WORKSTATION_LOW_MEMORY');
  assert.equal(calls, 0);
  assert.equal((await send(binding)).status, 200);
  assert.equal(calls, 1);
});
