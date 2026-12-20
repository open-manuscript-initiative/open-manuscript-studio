import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resultant, solveBeam, solveTruss, type Beam } from '../src/modules/mechanics/statics.ts';
import { calculate, csv, example, isStudy, isWorkspace, peak, presets } from '../src/modules/mechanics/model.ts';
import { readResearchExcerpts } from '../src/modules/researchModuleProjection.ts';

const simple: Beam = {
  length: 6,
  supports: [
    { x: 0, type: 'pin' },
    { x: 6, type: 'roller' },
  ],
  forces: [],
  loads: [],
  hinges: [],
};
function close(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' vs ' + expected);
}
test('center load preserves both shear limits, zero moment ends and PL/4', () => {
  const r = calculate(example('beam', '1', 'beam'));
  assert.equal(r.kind, 'beam');
  assert.deepEqual(
    r.reactions.map((f) => f.fy),
    [6, 6],
  );
  close(r.at(3, false).v, 6);
  close(r.at(3, true).v, -6);
  close(peak(r, 'm').m, 18);
  close(r.at(0).m, 0);
  close(r.at(6, false).m, 0);
  assert.match(csv(r), /section,3,0,6,18/);
});
test('concentrated moment and horizontal load on a cantilever produce separate jumps', () => {
  const r = solveBeam({
    ...simple,
    supports: [{ x: 0, type: 'fixed' }],
    forces: [{ x: 2, fx: 4, fy: -3, m: 8 }],
  });
  close(r.reactions[0].fx, -4);
  close(r.reactions[0].fy, 3);
  close(r.reactions[0].m, -2);
  close(r.at(2, false).n, 4);
  close(r.at(2, false).m, 8);
  close(r.at(2).m, 0);
});
test('uniform load yields qL²/8, partial triangular load gives centroid 2/3 from zero end', () => {
  const r = solveBeam({ ...simple, loads: [{ a: 0, b: 6, qa: -4, qb: -4 }] });
  close(r.at(3).m, 18);
  close(r.at(3).v, 0);
  const part = solveBeam({ ...simple, loads: [{ a: 1, b: 4, qa: 0, qb: -8 }] });
  close(part.reactions[0].fy, 6);
  close(part.reactions[1].fy, 6);
});
test('triangular load extremum is included off the regular sampling grid', () => {
  const s = example('beam', '1', 'beam');
  s.tables[2] = [];
  s.tables[3] = [['0', '6', '0', '-6']];
  const r = calculate(s);
  assert.equal(r.kind, 'beam');
  close(peak(r, 'm').x, 6 / Math.sqrt(3));
  close(peak(r, 'm').m, 8 * Math.sqrt(3));
});
test('zero net line force can have a nonzero moment', () => {
  const r = solveBeam({ ...simple, loads: [{ a: 0, b: 6, qa: 3, qb: -3 }] });
  close(r.reactions[0].fy, -3);
  close(r.reactions[1].fy, 3);
});
test('Gerber hinge releases moment, uplift stays signed', () => {
  const r = calculate(example('gerber', '1', 'gerber'));
  assert.equal(r.kind, 'beam');
  close(r.at(4).m, 0);
  assert.deepEqual(
    r.reactions.map((f) => f.fy),
    [-2, 8, 6],
  );
  assert.throws(() => solveBeam({ ...r.beam, forces: [{ x: 4, fx: 0, fy: 0, m: 5 }] }), /geometry/);
});
test('mechanisms, hyperstatic supports, duplicate stations and invalid load intervals are rejected', () => {
  assert.throws(() => solveBeam({ ...simple, supports: [{ x: 0, type: 'pin' }] }), /unstable/);
  assert.throws(
    () => solveBeam({ ...simple, supports: [...simple.supports, { x: 2, type: 'roller' }] }),
    /redundant/,
  );
  assert.throws(
    () => solveBeam({ ...simple, supports: [...simple.supports, { x: 0, type: 'roller' }] }),
    /geometry/,
  );
  assert.throws(() => solveBeam({ ...simple, loads: [{ a: 1, b: 8, qa: -1, qb: 0 }] }), /geometry/);
});
test('3-4-5 truss has tensile base, compressed diagonals and joint balance', () => {
  const r = calculate(example('truss', '1', 'truss'));
  assert.equal(r.kind, 'truss');
  assert.deepEqual(r.axial, [6, -10, -10]);
  assert.deepEqual(
    r.reactions.map((f) => f.fy),
    [8, 8, 0],
  );
  r.residual.forEach((e) => close(e, 0));
  assert.throws(
    () =>
      solveTruss(
        r.nodes.map((p) => ({ ...p, y: 0 })),
        r.bars,
      ),
    /unstable/,
  );
  assert.throws(() => solveTruss(r.nodes, [...r.bars, { from: 2, to: 1 }]), /connection/);
  assert.throws(() => solveTruss(r.nodes, [{ from: 0, to: 1 }]), /connection/);
});
test('translated reference point, moment arms and free couples use a right-handed cross product', () => {
  assert.deepEqual(resultant([1, 1, 1], [{ position: [3, 4, 5], force: [-1, 2, 3], couple: [1, 2, 3] }]), {
    force: [-1, 2, 3],
    moment: [2, -8, 10],
  });
});
test('bounded case import, decimal comma and invalid numeric drafts', () => {
  for (const p of presets) {
    const study = example(p, 'case', p);
    assert.ok(isStudy(JSON.parse(JSON.stringify(study))));
    assert.ok(csv(calculate(study)).length > 20);
    assert.ok(!isWorkspace({ selected: 'case', cases: [study, study] }));
  }
  const s = example('beam', '1', 'one');
  assert.ok(!isStudy({ ...s, kind: 'constructor' }));
  assert.ok(!isStudy({ ...s, tables: [] }));
  s.tables[2][0][2] = '-8,5';
  const r = calculate(s);
  assert.equal(r.kind, 'beam');
  close(r.at(3).m, 12.75);
  for (const value of ['', ' ', 'NaN', '0x10', 'Infinity', '1e999', '1e-999', '1/0']) {
    s.tables[2][0][2] = value;
    assert.throws(() => calculate(s), /number/);
  }
});
test('projection recalculates valid inputs in the requested language and omits broken drafts', () => {
  const good = { ...example('beam', '1', 'Teher'), source: 'S1', result: 'untrusted' };
  const draft = example('cantilever', '2', 'draft');
  draft.tables[0][0][0] = '';
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => {
            assert.match(key, /user1:default:org.omi.mechanics$/);
            return JSON.stringify({ selected: '2', cases: [good, draft] });
          },
        },
      },
    });
    const excerpts = readResearchExcerpts('org.omi.mechanics', 'user1', 'hu-HU');
    assert.equal(excerpts.length, 1);
    assert.match(excerpts[0].text, /Abszolút maximumok/);
    assert.match(excerpts[0].text, /18 kN·m/);
    assert.doesNotMatch(excerpts[0].text, /untrusted/);
    assert.equal(excerpts[0].source, 'S1');
  } finally {
    if (old) Object.defineProperty(globalThis, 'window', old);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
