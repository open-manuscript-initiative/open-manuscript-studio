import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageEditingError } from '../src/model/imageEditing.ts';
import { inspectVectorDocument, readVectorPath } from '../src/services/vectorDocumentEditing.ts';
import { applyVectorBoolean } from '../src/services/vectorBooleanOperations.ts';
import { buildVectorBoolean } from '../src/services/vectorBooleanKernel.ts';
import { validateVectorBooleanRequest, decodeVectorBooleanReply,
  type VectorBooleanRequest, type VectorBooleanOperation } from '../src/services/vectorBooleanProtocol.ts';
import type { LocalWorkerPort } from '../src/services/boundedLocalWorker.ts';

const rectangle = (x: number, y: number, width: number, height: number) => `M${x} ${y} L${x + width} ${y} L${x + width} ${y + height} L${x} ${y + height} Z`;
const request = (operation: VectorBooleanOperation, paths = [rectangle(0, 0, 10, 10), rectangle(5, 0, 10, 10)]): VectorBooleanRequest => ({
  kind: 'vector-boolean/1', operation, paths: paths.map(d => ({ d, matrix: [1, 0, 0, 1, 0, 0], fillRule: 'nonzero' })),
});
function signedArea(d: string): number {
  let area = 0, current = { x: 0, y: 0 }, start = current;
  for (const segment of readVectorPath(d)) {
    if (segment.command === 'M') { current = { x: segment.x!, y: segment.y! }; start = current; }
    else {
      assert.ok(['L', 'Z'].includes(segment.command), 'Area oracle is only for polygon fixtures');
      const end = segment.command === 'Z' ? start : { x: segment.x!, y: segment.y! };
      area += current.x * end.y - end.x * current.y; current = end;
    }
  }
  return Math.abs(area / 2);
}
const svg = (body: string, root = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100" ${root}>${body}</svg>`;
function workerFactory(reply?: (request: VectorBooleanRequest) => unknown) {
  const state = { started: 0, terminated: 0, requests: [] as VectorBooleanRequest[] };
  const factory = (): LocalWorkerPort<VectorBooleanRequest> => {
    state.started++;
    const port: LocalWorkerPort<VectorBooleanRequest> = { onmessage: null, onerror: null, onmessageerror: null,
      terminate() { state.terminated++; }, postMessage(request) {
        state.requests.push(request);
        queueMicrotask(() => {
          if (!port.onmessage) return;
          let data: unknown;
          try { data = reply ? reply(request) : { kind: 'vector-boolean/1', status: 'completed', d: buildVectorBoolean(request) }; }
          catch (error) { const failure = error as ImageEditingError; data = { kind: 'vector-boolean/1', status: 'failed', code: failure.code, message: failure.message }; }
          port.onmessage?.({ data } as MessageEvent);
        });
      },
    };
    return port;
  };
  return { factory, state };
}

test('union, intersection, subtraction, and exclusion preserve the expected filled area', () => {
  for (const [operation, area] of [['union', 150], ['intersection', 50], ['subtract', 50], ['exclude', 100]] as const) {
    const result = buildVectorBoolean(request(operation));
    assert.equal(signedArea(result), area, operation);
    assert.ok(readVectorPath(result).some(segment => segment.command === 'Z'));
  }
});

test('Boolean operations respect layer locks before creating a geometry worker', async () => {
  const source = svg('<g data-omi-vector-locked="true"><rect id="a" width="10" height="10"/><rect id="b" x="5" width="10" height="10"/></g>');
  const { factory, state } = workerFactory();
  await assert.rejects(applyVectorBoolean(source, ['a', 'b'], 'union', { workerFactory: factory }), /lock/i);
  assert.equal(state.started, 0);
});

test('Boolean subtraction preserves an interior hole and evenodd source contours keep their meaning', () => {
  const result = buildVectorBoolean(request('subtract', [rectangle(0, 0, 20, 20), rectangle(5, 5, 10, 10)]));
  assert.equal(signedArea(result), 300);
  assert.equal(readVectorPath(result).filter(segment => segment.command === 'M').length, 2);
  assert.equal(readVectorPath(result).filter(segment => segment.command === 'Z').length, 2);
  const evenodd = request('union', [rectangle(0, 0, 20, 20) + ' ' + rectangle(5, 5, 10, 10), rectangle(25, 0, 5, 5)]);
  evenodd.paths[0]!.fillRule = 'evenodd';
  assert.equal(signedArea(buildVectorBoolean(evenodd)), 325);
});

test('curved and transformed operands retain editable curves rather than flattened polygons', () => {
  const input = request('union', ['M10 0 A10 10 0 1 1 -10 0 A10 10 0 1 1 10 0 Z', rectangle(5, -5, 10, 10)]);
  input.paths[0]!.matrix = [2, 0, 0, 1, 40, 30];
  input.paths[1]!.matrix = [1, 0, 0, 1, 40, 30];
  const result = buildVectorBoolean(input), segments = readVectorPath(result);
  assert.ok(segments.some(segment => segment.command === 'C'));
  assert.ok(segments.length < 20);
  const bounds = inspectVectorDocument(svg(`<path id="result" d="${result}"/>`)).elements[0]!.bounds;
  assert.deepEqual(bounds, { x: 20, y: 20, width: 40, height: 20 });
});

test('disjoint intersection is a valid empty result', async () => {
  assert.equal(buildVectorBoolean(request('intersection', [rectangle(0, 0, 10, 10), rectangle(20, 0, 10, 10)])), '');
  const { factory } = workerFactory();
  const result = await applyVectorBoolean(svg('<rect id="a" width="10" height="10"/><rect id="b" x="20" width="10" height="10"/>'), ['a', 'b'], 'intersection', { workerFactory: factory });
  const objects = inspectVectorDocument(result).elements;
  assert.equal(objects.length, 1); assert.equal(objects[0]!.id, 'a'); assert.deepEqual(objects[0]!.path, []);
});

test('front shapes subtract from the backmost shape regardless of click-selection order', async () => {
  const source = svg('<rect id="back" width="20" height="20" fill="red"/><rect id="front" x="5" y="5" width="10" height="10" fill="blue"/>');
  const { factory, state } = workerFactory();
  const result = await applyVectorBoolean(source, ['front', 'back'], 'subtract', { workerFactory: factory });
  const objects = inspectVectorDocument(result).elements;
  assert.equal(objects.length, 1); assert.equal(objects[0]!.id, 'back'); assert.equal(objects[0]!.attributes.fill, 'red');
  assert.equal(signedArea(objects[0]!.attributes.d!), 300);
  assert.equal(state.started, 1); assert.equal(state.terminated, 1);
  assert.match(source, /id="front"/);
});

test('object and group transforms are applied once while the original base paint coordinate system survives', async () => {
  const source = svg('<style>.shift{transform:translate(5px,0px);fill:green}</style><g id="g" transform="translate(20 10) scale(2)"><rect class="shift" id="a" width="10" height="10"/><rect id="b" x="10" width="10" height="10"/></g>');
  const { factory } = workerFactory();
  const result = await applyVectorBoolean(source, ['a', 'b'], 'union', { workerFactory: factory });
  const object = inspectVectorDocument(result).elements.find(item => item.id === 'a')!;
  assert.deepEqual(object.bounds, { x: 30, y: 10, width: 30, height: 20 });
  assert.equal(object.attributes.fill, 'green');
  assert.equal(object.attributes.transform, 'matrix(1,0,0,1,5,0)');
  const scaled = svg('<rect id="a" width="10" height="10" transform="scale(2)" fill="red" stroke="blue" stroke-width="2" stroke-dasharray="3 2"/><rect id="b" x="10" width="20" height="20"/>');
  const union = await applyVectorBoolean(scaled, ['a', 'b'], 'union', { workerFactory: workerFactory().factory });
  const base = inspectVectorDocument(union).elements.find(item => item.id === 'a')!;
  assert.deepEqual(base.matrix, [2, 0, 0, 2, 0, 0]);
  assert.equal(base.attributes['stroke-width'], '2'); assert.equal(base.attributes['stroke-dasharray'], '3 2');
  assert.deepEqual(base.bounds, { x: 0, y: 0, width: 30, height: 20 });
});

test('open paths, missing fills, clips and excessive complexity cannot enter the geometry worker', async () => {
  assert.throws(() => validateVectorBooleanRequest(request('union', ['M0 0 L10 10', rectangle(0, 0, 10, 10)])), /Close/);
  assert.throws(() => validateVectorBooleanRequest(request('union', ['M0 0 ' + 'L1 1 '.repeat(4100) + 'Z', rectangle(0, 0, 1, 1)])), /too many/);
  for (const body of [
    '<rect id="a" width="10" height="10" fill="none"/><rect id="b" width="10" height="10"/>',
    '<defs><clipPath id="c"><rect width="10" height="10"/></clipPath></defs><rect id="a" width="10" height="10" clip-path="url(#c)"/><rect id="b" width="10" height="10"/>',
    '<g><rect id="a" width="10" height="10"/></g><rect id="b" width="10" height="10"/>',
  ]) {
    const { factory, state } = workerFactory();
    await assert.rejects(applyVectorBoolean(svg(body), ['a', 'b'], 'union', { workerFactory: factory }));
    assert.equal(state.started, 0);
  }
});

test('invalid worker output and cancellation retain the original independent shapes', async () => {
  const source = svg('<rect id="a" width="10" height="10"/><rect id="b" x="5" width="10" height="10"/>');
  const malicious = workerFactory(() => ({ kind: 'vector-boolean/1', status: 'completed', d: '<script>bad</script>' }));
  await assert.rejects(applyVectorBoolean(source, ['a', 'b'], 'union', { workerFactory: malicious.factory }));
  assert.equal(malicious.state.terminated, 1);
  const { factory, state } = workerFactory(), controller = new AbortController();
  const operation = applyVectorBoolean(source, ['a', 'b'], 'union', { signal: controller.signal, workerFactory: factory });
  controller.abort();
  await assert.rejects(operation, (error: unknown) => error instanceof ImageEditingError && error.code === 'cancelled');
  assert.equal(state.terminated, 1);
  assert.equal(inspectVectorDocument(source).elements.length, 2);
  assert.equal(decodeVectorBooleanReply({ kind: 'vector-boolean/1', status: 'completed', d: null }), undefined);
});
