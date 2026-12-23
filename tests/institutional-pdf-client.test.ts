import { simulateInstitutionalPdf } from '../src/services/institutionalPdfSimulation.ts';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { inspectInstitutionalPdf, prepareInstitutionalPdf, type InstitutionalPdfSession } from '../src/services/institutionalPdf.ts';
import {
  INSTITUTIONAL_FILE, INSTITUTIONAL_INPUT_BYTES, INSTITUTIONAL_PATH, INSTITUTIONAL_PROTOCOL,
  institutionalCapabilities,
} from '../src/services/institutionalPdfProtocol.ts';
import { publicationProvenanceBudget } from '../src/services/publicationProvenanceBudget.ts';
import { useAuthStore } from '../src/store/authStore.ts';

const origin = 'https://render.example.test';
const region = 'HU';
const userId = randomUUID();
const api = '/api/v1/publication/institutional-pdf';
const html = '<html><body>Intézményi kiadvány</body></html>';
const body = JSON.stringify({ html, fileName: INSTITUTIONAL_FILE });
const input = createHash('sha256').update(body).digest('hex');
const policy = { protocol: INSTITUTIONAL_PROTOCOL, origin, region, userId };
const capabilities = institutionalCapabilities(region);
const account = { userId, createdAt: '2026-01-01', lastActivityAt: '2026-01-01' };

function fixture(t: TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
  Object.defineProperty(globalThis, 'isSecureContext', { configurable: true, value: true });
  const session = useAuthStore.getState().session;
  useAuthStore.setState({ session: account });
  const controller = new AbortController();
  const calls: string[] = [];
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const responses = {
    policy: () => Response.json(policy),
    capabilities: () => Response.json(capabilities),
    grant: () => Response.json({ permit: Math.floor(now / 1000) + '.' + Buffer.alloc(64).toString('base64url') }),
    admission: () => new Response(null, { status: 204 }),
  };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const method = init.method!;
    calls.push(method + (url === api ? ' Studio' : ' provider'));
    if (url === api) return method === 'POST' ? responses.grant() : responses.policy();
    if (url === origin + INSTITUTIONAL_PATH + '/capabilities') return responses.capabilities();
    if (method === 'HEAD') return responses.admission();
    return new Response(null, { status: 403 });
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'isSecureContext', descriptor);
    else Reflect.deleteProperty(globalThis, 'isSecureContext');
    useAuthStore.setState({ session });
    assert.equal(publicationProvenanceBudget.activeBuilds, 0);
    assert.equal(publicationProvenanceBudget.inputBytes, 0);
  });
  return { calls, responses, controller, advance: (ms: number) => { now += ms; },
    prepare: (source = html) => prepareInstitutionalPdf(source, controller.signal, () => {}) };
}
const approval = { origin, input, approved: true };
const run = (s: InstitutionalPdfSession, consent = approval) => s.run(consent, () => {});

test('only signed-in users on a secure web client can discover a destination', async t => {
  const { calls, prepare } = fixture(t);
  useAuthStore.setState({ session: null });
  await assert.rejects(prepare(), { reason: 'authorization' });
  useAuthStore.setState({ session: account });
  Object.defineProperty(globalThis, 'isSecureContext', { value: false });
  await assert.rejects(prepare(), { reason: 'authorization' });
  assert.deepEqual(calls, []);
});

test('bound the actual serialized UTF-8 bytes before contacting either service', async t => {
  const { calls, prepare } = fixture(t);
  for (const source of ['', 'é'.repeat(INSTITUTIONAL_INPUT_BYTES / 2), '"'.repeat(INSTITUTIONAL_INPUT_BYTES / 2)]) {
    await assert.rejects(prepare(source), { reason: 'capability' });
  }
  assert.deepEqual(calls, []);
});

test('ambiguous Studio policy, identity mismatch, forbidden destinations and non-EU regions stop before discovery', async t => {
  const { responses, calls, prepare } = fixture(t);
  for (const change of [{ userId: randomUUID() }, { protocol: 'other' }, { origin: 'https://localhost' },
    { origin: origin + '/' }, { origin: 'https://studio.openmanuscript.org' }, { region: 'US' }, { region: 'hu' }, { token: 'other' }]) {
    responses.policy = () => Response.json({ ...policy, ...change });
    await assert.rejects(prepare());
  }
  assert.ok(calls.every(call => call === 'GET Studio'));
});

test('capability mismatches cannot grant a transfer', async t => {
  const { responses, calls, prepare } = fixture(t);
  for (const change of [{ region: 'DE' }, { costMicros: 1 }, { retentionSeconds: 301 }, { specimenOnly: true },
    { rendererVersion: 'latest' }, { maxInputBytes: 1 }, { url: 'https://elsewhere.test' }]) {
    responses.capabilities = () => Response.json({ ...capabilities, ...change });
    await assert.rejects(prepare(), { reason: 'capability' });
  }
  assert.ok(calls.every(call => call.startsWith('GET')));
});

test('consent binds exact bytes, identity and origin, expires and cannot be reused after a denial', async t => {
  const { responses, calls, prepare, advance } = fixture(t);
  const session = await prepare();
  assert.equal(session.bytes, Buffer.byteLength(body));
  assert.equal(session.input, input);
  assert.ok(Object.isFrozen(session) && Object.isFrozen(session.capabilities));
  for (const change of [{ approved: false }, { input: '0'.repeat(64) }, { origin: origin + '.test' }]) {
    await assert.rejects(run(session, { ...approval, ...change }), { reason: 'consent' });
  }
  advance(120_000);
  await assert.rejects(run(session), { reason: 'consent' });
  const stale = await prepare();
  useAuthStore.setState({ session: { ...account, createdAt: 'new-session' } });
  await assert.rejects(run(stale), { reason: 'consent' });
  assert.ok(calls.every(call => call.startsWith('GET')));
  const denied = await prepare();
  responses.grant = () => Response.json({}, { status: 403 });
  const attempt = run(denied);
  await assert.rejects(run(denied), { reason: 'consent' });
  await assert.rejects(attempt, { reason: 'authorization' });
  assert.deepEqual(calls.filter(call => !call.startsWith('GET')), ['POST Studio']);
});

test('malformed, stale, future or substituted permits stop before contacting the job endpoint', async t => {
  const { responses, calls, prepare } = fixture(t);
  for (const value of ['invalid', 'omipdf1_' + 'a'.repeat(64), ...[-30, 60].map(offset =>
    (Math.floor(Date.now() / 1000) + offset) + '.' + 'a'.repeat(86))]) {
    responses.grant = () => Response.json({ permit: value });
    await assert.rejects(run(await prepare()), { reason: 'authorization' });
  }
  assert.ok(calls.every(call => call === 'GET provider' || call.endsWith('Studio')));
});

test('a late preflight response cannot release a manuscript after permit expiry', async t => {
  const { responses, calls, advance, prepare } = fixture(t);
  responses.admission = () => { advance(31_000); return new Response(null, { status: 204 }); };
  await assert.rejects(run(await prepare()), { reason: 'authorization' });
  assert.deepEqual(calls, ['GET Studio', 'GET provider', 'POST Studio', 'HEAD provider']);
});

test('recheck the session after permit admission and before sending the source', async t => {
  const { responses, calls, prepare } = fixture(t);
  responses.admission = () => { useAuthStore.setState({ session: null }); return new Response(null, { status: 204 }); };
  await assert.rejects(run(await prepare()), { reason: 'consent' });
  assert.deepEqual(calls, ['GET Studio', 'GET provider', 'POST Studio', 'HEAD provider']);
});

test('institutional inspection grants no export authority and cannot outlive membership', async t => {
  const { calls, controller, responses, prepare } = fixture(t);
  const offer = await inspectInstitutionalPdf(controller.signal);
  assert.deepEqual(offer, { origin, capabilities, environment: null });
  assert.ok(Object.isFrozen(offer));
  assert.deepEqual(calls, ['GET Studio', 'GET provider']);
  responses.policy = () => Response.json({}, { status: 403 });
  await assert.rejects(prepare(), { reason: 'authorization' });
  assert.deepEqual(calls, ['GET Studio', 'GET provider', 'GET Studio']);
});

test('inspection rejects a different user, invalid policy and changed provider terms', async t => {
  const { calls, controller, responses } = fixture(t);
  const inspect = () => inspectInstitutionalPdf(controller.signal);
  for (const change of [{ userId: randomUUID() }, { region: 'US' }, { origin: 'http://example.test' }]) {
    responses.policy = () => Response.json({ ...policy, ...change });
    await assert.rejects(inspect());
  }
  assert.deepEqual(calls, Array(3).fill('GET Studio'));
  responses.policy = () => Response.json(policy);
  responses.capabilities = () => Response.json({ ...capabilities, costMicros: 1 });
  await assert.rejects(inspect(), { reason: 'capability' });
  assert.deepEqual(calls.slice(3), ['GET Studio', 'GET provider']);
});

test('inspection discards stale discovery on cancellation and account changes', async t => {
  const { calls, controller, responses } = fixture(t);
  responses.policy = () => {
    controller.abort();
    return Response.json(policy);
  };
  await assert.rejects(inspectInstitutionalPdf(controller.signal));
  assert.deepEqual(calls, ['GET Studio']);
  responses.policy = () => Response.json(policy);
  responses.capabilities = () => {
    useAuthStore.setState({ session: null });
    return Response.json(capabilities);
  };
  await assert.rejects(inspectInstitutionalPdf(new AbortController().signal), { reason: 'consent' });
  assert.deepEqual(calls, ['GET Studio', 'GET Studio', 'GET provider']);
});

test('offline simulation accepts only the built-in sample once without login or network', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  const trial = simulateInstitutionalPdf('success', new AbortController().signal);
  await assert.rejects(trial.approve(input), { reason: 'authorization' });
  const { blob, sha256 } = await trial.approve(trial.input);
  assert.equal(blob.type, 'application/pdf');
  assert.equal(createHash('sha256').update(Buffer.from(await blob.arrayBuffer())).digest('hex'), sha256);
  await assert.rejects(trial.approve(trial.input), { reason: 'authorization' });
  assert.equal(network.mock.callCount(), 0);
});

test('simulated membership, document permission, corruption and expiry cannot yield a PDF', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request'); });
  const controller = new AbortController();
  const { signal } = controller;
  assert.throws(() => simulateInstitutionalPdf('membership', signal), { reason: 'authorization' });
  for (const mode of ['permission', 'corrupt'] as const) {
    const trial = simulateInstitutionalPdf(mode, signal);
    await assert.rejects(trial.approve(trial.input), { reason: mode === 'corrupt' ? 'integrity' : 'authorization' });
  }
  const expired = simulateInstitutionalPdf('success', signal);
  t.mock.method(Date, 'now', () => expired.expiresAt);
  await assert.rejects(expired.approve(expired.input), { reason: 'authorization' });
  const cancelled = simulateInstitutionalPdf('success', signal);
  const pending = cancelled.approve(cancelled.input);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(network.mock.callCount(), 0);
  assert.equal(publicationProvenanceBudget.activeBuilds, 0);
});

test('duplicate or BOM-prefixed Studio compute coordination records stop before contacting a provider', async t => {
  const { responses, calls, prepare } = fixture(t);
  for (const raw of [
    '{"userId":"different",' + JSON.stringify(policy).slice(1),
    '{"user\\u0049d":"different",' + JSON.stringify(policy).slice(1),
    '\ufeff' + JSON.stringify(policy),
  ]) {
    calls.length = 0;
    responses.policy = () => new Response(raw, { headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(prepare());
    assert.deepEqual(calls, ['GET Studio']);
  }
});
