import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { prepareInstitutionalPdf } from '../src/services/institutionalPdf.ts';
import { INSTITUTIONAL_PATH, institutionalCapabilities } from '../src/services/institutionalPdfProtocol.ts';
import { defaultPersonalPdfSettings, preparePersonalPdf } from '../src/services/personalPdf.ts';
import {
  PERSONAL_LIMITS, PERSONAL_PATH, personalCapabilities, personalProofMessage,
} from '../src/services/personalPdfProtocol.ts';
import { RemotePdfError } from '../src/services/remotePdfJob.ts';
import { useAuthStore } from '../src/store/authStore.ts';

const header = 'X-OMI-Compute-Environment';
const manifest = {
  protocol: 'omi-pdf-environment/1', renderer: 'vivliostyle-cli', rendererVersion: '11.0.4',
  fonts: [{ family: 'EB Garamond', versions: [65536] }],
  iccProfiles: [{ condition: 'fogra51', version: '4.3.0', sha256: 'a'.repeat(64) }],
};
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const report = JSON.stringify(manifest);
const digest = sha(report);
const changed = report.replace('EB Garamond', 'Noto Serif');
const replacement = sha(changed);
const studio = 'https://author.example.test';
const origin = 'https://render.example.test';
const region = 'HU';
const html = '<p>Árvíztűrő</p>';
const pdf = '%PDF-1.7\nSynthetic study\n%%EOF\n';
const output = sha(pdf);
const envHeaders = (value: string | null): Record<string, string> => value === null ? {} : { [header]: value };
const invalid = (e: unknown) => e instanceof RemotePdfError && (e.reason === 'capability' || e.reason === 'integrity');

type Kind = 'personal' | 'institutional';
function fixture(t: TestContext, kind: Kind) {
  for (const [name, value] of [['location', new URL(studio)], ['isSecureContext', true]] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const userId = randomUUID();
  const session = useAuthStore.getState().session;
  useAuthStore.setState({ session: { userId, createdAt: '2026-01-01', lastActivityAt: '2026-01-01' } });
  const api = '/api/v1/publication/' + kind + '-pdf';
  const personal = kind === 'personal';
  const base = origin + (personal ? PERSONAL_PATH : INSTITUTIONAL_PATH);
  const terms = personalCapabilities({ ...PERSONAL_LIMITS, region });
  const profile = personal ? terms : institutionalCapabilities(region);
  const { protocol } = profile;
  const secret = randomBytes(32);
  const controller = new AbortController();
  const responses = {
    advertised: digest as string | null,
    echo: digest as string | null,
    environment: () => Response.json(manifest, { headers: envHeaders(digest) }),
    preconditionFailed: '' as '' | 'HEAD' | 'PUT',
  };
  const calls: string[] = [];
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const method = init.method!;
    if (url === api) {
      calls.push(method === 'POST' ? 'permit' : 'policy');
      if (method === 'POST') return Response.json({ permit: Math.floor(Date.now() / 1000) + '.' + Buffer.alloc(64).toString('base64url') });
      return Response.json(personal ? { protocol, userId, mode: 'personal' } : { protocol, userId, origin, region });
    }
    if (url === base + '/capabilities') {
      calls.push('discover');
      return Response.json(profile, { headers: envHeaders(responses.advertised) });
    }
    if (url === base + '/environment') {
      calls.push('report');
      return responses.environment();
    }
    const job = url.match(/\/jobs\/([a-f0-9]{32})/)?.[1] ?? '';
    const headers = new Headers(init.headers);
    const input = headers.get('X-OMI-Compute-Input')!;
    calls.push(url.endsWith('/artifact') ? 'artifact' : method);
    if (method === responses.preconditionFailed) return new Response(null, { status: 412 });
    if (method === 'HEAD') {
      const proof = envHeaders(responses.echo);
      if (personal) {
        const issued = Number(headers.get('Authorization')!.match(/^Bearer omipdf3_(\d+)\./)?.[1]);
        proof['X-OMI-Compute-Admission'] = createHmac('sha256', secret)
          .update(personalProofMessage('admit', studio, origin, terms, job, input, issued)).digest('hex');
      }
      return new Response(null, { status: 204, headers: proof });
    }
    if (method === 'PUT') return Response.json({ protocol, job, input, status: 'queued', progress: 0, output: null }, { status: 202 });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.endsWith('/artifact')) return new Response(pdf, { headers: {
      'Content-Length': String(pdf.length), 'Content-Type': 'application/pdf', 'X-OMI-Compute-Profile': profile.profile,
      'X-OMI-Compute-Job': job, 'X-OMI-Compute-Input': input, 'X-OMI-Compute-Output': output,
      'X-OMI-PDF-Renderer': profile.renderer, 'X-OMI-PDF-Renderer-Version': profile.rendererVersion,
    } });
    return Response.json({ protocol, job, input, status: 'completed', progress: 100, output });
  });
  t.after(() => {
    useAuthStore.setState({ session });
    for (const { url, init } of requests) {
      const headers = new Headers(init.headers);
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      if (init.method !== 'HEAD' && init.method !== 'PUT') assert.equal(headers.get(header), null);
      if (url === api) {
        assert.doesNotMatch(String(init.body), /environment|Garamond|fogra51/i);
        assert.ok(!String(init.body).includes(digest));
        continue;
      }
      assert.ok(url.startsWith(base + '/'));
      assert.equal(init.credentials, 'omit');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.equal(init.mode, 'cors');
      if (!url.startsWith(base + '/jobs/')) {
        assert.equal(init.method, 'GET');
        assert.equal(init.body, undefined);
        assert.deepEqual([...headers.entries()], [['accept', 'application/json']]);
      }
    }
  });
  async function prepare() {
    return personal ? preparePersonalPdf(html, { ...defaultPersonalPdfSettings, origin, region }, controller.signal, () => {})
      : prepareInstitutionalPdf(html, controller.signal, () => {});
  }
  function submit(s: Awaited<ReturnType<typeof prepare>>, environmentDigest?: string) {
    const approval = { origin, input: s.input, approved: true, ...(environmentDigest !== undefined && { environmentDigest }) };
    return s.run(approval, () => {}, 'omipdf3_' + secret.toString('hex'));
  }
  return { calls, requests, responses, prepare, submit, controller };
}

for (const kind of ['personal', 'institutional'] as const) {
  for (const advertised of [digest, null]) {
    test(kind + (advertised ? ' pins a reviewed report only on admission and upload' : ' preserves legacy request paths and headers'), async t => {
      const { calls, requests, responses, prepare, submit } = fixture(t, kind);
      responses.advertised = responses.echo = advertised;
      const session = await prepare();
      if (advertised) {
        assert.ok(session.environment && Object.isFrozen(session.environment) && Object.isFrozen(session.environment.manifest));
        await assert.rejects(submit(session), { reason: 'consent' });
        const { declaration, ...review } = session.environment;
        assert.deepEqual(review, { digest, manifest });
        assert.deepEqual(Buffer.from(await declaration.arrayBuffer()), Buffer.from(report));
      } else assert.equal(session.environment, null);
      await assert.rejects(submit(session, replacement), { reason: 'consent' });
      const result = await submit(session, advertised ?? undefined);
      assert.equal(result.sha256, output);
      assert.deepEqual(calls, ['policy', 'discover', ...(advertised ? ['report'] : []),
        ...(kind === 'personal' ? ['policy', 'discover'] : ['permit']), 'HEAD', 'PUT', 'GET', 'artifact', 'DELETE']);
      for (const { init } of requests.filter(r => r.init.method === 'HEAD' || r.init.method === 'PUT')) {
        assert.equal(new Headers(init.headers).get(header), advertised);
      }
    });
  }

  test(kind + ' blocks unexposed, substituted and newly introduced admission headers before PUT', async t => {
    const { calls, responses, prepare, submit } = fixture(t, kind);
    for (const [advertised, echo] of [[digest, null], [digest, replacement], [null, digest]]) {
      responses.advertised = advertised;
      responses.echo = echo;
      const session = await prepare();
      await assert.rejects(submit(session, advertised ?? undefined), invalid);
      assert.equal(calls.at(-1), 'HEAD');
    }
    assert.ok(!calls.includes('PUT'));
  });
}

test('personal recheck rejects rollback, upgrade or substitution without downloading another report', async t => {
  const { calls, responses, prepare, submit } = fixture(t, 'personal');
  for (const [first, second] of [[digest, null], [null, digest], [digest, replacement]]) {
    responses.advertised = first;
    const session = await prepare();
    responses.advertised = second;
    await assert.rejects(submit(session, first ?? undefined), invalid);
    assert.deepEqual(calls.splice(0), ['policy', 'discover', ...(first ? ['report'] : []), 'policy', 'discover']);
  }
});

test('a provider rejecting the environment at HEAD or PUT never triggers resubmission or fallback', async t => {
  const { calls, responses, prepare, submit } = fixture(t, 'personal');
  for (const step of ['HEAD', 'PUT'] as const) {
    responses.preconditionFailed = step;
    await assert.rejects(submit(await prepare(), digest), {
      reason: 'capability', cleanupConfirmed: step === 'PUT' ? true : null,
    });
    assert.deepEqual(calls.splice(0), [
      'policy', 'discover', 'report', 'policy', 'discover', 'HEAD', ...(step === 'PUT' ? ['PUT', 'DELETE'] : []),
    ]);
  }
});

test('reject malformed or ambiguous environment advertisements before requesting a report', async t => {
  const { calls, responses, prepare } = fixture(t, 'institutional');
  for (const value of ['', digest.slice(1), digest.toUpperCase(), digest + ', ' + digest, 'https://other.example.test/report']) {
    responses.advertised = value;
    await assert.rejects(prepare(), invalid);
    assert.deepEqual(calls.splice(0), ['policy', 'discover']);
  }
});

test('a report larger than a capability response retains the digest of the original UTF-8 bytes including LF', async t => {
  const { responses, prepare } = fixture(t, 'institutional');
  const large = { ...manifest, fonts: Array.from({ length: 100 }, (_, i) => ({ family: 'Ékezetes betű ' + i, versions: [65536] })) };
  const { fonts, ...metadata } = large;
  const raw = JSON.stringify({ fonts, ...metadata }) + '\n';
  assert.ok(Buffer.byteLength(raw) > 4096);
  responses.advertised = sha(raw);
  responses.environment = () => new Response(raw, { headers: { 'Content-Type': 'application/json; charset=utf-8', [header]: sha(raw) } });
  const { environment } = await prepare();
  assert.ok(environment);
  const { declaration, ...review } = environment;
  assert.deepEqual(review, { digest: sha(raw), manifest: large });
  assert.equal(declaration.size, Buffer.byteLength(raw));
  assert.deepEqual(Buffer.from(await declaration.arrayBuffer()), Buffer.from(raw));
});

test('require a complete JSON report, matching exposed header, exact SHA-256 and valid manifest', async t => {
  const { calls, responses, prepare } = fixture(t, 'personal');
  const headers = { 'Content-Type': 'application/json', [header]: digest };
  for (const response of [
    Response.json(manifest),
    Response.json(manifest, { headers: envHeaders(replacement) }),
    new Response(changed, { headers }),
    new Response(changed, { headers: { ...headers, [header]: replacement } }),
    new Response(report, { status: 206, headers }),
    new Response(report, { headers: envHeaders(digest) }),
    new Response(report, { headers: { ...headers, 'Content-Length': '65537' } }),
  ]) {
    responses.environment = () => response;
    await assert.rejects(prepare(), invalid);
    assert.deepEqual(calls.splice(0), ['policy', 'discover', 'report']);
  }
  const malformed = JSON.stringify({ ...manifest, rendererVersion: 'latest' });
  responses.advertised = sha(malformed);
  responses.environment = () => new Response(malformed, { headers: { ...headers, [header]: sha(malformed) } });
  await assert.rejects(prepare(), invalid);
});

test('stop reading a chunked report beyond 64 KiB even without a declared length', async t => {
  const { responses, prepare } = fixture(t, 'personal');
  let cancelled = false;
  responses.environment = () => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(new Uint8Array(65_536));
      stream.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': 'application/json', [header]: digest } });
  await assert.rejects(prepare(), invalid);
  assert.ok(cancelled);
});

test('caller cancellation interrupts a pending environment read before permission or admission', async t => {
  const { responses, prepare, controller, calls } = fixture(t, 'institutional');
  let cancelled = false;
  responses.environment = () => new Response(new ReadableStream({
    pull() { setImmediate(() => controller.abort()); },
    cancel() { cancelled = true; },
  }), { headers: { 'Content-Type': 'application/json', [header]: digest } });
  await assert.rejects(prepare(), { reason: 'cancelled' });
  assert.ok(cancelled);
  assert.deepEqual(calls, ['policy', 'discover', 'report']);
});
