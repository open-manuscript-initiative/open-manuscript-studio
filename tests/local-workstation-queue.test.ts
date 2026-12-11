import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalWorkstationQueue, LocalQueueBusyError, LocalQueueLimitError, LOCAL_QUEUE_MAX_BYTES,
  localOperation, localQueueBody, holdLocalResponse } from '../src/services/localWorkstationQueue.ts';

test('local queue is opt-in, bounded and retains one active slot', async () => {
  const queue = new LocalWorkstationQueue();
  const first = await queue.acquire('render', 1);
  await assert.rejects(queue.acquire('jats', 1), LocalQueueBusyError);
  queue.setEnabled(true);
  const a = queue.acquire('jats', 1);
  const b = queue.acquire('epub', 1);
  const c = queue.acquire('slice', 1);
  const d = queue.acquire('inspect', 1);
  await assert.rejects(queue.acquire('press', 1), LocalQueueLimitError);
  assert.equal(queue.getSnapshot().active, 'render');
  assert.equal(queue.getSnapshot().waiting.length, 4);
  const rejected = [a,b,c,d].map(p => assert.rejects(p, {name:'AbortError'}));
  queue.setEnabled(false);
  await Promise.all(rejected);
  assert.equal(queue.getSnapshot().active, 'render');
  first();
  first();
  assert.equal(queue.getSnapshot().active, null);
  queue.setEnabled(true);
  queue.setPaused(true);
  const large = queue.acquire('render', LOCAL_QUEUE_MAX_BYTES);
  await assert.rejects(queue.acquire('jats', 1), LocalQueueLimitError);
  await assert.rejects(queue.acquire('jats', null), LocalQueueLimitError);
  const rejection = assert.rejects(large, {name:'AbortError'});
  queue.cancelWaiting();
  await rejection;
  assert.equal(queue.getSnapshot().waitingBytes, 0);
});

test('user priority, pause, FIFO within priority and cancellation govern waiting jobs only', async () => {
  const queue = new LocalWorkstationQueue();
  queue.setEnabled(true);
  const release = await queue.acquire('render', 10);
  const a = queue.acquire('jats', 1);
  const b = queue.acquire('press', 2);
  const c = queue.acquire('epub', 3);
  const d = queue.acquire('slice', 4);
  const ids = queue.getSnapshot().waiting.map(p => p.id);
  queue.setPriority(ids[2]!, 'high');
  queue.setPriority(ids[1]!, 'high');
  const removed = assert.rejects(d, {name:'AbortError'});
  queue.cancel(ids[3]!);
  await removed;
  queue.setPaused(true);
  release();
  assert.equal(queue.getSnapshot().active, null);
  assert.equal(queue.getSnapshot().waitingBytes, 6);
  queue.setPaused(false);
  const finishB = await b;
  assert.equal(queue.getSnapshot().active, 'press');
  finishB();
  const finishC = await c;
  assert.equal(queue.getSnapshot().active, 'epub');
  finishC();
  const finishA = await a;
  assert.equal(queue.getSnapshot().active, 'jats');
  finishA();
  assert.equal(queue.getSnapshot().active, null);
});

test('abort, bounded wait and selection invalidation discard pending requests', async () => {
  const queue = new LocalWorkstationQueue(20);
  queue.setEnabled(true);
  queue.setPaused(true);
  const controller = new AbortController();
  const aborting = queue.acquire('render', 1, controller.signal);
  const aborted = assert.rejects(aborting, {name:'AbortError'});
  controller.abort();
  await aborted;
  await assert.rejects(queue.acquire('slice', 1), {name:'TimeoutError'});
  const invalidated = queue.acquire('inspect', 1);
  const rejected = assert.rejects(invalidated, /destination changed/);
  queue.cancelWaiting(new Error('destination changed'));
  await rejected;
  assert.equal(queue.getSnapshot().waiting.length, 0);
  assert.equal(queue.getSnapshot().waitingBytes, 0);
});

test('request body bounds, immutable copies and fixed operation labels', () => {
  const original = new Uint8Array([0,1,2,3]);
  const captured = localQueueBody(original.subarray(1,3));
  original.fill(9);
  assert.equal(captured.bytes, 2);
  assert.deepEqual(captured.body, new Uint8Array([1,2]));
  assert.equal(localQueueBody('á').bytes, 3);
  assert.equal(localQueueBody(new Blob(['hello'])).bytes, 5);
  assert.equal(localQueueBody(new URLSearchParams('a=b')).bytes, null);
  assert.equal(localOperation('/slice/pdf?private=secret'), 'slice');
  assert.equal(localOperation('/unknown/private'), 'other');
});

test('response stream retains queue slot until delivered or cancelled', async () => {
  const queue = new LocalWorkstationQueue();
  queue.setEnabled(true);
  let producer: ReadableStreamDefaultController<Uint8Array> | undefined;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) { producer = controller; },
  }), {status:200, headers:{'Content-Type':'application/pdf','X-OMI-PDF-Renderer':'test'}});
  const held = holdLocalResponse(response, await queue.acquire('render', 1));
  const pending = queue.acquire('slice', 1);
  assert.equal(queue.getSnapshot().active, 'render');
  assert.equal(held.headers.get('X-OMI-PDF-Renderer'), 'test');
  const delivered = held.arrayBuffer();
  producer!.enqueue(new Uint8Array([1,2,3]));
  producer!.close();
  assert.deepEqual(new Uint8Array(await delivered), new Uint8Array([1,2,3]));
  const second = await pending;
  assert.equal(queue.getSnapshot().active, 'slice');
  let cancelled = false;
  const cancelledBody = holdLocalResponse(new Response(new ReadableStream({
    cancel() { cancelled = true; },
  })), second);
  await cancelledBody.body!.cancel();
  assert.equal(cancelled, true);
  assert.equal(queue.getSnapshot().active, null);
});

test('unconsumed and aborted response streams release their slot', async () => {
  const queue = new LocalWorkstationQueue();
  const signal = new AbortController();
  const response = holdLocalResponse(new Response(new ReadableStream({})),
    await queue.acquire('render', 1), signal.signal, 1000);
  const failed = assert.rejects(response.arrayBuffer(), {name:'AbortError'});
  signal.abort();
  await failed;
  assert.equal(queue.getSnapshot().active, null);
  const timeout = holdLocalResponse(new Response(new ReadableStream({})),
    await queue.acquire('render', 1), undefined, 20);
  await assert.rejects(timeout.arrayBuffer(), {name:'TimeoutError'});
  assert.equal(queue.getSnapshot().active, null);
  let released = 0;
  const empty = holdLocalResponse(new Response(null, {status:204}), () => { released++; });
  assert.equal(empty.status, 204);
  assert.equal(released, 1);
});


test('cancelling workstation admission does not cancel an already started operation', async () => {
  const queue = new LocalWorkstationQueue();
  queue.setEnabled(true);
  const release = await queue.acquire('render', 1);
  const wait = queue.beginAdmission();
  assert.equal(queue.getSnapshot().awaitingAdmission, true);
  queue.cancelWaiting(new Error('destination changed'));
  assert.equal(wait.signal.aborted, true);
  assert.match(String(wait.signal.reason), /destination changed/);
  wait.finish();
  assert.equal(queue.getSnapshot().awaitingAdmission, false);
  assert.equal(queue.getSnapshot().active, 'render');
  release();
  assert.equal(queue.getSnapshot().active, null);
});


test('active cancellation is scoped to the current tab transfer and does not poison the next job', async () => {
  const queue = new LocalWorkstationQueue();
  queue.setEnabled(true);
  const release = await queue.acquire('render', 1);
  const signal = queue.beginTransfer();
  assert.equal(queue.getSnapshot().activeCancellable, true);
  const next = queue.acquire('slice', 1);
  // Cancelling an admission/waiting operation must not affect an active transfer.
  queue.cancelAdmission();
  assert.equal(signal.aborted, false);
  let streamCancelled = false;
  const response = holdLocalResponse(new Response(new ReadableStream({
    cancel() { streamCancelled = true; },
  })), release, signal);
  const failed = assert.rejects(response.arrayBuffer(), {name:'AbortError'});
  queue.cancelActiveTransfer();
  await failed;
  assert.equal(signal.aborted, true);
  assert.equal(streamCancelled, true);
  const nextRelease = await next;
  const nextSignal = queue.beginTransfer();
  assert.equal(nextSignal.aborted, false);
  assert.equal(queue.getSnapshot().active, 'slice');
  queue.cancelWaiting();
  assert.equal(nextSignal.aborted, false);
  nextRelease();
  assert.equal(queue.getSnapshot().activeCancellable, false);
  assert.equal(queue.getSnapshot().active, null);
});
