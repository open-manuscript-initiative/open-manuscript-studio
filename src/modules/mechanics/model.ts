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

export const presets = ['beam', 'cantilever', 'gerber', 'truss', 'space'] as const;
export type Preset = (typeof presets)[number];
export const groups = {
  beam: ['span', 'supports', 'forces', 'loads', 'hinges'],
  truss: ['nodes', 'bars'],
  space: ['origin', 'vectors'],
} as const;
export type Kind = keyof typeof groups;
export type Group = (typeof groups)[Kind][number];
export const columns = {
  span: ['L [m]'],
  supports: ['x [m]', 'type'],
  forces: ['x [m]', 'Fx [kN]', 'Fy [kN]', 'M [kN·m]'],
  loads: ['a [m]', 'b [m]', 'qa [kN/m]', 'qb [kN/m]'],
  hinges: ['x [m]'],
  nodes: ['x [m]', 'y [m]', 'Fx [kN]', 'Fy [kN]', 'type'],
  bars: ['from', 'to'],
  origin: ['x [m]', 'y [m]', 'z [m]'],
  vectors: ['x [m]', 'y [m]', 'z [m]', 'Fx [kN]', 'Fy [kN]', 'Fz [kN]', 'Mx [kN·m]', 'My [kN·m]', 'Mz [kN·m]'],
};
export const options = (g: Group) =>
  g === 'nodes' ? (['free', 'pin', 'roller', 'wall'] as const) : (['pin', 'roller', 'fixed'] as const);
export function limit(g: Group) {
  return g === 'span' || g === 'origin' ? 1 : g === 'nodes' ? 60 : g === 'bars' ? 120 : 32;
}
export interface Study {
  version: 1;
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
    return { ...base, kind: 'beam', tables: [[['3']], [['0', 'fixed']], [['3', '0', '-5', '0']], [], []] };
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
    s.version !== 1 ||
    !short(s.id, 100) ||
    !s.id ||
    !short(s.title, 150) ||
    !short(s.source, 500) ||
    !['beam', 'space', 'truss'].includes(s.kind) ||
    !Array.isArray(s.tables)
  )
    return false;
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
              (cell, j) => short(cell, 32) && (columns[g][j] !== 'type' || options(g).some((v) => v === cell)),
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
  if (study.kind === 'truss') {
    const nodes = t[0].map(([x, y, fx, fy, type]) => ({
      x: num(x),
      y: num(y),
      fx: num(fx),
      fy: num(fy),
      type: type as Joint['type'],
    }));
    const bars = t[1].map(([a, b]) => ({ from: num(a), to: num(b) }));
    return { kind: study.kind, nodes, bars, ...solveTruss(nodes, bars) };
  }
  const beam: Beam = {
    length: num(t[0][0][0]),
    supports: t[1].map(([x, type]) => ({ x: num(x), type: type as Support['type'] })),
    forces: t[2].map(([x, fx, fy, m]) => ({ x: num(x), fx: num(fx), fy: num(fy), m: num(m) })),
    loads: t[3].map(([a, b, qa, qb]) => ({ a: num(a), b: num(b), qa: num(qa), qb: num(qb) })),
    hinges: t[4].map(([x]) => num(x)),
  };
  return { kind: study.kind, beam, ...solveBeam(beam) };
}
export type Result = ReturnType<typeof calculate>;
export const axes = ['n', 'v', 'm'] as const;
export function fmt(x: number) {
  return String(Number(x.toPrecision(7)));
}
export function peak(r: Extract<Result, { kind: 'beam' }>, key: (typeof axes)[number]) {
  return r.samples.reduce((a, b) => (Math.abs(a[key]) >= Math.abs(b[key]) ? a : b));
}
export function report(r: Result, t: Copy) {
  if (r.kind === 'space')
    return [
      'O = (' + r.origin.map(fmt).join(', ') + ') m',
      'R = (' + r.force.map(fmt).join(', ') + ') kN',
      '|R| = ' + fmt(Math.hypot(...r.force)) + ' kN',
      'M(O) = (' + r.moment.map(fmt).join(', ') + ') kN·m',
    ];
  const lines: string[] = [];
  if (r.kind === 'beam') {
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
          (f === 0 ? '' : ' · ' + (f > 0 ? t.tension : t.compression)),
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
  if (r.kind === 'space')
    return ['Rx_kN,Ry_kN,Rz_kN,Mx_kNm,My_kNm,Mz_kNm', [...r.force, ...r.moment].join(',')].join('\r\n');
  if (r.kind === 'beam')
    return [
      'kind,x_m,N_kN,V_kN,M_kNm,Fx_kN,Fy_kN,Mr_kNm',
      ...r.reactions.map((f) => ['reaction', f.x, '', '', '', f.fx, f.fy, f.m].join(',')),
      ...r.samples.map((s) => ['section', s.x, s.n, s.v, s.m, '', '', ''].join(',')),
    ].join('\r\n');
  return [
    'kind,node_i,node_j,N_kN,Fx_kN,Fy_kN',
    ...r.bars.map((bar, i) => ['bar', bar.from, bar.to, r.axial[i], '', ''].join(',')),
    ...r.reactions.flatMap((f, i) =>
      r.nodes[i].type === 'free' ? [] : [['reaction', i + 1, '', '', f.fx, f.fy].join(',')],
    ),
  ].join('\r\n');
}
