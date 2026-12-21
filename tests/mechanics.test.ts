import { mechanicsCopy } from '../src/modules/mechanics/copy.ts';
import {
  createMechanicsProject,
  editMechanicsProject,
  loadMechanicsProject,
  mechanicsSelection,
  parseMechanicsProject,
  projectWorkspace,
  readMechanicsProject,
  readMechanicsRecovery,
  saveMechanicsProject,
  updateMechanicsProject,
} from '../src/modules/mechanics/project.ts';
import {
  harmonicMotion,
  beamFEM,
  trussFEM,
  stresses,
  rectangle,
} from '../src/modules/mechanics/finiteElements.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resultant, solveBeam, solveTruss, type Beam } from '../src/modules/mechanics/statics.ts';
import {
  calculate,
  cutStudy,
  report,
  defaultAnalysis,
  csv,
  example,
  isStudy,
  isWorkspace,
  readStudy,
  peak,
  presets,
} from '../src/modules/mechanics/model.ts';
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
    () =>
      solveBeam({
        ...simple,
        supports: [...simple.supports, { x: 2, type: 'roller' }],
      }),
    /redundant/,
  );
  assert.throws(
    () =>
      solveBeam({
        ...simple,
        supports: [...simple.supports, { x: 0, type: 'roller' }],
      }),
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
  const good = {
    ...example('beam', '1', 'Teher'),
    source: 'S1',
    result: 'untrusted',
  };
  const draft = example('cantilever', '2', 'draft');
  draft.tables[0][0][0] = '';
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => {
            if (key.endsWith(':active-project')) return null;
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

const steel = { eGPa: 210, widthMM: 100, heightMM: 200 };
const excitation = { density: 7850, hz: 5, dampingPercent: 2 };
const EI = (210e9 * 0.1 * 0.2 ** 3) / 12;
const mid = { ...simple, forces: [{ x: 3, fx: 0, fy: -12, m: 0 }] };
const fixed: Beam = {
  ...simple,
  supports: [{ x: 0, type: 'fixed' }],
  forces: [{ x: 6, fx: 10, fy: -4, m: 0 }],
};

test('rectangular section combines axial and bending stress with signed shear in MPa', () => {
  const section = rectangle(steel);
  const s = stresses(section, { n: 20, v: -6, m: 18 });
  close(s.top, -26);
  close(s.bottom, 28);
  close(s.shear, -0.45);
});
test('simply supported FE deflection and rotations agree with point load solution', () => {
  const r = beamFEM(mid, steel, 16);
  close(r.fem.deflection.uy, (-1000 * 12000 * 6 ** 3) / (48 * EI));
  close(r.fem.atX(3), r.fem.deflection.uy);
  close(r.fem.displacements[0].right, (-12000 * 6 ** 2) / (16 * EI));
  close(r.fem.displacements.at(-1)!.uy, 0);
  close(Math.abs(r.fem.normal.value), 27);
});
test('cantilever tip translations and rotation use independent EA and EI terms', () => {
  const r = beamFEM(fixed, steel, 8);
  const tip = r.fem.displacements.at(-1)!;
  close(tip.uy, (-1000 * 4000 * 6 ** 3) / (3 * EI));
  close(tip.ux, (1000 * 10000 * 6) / (210e9 * 0.02));
  close(tip.left, (-4000 * 6 ** 2) / (2 * EI));
  close(r.reactions[0].m, 24);
});
test('double clamp and uniform load recover redundant moments and qL⁴/(384EI)', () => {
  const b: Beam = {
    ...simple,
    supports: [
      { x: 0, type: 'fixed' },
      { x: 6, type: 'fixed' },
    ],
    loads: [{ a: 0, b: 6, qa: -4, qb: -4 }],
  };
  assert.throws(() => solveBeam(b), /redundant/);
  const r = beamFEM(b, steel, 12);
  close(r.reactions[0].m, 12);
  close(r.reactions[1].m, -12);
  close(r.at(3).m, 6);
  close(r.fem.atX(3), (-1000 * 4000 * 6 ** 4) / (384 * EI));
});
test('partial trapezoid, point couple, axial force and overhang match free body equations', () => {
  const b: Beam = {
    ...simple,
    supports: [
      { x: 1, type: 'pin' },
      { x: 5, type: 'roller' },
    ],
    forces: [{ x: 4.7, fx: 2, fy: 1, m: -8 }],
    loads: [{ a: 1.3, b: 5.7, qa: -4, qb: 2 }],
  };
  const r = beamFEM(b, steel, 10);
  const reference = solveBeam(b);
  for (const x of [0, 1.3, 2, 4.7, 5.7, 6])
    for (const axis of ['n', 'v', 'm'] as const) close(r.at(x)[axis], reference.at(x)[axis]);
  assert.ok(r.fem.displacements.some((p) => p.x === 4.7));
});
test('Gerber joint transmits shear with a shared translation and independent rotations', () => {
  const gerber = calculate(example('gerber', 'x', 'case'));
  assert.equal(gerber.kind, 'beam');
  const r = beamFEM(gerber.beam, steel, 16);
  const hinge = r.fem.displacements.find((p) => p.x === 4)!;
  close(r.at(4).m, 0);
  close(r.at(4).v, 6);
  assert.ok(Math.abs(hinge.left - hinge.right) > 1e-5);
  close(r.reactions[0].fy, -2);
});
test('FE truss bar extension, normal stress and strain match the axial law', () => {
  const r = trussFEM(
    [
      { x: 0, y: 0, type: 'pin', fx: 0, fy: 0 },
      { x: 2, y: 0, type: 'roller', fx: 20, fy: 0 },
    ],
    [{ from: 1, to: 2 }],
    steel,
  );
  close(r.axial[0], 20);
  close(r.fem.stress[0], 1);
  close(r.fem.strains[0], 1 / 210000);
  close(r.fem.displacements[1].ux, 2000 / 210000);
  close(r.reactions[0].fx, -20);
});
test('redundant truss distributes load in proportion to member stiffness', () => {
  const r = trussFEM(
    [
      { x: 0, y: 0, type: 'pin', fx: 0, fy: 0 },
      { x: 1, y: 0, type: 'roller', fx: 30, fy: 0 },
      { x: 3, y: 0, type: 'pin', fx: 0, fy: 0 },
    ],
    [
      { from: 1, to: 2 },
      { from: 2, to: 3 },
    ],
    steel,
  );
  close(r.axial[0], 20);
  close(r.axial[1], -10);
});
test('simply supported natural frequencies converge to n²π√(EI/ρA)/(2L²)', () => {
  const exact = (Math.PI * Math.sqrt(EI / (7850 * 0.02))) / (2 * 6 ** 2);
  const coarse = beamFEM(mid, steel, 4, excitation).fem.dynamics!;
  const fine = beamFEM(mid, steel, 16, excitation).fem.dynamics!;
  assert.equal(fine.modes.length, 3);
  assert.ok(Math.abs(fine.modes[0].hz - exact) < Math.abs(coarse.modes[0].hz - exact));
  fine.modes.forEach(({ hz, values }, i) => {
    assert.ok(Math.abs(hz / (exact * (i + 1) ** 2) - 1) < 0.0001);
    close(Math.max(...values.map(Math.abs)), 1);
    close(values[0], 0);
    close(values.at(-1)!, 0);
  });
});
test('cantilever first mode matches βL=1.875104 and zero-frequency limit matches statics', () => {
  const f = beamFEM(fixed, steel, 16, { ...excitation, hz: 0 }).fem;
  const exact = (1.8751040687 ** 2 * Math.sqrt(EI / (7850 * 0.02))) / (2 * Math.PI * 36);
  assert.ok(Math.abs(f.dynamics!.modes[0].hz / exact - 1) < 1e-5);
  f.curve.forEach((v, i) => close(f.dynamics!.response[i].amplitude, Math.abs(v.uy)));
});
test('modal damping controls resonant amplification and undamped singular response is rejected', () => {
  const hz = beamFEM(mid, steel, 12, excitation).fem.dynamics!.modes[0].hz;
  const response = (dampingPercent: number) =>
    beamFEM(mid, steel, 12, { ...excitation, hz, dampingPercent }).fem.dynamics!.peak;
  assert.ok(response(2).amplitude > 2 * response(5).amplitude);
  assert.ok(Math.abs(response(2).phase - 90) < 1);
  assert.throws(() => response(0), /vibration/);
});
test('invalid material, unstable systems, invalid damping and excessive meshes fail closed', () => {
  assert.throws(() => beamFEM(mid, { ...steel, eGPa: 0 }, 8), /material/);
  assert.throws(() => beamFEM({ ...mid, supports: [{ x: 0, type: 'pin' }] }, steel, 8), /unstable/);
  assert.throws(() => beamFEM(mid, steel, 5000), /mesh/);
  assert.throws(() => beamFEM(mid, steel, 8, { ...excitation, dampingPercent: -2 }), /vibration/);
  assert.throws(
    () =>
      trussFEM(
        [
          { x: 0, y: 0, type: 'pin', fx: 0, fy: 0 },
          { x: 1, y: 1, type: 'free', fx: 0, fy: 0 },
        ],
        [{ from: 1, to: 2 }],
        steel,
      ),
    /unstable/,
  );
});
test('dynamic and truss inputs round-trip while legacy statics remains the default', () => {
  for (const kind of ['beam', 'truss'] as const) {
    const s = example(kind, '1', 'test');
    const before = calculate(s);
    assert.ok(before.kind !== 'space' && !before.fem);
    s.analysis = {
      ...defaultAnalysis,
      method: kind === 'beam' ? 'dynamic' : 'elastic',
      width: '100,0',
    };
    const parsed = JSON.parse(JSON.stringify(s));
    assert.ok(isStudy(parsed));
    const r = calculate(parsed);
    assert.ok(r.kind !== 'space' && r.fem);
    const rows = csv(r)
      .split('\r\n')
      .map((l) => l.split(','));
    assert.equal(new Set(rows.map((row) => row.length)).size, 1);
    assert.ok(rows[0].includes('uy_mm'));
    assert.ok(!isStudy({ ...s, analysis: { ...s.analysis, method: 'arbitrary' } }));
    assert.ok(!isStudy({ ...s, analysis: { ...s.analysis, e: 5 } }));
  }
});

test('interior displacement peak uses the slope root, independently of plot spacing', () => {
  const b = { ...fixed, forces: [{ x: 6, fx: 0, fy: -4, m: 7 }] };
  const r = beamFEM(b, steel, 3);
  const x = 2 * (6 - 7 / 4);
  // A larger opposing end moment puts the stationary section inside the beam.
  const inside = beamFEM({ ...fixed, forces: [{ x: 6, fx: 0, fy: -4, m: 14 }] }, steel, 3);
  close(inside.fem.deflection.x, 5);
  close(r.fem.deflection.x, Math.min(x, 6));
});
test('steady motion converts mm into SI velocity and acceleration over a cycle', () => {
  const a = harmonicMotion(10, 0, 2, 0);
  close(a.displacement, 10);
  close(a.velocity, 0);
  close(a.acceleration, -0.01 * (4 * Math.PI) ** 2);
  const b = harmonicMotion(10, 90, 2, 0);
  close(b.displacement, 0);
  close(b.velocity, -0.04 * Math.PI);
});

test('mechanics project owns its cases; switching projects preserves separate caches and legacy bytes', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const key = 'user:workspace:mechanics';
  const w = { selected: 'a', cases: [example('beam', 'a', 'Legacy')] };
  const fresh = createMechanicsProject(w, 'project-a', 'A');
  storage.setItem(key, JSON.stringify(w));
  const first = loadMechanicsProject(storage, key, fresh);
  const legacyBytes = storage.getItem(key);
  first.resources.push({
    resourceId: 'opaque',
    resourceType: 'other',
    schemaVersion: '1',
    mediaType: 'application/json',
    inline: { retained: true },
  });
  saveMechanicsProject(storage, key, first);
  const b = createMechanicsProject({ selected: 'b', cases: [example('truss', 'b', 'B')] }, 'project-b', 'B');
  saveMechanicsProject(storage, key, b);
  assert.equal(readMechanicsProject(storage, key)?.projectId, 'project-b');
  assert.equal(projectWorkspace(readMechanicsProject(storage, key)!).cases[0].title, 'B');
  assert.equal(readMechanicsProject(storage, 'other:user'), undefined);
  const a = parseMechanicsProject(storage.getItem(key + ':project:project-a')!);
  assert.equal(a.projectId, 'project-a');
  assert.deepEqual(updateMechanicsProject(a, mechanicsSelection(a), w).resources[1].inline, {
    retained: true,
  });
  assert.equal(storage.getItem(key), legacyBytes);
  storage.setItem(key + ':active-project', 'missing');
  assert.throws(() => loadMechanicsProject(storage, key, fresh), /missing project/);
});

function strengthResult(study: ReturnType<typeof example>) {
  const result = calculate(study);
  assert.equal(result.kind, 'strength');
  return result.data;
}

test('eccentric load on the kern boundary, weak-axis Euler limit and effective length scaling', () => {
  const s = example('profile', '1', 'column');
  s.tables[0] = [['0', '0', '120', '240']];
  s.tables[1] = [['-288', '0', '0', '20', '0']];
  s.tables[2] = [['200', '6', '1', '235']];
  const d = strengthResult(s);
  assert.equal(d.model, 'profile');
  const a = d.values;
  close(a.sigmaMin_MPa, -20);
  close(a.sigmaMax_MPa, 0);
  close(a.I2_mm4, (240 * 120 ** 3) / 12);
  close(a.NEuler_kN, (Math.PI ** 2 * 200 * a.I2_mm4) / 6000 ** 2);
  assert.equal(d.aboveYield, false);
  s.tables[2][0][2] = '0,5';
  const fixed = strengthResult(s);
  assert.equal(fixed.model, 'profile');
  close(fixed.values.NEuler_kN, 4 * a.NEuler_kN);
  assert.equal(fixed.aboveYield, true);
  assert.match(report(calculate(s), mechanicsCopy('hu')).join(' '), /folyáshatárt/);
});

test('asymmetric L section preserves both moments, trace and centroid under translation', () => {
  const s = example('profile', '1', 'angle');
  s.tables[0] = [
    ['0', '0', '20', '10'],
    ['0', '10', '10', '10'],
  ];
  s.tables[1] = [['0', '0.1', '-0.2', '0', '0']];
  const result = strengthResult(s);
  assert.equal(result.model, 'profile');
  const a = result.values;
  close(a.yc_mm, 25 / 3);
  close(a.zc_mm, 25 / 3);
  close(a.Iyz_mm4, -10000 / 3);
  close(a.theta1_deg!, 45);
  close(a.I1_mm4 + a.I2_mm4, a.Ip_mm4);
  close(a.Iyz_mm4 * a.gy_MPaPerMm + a.Iy_mm4 * a.gz_MPaPerMm, 1e5);
  close(a.Iz_mm4 * a.gy_MPaPerMm + a.Iyz_mm4 * a.gz_MPaPerMm, 2e5);
  s.tables[0] = [
    ['-150', '501', '20', '10'],
    ['-150', '511', '10', '10'],
  ];
  const shifted = strengthResult(s);
  assert.equal(shifted.model, 'profile');
  close(shifted.values.I1_mm4, a.I1_mm4);
  close(shifted.values.sigmaMin_MPa, a.sigmaMin_MPa);
});

test('invalid, detached, corner-only and overlapping sections never return results', () => {
  const s = example('profile', '1', 'bad');
  for (const [y, z] of [
    [5, 5],
    [0, 11],
    [10, 10],
    [0, 0],
  ]) {
    s.tables[0] = [
      ['0', '0', '10', '10'],
      [String(y), String(z), '10', '10'],
    ];
    assert.throws(() => calculate(s), /profileError/);
  }
  s.tables[0] = [];
  assert.throws(() => calculate(s), /profileError/);
  s.tables[0] = Array(33).fill(['0', '0', '10', '10']);
  assert.ok(!isStudy(s));
  assert.ok(!isStudy({ ...example('shaft', '1', ''), analysis: defaultAnalysis }));
});

test('Mohr transformation reaches a principal direction and includes out-of-plane thermal strain', () => {
  const s = example('plane', '1', 'stress');
  s.tables[0][0][3] = String((Math.atan2(40, 30) * 90) / Math.PI);
  s.tables[1] = [['200', '0.25', '12', '10']];
  const d = strengthResult(s);
  assert.equal(d.model, 'plane');
  close(d.values.sigma1_MPa, 100);
  close(d.values.sigma2_MPa, 0);
  close(d.values.sigmaN_MPa, 100);
  close(d.values.tauNT_MPa, 0);
  close(d.values.G_GPa, 80);
  close(d.values.gammaXZ_micro, 500);
  close(d.values.epsilonX_micro, 495);
  close(d.values.epsilonY_micro, -5);
  s.tables[0] = [['8', '8', '0', '-45']];
  const equal = strengthResult(s);
  assert.equal(equal.model, 'plane');
  assert.equal(equal.values.theta1_deg, undefined);
  for (const nu of ['-1', '0.5']) {
    s.tables[1][0][1] = nu;
    assert.throws(() => calculate(s), /poissonError/);
  }
});

test('solid and hollow shafts recover torsional stress, twist sign and positive energy', () => {
  const s = example('shaft', '1', 'torsion');
  for (const d of [0, 40]) {
    s.tables[0][0][1] = String(d);
    s.tables[1][0][1] = '-1';
    const a = strengthResult(s);
    assert.equal(a.model, 'shaft');
    const J = (Math.PI * (60 ** 4 - d ** 4)) / 32;
    close(a.values.J_mm4, J);
    close(a.values.tauOuter_MPa, -30e6 / J);
    close(a.values.phi_rad, (-1e6 * 2000) / (80000 * J));
    close(a.values.U_J, -500 * a.values.phi_rad);
  }
  for (const d of ['-1', '60', '61']) {
    s.tables[0][0][1] = d;
    assert.throws(() => calculate(s), /diameterError/);
  }
});

test('free thermal expansion and full restraint reverse under cooling', () => {
  const s = example('thermal', '1', 'temperature');
  for (const sign of [-1, 0, 1]) {
    s.tables[1][0][1] = String(40 * sign);
    const d = strengthResult(s);
    assert.equal(d.model, 'thermal');
    close(d.values.deltaFree_mm, 1.44 * sign);
    close(d.values.sigmaFixed_MPa, -100.8 * sign);
    close(d.values.NFixed_kN, -100.8 * sign);
    close(d.values.UFixed_J, 72.576 * sign ** 2);
  }
});

test('rectangular pure bending is continuous at first yield, odd and bounded by Mp', () => {
  const s = example('plastic', '1', 'yield');
  s.tables[0] = [['100', '200', '200', '200']];
  for (const k of [0, 0.005, 0.01, 0.02, -0.02, 1e6]) {
    s.tables[1][0][0] = String(k);
    const d = strengthResult(s);
    assert.equal(d.model, 'plastic');
    const a = d.values;
    close(a.kappaY_perM, 0.01);
    close(a.Mp_kNm, 200);
    if (Math.abs(k) <= 0.01) close(a.M_kNm, (((200 * 2) / 3) * k) / 0.01);
    if (Math.abs(k) === 0.02) {
      close(a.core_mm, 100);
      close(a.M_kNm, (Math.sign(k) * 200 * 11) / 12);
    }
    assert.ok(Math.abs(a.M_kNm) <= a.Mp_kNm);
  }
});

test('FEM cut snapshots retain source, do not mix shear limits and use parabolic shear through depth', () => {
  const s = example('beam', '1', 'beam');
  s.analysis = { ...defaultAnalysis, method: 'elastic' };
  const r = calculate(s);
  assert.equal(r.kind, 'beam');
  close(r.fem!.energy, (0.5 * 12000 * 12e3 * 6 ** 3) / (48 * 210e9 * ((0.1 * 0.2 ** 3) / 12)));
  const cut = cutStudy(r, 3, false, 'section', 'S1');
  assert.equal(cut.source, 'S1');
  const profile = strengthResult(cut);
  assert.equal(profile.model, 'profile');
  close(profile.min.sigma, -27);
  close(profile.max.sigma, 27);
  for (const right of [true, false]) {
    for (const depth of [-1, 0, 0.5, 1]) {
      const point = strengthResult(cutStudy(r, 3, right, 'point', 'S1', depth));
      assert.equal(point.model, 'plane');
      close(point.sx, 27 * depth);
      close(point.tau, (right ? -1 : 1) * 0.45 * (1 - depth ** 2));
    }
  }
  assert.throws(() => cutStudy(r, 0, false, '', ''), /geometry/);
  assert.throws(() => cutStudy(r, 3, true, '', '', 1.1), /geometry/);
  const truss = example('truss', '2', 'truss');
  truss.analysis = s.analysis;
  const t = calculate(truss);
  assert.equal(t.kind, 'truss');
  close(t.fem!.energy, -8 * t.fem!.displacements[2].uy);
});

test('strength cases survive whole-project exchange with CSV and localized manuscript reports', () => {
  const cases = (['profile', 'plane', 'thermal', 'plastic', 'shaft'] as const).map((p) => example(p, p, p));
  const project = createMechanicsProject({ selected: 'plane', cases }, 'strength', 'Strength II');
  assert.equal(project.resources[0].schemaVersion, '2');
  const p = projectWorkspace(parseMechanicsProject(JSON.stringify(project)));
  assert.deepEqual(p.cases, cases);
  for (const s of p.cases) {
    const r = calculate(s);
    const [header, row] = csv(r).split('\r\n');
    assert.equal(row.split(',').length, header.split(',').length);
    assert.ok(row.startsWith(s.kind + ','));
    for (const lang of ['hu', 'en', 'de']) {
      const lines = report(r, mechanicsCopy(lang));
      assert.equal(lines[0], mechanicsCopy(lang)[s.kind]);
      assert.doesNotMatch(lines.join(' '), /undefined|Infinity|NaN/);
    }
  }
});

test('classic v1 remains compatible; known mislabeled strength cases migrate without losing other data', () => {
  const beam = example('beam', 'beam', 'Beam');
  const strength = example('profile', 'strength', 'Strength');
  const workspace = { selected: 'beam', cases: [beam] };
  const classic = createMechanicsProject(workspace, 'classic', 'Classic');
  assert.equal(classic.resources[0].schemaVersion, '1');
  assert.equal(beam.version, 1);
  assert.equal(strength.version, 2);
  assert.deepEqual(parseMechanicsProject(JSON.stringify(classic)), classic);
  const transitional = {
    ...classic,
    resources: [
      {
        ...classic.resources[0],
        note: 'descriptor retained',
        inline: {
          ...workspace,
          sourceExtension: { retained: true },
          cases: [beam, { ...strength, version: 1, annotations: ['retain'] }],
        },
      },
      {
        resourceId: 'other',
        resourceType: 'other',
        schemaVersion: '99',
        mediaType: 'application/json',
        inline: { untouched: true },
      },
    ],
  };
  const raw = JSON.stringify(transitional);
  const migrated = parseMechanicsProject(raw);
  assert.equal(migrated.resources[0].schemaVersion, '2');
  assert.deepEqual(migrated.resources[1], transitional.resources[1]);
  assert.equal(migrated.resources[0].note, 'descriptor retained');
  assert.deepEqual(projectWorkspace(migrated).cases[1], {
    ...strength,
    annotations: ['retain'],
  });
  assert.equal(migrated.projectId, classic.projectId);
  assert.equal(migrated.updatedAt, classic.updatedAt);
  assert.deepEqual(parseMechanicsProject(JSON.stringify(migrated)), migrated);
  assert.deepEqual(readStudy({ ...strength, version: 1 }), strength);
  assert.throws(() => readStudy({ ...strength, version: 3 }), /unsupported/);
  assert.throws(() => readStudy({ ...strength, version: 1, kind: 'future' }), /unsupported/);
  const data = new Map<string, string>([
    ['k:active-project', 'classic'],
    ['k:project:classic', raw],
  ]);
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const failing = {
    ...storage,
    setItem: (key: string) => {
      throw Error('quota ' + key);
    },
  };
  assert.throws(() => saveMechanicsProject(failing, 'k', migrated), /quota/);
  assert.equal(data.get('k:project:classic'), raw);
  saveMechanicsProject(storage, 'k', migrated);
  assert.equal(data.get('k:project:classic:legacy-v1'), raw);
  assert.equal(readMechanicsProject(storage, 'k')?.resources[0].schemaVersion, '2');
  const future = JSON.stringify({
    ...classic,
    resources: [{ ...classic.resources[0], schemaVersion: '3' }],
  });
  data.set('k:project:classic', future);
  assert.throws(() => readMechanicsProject(storage, 'k'), /unsupported/);
  assert.equal(readMechanicsRecovery(storage, 'k'), future);
});

test('resource edits bind project ID, resource ID, type, media and version; upgrade is explicit and monotonic', () => {
  const beam = example('beam', 'beam', 'Beam');
  const workspace = { selected: 'beam', cases: [beam] };
  const project = createMechanicsProject(workspace, 'original', 'Original', '2026-12-20T00:00:00.000Z');
  project.resources[0].note = 'keep this';
  project.resources.push({
    resourceId: 'other',
    resourceType: 'graph',
    schemaVersion: '2',
    mediaType: 'application/json',
    inline: { graph: true },
  });
  const selection = mechanicsSelection(project);
  const updated = { ...workspace, cases: [{ ...beam, title: 'Edited' }] };
  const before = structuredClone(project);
  const now = '2026-12-21T00:00:00.000Z';
  const edited = updateMechanicsProject(project, selection, updated, now);
  assert.deepEqual(edited, {
    ...before,
    updatedAt: now,
    resources: [{ ...before.resources[0], inline: updated }, before.resources[1]],
  });
  assert.deepEqual(project, before);
  for (const change of [
    { projectId: 'other' },
    { resourceId: 'other' },
    { resourceType: 'other' },
    { mediaType: 'text/plain' },
    { schemaVersion: '2' },
  ]) {
    assert.throws(
      () => updateMechanicsProject(project, { ...selection, ...change } as typeof selection, updated),
      /selection changed/,
    );
  }
  assert.throws(
    () => updateMechanicsProject({ ...project, projectId: 'other' }, selection, updated),
    /selection changed/,
  );
  const mixed = {
    ...workspace,
    cases: [beam, example('shaft', 'shaft', 'Shaft')],
  };
  assert.throws(() => updateMechanicsProject(project, selection, mixed), /requires migration/);
  const upgraded = editMechanicsProject(project, selection, mixed, now);
  assert.equal(upgraded.resources[0].schemaVersion, '2');
  assert.deepEqual(upgraded.resources[1], project.resources[1]);
  assert.throws(() => editMechanicsProject(upgraded, selection, workspace), /selection changed/);
  const reduced = editMechanicsProject(
    upgraded,
    mechanicsSelection(upgraded),
    workspace,
    '2026-12-19T00:00:00.000Z',
  );
  assert.equal(reduced.resources[0].schemaVersion, '2');
  assert.equal(reduced.updatedAt, now);
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
  saveMechanicsProject(storage, 'k', project);
  const original = data.get('k:project:original');
  saveMechanicsProject(storage, 'k', upgraded);
  assert.equal(data.get('k:project:original:legacy-v1'), original);
  const next = createMechanicsProject(workspace, 'next', 'Next');
  assert.throws(
    () =>
      saveMechanicsProject(
        {
          ...storage,
          setItem: (key, value) => {
            if (key === 'k:active-project') throw Error('selector write failed');
            storage.setItem(key, value);
          },
        },
        'k',
        next,
      ),
    /selector write failed/,
  );
  assert.equal(readMechanicsProject(storage, 'k')?.projectId, 'original');
  assert.equal(parseMechanicsProject(data.get('k:project:next')!).projectId, 'next');
});
