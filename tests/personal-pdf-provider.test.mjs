import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import test from 'node:test';
import { createPersonalPdfHandler } from '../scripts/personal-pdf-provider.mjs';
import {
  PERSONAL_FILE, PERSONAL_LIMITS, PERSONAL_PATH, PERSONAL_PROTOCOL, personalCapabilities,
} from '../src/services/personalPdfProtocol.ts';
import { assertProviderCli, digest, host, html, now, origin, pdf, providerFixture, smokeOptions } from './pdf-provider-fixture.mjs';

const key = randomBytes(32);
const secret = 'omipdf3_' + key.toString('hex');
const terms = { ...PERSONAL_LIMITS, region: 'HU', costMicros: 30_000, retentionSeconds: 180, maxRenderSeconds: 15 };
const body = JSON.stringify({ html, fileName: PERSONAL_FILE });
const input = digest(body);
const config = { origin, host, secret, terms, render: () => pdf };
const fixture = providerFixture(createPersonalPdfHandler, config, PERSONAL_PATH, body);
const admissionHeader = 'x-omi-compute-admission';

// Encode both messages independently of the shared browser/provider encoder.
function grant({ job = randomBytes(16).toString('hex'), hash = input, dest = host, caller = origin,
  issued = now(), profile = terms, signingKey = key } = {}) {
  const proof = direction => createHmac('sha256', signingKey).update(JSON.stringify([
    PERSONAL_PROTOCOL, direction, caller, 'https://' + dest, personalCapabilities(profile), job, hash, issued,
  ])).digest('hex');
  const authorization = 'Bearer omipdf3_' + issued + '.' + proof('job');
  return { job, path: '/jobs/' + job, admission: proof('admit'), headers: { authorization, 'x-omi-compute-input': hash } };
}

function checkAdmission(response, auth) {
  assert.equal(response.status, 204);
  assert.equal(response.headers[admissionHeader], auth.admission);
  assert.ok(response.headers['access-control-expose-headers'].toLowerCase().split(', ').includes(admissionHeader));
  assert.match(response.headers['cache-control'], /no-store/);
}

test('personal discovery is origin-specific, credential-free and isolated from other providers', async t => {
  for (const override of [{ host: '127.0.0.1' }, { origin: 'https://*.example.test' }, { secret: secret + ' ' },
    { secret: 'omipdf2_' + key.toString('hex') }, { secret: secret.toUpperCase() }, { secret: null },
    ...[{ region: 'GB' }, { maxInputBytes: 0 }, { costMicros: 1 }, { retentionSeconds: 179 }, { maxRenderSeconds: 121 }]
      .map(change => ({ terms: { ...terms, ...change } }))]) {
    assert.throws(() => createPersonalPdfHandler({ ...config, ...override }));
  }
  const send = await fixture(t);
  const discovery = await send('GET');
  assert.deepEqual(discovery.json(), personalCapabilities(terms));
  assert.equal(discovery.headers['access-control-allow-origin'], origin);
  assert.equal(discovery.headers['access-control-allow-credentials'], undefined);
  assert.equal(discovery.headers[admissionHeader], undefined);
  assert.equal((await send('GET', null, { headers: grant().headers })).status, 400);
  assert.equal((await send('GET', null, { base: '/omi/institutional-pdf/v1' })).status, 404);
  const auth = grant();
  for (const headers of [{ origin: 'null' }, { host: 'other.example.test' }]) {
    assert.equal((await send('HEAD', auth, { headers })).status, 403);
  }
  const headers = { 'access-control-request-method': 'HEAD',
    'access-control-request-headers': 'authorization,x-omi-compute-input' };
  const response = await send('OPTIONS', null, { route: auth.path, headers });
  assert.equal(response.status, 204);
  assert.equal(response.headers[admissionHeader], undefined);
});

test('both proofs bind the origins, every price and limit, job, input and timestamp on every request', async t => {
  const issued = now();
  t.mock.timers.enable({ apis: ['Date'], now: issued * 1000 });
  const send = await fixture(t);
  const auth = grant();
  const { job } = auth;
  checkAdmission(await send('HEAD', auth), auth);
  assert.equal((await send('GET', auth)).status, 404);
  const bearer = auth.headers.authorization;
  const invalid = [
    grant({ job, dest: 'different.example.test' }), grant({ job, caller: 'https://different.example.test' }),
    grant({ job, signingKey: randomBytes(32) }), grant({ job, issued: issued + 1 }), grant({ job, issued: issued - 180 }),
    { ...grant(), path: auth.path },
    ...[{ region: 'DE' }, { costMicros: 0 }, { maxInputBytes: 1024 }, { maxOutputBytes: 4096 },
      { maxRenderSeconds: 16 }, { retentionSeconds: 181 }].map(change => grant({ job, profile: { ...terms, ...change } })),
    ...[{ 'x-omi-compute-input': '0'.repeat(64) }, { authorization: [bearer, bearer] },
      { authorization: 'Bearer ' + secret }, { authorization: 'Bearer omipdf2_' + issued + '.' + auth.admission },
      { authorization: 'Bearer omipdf3_' + issued + '.' + auth.admission },
      { authorization: 'Bearer omipdf3_' + (issued - 1) + '.' + bearer.slice(-64) }]
      .map(headers => ({ ...auth, headers: { ...auth.headers, ...headers } })),
  ];
  for (const other of invalid) {
    const denied = await send('HEAD', other);
    assert.equal(denied.status, 401);
    assert.equal(denied.headers[admissionHeader], undefined);
  }
  assert.equal((await send('PUT', auth)).status, 202);
  for (const other of [...invalid, grant({ job, issued: issued - 1 })]) {
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await send(method, other)).status, 401);
    assert.equal((await send('GET', other, { route: auth.path + '/artifact' })).status, 401);
  }
  assert.equal((await send('GET', auth)).json().status, 'completed');
});

test('one byte-exact upload produces one bounded result, a digest receipt and a non-replayable deletion', async t => {
  const profile = { ...terms, maxInputBytes: Buffer.byteLength(body), maxOutputBytes: pdf.length };
  let calls = 0;
  const send = await fixture(t, { terms: profile, render: source => {
    assert.equal(source, html);
    return ++calls === 1 ? pdf : Buffer.concat([pdf, Buffer.from(' ')]);
  } });
  const auth = grant({ profile });
  checkAdmission(await send('HEAD', auth), auth);
  assert.equal((await send('PUT', auth, { source: body + ' ' })).status, 400);
  assert.equal((await send('PUT', auth, { source: body.replace('h1', 'h2') })).status, 422);
  const source = JSON.stringify({ html: '<script>private</script>', fileName: PERSONAL_FILE });
  assert.equal((await send('PUT', grant({ profile, hash: digest(source) }), { source })).status, 422);
  assert.equal(calls, 0);
  assert.equal((await send('PUT', auth)).status, 202);
  const duplicate = await send('PUT', auth);
  assert.deepEqual(duplicate.json(), {
    protocol: PERSONAL_PROTOCOL, job: auth.job, input, status: 'completed', progress: 100, output: digest(pdf),
  });
  assert.equal(duplicate.headers[admissionHeader], undefined);
  const artifact = await send('GET', auth, { route: auth.path + '/artifact' });
  assert.deepEqual(artifact.bytes, pdf);
  assert.equal(artifact.headers['x-omi-compute-job'], auth.job);
  assert.equal(artifact.headers['x-omi-compute-input'], input);
  assert.equal(artifact.headers['x-omi-compute-output'], digest(pdf));
  assert.equal((await send('DELETE', auth)).status, 204);
  for (const method of ['GET', 'HEAD', 'PUT']) assert.equal((await send(method, auth)).status, 410);
  assert.equal(calls, 1);
  const second = grant({ profile });
  assert.equal((await send('PUT', second)).status, 202);
  assert.equal((await send('GET', second)).json().status, 'failed');
  assert.equal((await send('GET', second, { route: second.path + '/artifact' })).status, 409);
});

test('the configured render deadline withholds late results even before a delayed timeout callback', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: now() * 1000 });
  const send = await fixture(t, { render: () => { t.mock.timers.tick(15_000); return pdf; } });
  const auth = grant();
  assert.equal((await send('PUT', auth)).status, 202);
  const receipt = (await send('GET', auth)).json();
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.output, null);
  assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 409);
});

test('timeouts abort the operation, retain the slot until drain and never extend the permit', async t => {
  const issued = now();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: issued * 1000 });
  const gate = Promise.withResolvers();
  let signal;
  const send = await fixture(t, { notBefore: issued, render: (_, controller) => { signal = controller; return gate.promise; } });
  assert.equal((await send('HEAD', grant({ issued: issued - 1 }))).status, 401);
  const auth = grant(), next = grant();
  assert.equal((await send('PUT', auth)).status, 202);
  assert.equal((await send('GET', auth)).json().status, 'running');
  t.mock.timers.tick(15_000);
  assert.equal(signal.aborted, true);
  assert.equal((await send('GET', auth)).json().status, 'failed');
  assert.equal((await send('HEAD', next)).status, 429);
  gate.resolve(pdf);
  assert.equal((await send('GET', auth, { route: auth.path + '/artifact' })).status, 409);
  checkAdmission(await send('HEAD', next), next);
  t.mock.timers.tick(15_000);
  for (const method of ['HEAD', 'PUT']) assert.equal((await send(method, next)).status, 401);
  t.mock.timers.tick(150_000);
  assert.equal((await send('GET', auth)).status, 401);
  assert.equal((await send('GET', grant({ job: auth.job }))).status, 404);
});

test('a missing isolated worker prevents admission and upload', async t => {
  let calls = 0;
  const send = await fixture(t, { workerSocket: '/missing/omi-personal-worker.sock', render: () => { calls++; return pdf; } });
  const auth = grant();
  for (const method of ['HEAD', 'PUT']) {
    const denied = await send(method, auth);
    assert.equal(denied.status, 503);
    assert.equal(denied.headers[admissionHeader], undefined);
  }
  assert.equal(calls, 0);
});

test('personal CLI enforces independent HTTPS and Unix worker rendering, proof, restart and deletion', smokeOptions, async t => {
  const profile = { ...terms, maxInputBytes: 4096, maxOutputBytes: 2_000_000, maxRenderSeconds: 110 };
  await assertProviderCli(t, {
    provider: 'Personal', path: PERSONAL_PATH, body, capabilities: personalCapabilities(profile),
    environmentBytes: Buffer.from(JSON.stringify({
      protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
      fonts: [], iccProfiles: [],
    })),
    environment: {
      OMI_PERSONAL_PDF_SECRET: secret, OMI_PERSONAL_PDF_COST_MICROS: '30000',
      OMI_PERSONAL_PDF_MAX_INPUT_BYTES: '4096', OMI_PERSONAL_PDF_MAX_OUTPUT_BYTES: '2000000',
      OMI_PERSONAL_PDF_MAX_RENDER_SECONDS: '110', OMI_PERSONAL_PDF_RETENTION_SECONDS: '180',
    },
    createGrant: dest => () => grant({ profile, dest }),
    checkAdmission,
  });
});

test('native inspection is opt-in and limited to anonymous discovery on one exact origin', async t => {
  const inspectionOrigin = 'tauri://localhost';
  const headers = { origin: inspectionOrigin };
  const closed = await fixture(t);
  assert.equal((await closed('GET', null, { headers })).status, 403);
  for (const invalid of ['*', 'null', 'https://other.test', inspectionOrigin + '/', '']) {
    assert.throws(() => createPersonalPdfHandler({ ...config, inspectionOrigin: invalid }));
  }
  const environmentBytes = Buffer.from(JSON.stringify({
    protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
    fonts: [], iccProfiles: [],
  }));
  const send = await fixture(t, { inspectionOrigin, environmentBytes });
  for (const route of ['/capabilities', '/environment']) {
    const response = await send('GET', null, { headers, route });
    assert.equal(response.status, 200);
    assert.equal(response.headers['access-control-allow-origin'], inspectionOrigin);
    assert.equal(response.headers['access-control-allow-credentials'], undefined);
    assert.equal((await send('GET', null, { headers: { ...headers, authorization: 'Bearer private' }, route })).status, 400);
    assert.equal((await send('GET', null, { headers: { origin: 'https://tauri.localhost' }, route })).status, 403);
  }
  const auth = grant();
  for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']) {
    const response = await send(method, auth, { headers });
    assert.equal(response.status, 403);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
  }
  checkAdmission(await send('HEAD', auth, { headers: { 'x-omi-compute-environment': digest(environmentBytes) } }), auth);
});

test('native exports require an exclusive allowlisted caller and matching signed admission', async t => {
  for (const nativeExportOrigin of ['null', '*', origin, 'tauri://localhost/', 'https://tauri.localhost:4000']) {
    assert.throws(() => createPersonalPdfHandler({ ...config, origin: undefined, nativeExportOrigin }));
  }
  for (const caller of ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']) {
    const options = { origin: undefined, nativeExportOrigin: caller };
    assert.throws(() => createPersonalPdfHandler({ ...config, nativeExportOrigin: caller }));
    assert.throws(() => createPersonalPdfHandler({ ...config, ...options, inspectionOrigin: caller }));
    const send = await fixture(t, options);
    const headers = { origin: caller };
    const offer = await send('GET', null, { headers });
    assert.equal(offer.headers['x-omi-native-export'], caller);
    assert.match(offer.headers['access-control-expose-headers'], /X-OMI-Native-Export/i);
    assert.equal((await send('GET')).status, 403);
    assert.notEqual((await send('HEAD', grant(), { headers })).status, 204);
    const auth = grant({ caller });
    checkAdmission(await send('HEAD', auth, { headers }), auth);
    assert.equal((await send('PUT', auth, { headers })).status, 202);
    assert.equal((await send('DELETE', auth, { headers })).status, 204);
  }
});
