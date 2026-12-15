import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageEditingError } from '../src/model/imageEditing.ts';
import { applyVectorDocumentEdit, inspectVectorDocument, readVectorPath } from '../src/services/vectorDocumentEditing.ts';
import { inspectSvgImage } from '../src/services/svgImageEditing.ts';
import { applyVectorPathOperation } from '../src/services/vectorPathOperations.ts';
import { closestEndpoints, locatePathPoint, pathCut, preparePathCanvas } from '../src/services/vectorPathCanvas.ts';
import { buildVectorPathOperation } from '../src/services/vectorPathOperationsKernel.ts';
import { decodeVectorPathOperationReply, type VectorPathOperationRequest, type VectorPathOperation } from '../src/services/vectorPathOperationsProtocol.ts';
import { getVectorPathOperationsCopy, vectorPathOperationError } from '../src/i18n/vectorPathOperations.ts';
import type { LocalWorkerPort } from '../src/services/boundedLocalWorker.ts';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">${body}</svg>`;
const line = '<path id="a" d="M0 0 L10 0" fill="none" stroke="black" stroke-width="2"/>';
const outline: VectorPathOperation = { type: 'stroke-to-path', tolerance: 0.01 };
const join: VectorPathOperation = { type: 'join', firstEndpoint: 'end', secondEndpoint: 'start' };
const offset: VectorPathOperation = { type: 'offset', distance: 2, join: 'miter', miterLimit: 4, tolerance: 0.01 };
function workerFactory(reply?: (request: VectorPathOperationRequest) => unknown, automatic = true) {
  const state = { started: 0, terminated: 0, requests: [] as VectorPathOperationRequest[],
    deliver: undefined as ((data?: unknown) => void) | undefined, ports: [] as LocalWorkerPort<VectorPathOperationRequest>[] };
  const factory = (): LocalWorkerPort<VectorPathOperationRequest> => {
    state.started++;
    const port: LocalWorkerPort<VectorPathOperationRequest> = { onmessage: null, onerror: null, onmessageerror: null,
      terminate() { state.terminated++; }, postMessage(request) {
        state.requests.push(request);
        const handler = port.onmessage!;
        state.deliver = (override?: unknown) => {
          let data: unknown;
          try { data = override ?? (reply ? reply(request) : { kind: 'vector-path-operation/1', status: 'completed', ...buildVectorPathOperation(request) }); }
          catch (error) { const failure = error as ImageEditingError; data = { kind: 'vector-path-operation/1', status: 'failed', code: failure.code, message: failure.message }; }
          handler({ data } as MessageEvent);
        };
        if (automatic) queueMicrotask(() => state.deliver!());
      },
    };
    state.ports.push(port); return port;
  };
  return { factory, state };
}
const near = (a: number, b: number, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance, `${a} should equal ${b}`);

test('joins operate in the first selected local frame while preserving group and object transforms once', async () => {
  const source = svg('<g id="layer" transform="translate(20 10) scale(2)"><path id="a" transform="translate(5 0)" d="M0 0 L10 0" fill="none" stroke="black"/>' +
    '<path id="b" transform="translate(20 0)" d="M0 0 Q5 8 10 0" fill="none" stroke="black"/></g>');
  const { factory, state } = workerFactory();
  const result = await applyVectorPathOperation(source, ['a', 'b'], join, { workerFactory: factory });
  const view = inspectVectorDocument(result), path = view.elements.find(item => item.id === 'a')!;
  assert.equal(view.elements.some(item => item.id === 'b'), false);
  assert.deepEqual(path.matrix, [2, 0, 0, 2, 30, 10]);
  assert.deepEqual(path.path, [{ command: 'M', x: 0, y: 0 }, { command: 'L', x: 10, y: 0 }, { command: 'L', x: 15, y: 0 },
    { command: 'Q', x1: 20, y1: 8, x: 25, y: 0 }]);
  assert.deepEqual(state.requests[0]!.paths[1]!.matrix, [1, 0, 0, 1, 15, 0]);
  assert.equal(path.attributes.stroke, 'black'); assert.equal(state.started, 1); assert.equal(state.terminated, 1);
  assert.match(source, /id="b"/, 'The source snapshot itself is immutable.');
});

test('split and break-apart results retain exact curves, original coordinate frame, IDs, and group opacity', async () => {
  const source = svg('<g id="parent" transform="scale(2 3)"><path id="a" data-omi-vector-name="Named curve" transform="translate(4 5)" opacity=".4" fill="none" stroke="blue" d="M0 0 C2 8 8 8 10 0 Q15 -5 20 0"><title id="title">Curve title</title></path></g>');
  const result = await applyVectorPathOperation(source, ['a'], { type: 'split', nodeIndex: 1 }, { workerFactory: workerFactory().factory });
  const view = inspectVectorDocument(result), group = view.elements.find(item => item.id === 'a')!, parts = view.elements.filter(item => item.parentId === 'a');
  assert.equal(group.tag, 'g'); assert.equal(group.attributes.opacity, '.4'); assert.equal(group.attributes['data-omi-vector-name'], 'Named curve');
  assert.equal(parts.length, 2); assert.equal(parts[0]!.path?.at(-1)?.command, 'C'); assert.equal(parts[1]!.path?.at(-1)?.command, 'Q');
  for (const part of parts) { assert.deepEqual(part.matrix, [2, 0, 0, 3, 8, 15]); assert.equal(part.attributes.opacity, '1'); assert.equal(part.attributes.stroke, 'blue'); }
  assert.match(result, /id="title"/); assert.match(result, /Curve title/);
  const compound = svg('<path id="a" fill-rule="evenodd" d="M0 0 H20 V20 H0 Z M5 5 H15 V15 H5 Z"/>');
  const separated = inspectVectorDocument(await applyVectorPathOperation(compound, ['a'], { type: 'break-apart' }, { workerFactory: workerFactory().factory }));
  assert.equal(separated.elements.filter(item => item.tag === 'path').length, 2);
  assert.equal(new Set(separated.elements.map(item => item.id)).size, separated.elements.length);
});

test('stroke outlines preserve both paints, paint order, inherited CSS, group opacity, and nonuniform transforms', async () => {
  const source = svg('<style>g{fill:lime;stroke:orange;opacity:.2;transform:translate(70px,0px)} path{fill:blue;stroke:red;stroke-width:2;opacity:.5}</style>' +
    '<g id="parent" style="transform:matrix(2,0,.5,3,20,10);opacity:.7"><path id="a" d="M0 0 H10 V10 H0 Z" paint-order="stroke fill" ' +
    'style="transform:translate(3px,4px);stroke-opacity:.4;fill-opacity:.6"/></g>');
  const original = inspectVectorDocument(source).elements.find(item => item.id === 'a')!;
  const { factory, state } = workerFactory();
  const result = await applyVectorPathOperation(source, ['a'], outline, { workerFactory: factory });
  const view = inspectVectorDocument(result), group = view.elements.find(item => item.id === 'a')!, children = view.elements.filter(item => item.parentId === 'a');
  assert.equal(children.length, 2); assert.equal(group.tag, 'g'); assert.equal(group.attributes.opacity, '.5');
  assert.equal(children[0]!.attributes.fill, 'red'); assert.equal(children[0]!.attributes['fill-opacity'], '.4');
  assert.equal(children[1]!.attributes.fill, 'blue'); assert.equal(children[1]!.attributes['fill-opacity'], '.6');
  assert.deepEqual(children[1]!.path, original.path);
  for (const child of children) { assert.deepEqual(child.matrix, original.matrix); assert.equal(child.attributes.stroke, 'none'); assert.equal(child.attributes.opacity, '1'); }
  assert.equal(view.elements.find(item => item.id === 'parent')!.attributes.opacity, '.7');
  assert.equal(group.attributes['data-omi-path-tolerance'], '0.01');
  assert.deepEqual(state.requests[0]!.paths[0]!.matrix, [1, 0, 0, 1, 0, 0]);
  assert.equal(state.requests[0]!.paths[0]!.stroke?.width, 2);
  assert.equal(readVectorPath(children[0]!.attributes.d!).filter(segment => segment.command === 'M').length, 2, 'The stroke has a hollow center.');
  assert.doesNotMatch(result, /<image\b/); inspectSvgImage(new TextEncoder().encode(result));
});

test('outlining accepts physical stroke units, odd dashes, currentColor and user-space gradients without moving paint', async () => {
  const source = svg('<defs><linearGradient id="base" gradientUnits="userSpaceOnUse" x1="0" x2="10"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>' +
    '<linearGradient id="paint" href="#base"/></defs><g color="green"><path id="a" d="M0 0 L10 0" fill="none" stroke="url(#paint)" stroke-width="1.5pt" stroke-dasharray="1pt 2px 3" stroke-dashoffset="-.5pt"/></g>');
  const { factory, state } = workerFactory();
  const result = await applyVectorPathOperation(source, ['a'], outline, { workerFactory: factory });
  const geometry = state.requests[0]!.paths[0]!.stroke!;
  near(geometry.width, 2); near(geometry.dashArray[0]!, 4 / 3); near(geometry.dashOffset, -2 / 3);
  assert.equal(inspectVectorDocument(result).elements.find(item => item.tag === 'path')!.attributes.fill, 'url(#paint)');
  const color = await applyVectorPathOperation(svg('<g color="red"><path id="a" color="blue" d="M0 0 L10 0" fill="none" stroke="currentColor"/></g>'), ['a'], outline, { workerFactory: workerFactory().factory });
  assert.equal(inspectVectorDocument(color).elements.find(item => item.tag === 'path')!.attributes.fill, 'blue');
});

test('offsets retain the base transform, stable paint and local distance while normalizing hole winding', async () => {
  const source = svg('<g transform="translate(30 20)"><path id="a" transform="scale(2 3)" fill="blue" fill-rule="evenodd" d="M0 0 H20 V20 H0 Z M5 5 H15 V15 H5 Z"/></g>');
  const result = await applyVectorPathOperation(source, ['a'], offset, { workerFactory: workerFactory().factory });
  const path = inspectVectorDocument(result).elements.find(item => item.id === 'a')!;
  assert.deepEqual(path.matrix, [2, 0, 0, 3, 30, 20]); assert.equal(path.attributes.fill, 'blue'); assert.equal(path.attributes['fill-rule'], 'nonzero');
  assert.deepEqual(path.bounds, { x: 26, y: 14, width: 48, height: 72 });
  assert.equal(path.attributes['data-omi-path-operation'], 'offset');
  const empty = await applyVectorPathOperation(svg('<rect id="a" width="2" height="2"/>'), ['a'], { ...offset, distance: -3 }, { workerFactory: workerFactory().factory });
  assert.deepEqual(inspectVectorDocument(empty).elements.find(item => item.id === 'a')!.path, []);
});

test('locks, hidden layers, incoming refs and unsafe painting reject before a worker is created', async () => {
  const cases: { body: string; operation?: VectorPathOperation; expected: RegExp }[] = [
    { body: `<g data-omi-vector-locked="true">${line}</g>`, expected: /locked|lock/i },
    { body: `<g display="none">${line}</g>`, expected: /hidden|visible|show/i },
    { body: `${line}<use href="#a" x="20"/>`, expected: /referenc/ },
    { body: `${line}<text><textPath href="#a">Text</textPath></text>`, expected: /referenc/ },
    { body: `<defs><clipPath id="c"><use href="#a"/></clipPath></defs>${line}`, expected: /referenc/ },
    { body: line.replace('stroke-width="2"', 'stroke-width="10%"'), expected: /absolute/ },
    { body: line.replace('stroke-width="2"', 'stroke-width="2" vector-effect="non-scaling-stroke"'), expected: /non-scaling/ },
    { body: line.replace('stroke-width="2"', 'stroke-width="2" pathLength="100"'), expected: /pathLength/ },
    { body: line.replace('stroke-width="2"', 'stroke-width="2" stroke-dasharray="1em 2"'), expected: /absolute/ },
    { body: '<defs><linearGradient id="p"><stop offset="0" stop-color="red"/></linearGradient></defs>' + line.replace('stroke="black"', 'stroke="url(#p)"'), expected: /bounding box/ },
    { body: '<defs><pattern id="p" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="1" height="1"/></pattern></defs>' + line.replace('stroke="black"', 'stroke="url(#p)"'), expected: /Patterns/ },
    { body: '<defs><clipPath id="c"><rect width="10" height="10"/></clipPath></defs>' + line.replace('stroke-width="2"', 'stroke-width="2" clip-path="url(#c)"'), expected: /clips/ },
    { body: '<defs><marker id="m" markerWidth="2" markerHeight="2"><path d="M0 0 L1 1"/></marker></defs>' + line.replace('stroke-width="2"', 'stroke-width="2" marker-end="url(#m)"'), expected: /markers/ },
    { body: line.replace('stroke-width="2"', 'stroke-width="2" stroke-dasharray="2 1"'), operation: { type: 'close' }, expected: /dash phase/ },
    { body: line, operation: offset, expected: /fill/ },
  ];
  for (const { body, operation = outline, expected } of cases) {
    const { factory, state } = workerFactory();
    await assert.rejects(applyVectorPathOperation(svg(body), ['a'], operation, { workerFactory: factory }), expected, body);
    assert.equal(state.started, 0, body);
  }
});

test('joins reject incompatible transforms, paints, stacking order and referenced disappearing IDs', async () => {
  const second = '<path id="b" d="M20 0 L30 0" fill="none" stroke="black" stroke-width="2"/>';
  for (const [body, expected] of [
    [line + second.replace('id="b"', 'id="b" transform="scale(2)"'), /scale their strokes/],
    [line + second.replace('stroke="black"', 'stroke="red"'), /matching/],
    [line + '<rect id="middle" width="5" height="5"/>' + second, /stacking/],
    [line + `<g>${second}</g>`, /same group/],
    [line + second + '<use href="#b"/>', /referenc/],
  ] as const) {
    const { factory, state } = workerFactory();
    await assert.rejects(applyVectorPathOperation(svg(body), ['a', 'b'], join, { workerFactory: factory }), expected);
    assert.equal(state.started, 0);
  }
});

test('reply decoding bounds command types, coordinates, counts, metadata and failure messages', () => {
  const valid = { kind: 'vector-path-operation/1', status: 'completed', operation: 'offset', approximate: true, tolerance: 0.01, paths: ['M0 0 L1 0 L1 1 Z'] };
  assert.ok(decodeVectorPathOperationReply(valid));
  for (const invalid of [
    null, {}, { ...valid, kind: 'other' }, { ...valid, approximate: false }, { ...valid, tolerance: NaN }, { ...valid, tolerance: 0 },
    { ...valid, paths: ['M0 0 C1 1 2 2 3 3 Z'] }, { ...valid, paths: ['M0 0 L1 1'] }, { ...valid, paths: ['M1000001 0 L1 1 Z'] },
    { ...valid, paths: ['<script>bad</script>'] }, { ...valid, paths: new Array(129).fill('M0 0 L1 0 L1 1 Z') },
    { ...valid, paths: ['M0 0 ' + 'L1 0 '.repeat(12000) + 'Z'] }, { ...valid, paths: [' '.repeat(2 * 1024 * 1024 + 1)] },
    { kind: valid.kind, status: 'failed', code: 'output-limit', message: 'x'.repeat(2049) },
    { kind: valid.kind, status: 'failed', code: 'geometry-locked', message: 'Unexpected worker capability' },
  ]) assert.equal(decodeVectorPathOperationReply(invalid), undefined);
  const request: VectorPathOperationRequest = { kind: valid.kind as VectorPathOperationRequest['kind'], operation: outline,
    paths: [{ d: 'M0 0 L10 0', matrix: [1, 0, 0, 1, 0, 0], fillRule: 'nonzero' }] };
  assert.equal(decodeVectorPathOperationReply(valid, request), undefined, 'A reply for another operation cannot be applied.');
  assert.equal(decodeVectorPathOperationReply({ ...valid, operation: outline.type, tolerance: 0.25 }, request), undefined, 'A reply using another tolerance cannot be applied.');
});

test('invalid worker replies and cancellation never publish a changed SVG and dispose the worker once', async () => {
  const source = svg(line);
  for (const reply of [
    { kind: 'vector-path-operation/1', status: 'completed', operation: 'stroke-to-path', approximate: true, tolerance: 0.01, paths: ['M0 0 L10000000 1 Z'] },
    { kind: 'vector-path-operation/1', status: 'completed', operation: 'join', approximate: false, paths: ['M0 0 L1 1'] },
  ]) {
    const { factory, state } = workerFactory(() => reply);
    await assert.rejects(applyVectorPathOperation(source, ['a'], outline, { workerFactory: factory }), /valid result/);
    assert.equal(state.terminated, 1); assert.equal(state.ports[0]!.onmessage, null);
  }
  const { factory, state } = workerFactory(undefined, false), controller = new AbortController();
  const job = applyVectorPathOperation(source, ['a'], outline, { workerFactory: factory, signal: controller.signal });
  assert.equal(state.started, 1); controller.abort();
  await assert.rejects(job, error => error instanceof ImageEditingError && error.code === 'cancelled');
  state.deliver!(); // Captured pre-cancellation callback simulates an already queued late worker event.
  assert.equal(state.terminated, 1); assert.equal(state.ports[0]!.onmessage, null);
  const preaborted = workerFactory();
  await assert.rejects(applyVectorPathOperation(source, ['a'], outline, { workerFactory: preaborted.factory, signal: controller.signal }), /cancelled/);
  assert.equal(preaborted.state.started, 0); assert.equal(inspectVectorDocument(source).elements[0]!.tag, 'path');
});

test('an abort after a worker reply but before promise publication still discards the result', async () => {
  const { factory, state } = workerFactory(undefined, false), controller = new AbortController();
  const job = applyVectorPathOperation(svg(line), ['a'], outline, { workerFactory: factory, signal: controller.signal });
  state.deliver!(); controller.abort();
  await assert.rejects(job, error => error instanceof ImageEditingError && error.code === 'cancelled');
  assert.equal(state.terminated, 1);
});

test('worker startup and runtime errors keep a precise local failure boundary', async () => {
  await assert.rejects(applyVectorPathOperation(svg(line), ['a'], outline, { workerFactory: () => { throw new Error('worker disabled'); } }),
    error => error instanceof ImageEditingError && error.code === 'unsupported-browser');
  const { factory, state } = workerFactory(undefined, false);
  const job = applyVectorPathOperation(svg(line), ['a'], outline, { workerFactory: factory });
  state.ports[0]!.onerror!(new Event('error', { cancelable: true }));
  await assert.rejects(job, /worker/); assert.equal(state.terminated, 1);
});

test('English, Hungarian and German controls explain approximation, holes and actionable local failures', () => {
  for (const locale of ['en', 'hu-HU', 'de-DE']) {
    const copy = getVectorPathOperationsCopy(locale);
    assert.ok(Object.values(copy).every(value => typeof value === 'string' && value.length > 0));
    assert.equal(vectorPathOperationError(new ImageEditingError('geometry-locked', 'Locked'), copy), copy.protected);
    assert.equal(vectorPathOperationError(new ImageEditingError('unsupported-source', 'This object is referenced by another SVG element.'), copy), copy.referenced);
    assert.equal(vectorPathOperationError(new ImageEditingError('output-limit', 'Too many nodes'), copy), copy.outputLimit);
    assert.equal(vectorPathOperationError(new ImageEditingError('unsupported-source', 'This paint uses the object bounding box.'), copy), copy.paint);
  }
  assert.notEqual(getVectorPathOperationsCopy('hu').approximateHint, getVectorPathOperationsCopy('en').approximateHint);
  assert.notEqual(getVectorPathOperationsCopy('de').splitHint, getVectorPathOperationsCopy('en').splitHint);
});

test('canvas hit testing projects in rendered pixels and edits in the original coordinate frame', async () => {
  const source = svg('<g transform="translate(90 5) rotate(90)"><path id="a" d="M0 0 C0 64 64 64 64 0 L80 0"/></g>');
  const path = preparePathCanvas(source, ['a'])[0]!;
  const hit = locatePathPoint(path, { x: 54, y: 15 }, 1.5, 3);
  assert.equal(hit.edge.index, 1); near(hit.fraction, 0.25);
  const edit = pathCut(path, hit)!;
  const { state, factory } = workerFactory();
  const result = await applyVectorPathOperation(source, ['a'], edit, { workerFactory: factory });
  assert.equal(state.started, 1); assert.equal(state.terminated, 1);
  assert.match(result, /M0 0 C0 16 4 28 10 36/);
  assert.deepEqual(pathCut(path, { edge: hit.edge, fraction: 1 }), { type: 'split', nodeIndex: 1 });
  assert.equal(pathCut(path, { edge: hit.edge, fraction: 0 }), null);
  assert.equal(pathCut(path, { edge: path.edges.at(-1)!, fraction: 1 }), null);
  const diagonal = preparePathCanvas(svg('<path id="a" d="M0 0 L10 10"/>'), ['a'])[0]!;
  near(locatePathPoint(diagonal, { x: 0, y: 10 }, 2, 1).fraction, 0.2);
});

test('canvas locates arc interiors, closing edges, and the original start of a closed ring', () => {
  const path = preparePathCanvas(svg('<path id="arc" d="M10 0 A10 10 0 0 1 0 10 L0 0 Z"/>'), ['arc'])[0]!;
  const hit = locatePathPoint(path, { x: 5, y: Math.sqrt(75) }, 2, 2);
  assert.equal(hit.edge.command, 'A'); near(hit.fraction, 2 / 3);
  const closing = locatePathPoint(path, { x: 6, y: 0 }, 2, 2);
  assert.deepEqual(pathCut(path, closing), { type: 'split', nodeIndex: 3, fraction: 0.6 });
  assert.deepEqual(pathCut(path, { ...closing, fraction: 1 }), { type: 'split', nodeIndex: 0 });
});

test('canvas ignores zero-length edges but keeps curved loops and compound glyphs editable', () => {
  const source = svg('<path id="a" fill-rule="evenodd" d="M0 0 L0 0 C0 80 80 80 0 0 Z M10 10 H20 V20 Z"/>');
  const path = preparePathCanvas(source, ['a'])[0]!;
  assert.ok(path.compound); assert.deepEqual(path.edges.map(e => e.index), [2, 5, 6, 7]);
  const hit = locatePathPoint(path, { x: 30, y: 60 }, 1, 1);
  assert.equal(pathCut(path, hit), null);
  const inserted = applyVectorDocumentEdit(source, { type: 'insert-node', id: 'a', index: hit.edge.index, fraction: hit.fraction });
  assert.match(inserted, /C0 40 20 60 30 60 C40 60 40 40 0 0 Z M10 10/);
  assert.match(inserted, /fill-rule="evenodd"/);
});

test('nearest endpoint pair follows selection order and nested transforms', () => {
  const source = svg(line + '<line id="b" transform="translate(40 0)" x1="30" x2="-28" y1="0" y2="0"/>');
  const [b, a] = preparePathCanvas(source, ['b', 'a']);
  assert.equal(b!.id, 'b');
  assert.deepEqual(closestEndpoints(b!, a!), ['end', 'end']);
  assert.deepEqual(b!.end, { x: 12, y: 0 });
});

test('path canvas refuses protected or unbounded geometry and closed join inputs', () => {
  for (const flag of ['data-omi-vector-locked="true"', 'display="none"']) {
    assert.throws(() => preparePathCanvas(svg('<g ' + flag + '>' + line + '</g>'), ['a']), /lock|show/i);
  }
  assert.throws(() => preparePathCanvas(svg(line), ['a', 'a']));
  assert.throws(() => preparePathCanvas(svg(line + '<rect id="b" width="50" height="20"/>'), ['a', 'b']), /open paths/);
  assert.throws(() => preparePathCanvas(svg('<path id="a" d="M0 0 ' + 'L1 1 '.repeat(4096) + '"/>'), ['a']), { code: 'source-limit' });
});

test('a nearby straight outline cannot win against the actual Bézier curve between hit samples', () => {
  const d = 'M0 0 Q50 100 100 0 M0 49.94 L100 49.94';
  const path = preparePathCanvas(svg('<path id="a" d="' + d + '"/>'), ['a'])[0]!;
  const t = 0.515625, target = { x: t * 100, y: 200 * t * (1 - t) };
  const hit = locatePathPoint(path, target, 8, 8);
  assert.equal(hit.edge.command, 'Q'); near(hit.fraction, t);
});
