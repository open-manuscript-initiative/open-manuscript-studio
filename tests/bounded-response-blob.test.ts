import assert from 'node:assert/strict';
import test from 'node:test';
import { readBoundedResponseBlob } from '../src/services/boundedResponseBlob.ts';

function streamed(
  chunks: readonly Uint8Array[],
  headers: Record<string, string> = {},
  cancel?: () => void | Promise<void>,
) {
  let index = 0;
  const observed = { pulls: 0, cancellations: 0 };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      observed.pulls++;
      if (index < chunks.length) controller.enqueue(chunks[index++]!);
      else controller.close();
    },
    cancel() { observed.cancellations++; return cancel?.(); },
  }, { highWaterMark: 0 });
  return { response: new Response(body, { headers }), observed };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

async function rejectsPromptly(
  pending: Promise<unknown>,
  expected: RegExp | ((error: unknown) => boolean),
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Response rejection waited for cancellation to settle')), 500);
  });
  try { await assert.rejects(Promise.race([pending, deadline]), expected); }
  finally { clearTimeout(timer); }
}

test('bounded response preserves exact-limit UTF-8 bytes, sliced views and the media type', async () => {
  const text = 'Árvíz 😃';
  const bytes = new TextEncoder().encode(text);
  const padded = new Uint8Array(bytes.length + 4).fill(255);
  padded.set(bytes, 2);
  const { response } = streamed([
    padded.subarray(2, 3), new Uint8Array(), padded.subarray(3, 6), padded.subarray(6, bytes.length + 2),
  ], { 'content-type': 'text/plain;charset=utf-8', 'content-length': String(bytes.length) });
  const blob = await readBoundedResponseBlob(response, bytes.length);
  assert.equal(blob.type, 'text/plain;charset=utf-8');
  assert.equal(blob.size, bytes.length);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  assert.equal(await blob.text(), text);
  assert.equal(response.body?.locked, false);
});

test('missing, zero, understated and larger in-budget Content-Length do not replace the actual byte count', async () => {
  for (const header of [undefined, '0', '1', '0003', '5']) {
    const headers = header === undefined ? {} : { 'content-length': header };
    const { response } = streamed([Uint8Array.of(1), Uint8Array.of(2, 3)], headers);
    const blob = await readBoundedResponseBlob(response, 5);
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), Uint8Array.of(1, 2, 3));
    assert.equal(response.body?.locked, false);
  }
  const { response } = streamed([], { 'content-length': '0' });
  assert.equal((await readBoundedResponseBlob(response, 1)).size, 0);
  assert.equal(response.body?.locked, false);
});

test('invalid budgets and advertised response lengths are rejected before consuming the stream', async () => {
  for (const maxBytes of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const { response, observed } = streamed([Uint8Array.of(1)]);
    await assert.rejects(readBoundedResponseBlob(response, maxBytes), /budget|limit|length|size/i);
    assert.equal(observed.pulls, 0);
    assert.equal(response.body?.locked, false);
  }
  for (const value of ['', '-1', '+1', '1.5', '1e1', '2, 2', 'Infinity', '9007199254740992', '5']) {
    const { response, observed } = streamed([Uint8Array.of(1)], { 'content-length': value });
    await assert.rejects(readBoundedResponseBlob(response, 4), /length|limit|budget|size/i);
    assert.equal(observed.pulls, 0, `Unexpected body consumption for Content-Length ${JSON.stringify(value)}`);
    assert.equal(response.body?.locked, false);
  }
});

test('null and already owned response bodies are refused without releasing another reader', async () => {
  await assert.rejects(readBoundedResponseBlob(new Response(null), 4), /body|stream/i);
  const { response, observed } = streamed([Uint8Array.of(1)]);
  const owner = response.body!.getReader();
  try {
    await assert.rejects(readBoundedResponseBlob(response, 4), /body|stream|lock/i);
    assert.equal(observed.pulls, 0);
    assert.equal(response.body?.locked, true);
    assert.deepEqual((await owner.read()).value, Uint8Array.of(1));
  } finally { owner.releaseLock(); }
});

test('partially read or fully consumed responses cannot be reused as a suffix or empty artifact', async () => {
  for (const complete of [false, true]) {
    const { response, observed } = streamed([Uint8Array.of(1), Uint8Array.of(2)]);
    if (complete) await response.arrayBuffer();
    else {
      const reader = response.body!.getReader();
      await reader.read();
      reader.releaseLock();
    }
    const previousPulls = observed.pulls;
    const previousLock = response.body?.locked;
    await assert.rejects(readBoundedResponseBlob(response, 4), /body|stream/i);
    assert.equal(observed.pulls, previousPulls);
    assert.equal(response.body?.locked, previousLock);
  }
});

test('an oversized actual body is cancelled before later chunks even when its length header is absent or misleading', async () => {
  for (const header of [undefined, '0', '1']) {
    const headers = header === undefined ? {} : { 'content-length': header };
    const { response, observed } = streamed([
      Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5), Uint8Array.of(6),
    ], headers);
    await assert.rejects(readBoundedResponseBlob(response, 4), /limit|budget|length|size/i);
    assert.equal(observed.pulls, 2);
    assert.equal(observed.cancellations, 1);
    assert.equal(response.body?.locked, false);
  }
});

test('stored bytes remain correct when a producer reuses and mutates the same chunk buffer', async () => {
  const shared = new Uint8Array(4);
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index === 3) { controller.close(); return; }
      shared.set([255, index + 1, index + 2, 254]);
      controller.enqueue(shared.subarray(1, 3));
      index++;
    },
  }, { highWaterMark: 0 });
  const response = new Response(body, { headers: { 'content-type': 'application/pdf' } });
  const blob = await readBoundedResponseBlob(response, 6);
  shared.fill(0);
  assert.equal(blob.type, 'application/pdf');
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), Uint8Array.of(1, 2, 2, 3, 3, 4));
  assert.equal(body.locked, false);
});

test('one-byte chunks and empty chunks produce the same bounded artifact', async () => {
  const bytes = Uint8Array.from({ length: 2048 }, (_value, index) => index % 251);
  const chunks = Array.from(bytes, value => [new Uint8Array(), Uint8Array.of(value)]).flat();
  const { response } = streamed(chunks);
  const blob = await readBoundedResponseBlob(response, bytes.length);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  assert.equal(response.body?.locked, false);
});

test('mixed large and small chunks retain every byte up to an exact response budget', async () => {
  const bytes = Uint8Array.from({ length: 600_003 }, (_value, index) => index % 251);
  const { response } = streamed([
    bytes.subarray(0, 17), bytes.subarray(17, 510_001), bytes.subarray(510_001),
  ]);
  const blob = await readBoundedResponseBlob(response, bytes.length);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  assert.equal(response.body?.locked, false);
});

test('a stream error rejects with the transport error and releases its reader', async () => {
  const failure = new Error('Synthetic transport disconnected');
  let first = true;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (first) { first = false; controller.enqueue(Uint8Array.of(1)); }
      else controller.error(failure);
    },
  }, { highWaterMark: 0 });
  await assert.rejects(readBoundedResponseBlob(new Response(body), 4), error => error === failure);
  assert.equal(body.locked, false);
});

test('overflow rejection is not replaced or delayed by failed or never-settling cancellation', async () => {
  for (const cancel of [
    () => Promise.reject(new Error('Synthetic cancellation failed')),
    () => new Promise<void>(() => {}),
  ]) {
    const { response, observed } = streamed([Uint8Array.of(1, 2)], {}, cancel);
    await rejectsPromptly(readBoundedResponseBlob(response, 1), /limit|budget|length|size/i);
    assert.equal(observed.cancellations, 1);
    assert.equal(response.body?.locked, false);
  }
});

test('an already aborted signal preserves its reason without starting a body read', async () => {
  const controller = new AbortController();
  const reason = { cause: 'closed-document' };
  controller.abort(reason);
  const { response, observed } = streamed([Uint8Array.of(1)]);
  await assert.rejects(readBoundedResponseBlob(response, 4, controller.signal), error => error === reason);
  assert.equal(observed.pulls, 0);
  assert.equal(response.body?.locked, false);
});

test('abort interrupts a pending read and ignores cancellation failure or a never-settling cancellation', async () => {
  for (const cancel of [
    () => Promise.reject(new Error('Synthetic cancellation failed')),
    () => new Promise<void>(() => {}),
  ]) {
    const entered = deferred<void>();
    let cancellations = 0;
    const body = new ReadableStream<Uint8Array>({
      pull() { entered.resolve(); return new Promise<void>(() => {}); },
      cancel() { cancellations++; return cancel(); },
    }, { highWaterMark: 0 });
    const controller = new AbortController();
    const reason = new Error('Active export cancelled');
    const pending = readBoundedResponseBlob(new Response(body), 4, controller.signal);
    const rejected = rejectsPromptly(pending, error => error === reason);
    await entered.promise;
    controller.abort(reason);
    await rejected;
    assert.equal(cancellations, 1);
    assert.equal(body.locked, false);
  }
});
