import assert from 'node:assert/strict';
import test from 'node:test';
import { ImageEditingError } from '../src/model/imageEditing.ts';
import { insertVectorPathNode, readVectorPath, type VectorMatrix } from '../src/services/vectorDocumentEditing.ts';
import { buildVectorPathOperation } from '../src/services/vectorPathOperationsKernel.ts';
import { validateVectorPathOperationRequest, type VectorPathOperation, type VectorPathOperationRequest,
  type VectorStrokeGeometry } from '../src/services/vectorPathOperationsProtocol.ts';

const rectangle = (x: number, y: number, width: number, height: number) => `M${x} ${y} L${x + width} ${y} L${x + width} ${y + height} L${x} ${y + height} Z`;
const stroke = (values: Partial<VectorStrokeGeometry> = {}): VectorStrokeGeometry => ({ width: 2, cap: 'butt', join: 'miter', miterLimit: 4, dashArray: [], dashOffset: 0, ...values });
const request = (d: string | string[], operation: VectorPathOperation, values?: VectorStrokeGeometry): VectorPathOperationRequest => ({
  kind: 'vector-path-operation/1', operation,
  paths: (Array.isArray(d) ? d : [d]).map(d => ({ d, matrix: [1, 0, 0, 1, 0, 0], fillRule: 'nonzero', ...(values ? { stroke: values } : {}) })),
});
const outlined = (d: string, values: Partial<VectorStrokeGeometry> = {}, tolerance = 0.01) =>
  buildVectorPathOperation(request(d, { type: 'stroke-to-path', tolerance }, stroke(values))).paths[0]!;
const offset = (d: string, distance: number, values: Partial<Extract<VectorPathOperation, { type: 'offset' }>> = {}) =>
  buildVectorPathOperation(request(d, { type: 'offset', distance, join: 'miter', miterLimit: 4, tolerance: 0.01, ...values })).paths[0]!;
function area(d: string): number {
  let sum = 0, start = { x: 0, y: 0 }, previous = start;
  for (const segment of readVectorPath(d)) {
    assert.ok(['M', 'L', 'Z'].includes(segment.command), 'The independent area oracle only accepts polygons.');
    if (segment.command === 'M') { previous = { x: segment.x!, y: segment.y! }; start = previous; }
    else {
      const current = segment.command === 'Z' ? start : { x: segment.x!, y: segment.y! };
      sum += previous.x * current.y - current.x * previous.y; previous = current;
    }
  }
  return Math.abs(sum / 2);
}
function contains(d: string, x: number, y: number): boolean {
  let winding = 0, start = { x: 0, y: 0 }, previous = start;
  for (const segment of readVectorPath(d)) {
    if (segment.command === 'M') { previous = { x: segment.x!, y: segment.y! }; start = previous; continue; }
    const next = segment.command === 'Z' ? start : { x: segment.x!, y: segment.y! };
    const cross = (next.x - previous.x) * (y - previous.y) - (x - previous.x) * (next.y - previous.y);
    if (previous.y <= y && next.y > y && cross > 0) winding++;
    if (previous.y > y && next.y <= y && cross < 0) winding--;
    previous = next;
  }
  return winding !== 0;
}
function near(actual: number, expected: number, tolerance = 1e-8): void { assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should be within ${tolerance} of ${expected}`); }

test('endpoint joins reverse cubic controls, quadratic direction, and arc sweep without flattening', () => {
  const first = 'M0 0 C2 3 8 4 10 0', second = 'M30 0 Q35 5 40 0 A5 3 20 0 1 50 0';
  const result = buildVectorPathOperation(request([first, second], { type: 'join', firstEndpoint: 'start', secondEndpoint: 'end' }));
  assert.equal(result.approximate, false);
  assert.deepEqual(readVectorPath(result.paths[0]!), [
    { command: 'M', x: 10, y: 0 }, { command: 'C', x1: 8, y1: 4, x2: 2, y2: 3, x: 0, y: 0 },
    { command: 'L', x: 50, y: 0 }, { command: 'A', rx: 5, ry: 3, rotation: 20, largeArc: 0, sweep: 0, x: 40, y: 0 },
    { command: 'Q', x1: 35, y1: 5, x: 30, y: 0 },
  ]);
  for (const firstEndpoint of ['start', 'end'] as const) for (const secondEndpoint of ['start', 'end'] as const) {
    const joined = readVectorPath(buildVectorPathOperation(request(['M0 0 L10 0', 'M20 0 L30 0'], { type: 'join', firstEndpoint, secondEndpoint })).paths[0]!);
    assert.equal(joined[0]!.x, firstEndpoint === 'end' ? 0 : 10);
    assert.equal(joined.at(-1)!.x, secondEndpoint === 'start' ? 30 : 20);
  }
  const touching = readVectorPath(buildVectorPathOperation(request(['M0 0 L10 0', 'M10 0 L20 0'], { type: 'join', firstEndpoint: 'end', secondEndpoint: 'start' })).paths[0]!);
  assert.equal(touching.length, 3, 'Coincident endpoints do not gain a duplicate segment.');
});

test('an affine join preserves the transformed ellipse and changes arc sweep under reflection', () => {
  const input = request(['M0 0 L1 0', 'M10 0 A10 5 30 1 1 0 5'], { type: 'join', firstEndpoint: 'end', secondEndpoint: 'start' });
  const matrix: VectorMatrix = [2, 0.25, 0.5, -1.5, 40, 20]; input.paths[1]!.matrix = matrix;
  const segments = readVectorPath(buildVectorPathOperation(input).paths[0]!);
  const arc = segments.at(-1)!;
  assert.equal(arc.command, 'A'); assert.equal(arc.largeArc, 1); assert.equal(arc.sweep, 0);
  near(arc.x!, 42.5); near(arc.y!, 12.5);
  const covariance = (rx: number, ry: number, angle: number, m: VectorMatrix = [1, 0, 0, 1, 0, 0]) => {
    const a = angle * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
    const u = { x: m[0] * rx * co + m[2] * rx * si, y: m[1] * rx * co + m[3] * rx * si };
    const v = { x: -m[0] * ry * si + m[2] * ry * co, y: -m[1] * ry * si + m[3] * ry * co };
    return [u.x * u.x + v.x * v.x, u.x * u.y + v.x * v.y, u.y * u.y + v.y * v.y];
  };
  const expected = covariance(10, 5, 30, matrix), actual = covariance(arc.rx!, arc.ry!, arc.rotation!);
  actual.forEach((value, index) => near(value, expected[index]!, 1e-7));
});

test('splits retain exact curve commands and closed cuts retain the former closing edge', () => {
  const d = 'M0 0 C1 4 8 4 10 0 Q15 -5 20 0 A5 5 0 0 1 25 5';
  const result = buildVectorPathOperation(request(d, { type: 'split', nodeIndex: 1 }));
  assert.deepEqual(result.paths, ['M0 0 C1 4 8 4 10 0', 'M10 0 Q15 -5 20 0 A5 5 0 0 1 25 5']);
  for (let nodeIndex = 0; nodeIndex < 4; nodeIndex++) {
    const cut = readVectorPath(buildVectorPathOperation(request(rectangle(0, 0, 10, 10), { type: 'split', nodeIndex })).paths[0]!);
    assert.equal(cut.length, 5); assert.ok(cut.every(segment => segment.command !== 'Z'));
    assert.equal(cut[0]!.x, cut.at(-1)!.x); assert.equal(cut[0]!.y, cut.at(-1)!.y);
  }
  assert.throws(() => buildVectorPathOperation(request(d, { type: 'split', nodeIndex: 0 })), /interior/);
  assert.throws(() => buildVectorPathOperation(request(d, { type: 'split', nodeIndex: 3 })), /interior/);
  assert.throws(() => buildVectorPathOperation(request(rectangle(0, 0, 10, 10), { type: 'split', nodeIndex: 4 })), /close command/);
  assert.equal(buildVectorPathOperation(request('M5 5 Z', { type: 'split', nodeIndex: 0 })).paths[0], 'M5 5 L5 5', 'A zero-length closing edge remains drawable after the cut.');
  assert.equal(buildVectorPathOperation(request('M0 0 Q5 8 10 0', { type: 'close' })).paths[0], 'M0 0 Q5 8 10 0 Z');
});

test('compound contours separate without changing their individual curves or winding', () => {
  const outside = rectangle(0, 0, 20, 20), hole = 'M5 5 L5 15 L15 15 L15 5 Z';
  const result = buildVectorPathOperation(request(`${outside} ${hole}`, { type: 'break-apart' }));
  assert.deepEqual(result.paths, [outside, hole]); assert.equal(result.approximate, false);
  assert.throws(() => buildVectorPathOperation(request(outside, { type: 'break-apart' })), /only one/);
  assert.throws(() => buildVectorPathOperation(request(`${outside} ${hole}`, { type: 'split', nodeIndex: 1 })), /compound/);
});

test('parallel offsets and insets have analytic rectangle areas including SVG bevel and round corners', () => {
  const d = rectangle(0, 0, 10, 10);
  near(area(offset(d, 2)), 196); near(area(offset(d, -2)), 36);
  near(area(offset(d, 2, { join: 'bevel' })), 188);
  near(area(offset(d, 2, { join: 'round' })), 180 + 4 * Math.PI, 0.15);
  assert.equal(offset(d, -6), '', 'An inset may legitimately erase the filled region.');
  assert.throws(() => offset('M0 0 L10 0 L10 10', 2), /closed/);
});

test('offsets preserve holes and islands under both nonzero and evenodd source rules', () => {
  const outer = rectangle(0, 0, 20, 20), hole = 'M5 5 L5 15 L15 15 L15 5 Z';
  const expanded = offset(`${outer} ${hole}`, 2), inset = offset(`${outer} ${hole}`, -2);
  near(area(expanded), 540); near(area(inset), 60);
  assert.equal(contains(expanded, 10, 10), false); assert.equal(contains(inset, 10, 10), false);
  assert.equal(contains(expanded, -1, 10), true); assert.equal(contains(inset, 3, 10), false);
  const nested = request(`${rectangle(0, 0, 30, 30)} ${rectangle(5, 5, 20, 20)} ${rectangle(10, 10, 10, 10)}`,
    { type: 'offset', distance: 1, join: 'miter', miterLimit: 4, tolerance: 0.01 });
  nested.paths[0]!.fillRule = 'evenodd';
  const result = buildVectorPathOperation(nested).paths[0]!;
  near(area(result), 844); assert.equal(contains(result, 15, 15), true); assert.equal(contains(result, 7, 15), false);
  assert.equal(readVectorPath(result).filter(segment => segment.command === 'M').length, 3);
});

test('outlining creates the actual stroke area for caps, holes, and miter-limit bevel fallback', () => {
  near(area(outlined('M0 0 L10 0')), 20);
  near(area(outlined('M0 0 L10 0', { cap: 'square' })), 24);
  near(area(outlined('M0 0 L10 0', { cap: 'round' })), 20 + Math.PI, 0.05);
  const corner = 'M0 0 L10 0 L10 10';
  near(area(outlined(corner)), 40);
  near(area(outlined(corner, { join: 'bevel' })), 39.5);
  near(area(outlined(corner, { join: 'miter', miterLimit: 1 })), 39.5);
  near(area(outlined(corner, { join: 'round' })), 39 + Math.PI / 4, 0.02);
  const ring = outlined(rectangle(0, 0, 10, 10));
  near(area(ring), 80); assert.equal(contains(ring, 5, 5), false); assert.equal(contains(ring, -0.5, 5), true);
  assert.equal(readVectorPath(ring).filter(segment => segment.command === 'M').length, 2);
});

test('dashes handle odd arrays, signed phase, subpath resets, zero gaps, and zero-length dots', () => {
  near(area(outlined('M0 0 L10 0', { dashArray: [2, 2] })), 12);
  near(area(outlined('M0 0 L10 0', { dashArray: [2, 2], dashOffset: 1 })), 10);
  near(area(outlined('M0 0 L10 0', { dashArray: [2, 2], dashOffset: -1 })), 10);
  near(area(outlined('M0 0 L12 0', { dashArray: [3, 2, 1] })), 12);
  near(area(outlined('M0 0 L10 0', { dashArray: [0, 0] })), 20);
  near(area(outlined('M0 0 L10 0', { dashArray: [2, 0] })), 20);
  near(area(outlined('M0 0 L3 0 M10 0 L13 0', { dashArray: [2, 2] })), 8);
  const dots = outlined('M0 0 L10 0', { dashArray: [0, 4], cap: 'round' });
  assert.equal(readVectorPath(dots).filter(segment => segment.command === 'M').length, 3); near(area(dots), 3 * Math.PI, 0.15);
  const diagonal = outlined('M0 0 L10 10', { dashArray: [0, 50], cap: 'square' });
  near(area(diagonal), 4, 0.001);
  const xs = readVectorPath(diagonal).filter(segment => segment.x !== undefined).map(segment => segment.x!);
  near(Math.max(...xs), Math.SQRT2, 0.0001); near(Math.min(...xs), -Math.SQRT2, 0.0001);
  assert.equal(outlined('M5 5', { cap: 'round' }), '', 'A lone moveto is not stroked.');
  assert.equal(outlined('M5 5 L5 5'), '', 'A zero-length butt-capped subpath has no paint.');
  near(area(outlined('M5 5 L5 5', { cap: 'square' })), 4);
  near(area(outlined('M5 5 Z', { cap: 'round' })), Math.PI, 0.05);
});

test('closed dashed contours join across their seam without spurious caps', () => {
  const d = rectangle(0, 0, 10, 10), result = outlined(d, { dashArray: [100, 1] });
  near(area(result), 80); assert.equal(contains(result, -0.5, -0.5), true);
  const dashedRing = outlined(d, { dashArray: [8, 4], dashOffset: 2, cap: 'butt' });
  assert.equal(contains(dashedRing, -0.5, -0.5), true);
  assert.equal(contains(dashedRing, 7, 0), false);
});

test('short round-capped segments and reversal joins never gain an inward disk', () => {
  const corner = outlined('M0 0 L0.1 0 L0.1 10', { cap: 'round', join: 'bevel' });
  assert.equal(contains(corner, 0.6, -0.7), false, 'A starting cap contains only its outward semicircle.');
  assert.equal(contains(corner, -0.6, -0.7), true);
  const reversal = outlined('M0 0 L0.1 0 L0 0', { cap: 'butt', join: 'round' });
  assert.equal(contains(reversal, -0.5, 0), false, 'A round reversal join does not overpaint the butt end of a short segment.');
  assert.equal(contains(reversal, 0.5, 0), true);
  for (const cap of ['round', 'square'] as const) {
    const zeroAtCorner = outlined('M0 0 L10 0 L10 10', { cap, dashArray: [0, 10] });
    assert.equal(contains(zeroAtCorner, 9.5, 0.5), false, 'A zero-length corner dash uses the incoming and outgoing cap directions.');
    assert.equal(contains(zeroAtCorner, 10.5, 0.5), true);
    assert.equal(contains(zeroAtCorner, 9.5, -0.5), true);
  }
});

test('adaptive curve approximation is explicit, deterministic, and becomes more detailed at smaller tolerance', () => {
  const circle = 'M10 0 A10 10 0 0 1 -10 0 A10 10 0 0 1 10 0 Z';
  const coarse = outlined(circle, {}, 0.5), fine = outlined(circle, {}, 0.01);
  assert.ok(readVectorPath(fine).length > readVectorPath(coarse).length);
  near(area(fine), 40 * Math.PI, 0.25);
  for (let iteration = 0; iteration < 3; iteration++) assert.equal(outlined(circle, {}, 0.01), fine);
  const curved = buildVectorPathOperation(request('M0 0 C0 30 30 -30 30 0 Q40 10 50 0', { type: 'stroke-to-path', tolerance: 0.05 }, stroke({ cap: 'round', join: 'round' })));
  assert.equal(curved.approximate, true); assert.equal(curved.tolerance, 0.05);
  assert.ok(readVectorPath(curved.paths[0]!).every(segment => ['M', 'L', 'Z'].includes(segment.command)));
});

test('precision collapse, excessive dashes, flattening, coordinates and input complexity fail explicitly', () => {
  assert.throws(() => offset(rectangle(0, 0, 0.000001, 1), 1), /precision/);
  assert.throws(() => outlined('M0 0 L100 0', { dashArray: [0.01, 0.01], width: 0.001 }), error => error instanceof ImageEditingError && error.code === 'output-limit');
  assert.throws(() => outlined('M500000 0 A500000 500000 0 0 1 -500000 0 A500000 500000 0 0 1 500000 0 Z'), /geometry|subdivision/);
  assert.throws(() => offset(rectangle(999990, 0, 5, 5), 10), /coordinate/);
  assert.throws(() => validateVectorPathOperationRequest(request('M0 0 ' + 'L1 1 '.repeat(4096), { type: 'close' })), /4096/);
  for (const tolerance of [0, 0.001, 3, Infinity, NaN]) assert.throws(() => outlined('M0 0 L10 0', {}, tolerance), /tolerance/);
  assert.throws(() => outlined('M0 0 L10 0', { dashArray: [-1, 2] }), /dash pattern/);
  assert.throws(() => outlined('M0 0 L10 0', { miterLimit: 0.5 }), /miter limit/);
  const singular = request('M0 0 L10 0', { type: 'close' }); singular.paths[0]!.matrix = [1, 1, 1, 1, 0, 0];
  assert.throws(() => buildVectorPathOperation(singular), /singular/);
});

test('reverse swaps cubic handles and arc sweep while preserving quadratic control and exact coordinates', () => {
  const reverse = (d: string) => buildVectorPathOperation(request(d, { type: 'reverse' }));
  const d = 'M0 5 C2 1 4 9 10 5 Q15 2 20 5 A9 8 15 1 0 30 5';
  const reversed = reverse(d);
  assert.equal(reversed.approximate, false);
  assert.deepEqual(readVectorPath(reversed.paths[0]!),
    readVectorPath('M30 5 A9 8 15 1 1 20 5 Q15 2 10 5 C4 9 2 1 0 5'));
  assert.deepEqual(readVectorPath(reverse(reversed.paths[0]!).paths[0]!), readVectorPath(d));
});

test('reverse preserves closed contour origins, holes and curved closing edges', () => {
  const d = 'M0 0 L40 0 L40 40 L0 40 Z M10 10 Q10 20 20 20 L20 10 Z';
  const reversed = buildVectorPathOperation(request(d, { type: 'reverse' }));
  assert.deepEqual(readVectorPath(reversed.paths[0]!),
    readVectorPath('M0 0 L0 40 L40 40 L40 0 Z M10 10 L20 10 L20 20 Q10 20 10 10 Z'));
  assert.throws(() => buildVectorPathOperation(request('M5 5 L20 20 Z L3 4', { type: 'reverse' })));
});

test('fractional cuts subdivide cubic and quadratic control polygons without flattening', () => {
  const operation = { type: 'split', nodeIndex: 1, fraction: 0.25 } as const;
  const cubic = buildVectorPathOperation(request('M0 0 C0 64 64 64 64 0', operation));
  assert.deepEqual(cubic.paths, ['M0 0 C0 16 4 28 10 36', 'M10 36 C28 60 64 48 64 0']);
  const quadratic = buildVectorPathOperation(request('M0 0 Q40 80 80 0 L95 2', operation));
  assert.deepEqual(quadratic.paths, ['M0 0 Q10 20 20 30', 'M20 30 Q50 60 80 0 L95 2']);
  const straight = buildVectorPathOperation(request('M0 0 L100 0', operation));
  assert.deepEqual(straight.paths, ['M0 0 L25 0', 'M25 0 L100 0']);
});

test('fractional cuts on a closing edge open the ring exactly at the chosen point', () => {
  const d = rectangle(0, 0, 100, 40);
  const cut = buildVectorPathOperation(request(d, { type: 'split', nodeIndex: 4, fraction: 0.75 }));
  assert.deepEqual(cut.paths, ['M0 10 L0 0 L100 0 L100 40 L0 40 L0 10']);
  assert.deepEqual(insertVectorPathNode(readVectorPath(d), 4, 0.75), readVectorPath('M0 0 L100 0 L100 40 L0 40 L0 10 Z'));
});

test('arc subdivision retains corrected radii and chooses each large arc flag independently', () => {
  const stretched = insertVectorPathNode(readVectorPath('M0 0 A10 5 0 0 1 80 0'), 1, 0.5);
  for (const part of stretched.slice(1)) { near(part.rx!, 40); near(part.ry!, 20); }
  near(stretched[1]!.x!, 40); near(stretched[1]!.y!, -20);
  for (const sweep of [0, 1]) for (const fraction of [0.2, 0.8]) {
    const d = 'M10 0 A10 10 0 1 ' + sweep + ' 0 10';
    const parts = buildVectorPathOperation(request(d, { type: 'split', nodeIndex: 1, fraction })).paths.map(path => readVectorPath(path)[1]!);
    assert.deepEqual(parts.map(p => p.command), ['A', 'A']);
    assert.deepEqual(parts.map(p => p.sweep), [sweep, sweep]);
    assert.deepEqual(parts.map(p => p.largeArc), fraction < 0.5 ? [0, 1] : [1, 0]);
  }
});

test('invalid subdivision parameters are refused at both document and worker boundaries', () => {
  const d = 'M0 0 L100 0';
  for (const fraction of [0, 1, -0.5, 1.01, NaN, Infinity, '0.5', null] as number[]) {
    assert.throws(() => insertVectorPathNode(readVectorPath(d), 1, fraction), /inside/);
    assert.throws(() => validateVectorPathOperationRequest(request(d, { type: 'split', nodeIndex: 1, fraction })), /inside/);
  }
  for (const nodeIndex of [0, 2]) assert.throws(() => buildVectorPathOperation(request(d, { type: 'split', nodeIndex, fraction: 0.25 })));
});
