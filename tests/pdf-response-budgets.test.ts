import assert from 'node:assert/strict';
import test from 'node:test';

import { readBoundedResponseBlob } from '../src/services/boundedResponseBlob.ts';
import { holdLocalResponse, LocalWorkstationQueue } from '../src/services/localWorkstationQueue.ts';
import type { PublicationProcessorSession } from '../src/services/publicationProcessor.ts';
import {
  inspectRenderedIssuePages,
  renderPdfArtifact,
  sliceRenderedIssuePdf,
} from '../src/services/vivliostylePdfApi.ts';

const MIB = 1024 * 1024;
const encode = (value: string) => new TextEncoder().encode(value);
const sourcePdf = new Blob(['%PDF-1.7\nSynthetic source\n%%EOF\n'], { type: 'application/pdf' });

function streamed(chunks: readonly Uint8Array[], init: ResponseInit = {}) {
  let pulls = 0;
  let cancellations = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[pulls++];
      if (chunk) controller.enqueue(chunk);
      else controller.close();
    },
    cancel() { cancellations++; },
  }, { highWaterMark: 0 });
  return {
    response: new Response(body, init),
    get pulls() { return pulls; },
    get cancellations() { return cancellations; },
  };
}

function processorReturning(response: Response) {
  const requests: Array<{ path: string; contentType: string; accept: string; body: BodyInit; signal?: AbortSignal }> = [];
  let currentChecks = 0;
  const processor: PublicationProcessorSession = {
    kind: 'workstation',
    assertCurrent() { currentChecks++; },
    async post(path, contentType, accept, body, signal) {
      requests.push({ path, contentType, accept, body, signal });
      assert.equal(requests.length, 1, 'a failed response must not be retried or rerouted');
      return response;
    },
  };
  return { processor, requests, get currentChecks() { return currentChecks; } };
}

test('render preserves exact PDF bytes, renderer identity and caller cancellation signal', async () => {
  const bytes = new Uint8Array([...encode('%PDF-1.7\n'), 0, 0xff, 0x80, ...encode('\n%%EOF\n')]);
  const stream = streamed([bytes.subarray(0, 3), bytes.subarray(3, 11), bytes.subarray(11)], {
    headers: {
      'Content-Type': 'application/pdf',
      'X-OMI-PDF-Renderer': 'synthetic-local-renderer',
      'X-OMI-PDF-Renderer-Version': '1.2.3',
    },
  });
  const session = processorReturning(stream.response);
  const controller = new AbortController();
  const result = await renderPdfArtifact('<p>Source</p>', 'source.pdf', controller.signal, session.processor);
  assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), bytes);
  assert.equal(result.blob.type, 'application/pdf');
  assert.equal(result.renderer, 'synthetic-local-renderer');
  assert.equal(result.rendererVersion, '1.2.3');
  assert.deepEqual(session.requests, [{
    path: '/render/pdf', contentType: 'application/json', accept: 'application/pdf',
    body: JSON.stringify({ html: '<p>Source</p>', fileName: 'source.pdf' }), signal: controller.signal,
  }]);
  assert.ok(session.currentChecks > 0);
  assert.equal(stream.cancellations, 0);
  assert.equal(stream.response.body!.locked, false);
});

test('render cancels at the actual 96 MiB PDF limit despite understated Content-Length', async () => {
  // Reuse a single eight-MiB input chunk; do not retain a giant test fixture.
  // The final chunk must remain unread once the first excess byte arrives.
  const chunk = new Uint8Array(8 * MIB);
  chunk.set(encode('%PDF-1.7\n'));
  const stream = streamed([...Array<Uint8Array>(12).fill(chunk), Uint8Array.of(0x61), chunk], {
    headers: { 'Content-Type': 'application/pdf', 'Content-Length': '1' },
  });
  const session = processorReturning(stream.response);
  await assert.rejects(renderPdfArtifact('<p>Source</p>', 'large.pdf', undefined, session.processor), /limit/i);
  assert.equal(stream.pulls, 13, 'stop after the first byte over 96 MiB');
  assert.equal(stream.cancellations, 1);
  assert.equal(stream.response.body!.locked, false);
  assert.equal(session.requests.length, 1);
});

test('slice delivery keeps the exact binary output and requested physical range', async () => {
  const bytes = new Uint8Array([...encode('%PDF-1.7\n'), 0xff, 0, ...encode('\n%%EOF\n')]);
  const stream = streamed([bytes.subarray(0, 5), bytes.subarray(5)], {
    headers: { 'Content-Type': 'application/pdf' },
  });
  const session = processorReturning(stream.response);
  const result = await sliceRenderedIssuePdf(sourcePdf, 2, 4, session.processor);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes);
  assert.equal(session.requests[0]!.path, '/slice/pdf?firstPage=2&lastPage=4');
  assert.equal(session.requests[0]!.body, sourcePdf);
  assert.equal(session.requests.length, 1);
  assert.ok(session.currentChecks > 0);
});

test('page inspection rejects an unknown-length response above its 16 MiB evidence limit', async () => {
  const chunk = new Uint8Array(8 * MIB).fill(0x20);
  const stream = streamed([chunk, chunk, Uint8Array.of(0x20), chunk], {
    headers: { 'Content-Type': 'application/json' },
  });
  const session = processorReturning(stream.response);
  await assert.rejects(inspectRenderedIssuePages(sourcePdf, session.processor), /limit/i);
  assert.equal(stream.pulls, 3);
  assert.equal(stream.cancellations, 1);
  assert.equal(stream.response.body!.locked, false);
  assert.equal(session.requests[0]!.path, '/inspect/pdf-pages');
  assert.equal(session.requests.length, 1);
});

test('bounded page inspection retains page order, empty pages and UTF-8 evidence', async () => {
  const pages = ['First physical page', '', 'Árvíztűrő tükörfúrógép — τρίτη σελίδα'];
  const bytes = encode(JSON.stringify({ pageCount: pages.length, pages }));
  const stream = streamed([bytes.subarray(0, bytes.length - 7), bytes.subarray(bytes.length - 7)], {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
  const session = processorReturning(stream.response);
  assert.deepEqual(await inspectRenderedIssuePages(sourcePdf, session.processor), pages);
  assert.equal(session.requests.length, 1);
  assert.ok(session.currentChecks > 0);
});

test('invalid success MIME types are cancelled before consuming PDF or page evidence', async t => {
  for (const kind of ['render', 'inspect'] as const) {
    await t.test(kind, async () => {
      const stream = streamed([encode('<html>Unexpected response</html>')], {
        headers: { 'Content-Type': 'text/html' },
      });
      const session = processorReturning(stream.response);
      const operation = kind === 'render'
        ? renderPdfArtifact('<p>Source</p>', 'source.pdf', undefined, session.processor)
        : inspectRenderedIssuePages(sourcePdf, session.processor);
      await assert.rejects(operation, /invalid.*response/i);
      assert.equal(stream.pulls, 0);
      assert.equal(stream.cancellations, 1);
      assert.equal(session.requests.length, 1);
    });
  }
});

test('oversized renderer error bodies are cancelled at 64 KiB with a stable HTTP fallback', async () => {
  const prefix = encode('{"error":{"message":"');
  const stream = streamed([prefix, new Uint8Array(64 * 1024).fill(0x61), encode('"}}')], {
    status: 503, headers: { 'Content-Type': 'application/json', 'Content-Length': '1' },
  });
  const session = processorReturning(stream.response);
  await assert.rejects(renderPdfArtifact('<p>Source</p>', 'source.pdf', undefined, session.processor), {
    message: 'PDF rendering failed with HTTP 503.',
  });
  assert.equal(stream.pulls, 2);
  assert.equal(stream.cancellations, 1);
  assert.equal(stream.response.body!.locked, false);
  assert.equal(session.requests.length, 1);
});

test('bounded renderer errors preserve valid messages and reject malformed error envelopes', async t => {
  for (const [body, expected] of [
    [JSON.stringify({ error: { message: 'Local renderer unavailable.' } }), 'Local renderer unavailable.'],
    ['not JSON', 'PDF rendering failed with HTTP 422.'],
    [JSON.stringify({ error: { message: { unexpected: 'object' } } }), 'PDF rendering failed with HTTP 422.'],
  ]) {
    await t.test(body, async () => {
      const stream = streamed([encode(body!)], { status: 422, headers: { 'Content-Type': 'application/json' } });
      const session = processorReturning(stream.response);
      await assert.rejects(renderPdfArtifact('<p>Source</p>', 'source.pdf', undefined, session.processor), { message: expected });
      assert.equal(session.requests.length, 1);
      assert.equal(stream.response.body!.locked, false);
    });
  }
});

test('aborting a stalled PDF or renderer error body preserves the caller abort reason', async t => {
  for (const status of [200, 503]) {
    await t.test(`HTTP ${status}`, { timeout: 2_000 }, async () => {
      let markReading!: () => void;
      const reading = new Promise<void>(resolve => { markReading = resolve; });
      let cancellations = 0;
      const response = new Response(new ReadableStream<Uint8Array>({
        pull() { markReading(); },
        cancel() { cancellations++; },
      }, { highWaterMark: 0 }), { status, headers: { 'Content-Type': status === 200 ? 'application/pdf' : 'application/json' } });
      const session = processorReturning(response);
      const controller = new AbortController();
      const reason = new DOMException('User cancelled this local export.', 'AbortError');
      const failed = assert.rejects(
        renderPdfArtifact('<p>Source</p>', 'source.pdf', controller.signal, session.processor),
        error => error === reason,
      );
      await reading;
      controller.abort(reason);
      await failed;
      assert.equal(cancellations, 1);
      assert.equal(response.body!.locked, false);
      assert.equal(session.requests.length, 1);
    });
  }
});

test('an oversized response releases the held workstation slot for the next local request', async () => {
  const queue = new LocalWorkstationQueue();
  queue.setEnabled(true);
  const release = await queue.acquire('render', 1);
  const next = queue.acquire('slice', 1);
  const stream = streamed([Uint8Array.of(1, 2, 3, 4), Uint8Array.of(5), Uint8Array.of(6)], {
    headers: { 'Content-Type': 'application/pdf' },
  });
  const held = holdLocalResponse(stream.response, release);
  assert.equal(queue.getSnapshot().active, 'render');
  await assert.rejects(readBoundedResponseBlob(held, 4), /limit/i);
  const releaseNext = await next;
  try {
    assert.equal(queue.getSnapshot().active, 'slice');
    assert.equal(queue.getSnapshot().waiting.length, 0);
    assert.equal(stream.cancellations, 1);
    assert.equal(held.body!.locked, false);
  } finally { releaseNext(); }
  assert.equal(queue.getSnapshot().active, null);
});
