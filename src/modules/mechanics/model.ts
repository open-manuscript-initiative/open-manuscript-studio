import { strength, strengthGroups, strengthExample, strengthColumns, type StrengthData } from './strength';
import { beamFEM, trussFEM, stresses } from './finiteElements';
import {
  check,
  resultant,
  solveBeam,
  solveTruss,
  type Beam,
  type Joint,
  type Support,
  type Vector,
} from './statics';
import type { Copy } from './copy';

export const presets = [
  'beam',
  'cantilever',
  'gerber',
  'truss',
  'space',
  'profile',
  'plane',
  'shaft',
  'thermal',
  'plastic',
] as const;
export type Preset = (typeof presets)[number];
export const groups = {
  ...strengthGroups,
  beam: ['span', 'supports', 'forces', 'loads', 'hinges'],
  truss: ['nodes', 'bars'],
  space: ['origin', 'vectors'],
} as const;
export type Kind = keyof typeof groups;
export type Group = (typeof groups)[Kind][number];
export const columns = {
  ...strengthColumns,
  span: ['L [m]'],
  supports: ['x [m]', 'type'],
  forces: ['x [m]', 'Fx [kN]', 'Fy [kN]', 'M [kN·m]'],
  loads: ['a [m]', 'b [m]', 'qa [kN/m]', 'qb [kN/m]'],
  hinges: ['x [m]'],
  nodes: ['x [m]', 'y [m]', 'Fx [kN]', 'Fy [kN]', 'type'],
  bars: ['from', 'to'],
  origin: ['x [m]', 'y [m]', 'z [m]'],
  vectors: [
    'x [m]',
    'y [m]',
    'z [m]',
    'Fx [kN]',
    'Fy [kN]',
    'Fz [kN]',
    'Mx [kN·m]',
    'My [kN·m]',
    'Mz [kN·m]',
  ],
};
export const options = (g: Group) =>
  g === 'nodes' ? (['free', 'pin', 'roller', 'wall'] as const) : (['pin', 'roller', 'fixed'] as const);
export function limit(g: Group) {
  if (g === 'nodes') return 60;
  if (g === 'bars') return 120;
  return ['supports', 'forces', 'loads', 'hinges', 'vectors', 'parts'].includes(g) ? 32 : 1;
}
export const defaultAnalysis = {
  method: 'static' as 'static' | 'elastic' | 'dynamic',
  e: '210',
  width: '100',
  height: '200',
  divisions: '16',
  density: '7850',
  frequency: '5',
  damping: '2',
};
export type Analysis = typeof defaultAnalysis;
export function studyVersion(kind: Kind): 1 | 2 {
  return kind === 'beam' || kind === 'truss' || kind === 'space' ? 1 : 2;
}
export interface Study {
  analysis?: Analysis;
  version: 1 | 2;
  id: string;
  title: string;
  source: string;
  kind: Kind;
  tables: string[][][];
}
export interface Workspace {
  cases: Study[];
  selected: string;
}
export function example(preset: Preset, id: string, title: string): Study {
  const base = { version: 1 as const, id, title, source: '' };
  if (
    preset !== 'beam' &&
    preset !== 'cantilever' &&
    preset !== 'gerber' &&
    preset !== 'truss' &&
    preset !== 'space'
  )
    return {
      ...base,
      version: 2,
      kind: preset,
      tables: strengthExample(preset),
    };
  if (preset === 'space')
    return {
      ...base,
      kind: 'space',
      tables: [[['0', '0', '0']], [['2', '0', '0', '0', '-10', '0', '0', '0', '0']]],
    };
  if (preset === 'truss')
    return {
      ...base,
      kind: 'truss',
      tables: [
        [
          ['0', '0', '0', '0', 'pin'],
          ['6', '0', '0', '0', 'roller'],
          ['3', '4', '0', '-16', 'free'],
        ],
        [
          ['1', '2'],
          ['1', '3'],
          ['2', '3'],
        ],
      ],
    };
  if (preset === 'gerber')
    return {
      ...base,
      kind: 'beam',
      tables: [
        [['8']],
        [
          ['0', 'pin'],
          ['3', 'roller'],
          ['8', 'roller'],
        ],
        [['6', '0', '-12', '0']],
        [],
        [['4']],
      ],
    };
  if (preset === 'cantilever')
    return {
      ...base,
      kind: 'beam',
      tables: [[['3']], [['0', 'fixed']], [['3', '0', '-5', '0']], [], []],
    };
  return {
    ...base,
    kind: 'beam',
    tables: [
      [['6']],
      [
        ['0', 'pin'],
        ['6', 'roller'],
      ],
      [['3', '0', '-12', '0']],
      [],
      [],
    ],
  };
}
function short(s: unknown, length: number): s is string {
  return typeof s === 'string' && s.length <= length;
}
export function isStudy(input: unknown): input is Study {
  if (!input || typeof input !== 'object') return false;
  const s = input as Study;
  if (
    !short(s.id, 100) ||
    !s.id ||
    !short(s.title, 150) ||
    !short(s.source, 500) ||
    typeof s.kind !== 'string' ||
    !Object.hasOwn(groups, s.kind) ||
    s.version !== studyVersion(s.kind) ||
    !Array.isArray(s.tables)
  )
    return false;
  if (s.analysis !== undefined) {
    const a = s.analysis;
    if (
      !a ||
      typeof a !== 'object' ||
      Array.isArray(a) ||
      (s.kind !== 'beam' && s.kind !== 'truss') ||
      !['static', 'elastic', 'dynamic'].includes(a.method) ||
      (a.method === 'dynamic' && s.kind !== 'beam') ||
      Object.keys(a).length !== Object.keys(defaultAnalysis).length ||
      !Object.keys(defaultAnalysis).every((k) => short(a[k as keyof Analysis], 32))
    )
      return false;
  }
  const names = groups[s.kind];
  return (
    s.tables.length === names.length &&
    names.every((g, i) => {
      const rows = s.tables[i];
      return (
        Array.isArray(rows) &&
        rows.length <= limit(g) &&
        (limit(g) > 1 || rows.length === 1) &&
        rows.every(
          (row) =>
            Array.isArray(row) &&
            row.length === columns[g].length &&
            row.every(
              (cell, j) =>
                short(cell, 32) && (columns[g][j] !== 'type' || options(g).some((v) => v === cell)),
            ),
        )
      );
    })
  );
}
export function isWorkspace(input: unknown): input is Workspace {
  if (!input || typeof input !== 'object') return false;
  const w = input as Workspace;
  return (
    Array.isArray(w.cases) &&
    w.cases.length <= 30 &&
    w.cases.every(isStudy) &&
    new Set(w.cases.map((s) => s.id)).size === w.cases.length &&
    w.cases.some((s) => s.id === w.selected)
  );
}

// Build 5476 introduced the strength kinds while still writing version 1.
// Recognize only that known transitional representation and upgrade its marker,
// never infer a schema for an unknown kind or an unsupported version.
export function readStudy(input: unknown): Study {
  if (isStudy(input)) return input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const s = input as Study;
    if (
      s.version === 1 &&
      typeof s.kind === 'string' &&
      Object.hasOwn(groups, s.kind) &&
      studyVersion(s.kind) === 2
    ) {
      const migrated = { ...s, version: 2 };
      if (isStudy(migrated)) return migrated;
    }
  }
  throw Error('invalid or unsupported mechanics case');
}

export function readWorkspace(input: unknown): Workspace {
  if (isWorkspace(input)) return input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const w = input as Workspace;
    if (Array.isArray(w.cases) && w.cases.length <= 30) {
      const migrated = { ...w, cases: w.cases.map(readStudy) };
      if (isWorkspace(migrated)) return migrated;
    }
  }
  throw Error('invalid or unsupported mechanics workspace');
}

function num(cell: string) {
  const text = cell.trim().replace(',', '.');
  const value = Number(text);
  check(
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) &&
      Math.abs(value) <= 1e9 &&
      (value === 0 ? !/[1-9]/.test(text.split(/[eE]/)[0]) : Math.abs(value) >= 1e-12),
    'number',
  );
  return value;
}
export function calculate(study: Study) {
  check(isStudy(study), 'geometry');
  const t = study.tables;
  if (study.kind === 'space') {
    const origin = t[0][0].map(num) as Vector;
    const actions = t[1].map((row) => ({
      position: row.slice(0, 3).map(num) as Vector,
      force: row.slice(3, 6).map(num) as Vector,
      couple: row.slice(6).map(num) as Vector,
    }));
    return { kind: study.kind, origin, ...resultant(origin, actions) };
  }
  if (study.kind !== 'beam' && study.kind !== 'truss')
    return strength(
      study.kind,
      t.map((table) => table.map((row) => row.map(num))),
    );
  const analysis = study.analysis ?? defaultAnalysis;
  const section =
    analysis.method === 'static'
      ? undefined
      : {
          eGPa: num(analysis.e),
          widthMM: num(analysis.width),
          heightMM: num(analysis.height),
        };
  if (study.kind === 'truss') {
    const nodes = t[0].map(([x, y, fx, fy, type]) => ({
      x: num(x),
      y: num(y),
      fx: num(fx),
      fy: num(fy),
      type: type as Joint['type'],
    }));
    const bars = t[1].map(([a, b]) => ({ from: num(a), to: num(b) }));
    const solved = section ? trussFEM(nodes, bars, section) : { ...solveTruss(nodes, bars), fem: undefined };
    return { kind: study.kind, nodes, bars, ...solved };
  }
  const beam: Beam = {
    length: num(t[0][0][0]),
    supports: t[1].map(([x, type]) => ({
      x: num(x),
      type: type as Support['type'],
    })),
    forces: t[2].map(([x, fx, fy, m]) => ({
      x: num(x),
      fx: num(fx),
      fy: num(fy),
      m: num(m),
    })),
    loads: t[3].map(([a, b, qa, qb]) => ({
      a: num(a),
      b: num(b),
      qa: num(qa),
      qb: num(qb),
    })),
    hinges: t[4].map(([x]) => num(x)),
  };
  const excitation =
    analysis.method === 'dynamic'
      ? {
          density: num(analysis.density),
          hz: num(analysis.frequency),
          dampingPercent: num(analysis.damping),
        }
      : undefined;
  const solved = section
    ? beamFEM(beam, section, num(analysis.divisions), excitation)
    : { ...solveBeam(beam), fem: undefined };
  return { kind: study.kind, beam, ...solved };
}
export type Result = ReturnType<typeof calculate>;
// Capture a single one-sided static cut. A snapshot never modifies the beam.
export function cutStudy(
  beam: Extract<Result, { kind: 'beam' }>,
  x: number,
  right: boolean,
  title: string,
  source: string,
  depth?: number,
): Study {
  check(
    !!beam.fem && x >= 0 && x <= beam.beam.length && (x !== 0 || right) && (x !== beam.beam.length || !right),
    'geometry',
  );
  const { widthMM, heightMM, eGPa } = beam.fem.section;
  const cut = beam.at(x, right);
  const snapshot = example(depth === undefined ? 'profile' : 'plane', 'cut', title.slice(0, 150));
  snapshot.source = source;
  // Suppress roundoff at zero resultants and keep generated inputs in the parser's range.
  const value = (n: number) => String(Math.abs(n) < 1e-12 ? 0 : n);
  if (depth === undefined) {
    snapshot.tables[0] = [['0', '0', String(widthMM), String(heightMM)]];
    snapshot.tables[1] = [[value(cut.n), value(cut.m), '0', '0', '0']];
    snapshot.tables[2][0][0] = String(eGPa);
    snapshot.tables[2][0][1] = String(beam.beam.length);
  } else {
    check(depth >= -1 && depth <= 1, 'geometry');
    const { top, bottom, shear } = stresses(beam.fem.section, cut);
    const normal = (top * (1 - depth) + bottom * (1 + depth)) / 2;
    snapshot.tables[0] = [[value(normal), '0', value(shear * (1 - depth ** 2)), '0']];
    snapshot.tables[1][0][0] = String(eGPa);
  }
  return snapshot;
}
export const axes = ['n', 'v', 'm'] as const;
export function fmt(x: number) {
  return String(Number(x.toPrecision(7)));
}
export function peak(r: Extract<Result, { kind: 'beam' }>, key: (typeof axes)[number]) {
  return r.samples.reduce((a, b) => (Math.abs(a[key]) >= Math.abs(b[key]) ? a : b));
}
function strengthReport(data: StrengthData, t: Copy) {
  const lines = [t[data.model]];
  if (data.model === 'profile') {
    const a = data.values;
    lines.push(
      'A = ' + fmt(a.A_mm2) + ' mm² · S = (' + fmt(a.yc_mm) + ', ' + fmt(a.zc_mm) + ') mm',
      'Iy = ' + fmt(a.Iy_mm4) + ' · Iz = ' + fmt(a.Iz_mm4) + ' · Iyz = ' + fmt(a.Iyz_mm4) + ' mm⁴',
      'I₁ = ' + fmt(a.I1_mm4) + ' · I₂ = ' + fmt(a.I2_mm4) + ' · Ip = ' + fmt(a.Ip_mm4) + ' mm⁴',
      'θ₁ = ' + (a.theta1_deg === undefined ? t.indeterminate : fmt(a.theta1_deg) + '°'),
      'N = ' + fmt(a.N_kN) + ' kN · (ey, ez) = (' + fmt(a.ey_mm) + ', ' + fmt(a.ez_mm) + ') mm',
      'My = ' + fmt(a.MyTotal_kNm) + ' · Mz = ' + fmt(a.MzTotal_kNm) + ' kN·m',
      'σ [MPa] = ' +
        fmt(a.sigma0_MPa) +
        ' + (' +
        fmt(a.gy_MPaPerMm) +
        ') Δy + (' +
        fmt(a.gz_MPaPerMm) +
        ') Δz',
      'σmin = ' +
        fmt(data.min.sigma) +
        ' MPa · (y, z) = (' +
        fmt(data.min.y) +
        ', ' +
        fmt(data.min.z) +
        ') mm',
      'σmax = ' +
        fmt(data.max.sigma) +
        ' MPa · (y, z) = (' +
        fmt(data.max.y) +
        ', ' +
        fmt(data.max.z) +
        ') mm',
      t.column + ' · i₂ = ' + fmt(a.iMin_mm) + ' mm · KL = ' + fmt(a.Leff_m) + ' m',
      'E = ' + fmt(a.E_GPa) + ' GPa · fy = ' + fmt(a.fy_MPa) + ' MPa · K = ' + fmt(a.K),
      'λ = ' + fmt(a.lambda) + ' · λy = ' + fmt(a.lambdaY),
      'Ncr = ' + fmt(a.NEuler_kN) + ' kN · σcr = ' + fmt(a.sigmaEuler_MPa) + ' MPa',
      t.eulerLimit,
      ...(data.aboveYield ? [t.eulerWarning] : []),
    );
  } else if (data.model === 'plane') {
    const a = data.values;
    lines.push(
      'σx = ' +
        fmt(a.sigmaX_MPa) +
        ' · σz = ' +
        fmt(a.sigmaZ_MPa) +
        ' · τxz = ' +
        fmt(a.tauXZ_MPa) +
        ' MPa · θ = ' +
        fmt(a.theta_deg) +
        '°',
      'σ₁ = ' + fmt(a.sigma1_MPa) + ' · σ₂ = ' + fmt(a.sigma2_MPa) + ' MPa',
      'θ₁ = ' + (a.theta1_deg === undefined ? t.indeterminate : fmt(a.theta1_deg) + '°'),
      'C = ' + fmt(a.center_MPa) + ' · τmax (xz) = ' + fmt(a.tauMaxPlane_MPa) + ' MPa',
      'σn = ' + fmt(a.sigmaN_MPa) + ' · σt = ' + fmt(a.sigmaT_MPa) + ' · τnt = ' + fmt(a.tauNT_MPa) + ' MPa',
      'E = ' + fmt(a.E_GPa) + ' GPa · ν = ' + fmt(a.nu) + ' · G = ' + fmt(a.G_GPa) + ' GPa',
      'α = ' + fmt(a.alpha_microPerK) + ' × 10⁻⁶/K · ΔT = ' + fmt(a.deltaT_K) + ' K',
      'εx = ' +
        fmt(a.epsilonX_micro) +
        ' · εz = ' +
        fmt(a.epsilonZ_micro) +
        ' · εy = ' +
        fmt(a.epsilonY_micro) +
        ' · γxz = ' +
        fmt(a.gammaXZ_micro) +
        ' (10⁻⁶)',
    );
  } else if (data.model === 'shaft') {
    const a = data.values;
    lines.push(
      'D = ' +
        fmt(a.D_mm) +
        ' · d = ' +
        fmt(a.d_mm) +
        ' mm · L = ' +
        fmt(a.L_m) +
        ' m · T = ' +
        fmt(a.T_kNm) +
        ' kN·m · G = ' +
        fmt(a.G_GPa) +
        ' GPa',
      'J = ' + fmt(a.J_mm4) + ' mm⁴ · Wp = ' + fmt(a.Wp_mm3) + ' mm³',
      'τ(D/2) = ' + fmt(a.tauOuter_MPa) + ' · τ(d/2) = ' + fmt(a.tauInner_MPa) + ' MPa',
      'φ = ' + fmt(a.phi_rad) + ' rad = ' + fmt(a.phi_deg) + '° · U = ' + fmt(a.U_J) + ' J',
    );
  } else if (data.model === 'thermal') {
    const a = data.values;
    lines.push(
      'A = ' + fmt(a.A_mm2) + ' mm² · L = ' + fmt(a.L_m) + ' m · E = ' + fmt(a.E_GPa) + ' GPa',
      'α = ' + fmt(a.alpha_microPerK) + ' × 10⁻⁶/K · ΔT = ' + fmt(a.deltaT_K) + ' K',
      t.free + ' · ε = ' + fmt(a.epsilonFree_micro) + ' × 10⁻⁶ · ΔL = ' + fmt(a.deltaFree_mm) + ' mm · σ = 0',
      t.restrained +
        ' · ΔL = 0 · σ = ' +
        fmt(a.sigmaFixed_MPa) +
        ' MPa · N = ' +
        fmt(a.NFixed_kN) +
        ' kN · U = ' +
        fmt(a.UFixed_J) +
        ' J',
    );
  } else {
    const a = data.values;
    lines.push(
      'b × h = ' +
        fmt(a.b_mm) +
        ' × ' +
        fmt(a.h_mm) +
        ' mm · E = ' +
        fmt(a.E_GPa) +
        ' GPa · fy = ' +
        fmt(a.fy_MPa) +
        ' MPa',
      'κ = ' + fmt(a.kappa_perM) + ' m⁻¹',
      'κy = ' + fmt(a.kappaY_perM) + ' m⁻¹ · My = ' + fmt(a.My_kNm) + ' · Mp = ' + fmt(a.Mp_kNm) + ' kN·m',
      'M = ' + fmt(a.M_kNm) + ' kN·m · σ ↓ = ' + fmt(a.sigmaBottom_MPa) + ' MPa',
      t.core + ' = ' + fmt(a.core_mm) + ' mm',
    );
  }
  return lines;
}
export function report(r: Result, t: Copy) {
  if (r.kind === 'strength') return strengthReport(r.data, t);
  if (r.kind === 'space')
    return [
      'O = (' + r.origin.map(fmt).join(', ') + ') m',
      'R = (' + r.force.map(fmt).join(', ') + ') kN',
      '|R| = ' + fmt(Math.hypot(...r.force)) + ' kN',
      'M(O) = (' + r.moment.map(fmt).join(', ') + ') kN·m',
    ];
  const lines: string[] = [];
  if (r.fem) {
    const { eGPa, widthMM, heightMM } = r.fem.section;
    lines.push(
      t.energy + ' · U = ' + fmt(r.fem.energy) + ' J',
      t.elastic + ' · E = ' + fmt(eGPa) + ' GPa · b × h = ' + fmt(widthMM) + ' × ' + fmt(heightMM) + ' mm',
    );
  }
  if (r.kind === 'beam') {
    if (r.fem) {
      const { normal, shear, deflection, dynamics, displacements } = r.fem;
      lines.push(
        t.elements + ' · ' + (displacements.length - 1),
        t.deflection + ' · ' + fmt(deflection.uy) + ' mm (x = ' + fmt(deflection.x) + ' m)',
        t.stress +
          ' · σ = ' +
          fmt(normal.value) +
          ' MPa (x = ' +
          fmt(normal.x) +
          ' m) · τ = ' +
          fmt(shear.shear) +
          ' MPa (x = ' +
          fmt(shear.x) +
          ' m)',
      );
      if (dynamics) {
        const { excitation, peak, modes } = dynamics;
        lines.push(
          t.dynamic +
            ' · ρ = ' +
            fmt(excitation.density) +
            ' kg/m³ · ζ = ' +
            fmt(excitation.dampingPercent) +
            ' %',
          ...modes.map((mode, i) => 'f' + (i + 1) + ' = ' + fmt(mode.hz) + ' Hz'),
          t.amplitude +
            ' · ' +
            fmt(excitation.hz) +
            ' Hz → ' +
            fmt(peak.amplitude) +
            ' mm (x = ' +
            fmt(peak.x) +
            ' m) · φ = ' +
            fmt(peak.phase) +
            '°',
        );
      }
    }
    lines.push('L = ' + fmt(r.beam.length) + ' m');
    r.reactions.forEach((f, i) =>
      lines.push(
        'R' +
          (i + 1) +
          ' (x = ' +
          fmt(f.x) +
          ' m) · Fx = ' +
          fmt(f.fx) +
          ' kN · Fy = ' +
          fmt(f.fy) +
          ' kN · M = ' +
          fmt(f.m) +
          ' kN·m',
      ),
    );
    lines.push(t.extreme);
    for (const k of axes) {
      const p = peak(r, k);
      lines.push(
        k.toUpperCase() + ' = ' + fmt(p[k]) + (k === 'm' ? ' kN·m' : ' kN') + ' (x = ' + fmt(p.x) + ' m)',
      );
    }
  } else {
    r.reactions.forEach((f, i) => {
      if (r.nodes[i].type !== 'free')
        lines.push('R' + (i + 1) + ' · Fx = ' + fmt(f.fx) + ' kN · Fy = ' + fmt(f.fy) + ' kN');
    });
    if (r.fem) {
      const shifts = r.fem.displacements.map((p) => Math.hypot(p.ux, p.uy));
      const d = Math.max(...shifts);
      lines.push(t.shift + ' · ' + fmt(d) + ' mm (#' + (1 + shifts.indexOf(d)) + ')');
    }
    lines.push(t.axial);
    r.axial.forEach((f, i) =>
      lines.push(
        'N' +
          (i + 1) +
          ' (' +
          r.bars[i].from +
          '–' +
          r.bars[i].to +
          ') = ' +
          fmt(f) +
          ' kN' +
          (f === 0 ? '' : ' · ' + (f > 0 ? t.tension : t.compression)) +
          (r.fem ? ' · σ = ' + fmt(r.fem.stress[i]) + ' MPa' : ''),
      ),
    );
  }
  lines.push(t.residual + ' = ' + fmt(Math.max(...r.residual.map(Math.abs))) + ' kN');
  if (r.reactions.some((f, i) => f.fy < 0 && (r.kind === 'truss' || r.beam.supports[i].type !== 'fixed'))) {
    lines.push(t.uplift);
  }
  return lines;
}
export function csv(r: Result) {
  if (r.kind === 'strength') {
    const values = Object.entries(r.data.values);
    return [
      'model,' + values.map(([k]) => k).join(','),
      r.data.model + ',' + values.map(([, v]) => v ?? '').join(','),
    ].join('\r\n');
  }
  if (r.kind === 'space')
    return ['Rx_kN,Ry_kN,Rz_kN,Mx_kNm,My_kNm,Mz_kNm', [...r.force, ...r.moment].join(',')].join('\r\n');
  if (r.kind === 'beam' && r.fem) {
    const { displacements, stress, curve, dynamics } = r.fem;
    const rows = [
      [
        'kind',
        'x_m',
        'Fx_kN',
        'Fy_kN',
        'Mr_kNm',
        'N_kN',
        'V_kN',
        'M_kNm',
        'top_MPa',
        'bottom_MPa',
        'shear_MPa',
        'ux_mm',
        'uy_mm',
        'theta_left_rad',
        'theta_right_rad',
        'amplitude_mm',
        'phase_deg',
        'mode1',
        'mode2',
        'mode3',
        'frequency_Hz',
        'energy_J',
      ],
    ];
    const add = (kind: string, x: number | undefined, offset: number, values: (number | undefined)[]) => {
      const row = new Array<string>(rows[0].length).fill('');
      row[0] = kind;
      row[1] = x === undefined ? '' : String(x);
      values.forEach((v, i) => {
        if (v !== undefined) row[offset + i] = String(v);
      });
      rows.push(row);
    };
    add('energy', undefined, 21, [r.fem.energy]);
    r.reactions.forEach((f) => add('reaction', f.x, 2, [f.fx, f.fy, f.m]));
    r.samples.forEach((f, i) =>
      add('section', f.x, 5, [f.n, f.v, f.m, stress[i].top, stress[i].bottom, stress[i].shear]),
    );
    displacements.forEach((p) => add('node', p.x, 11, [p.ux, p.uy, p.left, p.right]));
    curve.forEach((p, i) =>
      add('curve', p.x, 12, [
        p.uy,
        undefined,
        undefined,
        dynamics?.response[i].amplitude,
        dynamics?.response[i].phase,
        dynamics?.modes[0]?.values[i],
        dynamics?.modes[1]?.values[i],
        dynamics?.modes[2]?.values[i],
        dynamics?.excitation.hz,
      ]),
    );
    dynamics?.modes.forEach((v, i) => add('mode' + (i + 1), undefined, 20, [v.hz]));
    return rows.map((row) => row.join(',')).join('\r\n');
  }
  if (r.kind === 'beam')
    return [
      'kind,x_m,N_kN,V_kN,M_kNm,Fx_kN,Fy_kN,Mr_kNm',
      ...r.reactions.map((f) => ['reaction', f.x, '', '', '', f.fx, f.fy, f.m].join(',')),
      ...r.samples.map((s) => ['section', s.x, s.n, s.v, s.m, '', '', ''].join(',')),
    ].join('\r\n');
  if (r.fem) {
    const { displacements, strains, stress } = r.fem;
    return [
      'kind,node_i,node_j,N_kN,Fx_kN,Fy_kN,stress_MPa,strain,ux_mm,uy_mm,energy_J',
      ['energy', '', '', '', '', '', '', '', '', '', r.fem.energy].join(','),
      ...r.bars.map(({ from, to }, i) =>
        ['bar', from, to, r.axial[i], '', '', stress[i], strains[i], '', '', ''].join(','),
      ),
      ...displacements.map((p, i) =>
        ['node', i + 1, '', '', r.reactions[i].fx, r.reactions[i].fy, '', '', p.ux, p.uy, ''].join(','),
      ),
    ].join('\r\n');
  }
  return [
    'kind,node_i,node_j,N_kN,Fx_kN,Fy_kN',
    ...r.bars.map((bar, i) => ['bar', bar.from, bar.to, r.axial[i], '', ''].join(',')),
    ...r.reactions.flatMap((f, i) =>
      r.nodes[i].type === 'free' ? [] : [['reaction', i + 1, '', '', f.fx, f.fy].join(',')],
    ),
  ].join('\r\n');
}
