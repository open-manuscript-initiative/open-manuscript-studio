import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { parsePressValidationConnectionReport, parsePressValidationConnectionRequest,
  requestPressValidationConnection, type PressValidationConnectionRequest } from '../src/services/pressValidationConnection.ts';
import { clearPublicationProcessorSelection, connectWorkstation, selectServerProcessor } from '../src/services/publicationProcessor.ts';

const inspect = { action: 'inspect' } as const;
const specimen = { action: 'test', standard: 'pdfx-4' } as const;
const code = 'c'.repeat(64);
function available() {
  return { protocol: 'omi-press-validation-connection/1', action: 'inspect', checkedAt: '2026-12-13T08:00:00.000Z',
    policy: 'required', status: 'available', engine: { name: 'Synthetic adapter', version: 'test-only' },
    profiles: [{ standard: 'pdfx-4', sha256: 'a'.repeat(64), sampleConfigured: true },
      { standard: 'pdfx-1a', sha256: 'b'.repeat(64), sampleConfigured: false }] };
}
function passed() {
  return { ...available(), action: 'test', standard: 'pdfx-4', status: 'sample-passed',
    sample: { standard: 'pdfx-4', sha256: 'd'.repeat(64), status: 'passed' } };
}
function unavailable() {
  return { protocol: 'omi-press-validation-connection/1', action: 'inspect', checkedAt: '2026-12-13T08:00:00.000Z',
    policy: 'optional', status: 'not-configured', profiles: [] };
}

test('connection requests permit only explicit discovery or an exact supported specimen target', () => {
  assert.deepEqual(parsePressValidationConnectionRequest(inspect), inspect);
  assert.deepEqual(parsePressValidationConnectionRequest(specimen), specimen);
  for (const value of [null, [], {}, { action: 'inspect', standard: 'pdfx-4' }, { action: 'test' },
    { action: 'test', standard: 'pdfx-6' }, { action: 'test', standard: 'pdfx-4', path: '/private/sample.pdf' },
    { action: 'inspect', executable: 'command' }, { action: 'inspect', html: 'private manuscript' },
    Object.create(inspect)]) assert.throws(() => parsePressValidationConnectionRequest(value));
});

test('connection evidence preserves immutable readiness and specimen scopes', () => {
  const source = available();
  const report = parsePressValidationConnectionReport(source, inspect);
  source.engine.version = 'changed'; source.profiles[0].sha256 = 'f'.repeat(64);
  assert.equal(report.engine?.version, 'test-only');
  assert.equal(report.profiles[0].sha256, 'a'.repeat(64));
  assert.ok(Object.isFrozen(report)); assert.ok(Object.isFrozen(report.profiles));
  assert.ok(Object.isFrozen(report.engine)); assert.ok(Object.isFrozen(report.profiles[0]));
  assert.equal(parsePressValidationConnectionReport(passed(), specimen).sample?.status, 'passed');
  assert.equal(parsePressValidationConnectionReport({ ...passed(), status: 'sample-failed',
    sample: { ...passed().sample, status: 'failed' } }, specimen).status, 'sample-failed');
  assert.equal(parsePressValidationConnectionReport({ ...available(), action: 'test', standard: 'pdfx-1a',
    status: 'sample-not-configured' }, { action: 'test', standard: 'pdfx-1a' }).status, 'sample-not-configured');
  assert.equal(parsePressValidationConnectionReport(unavailable(), inspect).status, 'not-configured');
  assert.equal(parsePressValidationConnectionReport({ ...unavailable(), policy: 'invalid', status: 'unavailable' }, inspect).policy, 'invalid');
});

test('malformed public evidence and private or unsupported fields are rejected', () => {
  const invalid = [null, [], {}, { ...available(), protocol: 'omi-press-validation-connection/2' },
    { ...available(), checkedAt: 'yesterday' }, { ...available(), checkedAt: '2026-02-31T08:00:00.000Z' },
    { ...available(), checkedAt: '2026-12-13T08:00:00Z' }, { ...available(), policy: 'false' },
    { ...available(), status: 'passed' }, { ...available(), valid: true },
    { ...available(), path: '/private/operator.conf' }, { ...available(), standard: undefined },
    { ...available(), engine: { ...available().engine, license: 'private' } },
    { ...available(), engine: { name: '', version: '1' } }, { ...available(), engine: { name: 'engine', version: '1\nsecret' } },
    { ...available(), profiles: [...available().profiles, available().profiles[0]] },
    { ...available(), profiles: [available().profiles[0], available().profiles[0]] },
    { ...available(), profiles: [{ ...available().profiles[0], sampleConfigured: 'true' }] },
    { ...available(), profiles: [{ ...available().profiles[0], sha256: 'A'.repeat(64) }] },
    { ...available(), profiles: [{ ...available().profiles[0], standard: 'pdfx-6' }] },
    Object.create(available())];
  for (const value of invalid) assert.throws(() => parsePressValidationConnectionReport(value, inspect));
});

test('missing engines and contradictory states cannot become ready or successful', () => {
  const invalid = [{ ...available(), engine: undefined }, { ...available(), profiles: [] },
    { ...available(), status: 'not-configured' }, { ...available(), status: 'unavailable' },
    { ...available(), policy: 'invalid' }, { ...unavailable(), engine: available().engine },
    { ...unavailable(), profiles: available().profiles }, { ...unavailable(), policy: 'invalid' },
    { ...available(), status: 'sample-passed' }, passed()];
  for (const value of invalid) assert.throws(() => parsePressValidationConnectionReport(value, inspect));
});

test('specimen outcomes are bound to the exact requested target and configured specimen', () => {
  const source = passed();
  for (const value of [{ ...source, standard: 'pdfx-1a' }, { ...source, standard: undefined },
    { ...source, status: 'available', sample: undefined }, { ...source, sample: undefined },
    { ...source, sample: { ...source.sample, standard: 'pdfx-1a' } },
    { ...source, sample: { ...source.sample, status: 'failed' } },
    { ...source, sample: { ...source.sample, sha256: 'no digest' } },
    { ...source, sample: { ...source.sample, path: '/tmp/specimen.pdf' } },
    { ...source, profiles: [{ ...source.profiles[0], sampleConfigured: false }] },
    { ...source, profiles: [source.profiles[1]] },
    { ...source, status: 'sample-not-configured' },
    { ...source, status: 'unavailable', engine: undefined, profiles: [] }]) {
    assert.throws(() => parsePressValidationConnectionReport(value, specimen));
  }
});

function environment(t: TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  } });
  clearPublicationProcessorSelection();
  t.after(() => {
    clearPublicationProcessorSelection();
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
}

test('local connection and specimen checks send only the fixed control request to the paired processor', async t => {
  environment(t);
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith('/capability')) return new Response('omi-workstation-pdf/1');
    const request = JSON.parse(String(init.body)) as PressValidationConnectionRequest;
    return Response.json(request.action === 'inspect' ? available() : passed());
  });
  const signal = new AbortController().signal;
  await connectWorkstation(code, signal);
  let captured = 0;
  const first = await requestPressValidationConnection(inspect, signal, processor => {
    assert.equal(processor.kind, 'workstation'); captured++;
  });
  assert.equal(first.report.status, 'available'); assert.equal(captured, 1);
  assert.equal((await requestPressValidationConnection(specimen, signal)).report.status, 'sample-passed');
  assert.deepEqual(calls.map(call => call.url), ['http://127.0.0.1:43871/capability',
    'http://127.0.0.1:43871/validate/press-connection', 'http://127.0.0.1:43871/validate/press-connection']);
  assert.deepEqual(calls.slice(1).map(call => JSON.parse(String(call.init.body))), [inspect, specimen]);
  for (const { init } of calls.slice(1)) {
    assert.equal(init.method, 'POST'); assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + code);
  }
});

test('old, malformed and oversized responses fail without a remote retry', async t => {
  environment(t);
  let cancelled = 0;
  const failures = [() => new Response('old processor', { status: 404 }),
    () => new Response('{}', { headers: { 'Content-Type': 'text/html' } }),
    () => Response.json(passed()),
    () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(16 * 1024 + 1)); },
      cancel() { cancelled++; } }), { headers: { 'Content-Type': 'application/json' } })];
  let response = failures[0]; const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url); return url.endsWith('/capability') ? new Response('omi-workstation-pdf/1') : response();
  });
  const signal = new AbortController().signal;
  await connectWorkstation(code, signal);
  for (response of failures) await assert.rejects(requestPressValidationConnection(inspect, signal));
  assert.equal(cancelled, 1);
  assert.equal(calls.length, failures.length + 1);
  assert.ok(calls.every(url => url.startsWith('http://127.0.0.1:43871/')));
});

test('shared checks use v1 after discovery and never replay a failed specimen on the legacy route', async t => {
  environment(t); selectServerProcessor();
  const calls: string[] = [];
  const commands: unknown[] = [];
  const redirected = Response.json(available()); Object.defineProperty(redirected, 'redirected', { value: true });
  const responses = [redirected, new Response(null, { status: 404 }), Response.json(passed())];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(init.method + ' ' + url);
    if (init.method === 'GET') return Response.json({ protocol: 'omi-server-compute-policy/1', mode: 'shared',
      operations: { renderPdf: true, pressPdf: true, pressProof: true, inspectPdf: true, slicePdf: true, importPdf: true, validateJats: true } });
    assert.equal(init.redirect, 'error');
    commands.push(JSON.parse(String(init.body)));
    return responses.shift()!;
  });
  const signal = new AbortController().signal;
  await assert.rejects(requestPressValidationConnection(inspect, signal), /Invalid press validation/);
  await assert.rejects(requestPressValidationConnection(specimen, signal), /HTTP 404/);
  assert.equal((await requestPressValidationConnection(specimen, signal)).report.status, 'sample-passed');
  const pair = ['GET /api/v1/publication/compute-policy', 'POST /api/v1/publication/validate/press-connection'];
  assert.deepEqual(calls, [...pair, ...pair, ...pair]);
  assert.deepEqual(commands, [inspect, specimen, specimen]);
});

test('a processor change during response reading cannot return stale readiness', async t => {
  environment(t);
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/capability')) return new Response('omi-workstation-pdf/1');
    return new Response(new ReadableStream({ pull(controller) {
      selectServerProcessor(); controller.enqueue(new TextEncoder().encode(JSON.stringify(available()))); controller.close();
    } }), { headers: { 'Content-Type': 'application/json' } });
  });
  const signal = new AbortController().signal;
  await connectWorkstation(code, signal);
  await assert.rejects(requestPressValidationConnection(inspect, signal), /destination changed/);
});

test('invalid requests and cancelled checks do not start a processor operation', async t => {
  environment(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected request'); });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(requestPressValidationConnection(inspect, controller.signal), { name: 'AbortError' });
  await assert.rejects(requestPressValidationConnection({ action: 'inspect', path: '/private' } as PressValidationConnectionRequest,
    new AbortController().signal));
  assert.equal(fetch.mock.callCount(), 0);
});
