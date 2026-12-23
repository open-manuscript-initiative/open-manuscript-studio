import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { discoverPdfProbe, PdfProbeError, type ProbeProgress } from '../src/services/externalPdfProbe.ts';
import { PROBE_BODY, PROBE_CAPABILITIES, PROBE_PATH, PROBE_PROTOCOL, PROBE_MAX_BYTES } from '../src/services/pdfProviderProtocol.ts';
import { readComputeJsonRecord } from '../src/services/computeJsonRecord.ts';
import { publicationProvenanceBudget } from '../src/services/publicationProvenanceBudget.ts';

const origin = 'https://probe.example.test:8443';
const token = 'omipdf1_' + 'b'.repeat(64);
const input = sha(PROBE_BODY);
const pdf = Buffer.from('%PDF-1.7\nSynthetic test artifact\n%%EOF\n');
const output = sha(pdf);
function sha(bytes: string | Buffer) { return createHash('sha256').update(bytes).digest('hex'); }
function options() {
  return { token, approvedOrigin: origin, signal: new AbortController().signal, onProgress: (_state: ProbeProgress) => {} };
}
const discover = () => discoverPdfProbe(origin, new AbortController().signal);

type Step = 'capabilities' | 'submit' | 'status' | 'artifact' | 'delete';
function setup(t: TestContext, override?: (step: Step, job: string, init: RequestInit) => Response | undefined) {
  const calls: Step[] = [];
  const jobs: string[] = [];
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    const step: Step = url.endsWith('/capabilities') ? 'capabilities' : url.endsWith('/artifact') ? 'artifact'
      : init.method === 'PUT' ? 'submit' : init.method === 'DELETE' ? 'delete' : 'status';
    const job = url.match(/\/jobs\/([0-9a-f]{32})/)?.[1] ?? '';
    calls.push(step);
    if (step === 'submit') jobs.push(job);
    const response = override?.(step, job, init);
    if (response) return response;
    const common = { protocol: PROBE_PROTOCOL, input, job };
    switch (step) {
      case 'capabilities': return Response.json(PROBE_CAPABILITIES);
      case 'submit': return Response.json({ ...common, status: 'queued', progress: 0, output: null }, { status: 202 });
      case 'status': return Response.json({ ...common, status: 'completed', progress: 100, output });
      case 'delete': return new Response(null, { status: 204 });
      case 'artifact': return artifact(job);
    }
  });
  t.after(() => {
    assert.equal(publicationProvenanceBudget.activeBuilds, 0);
    assert.equal(publicationProvenanceBudget.inputBytes, 0);
    for (const { url, init } of requests) {
      assert.ok(url.startsWith(origin + PROBE_PATH + '/'));
      assert.ok(!url.includes(token));
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.mode, 'cors');
      assert.equal(init.body, init.method === 'PUT' ? PROBE_BODY : undefined);
      const headers = new Headers(init.headers);
      if (url.endsWith('/capabilities')) {
        assert.deepEqual([...headers.keys()], ['accept']);
        assert.equal(init.method, 'GET');
      } else {
        assert.equal(headers.get('Authorization'), 'Bearer ' + token);
        assert.equal(headers.get('X-OMI-Compute-Input'), input);
        assert.ok(!headers.has('cookie') && !headers.has('x-omi-native-client'));
      }
    }
  });
  return { calls, jobs, requests };
}

function artifact(job: string, extra: Record<string, string> = {}, bytes = pdf) {
  return new Response(bytes, { headers: {
    'Content-Type': 'application/pdf', 'Content-Length': String(bytes.length),
    'X-OMI-Compute-Profile': 'render-pdf/1', 'X-OMI-Compute-Job': job, 'X-OMI-Compute-Input': input,
    'X-OMI-Compute-Output': output, 'X-OMI-PDF-Renderer': 'vivliostyle-cli', 'X-OMI-PDF-Renderer-Version': '11.0.4',
    ...extra,
  } });
}

test('discovery rejects local, ambiguous, credentialed and Studio origins without contacting them', async t => {
  const { calls } = setup(t);
  for (const invalid of ['http://remote.test', 'https://localhost', 'https://a.localhost', 'https://worker.local',
    'https://127.0.0.1:8080', 'https://0x7f.1', 'https://[::1]', 'https://10.1.1.1', 'https://worker.internal',
    'https://studio.openmanuscript.org:443', 'https://studio.openmanuscript.org:9000', 'https://user:test@remote.test',
    'https://remote.test/path', 'https://remote.test/../', 'https://remote.test?', 'https://remote.test#',
    'https://remote.test.', 'https://remote.test:65536', 'https://remote.test:0', 'https://p%72obe.example.test',
    'https://xn--bad.example.test', 'https://tést.example', 'https://good.test\\@other.test']) {
    await assert.rejects(discoverPdfProbe(invalid, options().signal), { reason: 'origin' });
  }
  assert.deepEqual(calls, []);
});

test('no document or credential leaves on discovery, stale consent or a wrong key type', async t => {
  const { calls } = setup(t);
  const session = await discoverPdfProbe('HTTPS://PROBE.EXAMPLE.TEST:8443/', options().signal);
  assert.ok(Object.isFrozen(session) && Object.isFrozen(session.capabilities));
  assert.equal(session.origin, origin);
  await assert.rejects(session.run({ ...options(), approvedOrigin: 'https://different.test' }), { reason: 'consent' });
  await assert.rejects(session.run(options()), { reason: 'consent' });
  for (const wrong of ['studio_token', 'a'.repeat(64), token + '\n', 'Bearer ' + token]) {
    await assert.rejects((await discover()).run({ ...options(), token: wrong }), { reason: 'authorization' });
  }
  const expired = await discover();
  t.mock.method(Date, 'now', () => expired.expiresAt);
  await assert.rejects(expired.run(options()), { reason: 'consent' });
  assert.ok(calls.every(s => s === 'capabilities'));
});

test('unknown profiles, paid offers, changed limits and provider-supplied routes fail before approval', async t => {
  let response: Response;
  const { calls } = setup(t, () => response);
  for (const changes of [{ protocol: 'new' }, { operation: 'other' }, { specimenOnly: false }, { costMicros: 1 },
    { costMicros: '0' }, { retentionSeconds: 86400 }, { rendererVersion: 'latest' },
    { maxOutputBytes: PROBE_MAX_BYTES + 1 }, { jobsUrl: 'https://other.test/collect' }]) {
    response = Response.json({ ...PROBE_CAPABILITIES, ...changes });
    await assert.rejects(discover(), { reason: 'capability' });
  }
  for (response of [new Response('garbage'), Response.json({ x: 'x'.repeat(5000) }),
    Response.json(PROBE_CAPABILITIES, { status: 202 })]) {
    await assert.rejects(discover(), { reason: 'capability' });
  }
  assert.ok(calls.every(step => step === 'capabilities'));
});

test('duplicate provider capability keys cannot mask a paid or incompatible offer', async t => {
  const { calls } = setup(t, () => new Response('{"costMicros":90000,' + JSON.stringify(PROBE_CAPABILITIES).slice(1),
    { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(discover(), { reason: 'capability' });
  assert.deepEqual(calls, ['capabilities']);
});

test('reject duplicate fields even when a valid receipt would survive JSON decoding', async t => {
  let phase: Step = 'submit';
  let duplicate = '';
  const { calls } = setup(t, (step, job) => {
    if (step !== phase) return;
    const valid = JSON.stringify({ protocol: PROBE_PROTOCOL, job, input, status: 'completed', progress: 100, output });
    return new Response('{' + duplicate + ',' + valid.slice(1), { headers: { 'Content-Type': 'application/json' } });
  });
  for (phase of ['submit', 'status'] as const) {
    for (duplicate of ['"status":"failed"', '"input":"wrong"', '"output":null', '"j\\u006fb":"old"', '"progress":1']) {
      calls.length = 0;
      await assert.rejects((await discover()).run(options()), { reason: 'integrity', cleanupConfirmed: true });
      assert.deepEqual(calls, ['capabilities', 'submit', ...(phase === 'status' ? ['status'] : []), 'delete']);
    }
  }
});

test('removed jobs and rejected uploads expose only local error reasons', async t => {
  let phase: Step = 'submit';
  const { calls } = setup(t, step => step === phase
    ? new Response('private diagnostic', { status: phase === 'submit' ? 422 : 410 }) : undefined);
  for (phase of ['submit', 'status', 'artifact'] as const) {
    calls.length = 0;
    await assert.rejects((await discover()).run(options()), error =>
      error instanceof PdfProbeError && error.reason === (phase === 'submit' ? 'rejected' : 'removed') &&
      error.cleanupConfirmed === true && !error.message.includes('private diagnostic'));
    assert.equal(calls.filter(step => step === 'submit').length, 1);
    assert.equal(calls.at(-1), 'delete');
  }
});

test('one approval makes exactly one fixed submission, verifies the artifact and requests deletion', async t => {
  const { calls, jobs, requests } = setup(t);
  const session = await discover();
  const updates: ProbeProgress[] = [];
  const run = session.run({ ...options(), onProgress: value => updates.push(value) });
  await assert.rejects(session.run(options()), { reason: 'consent' });
  assert.deepEqual(await run, { bytes: pdf.length, sha256: output, cleanupConfirmed: true });
  assert.deepEqual(updates.map(x => x.status), ['submitting', 'queued', 'verifying', 'cleaning']);
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'artifact', 'delete']);
  assert.match(jobs[0], /^[a-f0-9]{32}$/);
  assert.ok(requests.slice(1).every(req => req.url.startsWith(origin + PROBE_PATH + '/jobs/' + jobs[0])));
  await (await discover()).run(options());
  assert.notEqual(jobs[0], jobs[1]);
});

test('an uncertain submission performs only one status lookup with the original ID, never a second PUT', async t => {
  const { calls, requests } = setup(t, step => {
    if (step === 'submit') throw new Error('transport private diagnostic');
  });
  const result = await (await discover()).run(options());
  assert.equal(result.sha256, output);
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'artifact', 'delete']);
  assert.equal(requests[1].url, requests[2].url);
});

test('a job that cannot be found after lost acknowledgement is not re-sent', async t => {
  const { calls } = setup(t, step => step === 'submit' ? new Response(null, { status: 503 })
    : step === 'status' ? new Response('private processor diagnostic', { status: 404 }) : undefined);
  await assert.rejects((await discover()).run(options()), { reason: 'failed', cleanupConfirmed: true });
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'delete']);
});

test('authorization denial and admission pressure never attempt artifact retrieval', async t => {
  let status = 401;
  const { calls } = setup(t, step => step === 'submit' ? new Response(token, { status }) : undefined);
  for (status of [401, 403, 429]) {
    await assert.rejects((await discover()).run(options()), error =>
      error instanceof PdfProbeError && error.reason === (status === 429 ? 'busy' : 'authorization') &&
      error.cleanupConfirmed === null && !error.message.includes(token));
  }
  assert.deepEqual(calls, ['capabilities', 'submit', 'capabilities', 'submit', 'capabilities', 'submit']);
});

test('untrusted receipts cannot substitute identities, regress phases, inject URLs or claim early completion', async t => {
  let changes: Record<string, unknown> = {};
  const { calls } = setup(t, (step, job) => {
    const running = { protocol: PROBE_PROTOCOL, job, input, status: 'running', progress: 40, output: null };
    if (step === 'submit') return Response.json(running);
    if (step === 'status') return Response.json({ ...running, ...changes });
  });
  for (changes of [{ status: 'queued' }, { progress: 39 }, { progress: 40.1 }, { progress: 100 },
    { protocol: 'other' }, { input: '0'.repeat(64) }, { job: 'old' }, { status: 'completed' },
    { status: 'completed', progress: 100, output: null }, { output }, { url: 'https://other.test' }]) {
    await assert.rejects((await discover()).run(options()), { reason: 'integrity', cleanupConfirmed: true });
  }
  assert.ok(!calls.includes('artifact'));
});

test('a verified completion cannot authorize changed PDF bytes, oversized streams or a substituted renderer', async t => {
  let mutate: (job: string) => Response;
  const { calls } = setup(t, (step, job) => step === 'artifact' ? mutate(job) : undefined);
  for (mutate of [
    job => artifact(job, { 'X-OMI-Compute-Output': '1'.repeat(64) }),
    job => artifact(job, { 'Content-Length': String(PROBE_MAX_BYTES + 1) }),
    job => artifact(job, { 'X-OMI-PDF-Renderer-Version': 'new' }),
    job => artifact(job, {}, Buffer.from('%PDF-1.7\nModified\n%%EOF\n')),
  ]) {
    await assert.rejects((await discover()).run(options()), { reason: 'integrity', cleanupConfirmed: true });
    assert.equal(calls.at(-1), 'delete');
  }
});

test('an interrupted verification still uses independent DELETE and never delivers late success', async t => {
  const controller = new AbortController();
  const { calls, requests } = setup(t, step => { if (step === 'artifact') controller.abort(); });
  await assert.rejects((await discover()).run({ ...options(), signal: controller.signal }),
    { reason: 'cancelled', cleanupConfirmed: true });
  assert.equal(calls.at(-1), 'delete');
  assert.equal(requests.at(-1)?.init.signal?.aborted, false);
});

test('a timeout aborts a blocked receipt body and releases the job even when deletion fails', async t => {
  const timeout = new AbortController();
  const { calls } = setup(t, step => {
    if (step === 'status') return new Response(new ReadableStream({ start() {
      queueMicrotask(() => timeout.abort(new DOMException('expired', 'TimeoutError')));
    } }), { headers: { 'Content-Type': 'application/json' } });
    if (step === 'delete') return new Response(null, { status: 503 });
  });
  await assert.rejects((await discover()).run({ ...options(), signal: timeout.signal }),
    { reason: 'timeout', cleanupConfirmed: false });
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'delete']);
});

test('failure to acknowledge removal remains visible even after successful verification', async t => {
  setup(t, step => step === 'delete' ? new Response(null, { status: 200 }) : undefined);
  const result = await (await discover()).run(options());
  assert.deepEqual(result, { bytes: pdf.length, sha256: output, cleanupConfirmed: false });
});

test('two temporary status failures keep the same approved job and emit no duplicate progress', async t => {
  const statuses = [502, 504];
  const { calls, requests } = setup(t, step => {
    if (step === 'status' && statuses.length) return new Response(null, { status: statuses.shift() });
  });
  const updates: ProbeProgress[] = [];
  const result = await (await discover()).run({ ...options(), onProgress: state => updates.push(state) });
  assert.equal(result.sha256, output);
  assert.equal(updates.filter(update => update.status === 'queued').length, 1);
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'status', 'status', 'artifact', 'delete']);
  assert.ok(requests.slice(2, 5).every(request => request.url === requests[1].url));
});

test('a successful poll does not replenish the retry budget', async t => {
  let polls = 0;
  const { calls } = setup(t, (step, job) => {
    if (step !== 'status') return;
    if (++polls === 2) return Response.json({ protocol: PROBE_PROTOCOL, job, input, status: 'running', progress: 10, output: null });
    return new Response(null, { status: 503 });
  });
  await assert.rejects((await discover()).run(options()), { reason: 'unavailable', cleanupConfirmed: true });
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'status', 'status', 'status', 'delete']);
});

test('status recovery preserves earlier progress when validating the next receipt', async t => {
  let polls = 0;
  const { calls } = setup(t, (step, job) => {
    if (step === 'status' && ++polls === 1) return new Response(null, { status: 502 });
    if (step === 'submit' || step === 'status') return Response.json({
      protocol: PROBE_PROTOCOL, job, input, status: 'running', progress: step === 'submit' ? 50 : 49, output: null,
    });
  });
  await assert.rejects((await discover()).run(options()), { reason: 'integrity', cleanupConfirmed: true });
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'status', 'delete']);
});

test('status recovery excludes ambiguous submission lookup, artifact, Retry-After and transport failures', async t => {
  let mode = '';
  const { calls } = setup(t, step => {
    if (mode === 'artifact') return step === 'artifact' ? new Response(null, { status: 502 }) : undefined;
    if (mode === 'uncertain' && step === 'submit') return new Response(null, { status: 502 });
    if (step !== 'status') return;
    if (mode === 'transport') throw new TypeError('fetch failed');
    if (mode === 'delay') return new Response(null, { status: 503, headers: { 'Retry-After': '60' } });
    return new Response(null, { status: mode === 'busy' ? 429 : mode === 'denied' ? 403 : 504 });
  });
  for (mode of ['uncertain', 'transport', 'delay', 'busy', 'denied', 'artifact']) {
    calls.length = 0;
    await assert.rejects((await discover()).run(options()), {
      reason: mode === 'busy' ? 'busy' : mode === 'denied' ? 'authorization' : 'unavailable', cleanupConfirmed: true,
    });
    assert.deepEqual(calls, ['capabilities', 'submit', 'status', ...(mode === 'artifact' ? ['artifact'] : []), 'delete']);
  }
});

test('cancellation during status backoff still attempts independent cleanup', async t => {
  const controller = new AbortController();
  const { calls } = setup(t, step => {
    if (step === 'status') {
      setTimeout(() => controller.abort(), 20);
      return new Response(null, { status: 503 });
    }
  });
  await assert.rejects((await discover()).run({ ...options(), signal: controller.signal }),
    { reason: 'cancelled', cleanupConfirmed: true });
  assert.deepEqual(calls, ['capabilities', 'submit', 'status', 'delete']);
});

test('strict compute records reject BOM, malformed UTF-8, nested values and non-finite numbers', async t => {
  let phase: Step = 'capabilities';
  let corrupt: (valid: string) => BodyInit;
  const { calls } = setup(t, (step, job) => {
    if (step !== phase) return;
    const valid = JSON.stringify(step === 'capabilities' ? PROBE_CAPABILITIES :
      { protocol: PROBE_PROTOCOL, job, input, status: 'completed', progress: 100, output });
    return new Response(corrupt(valid), { headers: { 'Content-Type': 'application/json' } });
  });
  for (corrupt of [
    (valid: string) => '\ufeff' + valid,
    (valid: string) => new Uint8Array([...Buffer.from(valid.slice(0, -1) + ',"bad":"'), 0xc3, 0x28, ...Buffer.from('"}')]),
    (valid: string) => valid.slice(0, -1) + ',"extra":{"x":1}}',
    (valid: string) => valid.slice(0, -1) + ',"extra":1e999}',
    (valid: string) => valid.includes('"costMicros":0')
      ? valid.replace('"costMicros":0', '"costMicros":1e-999')
      : valid.replace('"progress":100', '"progress":100.00000000000000001'),
  ]) {
    phase = 'capabilities';
    calls.length = 0;
    await assert.rejects(discover(), { reason: 'capability' });
    assert.deepEqual(calls, ['capabilities']);
    phase = 'submit';
    // Use a clean discovery, then change only the job receipt.
    calls.length = 0;
    const session = await discover();
    await assert.rejects(session.run(options()), { reason: 'integrity', cleanupConfirmed: true });
    assert.deepEqual(calls, ['capabilities', 'submit', 'delete']);
  }
});

test('compute record tokens accept escaped controls but refuse unescaped JSON controls', async () => {
  const signal = new AbortController().signal;
  const response = (raw: string) => new Response(raw, { headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(await readComputeJsonRecord(response(JSON.stringify({ value: 'a\tb,c' })), 4096, signal), { value: 'a\tb,c' });
  await assert.rejects(readComputeJsonRecord(response('{"value":"a\tb,c"}'), 4096, signal));
  await assert.rejects(readComputeJsonRecord(response('{"va\nlue":"x"}'), 4096, signal));
});
