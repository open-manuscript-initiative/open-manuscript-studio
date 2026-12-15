import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectVectorDocument, serializeVectorPath } from '../src/services/vectorDocumentEditing.ts';
import {
  adjustVectorPenHandle, buildVectorPenPath, collectVectorSnapTargets, snapVectorPoint, snapVectorTranslation, vectorBoundsFromPoints,
  vectorGridLines, vectorMarqueeSelection, vectorPenAnchor, vectorResizeTransform,
  type VectorSnapContext,
} from '../src/services/vectorDrawingTools.ts';

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100">${body}</svg>`;
const context = (changes: Partial<VectorSnapContext> = {}): VectorSnapContext => ({
  enabled: true, tolerancePx: 8, scaleX: 1, scaleY: 1, ...changes,
});

test('pen drags preserve exact tangents as cubic segments and close through both endpoint handles', () => {
  const anchors = [vectorPenAnchor({ x: 10, y: 30 }, { x: 20, y: 10 }), vectorPenAnchor({ x: 70, y: 30 }, { x: 80, y: 50 })];
  const snapshot = structuredClone(anchors);
  assert.deepEqual(buildVectorPenPath(anchors), [
    { command: 'M', x: 10, y: 30 },
    { command: 'C', x1: 20, y1: 10, x2: 60, y2: 10, x: 70, y: 30 },
  ]);
  assert.deepEqual(buildVectorPenPath(anchors, true).slice(-2), [
    { command: 'C', x1: 80, y1: 50, x2: 0, y2: 50, x: 10, y: 30 }, { command: 'Z' },
  ]);
  assert.deepEqual(anchors, snapshot);
  assert.match(serializeVectorPath(buildVectorPenPath(anchors, true)), /C20 10 60 10 70 30/);
});

test('pen clicks remain sharp corners, Shift constrains the tangent, and invalid geometry cannot enter a draft', () => {
  const points = [vectorPenAnchor({ x: 1, y: 2 }), vectorPenAnchor({ x: 9, y: 4 }), vectorPenAnchor({ x: 5, y: 8 })];
  assert.deepEqual(buildVectorPenPath(points, true).map(segment => segment.command), ['M', 'L', 'L', 'Z']);
  const constrained = vectorPenAnchor({ x: 10, y: 10 }, { x: 30, y: 17 }, true);
  assert.equal(constrained.outgoing?.y, 10); assert.equal(constrained.incoming?.y, 10);
  assert.equal(constrained.incoming!.x + constrained.outgoing!.x, 20);
  assert.deepEqual(buildVectorPenPath([]), []);
  assert.throws(() => buildVectorPenPath(points.slice(0, 1), true));
  assert.throws(() => vectorPenAnchor({ x: NaN, y: 2 }));
  assert.throws(() => buildVectorPenPath(Array.from({ length: 4001 }, () => ({ x: 0, y: 0 }))));
});

test('grid snapping follows the viewBox origin, current zoom and the temporary keyboard bypass', () => {
  const settings = context({ grid: { spacing: 10, origin: { x: -3, y: 7 } } });
  assert.deepEqual(snapVectorPoint({ x: 8, y: 18 }, settings).point, { x: 7, y: 17 });
  const zoomed = { ...settings, scaleX: 10, scaleY: 10 };
  assert.deepEqual(snapVectorPoint({ x: 8, y: 18 }, zoomed), { point: { x: 8, y: 18 }, indicators: [] });
  assert.deepEqual(snapVectorPoint({ x: 8, y: 18 }, { ...settings, bypass: true }), { point: { x: 8, y: 18 }, indicators: [] });
  assert.deepEqual(snapVectorPoint({ x: 8, y: 18 }, { ...settings, enabled: false }).indicators, []);
  assert.throws(() => snapVectorPoint({ x: 1, y: 1 }, { ...settings, scaleX: 0 }));
});

test('node magnets require one nearby 2-D node and respect unequal screen-axis scales', () => {
  const targets = { x: [], y: [], nodes: [{ x: 10, y: 10, targetId: 'near' }, { x: 10, y: 900, targetId: 'far' }] };
  const result = snapVectorPoint({ x: 11, y: 12 }, context({ targets, scaleX: 4, scaleY: 2 }));
  assert.deepEqual(result.point, { x: 10, y: 10 });
  assert.deepEqual(result.indicators, [{ kind: 'node', point: { x: 10, y: 10 }, targetId: 'near' }]);
  assert.deepEqual(snapVectorPoint({ x: 11, y: 100 }, context({ targets })).indicators, []);
  assert.deepEqual(snapVectorPoint({ x: 13, y: 12 }, context({ targets, scaleX: 4, scaleY: 2 })).indicators, []);
});

test('rigid selection snapping aligns bounding edges and centres without changing internal spacing', () => {
  const bounds = { x: 10, y: 20, width: 20, height: 10 };
  const result = snapVectorTranslation(bounds, { x: 19, y: 17 }, context({
    targets: { x: [{ position: 50, kind: 'edge', targetId: 'other' }], y: [{ position: 41, kind: 'centre', targetId: 'other' }], nodes: [] },
  }));
  assert.deepEqual(result.delta, { x: 20, y: 16 });
  assert.equal(bounds.x + bounds.width + result.delta.x, 50);
  assert.equal(bounds.y + bounds.height / 2 + result.delta.y, 41);
  assert.equal(result.indicators.length, 2);
  const guide = snapVectorPoint({ x: 11, y: 5 }, context({ grid: { spacing: 10, origin: { x: 0, y: 0 } },
    guides: [{ id: 'guide', axis: 'x', position: 12 }] }));
  assert.equal(guide.point.x, 12); assert.equal(guide.indicators[0]?.kind, 'guide');
});

test('snap targets exclude moved ancestors/descendants, hidden and locked artwork, but retain other nodes of an edited path', () => {
  const view = inspectVectorDocument(svg('<g id="parent" transform="translate(20 10)"><path id="moving" d="M0 0L10 0L10 10Z"/><rect id="sibling" x="30" width="10" height="10"/></g><rect id="hidden" display="none" width="10" height="10"/><rect id="locked" data-omi-vector-locked="true" x="80" width="10" height="10"/>'));
  const targets = collectVectorSnapTargets(view.elements, { excludeIds: ['moving'] });
  assert.deepEqual(new Set(targets.x.map(target => target.targetId)), new Set(['sibling']));
  assert.deepEqual(targets.nodes, []);
  const nodes = collectVectorSnapTargets(view.elements, { bounds: false, editingNode: { id: 'moving', index: 1 } }).nodes;
  assert.deepEqual(nodes, [{ x: 20, y: 10, targetId: 'moving' }, { x: 30, y: 20, targetId: 'moving' }]);
  assert.deepEqual(collectVectorSnapTargets(view.elements, { excludeIds: ['parent'] }), { x: [], y: [], nodes: [] });
});

test('marquee excludes protected descendants and returns independent roots while grid rendering stays bounded', () => {
  const view = inspectVectorDocument(svg('<g id="group"><rect id="a" x="10" y="10" width="10" height="10"/><rect id="b" x="30" y="10" width="10" height="10"/></g><g id="protected"><rect id="c" x="50" y="10" width="10" height="10"/><rect id="d" x="70" y="10" width="10" height="10" data-omi-vector-locked="true"/></g>'));
  assert.deepEqual(vectorMarqueeSelection(view.elements, { x: 0, y: 0, width: 100, height: 60 }), ['group', 'c']);
  assert.deepEqual(vectorBoundsFromPoints({ x: 40, y: 20 }, { x: 10, y: 5 }), { x: 10, y: 5, width: 30, height: 15 });
  const grid = vectorGridLines({ x: -2, y: 6, width: 1_000_000, height: 500_000 }, 0.0001);
  assert.ok(grid.x.length <= 101 && grid.y.length <= 101);
  assert.equal(grid.x[0], -2); assert.equal(grid.y[0], 6);
  assert.throws(() => vectorGridLines({ x: 0, y: 0, width: 10, height: 10 }, 0));
});

test('corner resizing anchors the opposite corner and preserves aspect ratio on demand without zero scales', () => {
  const bounds = { x: 10, y: 20, width: 40, height: 20 };
  assert.deepEqual(vectorResizeTransform(bounds, 'se', { x: 90, y: 50 }), { scaleX: 2, scaleY: 1.5, centerX: 10, centerY: 20 });
  assert.deepEqual(vectorResizeTransform(bounds, 'nw', { x: -30, y: 10 }, true), { scaleX: 2, scaleY: 2, centerX: 50, centerY: 40 });
  const crossed = vectorResizeTransform(bounds, 'se', { x: 0, y: 0 });
  assert.ok(crossed.scaleX > 0 && crossed.scaleY > 0);
  assert.throws(() => vectorResizeTransform({ ...bounds, width: 0 }, 'se', { x: 10, y: 10 }));
});

test('pen handles edit in pairs or independently without mutating the draft used for cancellation', () => {
  const anchor = vectorPenAnchor({ x: 10, y: 10 }, { x: 20, y: 10 });
  const control = { x: 10, y: 15 };
  const changed = adjustVectorPenHandle(anchor, 'incoming', control, false, false);
  assert.deepEqual(changed.incoming, control);
  assert.deepEqual(changed.outgoing, { x: 10, y: 5 });
  const corner = adjustVectorPenHandle(anchor, 'incoming', control, false, true);
  assert.deepEqual(corner.outgoing, anchor.outgoing);
  assert.deepEqual(corner.incoming, control);
  assert.deepEqual(anchor.incoming, { x: 0, y: 10 });
  assert.deepEqual(adjustVectorPenHandle(corner, 'outgoing', undefined, false, true), { x: 10, y: 10, incoming: control });
  assert.deepEqual(adjustVectorPenHandle(anchor, 'incoming', undefined, false, false), { x: 10, y: 10 });
});

test('a node group never snaps to its own old anchors or duplicated closing point', () => {
  const view = inspectVectorDocument(svg('<path id="letter" d="M5 10 L15 5 L20 20 C15 20 5 15 5 10 Z M40 40 L45 40"/>'));
  const targets = collectVectorSnapTargets(view.elements, { editingNode: { id: 'letter', index: 1, indices: [1, 0] } });
  assert.deepEqual(targets.nodes.map(({ x, y }) => [x, y]), [[20, 20], [40, 40], [45, 40]]);
  assert.equal(targets.x.length + targets.y.length, 0);
});
