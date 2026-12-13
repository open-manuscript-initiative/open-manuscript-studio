import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { publicationProvenanceBudget as budget } from '../src/services/publicationProvenanceBudget.ts';
import { PDF_COMPUTE_PROFILE, workstationPdfProvider, type PdfJobBinding } from '../src/services/pdfComputeProvider.ts';
import { capturePublicationProcessor, clearPublicationProcessorSelection, connectWorkstation } from '../src/services/publicationProcessor.ts';
import { renderPdfArtifact } from '../src/services/vivliostylePdfApi.ts';
import { localWorkstationQueue } from '../src/services/localWorkstationQueue.ts';

const html = '<p>Árvíz 🌍 "idézet"\n</p>';
const fileName = 'próba.pdf';
const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([255, 0, 128]), Buffer.from('\n%%EOF\n')]);
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const noop = () => {};

function evidence(binding: PdfJobBinding) {
  return new Headers({
    'Content-Type': 'application/pdf', 'Content-Length': String(pdf.length),
    'X-OMI-PDF-Renderer': 'vivliostyle-cli', 'X-OMI-PDF-Renderer-Version': '11.0.4',
    'X-OMI-Compute-Profile': 'render-pdf/1', 'X-OMI-Compute-Job': binding.job,
    'X-OMI-Compute-Input': binding.input, 'X-OMI-Compute-Output': digest(pdf),
  });
}

function released() {
  assert.equal(budget.inputBytes, 0);
  assert.equal(budget.activeBuilds, 0);
  assert.equal(localWorkstationQueue.getSnapshot().active, null);
}

test('the verified result preserves the exact wire bytes and pinned renderer without retaining a job identity', async () => {
  const jobs = new Set<string>();
  const provider = workstationPdfProvider(PDF_COMPUTE_PROFILE, noop, async (body, binding, signal) => {
    assert.equal(body, JSON.stringify({ html, fileName }));
    assert.equal(binding.input, digest(body));
    assert.match(binding.job, /^[a-f0-9]{32}$/);
    jobs.add(binding.job);
    assert.ok(!signal.aborted);
    const stream = new ReadableStream({
      start(controller) {
        for (const byte of pdf) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    return new Response(stream, { headers: evidence(binding) });
  });
  assert.equal(provider.capabilities?.operation, 'renderPdf');
  assert.ok(Object.isFrozen(provider.capabilities));
  for (let i = 0; i < 2; i++) {
    const result = await provider.renderPdf(html, fileName);
    assert.deepEqual(Object.keys(result).sort(), ['blob', 'renderer', 'rendererVersion']);
    assert.equal(result.rendererVersion, '11.0.4');
    assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), pdf);
    released();
  }
  assert.equal(jobs.size, 2);
});

test('bad receipt metadata cancels the stream before reading, even if cancellation never settles', async () => {
  const changes = [
    ['X-OMI-Compute-Job', 'invalid'], ['X-OMI-Compute-Input', '0'.repeat(64)],
    ['X-OMI-Compute-Output', digest(pdf).toUpperCase()], ['X-OMI-Compute-Profile', 'render-pdf/2'],
    ['X-OMI-PDF-Renderer', 'other'], ['X-OMI-PDF-Renderer-Version', '11.0.3'],
    ['Content-Length', '1e2'], ['Content-Length', String(96 * 1024 * 1024 + 1)],
    ['Content-Type', 'text/html'],
  ];
  for (const [key, value] of changes) {
    for (const mode of ['missing', 'changed', 'duplicate']) {
      let cancelled = 0, reads = 0, submitted = 0;
      const provider = workstationPdfProvider(PDF_COMPUTE_PROFILE, noop, async (_body, binding) => {
        submitted++;
        const headers = evidence(binding);
        if (mode === 'missing') headers.delete(key);
        if (mode === 'changed') headers.set(key, value);
        if (mode === 'duplicate') headers.append(key, headers.get(key)!);
        return new Response(new ReadableStream({
          pull() { reads++; },
          cancel() { cancelled++; return new Promise<void>(() => {}); },
        }, { highWaterMark: 0 }), { headers });
      });
      await assert.rejects(provider.renderPdf(html, fileName), { reason: 'integrity' });
      assert.deepEqual([submitted, reads, cancelled], [1, 0, 1]);
      released();
    }
  }
});

test('short, excessive, corrupted and non-PDF payloads never become usable artifacts', async () => {
  const invalid = Buffer.alloc(pdf.length, 1);
  const partial = Buffer.from(pdf).fill(1, pdf.length - 6);
  for (const body of [pdf.subarray(0, -1), Buffer.concat([pdf, Buffer.of(0)]), Buffer.from(pdf).fill(1, 8, 10), invalid, partial]) {
    const provider = workstationPdfProvider(PDF_COMPUTE_PROFILE, noop, async (_input, binding) => {
      const headers = evidence(binding);
      if (body === invalid || body === partial) headers.set('X-OMI-Compute-Output', digest(body));
      return new Response(body, { headers });
    });
    await assert.rejects(provider.renderPdf(html, fileName), /response|verified/i);
    released();
  }
});

test('denial, busy, partial content and failures never reveal diagnostics or trigger retries', async () => {
  for (const [status, reason] of [[401, 'authorization'], [403, 'authorization'], [429, 'busy'], [206, 'integrity'], [503, 'failed']] as const) {
    let calls = 0;
    const provider = workstationPdfProvider(PDF_COMPUTE_PROFILE, noop, async (_body, binding) => {
      calls++;
      return new Response('private diagnostics', { status, headers: evidence(binding) });
    });
    await assert.rejects(provider.renderPdf(html, fileName), (error: Error & { reason: string }) =>
      error.reason === reason && !error.message.includes('private'));
    assert.equal(calls, 1);
    released();
  }
});

test('unsupported, oversized, cancelled and over-budget jobs fail before upload', async () => {
  const submit = async () => assert.fail('upload was not authorized');
  const unknown = workstationPdfProvider('unsupported', noop, submit);
  assert.equal(unknown.capabilities, null);
  await assert.rejects(unknown.renderPdf(html, fileName), { reason: 'unsupported' });
  const provider = workstationPdfProvider(PDF_COMPUTE_PROFILE, noop, submit);
  await assert.rejects(provider.renderPdf('á'.repeat(24 * 1024 * 1024 + 1), fileName), { reason: 'size' });
  await assert.rejects(provider.renderPdf('\u0000'.repeat(16 * 1024 * 1024), fileName), { reason: 'size' });
  await assert.rejects(provider.renderPdf(html, fileName, AbortSignal.abort()), { name: 'AbortError' });
  const reservation = budget.acquire();
  try {
    reservation.reserve(budget.limits.maxInputBytes);
    await assert.rejects(provider.renderPdf(html, fileName), { reason: 'busy' });
  } finally { reservation.release(); }
  released();
});

test('abort and destination changes during either digest invalidate the job and release the budget', async t => {
  const realDigest = crypto.subtle.digest.bind(crypto.subtle);
  for (const stage of [1, 2]) {
    for (const reason of ['abort', 'destination']) {
      let count = 0, submissions = 0, current = true;
      const controller = new AbortController();
      const mock = t.mock.method(crypto.subtle, 'digest', async (algorithm, bytes) => {
        const hash = await realDigest(algorithm, bytes);
        if (++count === stage) {
          if (reason === 'abort') controller.abort();
          else current = false;
        }
        return hash;
      });
      const provider = workstationPdfProvider(PDF_COMPUTE_PROFILE, () => {
        if (!current) throw new Error('selection changed');
      }, async (_body, binding) => {
        submissions++;
        return new Response(pdf, { headers: evidence(binding) });
      });
      try {
        await assert.rejects(provider.renderPdf(html, fileName, controller.signal),
          reason === 'abort' ? { name: 'AbortError' } : /selection changed/);
        assert.equal(submissions, stage - 1);
        released();
      } finally { mock.mock.restore(); }
    }
  }
});

test('a negotiated lease cannot be downgraded by raw POST, stale requests or re-pairing with the same code', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { removeItem: noop } });
  t.after(() => {
    clearPublicationProcessorSelection();
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  const code = 'a'.repeat(64), signal = AbortSignal.timeout(10_000);
  let paired = 0, jobs = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    if (url === 'http://127.0.0.1:43871/capability') {
      paired++;
      return new Response('omi-workstation-pdf/1', { headers: { 'X-OMI-Compute-Profile': PDF_COMPUTE_PROFILE } });
    }
    assert.equal(url, 'http://127.0.0.1:43871/render/pdf');
    jobs++;
    const headers = new Headers(init.headers);
    const receipt = evidence({ job: headers.get('X-OMI-Compute-Job')!, input: headers.get('X-OMI-Compute-Input')! });
    if (jobs === 1) receipt.delete('X-OMI-Compute-Output');
    return new Response(pdf, { headers: receipt });
  });
  await connectWorkstation(code, signal);
  const old = await capturePublicationProcessor();
  assert.ok(!JSON.stringify(old).includes(code));
  for (const path of ['/render/pdf', '/render/pdf?legacy', '/inspect/../render/pdf', '/other']) {
    await assert.rejects(old.post(path, 'application/json', 'application/pdf', '{}'), /unbound/);
  }
  await connectWorkstation(code, signal);
  await assert.rejects(renderPdfArtifact(html, fileName, signal, old), /destination changed/);
  assert.equal(jobs, 0);
  await assert.rejects(renderPdfArtifact(html, fileName, signal), { reason: 'integrity' });
  released();
  const valid = await renderPdfArtifact(html, fileName, signal);
  assert.deepEqual(Buffer.from(await valid.blob.arrayBuffer()), pdf);
  assert.deepEqual([paired, jobs], [2, 2]);
  released();
});

test('late discovery cannot replace a newer selection or restore a cleared pairing', async t => {
  const receive = Promise.withResolvers<Response>();
  t.mock.method(globalThis, 'fetch', () => receive.promise);
  const pending = connectWorkstation('a'.repeat(64), AbortSignal.timeout(10_000));
  clearPublicationProcessorSelection();
  receive.resolve(new Response('omi-workstation-pdf/1'));
  await assert.rejects(pending, /destination changed/);
});
