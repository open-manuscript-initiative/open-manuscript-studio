import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { inspectNativePersonalPdf, inspectPersonalPdf, prepareNativePersonalPdf, preparePersonalPdf } from '../src/services/personalPdf.ts';
import {
  PERSONAL_FILE, PERSONAL_LIMITS, PERSONAL_PATH, PERSONAL_PROTOCOL, personalCapabilities,
} from '../src/services/personalPdfProtocol.ts';
import { publicationProvenanceBudget } from '../src/services/publicationProvenanceBudget.ts';
import { useAuthStore } from '../src/store/authStore.ts';

const studio = 'https://author.example.test';
const api = '/api/v1/publication/personal-pdf';
const origin = 'https://render.example.test:8443';
const account = { userId: randomUUID(), createdAt: '2026-01-01', lastActivityAt: '2026-01-01' };
const policy = { protocol: PERSONAL_PROTOCOL, mode: 'personal', userId: account.userId };
const settings = { origin, region: 'HU', price: '0', inputLimit: '16', outputLimit: '32', retention: '300', runtime: '120' };
const quote = personalCapabilities({ ...PERSONAL_LIMITS, region: 'HU' });
const secret = randomBytes(32);
const key = 'omipdf3_' + secret.toString('hex');
const html = '<p title="study">Árvíztűrő</p>';
const body = JSON.stringify({ html, fileName: PERSONAL_FILE });
const input = createHash('sha256').update(body).digest('hex');
const approval = { origin, input, approved: true };
const pdf = Buffer.from('%PDF-1.7\nSynthetic study\n%%EOF\n');
const output = createHash('sha256').update(pdf).digest('hex');

function fixture(t: TestContext, caller?: string) {
  const policyUrl = caller ? studio + api : api;
  const storage = caller ? nativeFixture(t, caller) : undefined;
  if (!caller) for (const [name, value] of [['location', new URL(studio)], ['isSecureContext', true]] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const session = useAuthStore.getState().session;
  useAuthStore.setState({ session: account });
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const responses = {
    policy: () => Response.json(policy),
    capabilities: () => Response.json(quote, caller ? { headers: { 'X-OMI-Native-Export': caller } } : {}),
    signedTerms: quote,
    onHead: () => {},
    onPut: () => {},
    onDelete: () => {},
  };
  const calls: string[] = [];
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    if (url === policyUrl) { calls.push('policy'); return responses.policy(); }
    if (url === origin + PERSONAL_PATH + '/capabilities') { calls.push('discover'); return responses.capabilities(); }
    const job = url.match(/\/jobs\/([a-f0-9]{32})/)?.[1];
    calls.push(init.method!);
    if (init.method === 'HEAD') {
      const issued = Math.floor(now / 1000);
      // Independent wire representation so a field dropped on both sides still fails.
      const admission = createHmac('sha256', secret).update(JSON.stringify([
        PERSONAL_PROTOCOL, 'admit', caller ?? studio, origin, responses.signedTerms, job, input, issued,
      ])).digest('hex');
      responses.onHead();
      return new Response(null, { status: 204, headers: { 'X-OMI-Compute-Admission': admission } });
    }
    if (init.method === 'PUT') {
      responses.onPut();
      return Response.json({ protocol: PERSONAL_PROTOCOL, job, input, status: 'completed', progress: 100, output });
    }
    if (init.method === 'GET' && url.endsWith('/artifact')) return new Response(pdf, { headers: {
      'Content-Length': String(pdf.length), 'Content-Type': 'application/pdf', 'X-OMI-Compute-Profile': quote.profile,
      'X-OMI-Compute-Job': job!, 'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': output,
      'X-OMI-PDF-Renderer': quote.renderer, 'X-OMI-PDF-Renderer-Version': quote.rendererVersion,
    } });
    if (init.method === 'DELETE') responses.onDelete();
    return new Response(null, { status: init.method === 'DELETE' ? 204 : 403 });
  });
  t.after(() => {
    useAuthStore.setState({ session });
    assert.equal(publicationProvenanceBudget.activeBuilds, 0);
    assert.equal(publicationProvenanceBudget.inputBytes, 0);
    for (const { url, init } of requests) {
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.body, init.method === 'PUT' ? body : undefined);
      const headers = new Headers(init.headers);
      assert.ok(!JSON.stringify([url, [...headers], init.body]).includes(secret.toString('hex')));
      if (url === policyUrl) {
        assert.equal(init.credentials, 'include');
        assert.equal(init.method, 'GET');
        if (caller) {
          assert.equal(headers.get('Authorization'), 'Bearer studio-test-only');
          assert.equal(headers.get('X-OMI-Native-Client'), '1');
        } else assert.deepEqual([...headers.keys()], ['accept']);
      } else {
        assert.equal(headers.has('X-OMI-Native-Client'), false);
        assert.ok(!JSON.stringify([...headers]).includes('studio-test-only'));
        assert.ok(url.startsWith(origin + PERSONAL_PATH + '/'));
        assert.equal(init.credentials, 'omit');
        assert.equal(init.referrerPolicy, 'no-referrer');
        if (url.endsWith('/capabilities')) assert.deepEqual([...headers.keys()], ['accept']);
      }
    }
  });
  return { storage, calls, responses, advance: (ms: number) => { now += ms; },
    prepare: (changes: Partial<typeof settings> = {}, source = html) =>
      (caller ? prepareNativePersonalPdf : preparePersonalPdf)(source, { ...settings, ...changes }, new AbortController().signal, () => {}) };
}

type Session = Awaited<ReturnType<typeof preparePersonalPdf>>;
const run = (s: Session, password = key, consent = approval) => s.run(consent, () => {}, password);

test('reject ambiguous prices, invalid resource limits and oversized UTF-8 input before discovery', async t => {
  const { calls, prepare } = fixture(t);
  for (const price of ['', 'NaN', 'Infinity', '-1', '1e1', '0.001', '1,1.0', '100.01']) {
    await assert.rejects(prepare({ price }), { reason: 'capability' });
  }
  for (const change of [{ inputLimit: '0' }, { inputLimit: '17' }, { outputLimit: '33' }, { outputLimit: '1.9' },
    { retention: '179' }, { retention: '301' }, { runtime: '14' }, { runtime: '121' }, { region: 'US' }]) {
    await assert.rejects(prepare(change), { reason: 'capability' });
  }
  await assert.rejects(prepare({ inputLimit: '1' }, 'é'.repeat(512 * 1024)), { reason: 'capability' });
  assert.deepEqual(calls, []);
});

test('both decimal separators accept exact EUR cents without float rounding or upward tolerance', async t => {
  const { prepare, responses } = fixture(t);
  for (const [price, costMicros] of [['0.29', 290_000], ['0,29', 290_000], ['1,2', 1_200_000], ['100', 100_000_000]] as const) {
    responses.capabilities = () => Response.json({ ...quote, costMicros });
    assert.equal((await prepare({ price })).capabilities.costMicros, costMicros);
    responses.capabilities = () => Response.json({ ...quote, costMicros: costMicros + 10_000 });
    await assert.rejects(prepare({ price }), { reason: 'capability' });
  }
});

test('a different account, deployment or ambiguous response cannot enable a personal destination', async t => {
  const { calls, prepare, responses } = fixture(t);
  for (const change of [{ userId: randomUUID() }, { mode: 'institutional' }, { protocol: 'old' }, { origin }]) {
    responses.policy = () => Response.json({ ...policy, ...change });
    await assert.rejects(prepare(), { reason: 'authorization' });
  }
  assert.deepEqual(calls, Array(4).fill('policy'));
});

test('unknown terms, unsupported fees and exceeded provider or user limits stop at discovery', async t => {
  const { calls, prepare, responses } = fixture(t);
  for (const change of [{ region: 'DE' }, { currency: 'USD' }, { costMicros: '0' }, { costMicros: 1 },
    { costMicros: -10_000 }, { maxInputBytes: Buffer.byteLength(body) - 1 }, { maxOutputBytes: 0 },
    { maxRenderSeconds: 12 }, { retentionSeconds: 179 }, { pricePerPage: 1 }, { rendererVersion: 'latest' },
    { protocol: 'other' }, { specimenOnly: true }, { jobsUrl: studio }]) {
    responses.capabilities = () => Response.json({ ...quote, ...change });
    await assert.rejects(prepare({ price: '1' }), { reason: 'capability' });
  }
  responses.capabilities = () => new Response('{"costMicros":800000,' + JSON.stringify(quote).slice(1), {
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(prepare(), { reason: 'capability' });
  responses.capabilities = () => Response.json(quote);
  for (const change of [{ runtime: '119' }, { retention: '299' }, { outputLimit: '31' }]) {
    await assert.rejects(prepare(change), { reason: 'capability' });
  }
  assert.ok(calls.every(call => call === 'policy' || call === 'discover'));
});

test('local review binds exact bytes, identity and origin, and rejects malformed keys before admission', async t => {
  const { prepare, calls } = fixture(t);
  const session = await prepare();
  assert.ok(Object.isFrozen(session) && Object.isFrozen(session.capabilities));
  assert.equal(session.bytes, Buffer.byteLength(body));
  assert.equal(session.input, input);
  assert.equal(await session.reviewCopy().text(), body);
  for (const change of [{ approved: false }, { input: output }, { origin: studio }]) {
    await assert.rejects(run(session, key, { ...approval, ...change }), { reason: 'consent' });
  }
  for (const invalid of ['', key + '\n', key.slice(1), key.replace('omipdf3_', 'omipdf1_')]) {
    await assert.rejects(run(await prepare(), invalid), { reason: 'authorization' });
  }
  assert.ok(!calls.includes('HEAD'));
});

test('proof for a different fee cannot admit the manuscript or authorize a second attempt', async t => {
  const { prepare, responses, calls } = fixture(t);
  responses.signedTerms = personalCapabilities({ ...quote, costMicros: 10_000 });
  const session = await prepare({ price: '1' });
  const attempt = run(session);
  await assert.rejects(run(session), { reason: 'consent' });
  await assert.rejects(attempt, { reason: 'authorization' });
  assert.throws(() => session.reviewCopy(), { reason: 'consent' });
  assert.deepEqual(calls, ['policy', 'discover', 'policy', 'discover', 'HEAD']);
});

test('a valid admission still checks the session and both deadlines immediately before transfer', async t => {
  const { prepare, responses, advance, calls } = fixture(t);
  responses.onHead = () => advance(30_000);
  await assert.rejects(run(await prepare()), { reason: 'authorization' });
  const session = await prepare();
  advance(119_000);
  responses.onHead = () => advance(1_000);
  await assert.rejects(run(session), { reason: 'consent' });
  responses.onHead = () => useAuthStore.setState({ session: { ...account, createdAt: 'new-session' } });
  await assert.rejects(run(await prepare()), { reason: 'consent' });
  assert.deepEqual(calls.filter(call => call !== 'policy' && call !== 'discover'), ['HEAD', 'HEAD', 'HEAD']);
});

test('admission binds the quoted terms even when they differ from the user caps, and exact byte limits pass', async t => {
  const { prepare, responses, calls } = fixture(t);
  responses.signedTerms = personalCapabilities({ ...quote, costMicros: 290_000, maxInputBytes: Buffer.byteLength(body),
    maxOutputBytes: pdf.length, maxRenderSeconds: 15, retentionSeconds: 180 });
  responses.capabilities = () => Response.json(Object.fromEntries(Object.entries(responses.signedTerms).reverse()));
  const result = await run(await prepare({ price: '0,30', inputLimit: '1', outputLimit: '1' }));
  assert.equal(result.sha256, output);
  assert.equal(result.cleanupConfirmed, true);
  assert.deepEqual(calls, ['policy', 'discover', 'policy', 'discover', 'HEAD', 'PUT', 'GET', 'DELETE']);
});

test('an otherwise valid PDF one byte over the agreed output limit is discarded and deleted', async t => {
  const { prepare, responses, calls } = fixture(t);
  responses.signedTerms = personalCapabilities({ ...quote, maxOutputBytes: pdf.length - 1 });
  responses.capabilities = () => Response.json(responses.signedTerms);
  await assert.rejects(run(await prepare()), { reason: 'integrity', cleanupConfirmed: true });
  assert.deepEqual(calls.slice(-4), ['HEAD', 'PUT', 'GET', 'DELETE']);
});

test('the agreed render deadline aborts delivery and still allows independent cleanup', async t => {
  const { prepare, responses, calls } = fixture(t);
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 15_000 ? timeout.signal : new AbortController().signal);
  responses.signedTerms = personalCapabilities({ ...quote, maxRenderSeconds: 15 });
  responses.capabilities = () => Response.json(responses.signedTerms);
  responses.onPut = () => timeout.abort(new DOMException('expired', 'TimeoutError'));
  await assert.rejects(run(await prepare({ runtime: '15' })), { reason: 'timeout', cleanupConfirmed: true });
  assert.deepEqual(calls.slice(-3), ['HEAD', 'PUT', 'DELETE']);
});

test('cleanup time does not consume the render budget after verification', async t => {
  const { prepare, responses, calls } = fixture(t);
  const timeout = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 15_000 ? timeout.signal : new AbortController().signal);
  responses.signedTerms = personalCapabilities({ ...quote, costMicros: 10_000, maxRenderSeconds: 15 });
  responses.capabilities = () => Response.json(responses.signedTerms);
  responses.onDelete = () => timeout.abort(new DOMException('expired', 'TimeoutError'));
  const ready = await run(await prepare({ price: '0,01', runtime: '15' }));
  assert.equal(ready.sha256, output);
  assert.equal(ready.cleanupConfirmed, true);
  assert.deepEqual(calls.slice(-4), ['HEAD', 'PUT', 'GET', 'DELETE']);
});

test('inspection returns terms only and never authorizes or caches a later export', async t => {
  const { calls, responses, prepare } = fixture(t);
  const offer = await inspectPersonalPdf(settings, new AbortController().signal);
  assert.deepEqual(offer, { origin, capabilities: quote, digest: null, environment: null });
  assert.equal(Object.isFrozen(offer), true);
  assert.deepEqual(calls, ['policy', 'discover']);
  responses.capabilities = () => Response.json({ ...quote, costMicros: 10_000 });
  await assert.rejects(prepare(), { reason: 'capability' });
  assert.deepEqual(calls, ['policy', 'discover', 'policy', 'discover']);
});

test('inspection enforces account policy, region, cost and timing without a PDF key', async t => {
  const { calls, responses } = fixture(t);
  const inspect = (changes = {}) => inspectPersonalPdf({ ...settings, ...changes }, new AbortController().signal);
  await assert.rejects(inspect({ origin: 'http://example.test' }), { reason: 'origin' });
  assert.deepEqual(calls, []);
  for (const changes of [{ region: 'DE' }, { runtime: '30' }, { retention: '200' }, { outputLimit: '8' }]) {
    await assert.rejects(inspect(changes), { reason: 'capability' });
  }
  responses.capabilities = () => Response.json({ ...quote, costMicros: 250_000 });
  await assert.rejects(inspect(), { reason: 'capability', bytes: undefined });
  assert.equal((await inspect({ price: '0,25' })).capabilities.costMicros, 250_000);
  responses.policy = () => Response.json(policy, { status: 403 });
  await assert.rejects(inspect(), { reason: 'authorization' });
  assert.deepEqual(calls, [...Array(6).fill(['policy', 'discover']).flat(), 'policy']);
});

test('inspection drops a delayed offer after a session change or cancellation', async t => {
  const { calls, responses } = fixture(t);
  const controller = new AbortController();
  responses.capabilities = () => {
    controller.abort();
    return Response.json(quote);
  };
  await assert.rejects(inspectPersonalPdf(settings, controller.signal));
  responses.capabilities = () => {
    useAuthStore.setState({ session: null });
    return Response.json(quote);
  };
  await assert.rejects(inspectPersonalPdf(settings, new AbortController().signal), { reason: 'consent' });
  assert.deepEqual(calls, ['policy', 'discover', 'policy', 'discover']);
});

function nativeFixture(t: TestContext, caller: string) {
  const values = new Map([['omi_native_session_token', 'studio-test-only'], ['omi_native_studio_api_origin', studio]]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  for (const [name, value] of [['location', new URL(caller)], ['localStorage', storage], ['isSecureContext', true]] as const) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const session = useAuthStore.getState().session;
  useAuthStore.setState({ session: account });
  t.after(() => useAuthStore.setState({ session }));
  return storage;
}

for (const caller of ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']) {
  test('native inspection limits Studio credentials to the selected API from ' + caller, async t => {
    nativeFixture(t, caller);
    const calls: string[] = [];
    const manifest = JSON.stringify({ protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli',
      rendererVersion: '11.0.4', fonts: [], iccProfiles: [] });
    const headers = { 'X-OMI-Compute-Environment': createHash('sha256').update(manifest).digest('hex'),
      'Content-Type': 'application/json' };
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      calls.push(url);
      const sent = new Headers(init.headers);
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      assert.equal(init.redirect, 'error');
      if (url === studio + api) {
        assert.equal(sent.get('Authorization'), 'Bearer studio-test-only');
        assert.equal(sent.get('X-OMI-Native-Client'), '1');
        return Response.json(policy);
      }
      assert.equal(init.credentials, 'omit');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.deepEqual([...sent.keys()], ['accept']);
      return url.endsWith('/environment') ? new Response(manifest, { headers }) : Response.json(quote, { headers });
    });
    const signal = new AbortController().signal;
    const offer = await inspectNativePersonalPdf(settings, signal);
    assert.deepEqual(offer.capabilities, quote);
    assert.equal(offer.environment?.digest, headers['X-OMI-Compute-Environment']);
    assert.ok(!('run' in offer));
    await assert.rejects(preparePersonalPdf(html, settings, signal, () => {}), { reason: 'authorization' });
    assert.deepEqual(calls, [studio + api, origin + PERSONAL_PATH + '/capabilities', origin + PERSONAL_PATH + '/environment']);
  });
}

test('native inspection refuses insecure Studio servers, self-routing and a server change during policy lookup', async t => {
  const storage = nativeFixture(t, 'tauri://localhost');
  const { persistNativeServerSelection } = await import('../src/platform/nativeServerSelection.ts');
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url);
    persistNativeServerSelection('https://another.example.test', storage);
    persistNativeServerSelection(studio, storage);
    return Response.json(policy);
  });
  const signal = new AbortController().signal;
  storage.setItem('omi_native_studio_api_origin', 'http://localhost:3001');
  await assert.rejects(inspectNativePersonalPdf(settings, signal), { reason: 'authorization' });
  storage.setItem('omi_native_studio_api_origin', studio);
  await assert.rejects(inspectNativePersonalPdf({ ...settings, origin: studio }, signal), { reason: 'origin' });
  await assert.rejects(inspectNativePersonalPdf(settings, signal));
  assert.deepEqual(calls, [studio + api]);
});

for (const caller of ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']) {
  test('native personal export binds one reviewed upload to ' + caller, async t => {
    const { prepare, calls } = fixture(t, caller);
    const session = await prepare();
    assert.equal(await session.reviewCopy().text(), body);
    assert.deepEqual(calls, ['policy', 'discover']);
    const result = await run(session);
    assert.equal(result.sha256, output);
    assert.equal(result.cleanupConfirmed, true);
    await assert.rejects(run(session), { reason: 'consent' });
    assert.deepEqual(calls, ['policy', 'discover', 'policy', 'discover', 'HEAD', 'PUT', 'GET', 'DELETE']);
  });
}

test('inspection-only, mismatched and revoked native access never start a job', async t => {
  const { prepare, calls, responses } = fixture(t, 'tauri://localhost');
  const session = await prepare();
  responses.capabilities = () => Response.json(quote);
  await assert.rejects(prepare(), { reason: 'authorization' });
  responses.capabilities = () => Response.json(quote, { headers: { 'X-OMI-Native-Export': 'https://tauri.localhost' } });
  await assert.rejects(run(session), { reason: 'authorization' });
  assert.ok(calls.every(call => call === 'policy' || call === 'discover'));
});

test('native server changes during admission invalidate approval even after switching back', async t => {
  const { prepare, responses, storage, calls } = fixture(t, 'tauri://localhost');
  const { persistNativeServerSelection } = await import('../src/platform/nativeServerSelection.ts');
  responses.onHead = () => {
    persistNativeServerSelection('https://other.example.test', storage);
    persistNativeServerSelection(studio, storage);
  };
  await assert.rejects(run(await prepare()), { reason: 'consent' });
  assert.equal(calls.at(-1), 'HEAD');
});
