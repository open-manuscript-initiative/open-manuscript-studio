import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageEditingError } from '../src/model/imageEditing.ts';
import { vectorizeRasterPixels } from '../src/services/rasterVectorization.ts';
import { buildRasterVectorization } from '../src/services/rasterVectorizationKernel.ts';
import {
  DEFAULT_RASTER_VECTORIZATION_OPTIONS, RASTER_VECTORIZATION_TIMEOUT_MS,
  type RasterVectorizationRequest, type RasterVectorizationReply,
} from '../src/services/rasterVectorizationProtocol.ts';
import type { LocalWorkerPort } from '../src/services/boundedLocalWorker.ts';

const request = (): RasterVectorizationRequest => ({ kind: 'raster-vectorization/1', width: 4, height: 4,
  sourceWidth: 40, sourceHeight: 40, rgba: new Uint8ClampedArray(Array.from({ length: 16 }, () => [255, 0, 0, 255]).flat()),
  options: { ...DEFAULT_RASTER_VECTORIZATION_OPTIONS, minArea: 0, smoothing: 0 } });

function workerFactory(reply?: (request: RasterVectorizationRequest) => unknown) {
  const state = { started: 0, terminated: 0, posted: [] as RasterVectorizationRequest[] };
  const factory = (): LocalWorkerPort<RasterVectorizationRequest> => {
    state.started++;
    const port: LocalWorkerPort<RasterVectorizationRequest> = { onmessage: null, onerror: null, onmessageerror: null,
      terminate() { state.terminated++; },
      postMessage(value) {
        state.posted.push(value);
        queueMicrotask(() => {
          if (!port.onmessage) return;
          const data = reply ? reply(value) : { kind: 'raster-vectorization/1', status: 'completed', result: buildRasterVectorization(value) };
          port.onmessage?.({ data } as MessageEvent);
        });
      },
    };
    return port;
  };
  return { factory, state };
}

const errorCode = (code: string) => (error: unknown) => error instanceof ImageEditingError && error.code === code;

test('worker output contains independently editable contours and retains the original viewport and input pixels', async () => {
  const input = request(), before = input.rgba.slice(), worker = workerFactory();
  const result = await vectorizeRasterPixels(input, { workerFactory: worker.factory });
  assert.equal(result.width, 40); assert.equal(result.height, 40);
  assert.equal(result.pathCount, 1);
  assert.match(result.svg, /<path\b/); assert.doesNotMatch(result.svg, /<image\b|data:image/);
  assert.deepEqual(input.rgba, before);
  assert.notEqual(worker.state.posted[0]!.rgba, input.rgba);
  assert.equal(worker.state.started, 1); assert.equal(worker.state.terminated, 1);
});

test('a caller cannot mutate pixels or settings after dispatch to change its queued trace', async () => {
  const input = request(), expected = buildRasterVectorization(input), worker = workerFactory();
  const operation = vectorizeRasterPixels(input, { workerFactory: worker.factory });
  input.rgba.fill(0); input.options.mode = 'monochrome';
  const result = await operation;
  assert.equal(result.svg, expected.svg);
});

test('malformed worker messages, active XML, embedded rasters and inconsistent output dimensions are rejected', async () => {
  const input = request();
  const valid = buildRasterVectorization(input);
  for (const result of [
    null,
    { ...valid, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script></svg>' },
    { ...valid, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><rect width="40" height="40"/></svg>' },
    { ...valid, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==" width="40" height="40"/></svg>' },
    { ...valid, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M0 0L10 0M20 20L30 20L30 30Z"/></svg>', nodeCount: 6 },
    { ...valid, width: 41 },
    { ...valid, svg: valid.svg.replace('viewBox="0 0 40 40"', 'viewBox="0 0 41 40"') },
    { ...valid, pathCount: valid.pathCount + 1 },
    { ...valid, nodeCount: valid.nodeCount + 1 },
  ]) {
    const worker = workerFactory(() => ({ kind: 'raster-vectorization/1', status: 'completed', result }));
    await assert.rejects(vectorizeRasterPixels(input, { workerFactory: worker.factory }));
    assert.equal(worker.state.terminated, 1);
  }
  // UTF-16 length alone would admit this otherwise valid SVG comment, whose
  // UTF-8 bytes exceed the trace's stricter 2 MiB limit.
  const unicode = workerFactory(() => ({ kind: 'raster-vectorization/1', status: 'completed', result: {
    ...valid, svg: valid.svg.replace('><path', `><!--${'€'.repeat(800_000)}--><path`),
  } }));
  await assert.rejects(vectorizeRasterPixels(input, { workerFactory: unicode.factory }), errorCode('output-limit'));
  assert.equal(unicode.state.terminated, 1);
});

test('invalid inputs never start a worker and declared worker failures remain meaningful', async () => {
  const worker = workerFactory();
  await assert.rejects(vectorizeRasterPixels({ ...request(), rgba: new Uint8ClampedArray(3) }, { workerFactory: worker.factory }));
  assert.equal(worker.state.started, 0);
  const failed = workerFactory(() => ({ kind: 'raster-vectorization/1', status: 'failed', code: 'output-limit',
    message: 'Too many contours. Increase noise removal.' } satisfies RasterVectorizationReply));
  await assert.rejects(vectorizeRasterPixels(request(), { workerFactory: failed.factory }), errorCode('output-limit'));
  assert.equal(failed.state.terminated, 1);
  await assert.rejects(vectorizeRasterPixels(request(), { workerFactory: () => { throw new Error('workers unavailable'); } }), errorCode('unsupported-browser'));
});

test('cancellation before or during a trace terminates ownership and cannot publish a stale result', async () => {
  const controller = new AbortController(), worker = workerFactory();
  const operation = vectorizeRasterPixels(request(), { signal: controller.signal, workerFactory: worker.factory });
  controller.abort();
  await assert.rejects(operation, errorCode('cancelled'));
  assert.equal(worker.state.terminated, 1);
  const already = workerFactory();
  await assert.rejects(vectorizeRasterPixels(request(), { signal: controller.signal, workerFactory: already.factory }), errorCode('cancelled'));
  assert.equal(already.state.started, 0);
});

test('a stalled worker reaches its deadline, is terminated and returns no partial artwork', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let terminated = 0;
  const operation = vectorizeRasterPixels(request(), { workerFactory: () => ({
    onmessage: null, onerror: null, onmessageerror: null, postMessage() {}, terminate() { terminated++; },
  }) });
  const rejection = assert.rejects(operation, errorCode('timeout'));
  t.mock.timers.tick(RASTER_VECTORIZATION_TIMEOUT_MS + 1);
  await rejection;
  assert.equal(terminated, 1);
});
