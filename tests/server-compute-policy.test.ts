import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { capturePublicationProcessor, clearPublicationProcessorSelection, selectServerProcessor } from '../src/services/publicationProcessor.ts';
import { importPdfForStudio } from '../src/services/pdfImport.ts';
import { persistNativeServerSelection } from '../src/platform/nativeServerSelection.ts';
import { useAuthStore, type AuthSession } from '../src/store/authStore.ts';
import {
  inspectServerComputePolicy, parseServerComputePolicy, requireServerComputeOperation,
  ServerComputePolicyError, serverComputeOperations, serverOperationForPublicationPath,
  type ServerComputeOperation,
} from '../src/services/serverComputePolicy.ts';

function policy(operations: Partial<Record<ServerComputeOperation, boolean>> = {}, mode = 'shared') {
  return { protocol: 'omi-server-compute-policy/1', mode,
    operations: { renderPdf: true, pressPdf: true, pressProof: true, inspectPdf: true, slicePdf: true, importPdf: true, validateJats: true, ...operations } };
}
const denied = () => policy(Object.fromEntries(serverComputeOperations.map(name => [name, false])), 'coordination-only');

function environment(t: TestContext, native = false) {
  const previousSession = useAuthStore.getState().session;
  useAuthStore.setState({ session: null });
  const keys = ['sessionStorage', 'localStorage', 'isTauri'];
  const original = keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  for (const key of ['sessionStorage', 'localStorage']) Object.defineProperty(globalThis, key, { configurable: true, value: storage });
  Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: native });
  clearPublicationProcessorSelection();
  if (native) persistNativeServerSelection('https://first.example', storage);
  t.after(() => {
    clearPublicationProcessorSelection();
    useAuthStore.setState({ session: previousSession });
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  return storage;
}

test('policy snapshots distinguish permissions from tool health and reject inconsistent reports', () => {
  const input = policy({ importPdf: false });
  const result = parseServerComputePolicy(input);
  input.operations.renderPdf = false;
  assert.equal(result.operations.renderPdf, true);
  assert.equal(result.operations.importPdf, false);
  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result.operations));
  assert.equal(parseServerComputePolicy(denied()).mode, 'coordination-only');
  const invalid = [null, [], {}, { ...policy(), protocol: 'omi-server-compute-policy/2' },
    { ...policy(), mode: 'unknown' }, { ...policy(), operations: {} },
    { ...policy(), operations: { ...policy().operations, futureOperation: true } },
    { ...policy(), operations: { ...policy().operations, importPdf: 'true' } },
    policy({}, 'coordination-only'), policy({ renderPdf: false }),
    { ...policy(), operations: Object.create(policy().operations) }];
  for (const value of invalid) assert.throws(() => parseServerComputePolicy(value), ServerComputePolicyError);
});

test('only exact supported shared publication routes map to a permission', () => {
  assert.equal(serverOperationForPublicationPath('/slice/pdf?firstPage=2&lastPage=3'), 'slicePdf');
  assert.equal(serverOperationForPublicationPath('/render/press-proof'), 'pressProof');
  assert.equal(serverOperationForPublicationPath('/validate/press-connection'), 'pressPdf');
  for (const path of ['/render/new', '/slice/pdf-batch', '/validate/epub', '/import/pdf', 'constructor',
    '/render/pdf/extra', '//render/pdf', '/render/pdf#fragment', '/render/%70df']) {
    assert.equal(serverOperationForPublicationPath(path), undefined);
  }
});

test('every disabled publication operation and remote PDF import stop before document upload', async t => {
  environment(t);
  const calls: Array<{ url: string; init: RequestInit }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Response.json(denied());
  });
  const session = await capturePublicationProcessor();
  for (const path of ['/render/pdf', '/render/press', '/render/press-proof', '/inspect/pdf-pages', '/slice/pdf?firstPage=1&lastPage=2', '/validate/jats']) {
    await assert.rejects(session.post(path, 'application/json', 'application/pdf', 'private manuscript'), { name: 'ServerComputePolicyError', reason: 'disabled' });
  }
  await assert.rejects(importPdfForStudio(new File(['%PDF-1.7\nprivate manuscript'], 'private.pdf', { type: 'application/pdf' }),
    undefined, { destination: 'server' }), { name: 'ServerComputePolicyError', reason: 'disabled', operation: 'importPdf' });
  assert.equal(calls.length, 7);
  for (const call of calls) {
    assert.equal(call.url, '/api/v1/publication/compute-policy');
    assert.equal(call.init.method, 'GET');
    assert.equal(call.init.body, undefined);
    assert.equal(new Headers(call.init.headers).has('X-OMI-File-Name'), false);
    assert.equal(call.init.cache, 'no-store');
    assert.equal(call.init.redirect, 'error');
    assert.equal(call.init.referrerPolicy, 'no-referrer');
  }
});

test('unknown shared operations are refused before policy discovery or upload', async t => {
  environment(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not fetch'); });
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/future/operation', 'application/json', 'application/pdf', 'private'),
    { name: 'ServerComputePolicyError', reason: 'unsupported' });
  await assert.rejects(requireServerComputeOperation('constructor' as ServerComputeOperation, ''),
    { name: 'ServerComputePolicyError', reason: 'unsupported' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('mixed policy permits each operation independently and every upload rechecks revocation', async t => {
  environment(t);
  let current = policy({ renderPdf: false, pressPdf: false, importPdf: false });
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    return init.method === 'GET' ? Response.json(current) : new Response('allowed');
  });
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', '{}'), { reason: 'disabled' });
  assert.equal(await (await session.post('/validate/jats', 'application/json', 'application/json', '{}')).text(), 'allowed');
  assert.equal(await (await session.post('/inspect/pdf-pages', 'application/pdf', 'application/json', 'pdf')).text(), 'allowed');
  current = denied();
  await assert.rejects(session.post('/validate/jats', 'application/json', 'application/json', '{}'), { reason: 'disabled' });
  assert.deepEqual(calls, ['GET /api/v1/publication/compute-policy', 'GET /api/v1/publication/compute-policy',
    'POST /api/publication/validate/jats', 'GET /api/v1/publication/compute-policy', 'POST /api/publication/inspect/pdf-pages',
    'GET /api/v1/publication/compute-policy']);
});

const missingRoute = () => Response.json({ error: { code: 'NOT_FOUND', message: 'The requested API endpoint was not found.' } }, { status: 404 });

test('only a missing Studio v1 route permits one bounded legacy GET; recheck every upload', async t => {
  const storage = environment(t, true);
  storage.setItem('omi_native_session_token', 'one-session');
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  let legacy = () => Response.json(policy());
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(init.method + ' ' + url);
    if (init.method === 'POST') return new Response('allowed');
    assert.equal(init.body, undefined);
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer one-session');
    signals.push(init.signal!);
    return url.includes('/api/v1/') ? missingRoute() : legacy();
  });
  const session = await capturePublicationProcessor();
  const send = () => session.post('/render/pdf', 'application/json', 'application/pdf', 'private');
  assert.equal(await (await send()).text(), 'allowed');
  legacy = () => Response.json(denied());
  await assert.rejects(send(), { reason: 'disabled' });
  legacy = missingRoute;
  await assert.rejects(send(), { reason: 'unavailable' });
  const pair = ['GET https://first.example/api/v1/publication/compute-policy',
    'GET https://first.example/api/publication/compute-policy'];
  assert.deepEqual(calls, [...pair, 'POST https://first.example/api/publication/render/pdf', ...pair, ...pair]);
  assert.ok(signals[0]);
  assert.equal(signals[0], signals[1]);
  assert.notEqual(signals[0], signals[2]);
});

test('a session change or abort after a v1 miss prevents even the legacy GET', async t => {
  const storage = environment(t, true);
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (storage.getItem('omi_native_session_token') === 'original') {
      storage.setItem('omi_native_session_token', 'replacement');
    } else {
      controller.abort();
    }
    return missingRoute();
  });
  storage.setItem('omi_native_session_token', 'original');
  await assert.rejects(inspectServerComputePolicy(), { reason: 'unavailable' });
  assert.equal(fetch.mock.callCount(), 1);
  await assert.rejects(inspectServerComputePolicy(controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 2);
});

test('old, malformed, oversized, redirected or failed discovery never permits upload', async t => {
  environment(t);
  const redirected = Response.json(policy());
  Object.defineProperty(redirected, 'redirected', { value: true });
  let cancelled = 0;
  const oversized = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(4097)); },
    cancel() { cancelled++; } }), { headers: { 'Content-Type': 'application/json' } });
  const failures = [() => new Response('old server', { status: 404 }), () => Response.json({}),
    () => Response.json({ error: { code: 'DENIED' } }, { status: 404 }),
    ...[401, 403, 429, 503].map(status => () => Response.json({ error: { code: 'NOT_FOUND' } }, { status })),
    () => new Response('not json', { headers: { 'Content-Type': 'application/json' } }),
    () => new Response(JSON.stringify(policy()), { headers: { 'Content-Type': 'text/html' } }),
    () => Response.json(policy(), { headers: { 'Content-Length': '4097' } }), oversized,
    () => redirected, () => { throw new TypeError('network failed'); }];
  let response = failures[0];
  const methods: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => { methods.push(init.method!); return response(); });
  const session = await capturePublicationProcessor();
  for (response of failures) {
    await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private'), { reason: 'unavailable' });
  }
  assert.equal(cancelled, 1);
  assert.deepEqual(methods, Array(failures.length).fill('GET'));
});

test('discovery has a five-second deadline and aborts without sending the waiting body', async t => {
  environment(t);
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (milliseconds: number) => {
    assert.equal(milliseconds, 5000);
    setTimeout(() => deadline.abort(new DOMException('Timed out', 'TimeoutError')), 5);
    return deadline.signal;
  });
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    assert.equal(init.method, 'GET');
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
  }));
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private'), { reason: 'unavailable' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('caller cancellation while discovery waits preserves cancellation and sends no body', async t => {
  environment(t);
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) => {
    controller.abort();
    return Response.json(policy());
  });
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private', controller.signal), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});

test('changing even the same processor selection during discovery invalidates the waiting upload', async t => {
  environment(t);
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(init.method, 'GET');
    selectServerProcessor();
    return Response.json(policy());
  });
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private'), /destination changed/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('native discovery binds credentials to the selected API and rejects a switch while awaiting permission', async t => {
  const storage = environment(t, true);
  storage.setItem('omi_native_session_token', 'first-server-token');
  const calls: Array<{ url: string; headers: Headers }> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers) });
    assert.equal(init.body, undefined);
    persistNativeServerSelection('https://second.example', storage);
    return Response.json(policy());
  });
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private'), { reason: 'unavailable' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://first.example/api/v1/publication/compute-policy');
  assert.equal(calls[0].headers.get('Authorization'), 'Bearer first-server-token');
  assert.equal(calls[0].headers.get('X-OMI-Native-Client'), '1');
  assert.equal(storage.getItem('omi_native_session_token'), null);
});

test('hosted policy discovery keeps cookie credentials and never attaches a native bearer', async t => {
  const storage = environment(t);
  storage.setItem('omi_native_session_token', 'must-not-be-sent');
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(init.credentials, 'include');
    assert.equal(new Headers(init.headers).get('Authorization'), null);
    assert.equal(new Headers(init.headers).get('X-OMI-Native-Client'), null);
    return Response.json(policy());
  });
  assert.equal((await inspectServerComputePolicy()).operations.renderPdf, true);
});

test('native account replacement during discovery cannot send the captured document under another account', async t => {
  const storage = environment(t, true);
  const methods: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    methods.push(init.method!);
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer original-account');
    storage.setItem('omi_native_session_token', 'replacement-account');
    return Response.json(policy());
  });
  storage.setItem('omi_native_session_token', 'original-account');
  const session = await capturePublicationProcessor();
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private'), { reason: 'unavailable' });
  storage.setItem('omi_native_session_token', 'original-account');
  await assert.rejects(importPdfForStudio(new File(['%PDF-1.7\nprivate'], 'private.pdf'), undefined, { destination: 'server' }), { reason: 'unavailable' });
  assert.deepEqual(methods, ['GET', 'GET']);
  await assert.rejects(session.post('/render/pdf', 'application/json', 'application/pdf', 'private'), /destination changed/);
  assert.deepEqual(methods, ['GET', 'GET']);
});

test('switching server during the PDF header read cancels import before discovery or upload', async t => {
  const storage = environment(t, true);
  const file = new File(['%PDF-1.7\nprivate'], 'private.pdf');
  t.mock.method(file, 'slice', () => ({ text: async () => {
    persistNativeServerSelection('https://replacement.example', storage);
    return '%PDF-';
  } } as Blob));
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('must not fetch'); });
  await assert.rejects(importPdfForStudio(file, undefined, { destination: 'server' }), /server or account changed/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('same-tab account replacement, session renewal and logout during discovery stop shared document uploads', async t => {
  environment(t);
  const original: AuthSession = { userId: 'original-user', createdAt: '2026-01-01T00:00:00Z', lastActivityAt: '2026-01-01T00:00:00Z' };
  const replacement = { ...original, userId: 'replacement-user' };
  let next: AuthSession | null = replacement;
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    useAuthStore.setState({ session: next });
    return Response.json(policy());
  });
  for (next of [replacement, { ...original, createdAt: '2026-01-02T00:00:00Z' }, null]) {
    useAuthStore.setState({ session: original });
    const lease = await capturePublicationProcessor();
    await assert.rejects(lease.post('/render/pdf', 'application/json', 'application/pdf', 'private'), { reason: 'unavailable' });
    await assert.rejects(lease.post('/render/pdf', 'application/json', 'application/pdf', 'private'), /destination changed/);
  }
  useAuthStore.setState({ session: original });
  next = replacement;
  await assert.rejects(importPdfForStudio(new File(['%PDF-1.7\nprivate'], 'private.pdf'), undefined, { destination: 'server' }), { reason: 'unavailable' });
  assert.deepEqual(calls, Array(4).fill('GET /api/v1/publication/compute-policy'));
});

test('activity touches preserve shared processing leases and remote import through polling', async t => {
  environment(t);
  const original: AuthSession = { userId: 'active-user', createdAt: '2026-01-01T00:00:00Z', lastActivityAt: '2026-01-01T00:00:00Z' };
  useAuthStore.setState({ session: original });
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`);
    const before = useAuthStore.getState().session;
    useAuthStore.getState().touchSession();
    assert.notEqual(useAuthStore.getState().session, before);
    assert.equal(useAuthStore.getState().session?.createdAt, original.createdAt);
    if (url === '/api/v1/publication/compute-policy') return Response.json(policy());
    if (url === '/api/publication/render/pdf') return new Response('allowed');
    if (url.endsWith('/result')) return Response.json({ result: {
      source: { fileName: 'private.pdf', pageCount: 1, kind: 'text' }, title: 'Imported document',
      blocks: [{ kind: 'paragraph', text: 'Private paragraph.', page: 1, confidence: 1 }],
      warnings: [], stats: { headings: 0, paragraphs: 1, footnotes: 0, removedRunningHeaders: 0 },
    } });
    return Response.json({ job: { id: 'import-job', status: 'completed', pagesProcessed: 1, pagesTotal: 1 } });
  });
  const lease = await capturePublicationProcessor();
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal(await (await lease.post('/render/pdf', 'application/json', 'application/pdf', 'private')).text(), 'allowed');
  }
  // The existing browser import poller uses window timers; provide only those
  // methods when exercising its successful polling path in Node.
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout, clearTimeout } });
  t.after(() => {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const result = await importPdfForStudio(new File(['%PDF-1.7\nprivate'], 'private.pdf'), undefined, { destination: 'server' });
  assert.equal(result.title, 'Imported document');
  assert.deepEqual(calls, ['GET /api/v1/publication/compute-policy', 'POST /api/publication/render/pdf',
    'GET /api/v1/publication/compute-policy', 'POST /api/publication/render/pdf', 'GET /api/v1/publication/compute-policy',
    'POST /api/import/pdf', 'GET /api/import/pdf/import-job', 'GET /api/import/pdf/import-job/result']);
});
