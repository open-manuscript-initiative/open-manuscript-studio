// Planar rigid bodies. x right, y up, counterclockwise couples positive.
// Lengths in m, forces in kN, moments in kN·m.
export type Problem =
  | 'number'
  | 'geometry'
  | 'unstable'
  | 'redundant'
  | 'precision'
  | 'connection'
  | 'material'
  | 'mesh'
  | 'profileError'
  | 'diameterError'
  | 'poissonError'
  | 'vibration';
export function check(condition: boolean, problem: Problem): asserts condition {
  if (!condition) throw new Error(problem);
}

function equilibrate(rows: number[][], rhs: number[]) {
  const size = rows.length;
  const cols = rows[0].length;
  check(cols >= size, 'unstable');
  // Check row rank even for overconstrained systems: redundant bars can
  // coexist with a mechanism. Do not select an arbitrary solution.
  const a = rows.map((row, i) => [...row, rhs[i]]);
  let rank = 0;
  for (let j = 0; j < cols && rank < size; j++) {
    let pivot = rank;
    for (let i = rank + 1; i < size; i++) {
      if (Math.abs(a[i][j]) > Math.abs(a[pivot][j])) pivot = i;
    }
    if (Math.abs(a[pivot][j]) < 1e-10) continue;
    const leading = a[pivot];
    a[pivot] = a[rank];
    a[rank++] = leading;
    const d = leading[j];
    for (let k = j; k <= cols; k++) leading[k] /= d;
    for (const row of a) {
      if (row === leading) continue;
      const factor = row[j];
      for (let k = j; k <= cols; k++) row[k] -= factor * leading[k];
    }
  }
  check(rank === size, 'unstable');
  check(cols === size, 'redundant');
  const values = a.map((row) => row[cols]);
  const residual = rows.map((row, i) => row.reduce((sum, c, j) => sum + c * values[j], -rhs[i]));
  check(Math.max(...residual.map(Math.abs)) <= 1e-8 * Math.max(1, ...rhs.map(Math.abs)), 'precision');
  return { values, residual };
}

export interface Action {
  x: number;
  fx: number;
  fy: number;
  m: number;
}
export interface LineLoad {
  a: number;
  b: number;
  qa: number;
  qb: number;
}
export interface Support {
  x: number;
  type: 'pin' | 'roller' | 'fixed';
}
export interface Beam {
  length: number;
  supports: Support[];
  forces: Action[];
  loads: LineLoad[];
  hinges: number[];
}

// Integrate q and its first moment directly, including sign changes and
// zero-resultant distributions. No division by the resultant.
function lineAction({ a, b, qa, qb }: LineLoad, x: number) {
  const span = Math.max(0, Math.min(b, x) - a);
  const change = (qb - qa) * (span / (b - a));
  return { x: a, fx: 0, fy: span * (qa + change / 2), m: span ** 2 * (qa / 2 + change / 3) };
}

function cut(actions: Action[], loads: LineLoad[], x: number, right: boolean) {
  let n = 0,
    v = 0,
    m = 0;
  for (const f of [...actions, ...loads.map((load) => lineAction(load, x))]) {
    if (f.x > x || (!right && f.x === x)) continue;
    n -= f.fx;
    v += f.fy;
    m += (x - f.x) * f.fy - f.m;
  }
  return { x, n, v, m };
}

export function validateBeam({ length, supports, forces, loads, hinges }: Beam) {
  const inside = (x: number) => x >= 0 && x <= length;
  check(
    length > 0 &&
      Number.isFinite(length) &&
      [...supports, ...forces].every((f) => inside(f.x)) &&
      loads.every((l) => inside(l.a) && inside(l.b) && l.a < l.b) &&
      new Set(hinges).size === hinges.length &&
      new Set(supports.map((s) => s.x)).size === supports.length &&
      hinges.every(
        (x) =>
          x > 0 &&
          x < length &&
          !forces.some((f) => f.x === x && f.m !== 0) &&
          !supports.some((s) => s.x === x && s.type === 'fixed'),
      ),
    'geometry',
  );
}

export function beamEquations({ length, hinges }: Beam, actions: Action[], lines: LineLoad[]) {
  const end = cut(actions, lines, length, true);
  return [-end.n, end.v, -end.m / length, ...hinges.map((x) => cut(actions, lines, x, false).m / length)];
}

export function solveBeam(beam: Beam) {
  validateBeam(beam);
  const { length, supports, forces, loads } = beam;
  const units = supports.flatMap(({ x, type }, index) => {
    const y = { index, x, fx: 0, fy: 1, m: 0 };
    const result = [y];
    if (type !== 'roller') result.push({ ...y, fx: 1, fy: 0 });
    if (type === 'fixed') result.push({ ...y, fy: 0, m: length });
    return result;
  });
  // Overall equilibrium plus one zero bending moment per internal hinge.
  // Normalise all moment equations and reaction couples by beam length.
  const equations = (actions: Action[], lines: LineLoad[]) => beamEquations(beam, actions, lines);
  const columns = units.map((unit) => equations([unit], []));
  const rhs = equations(forces, loads).map((v) => -v);
  const { values, residual } = equilibrate(
    rhs.map((_, i) => columns.map((c) => c[i])),
    rhs,
  );
  const reactions = supports.map(({ x }) => ({ x, fx: 0, fy: 0, m: 0 }));
  units.forEach((unit, i) => {
    const r = reactions[unit.index];
    r.fx += unit.fx * values[i];
    r.fy += unit.fy * values[i];
    r.m += unit.m * values[i];
  });
  return beamSections(beam, reactions, residual);
}

export function beamSections({ length, forces, loads, hinges }: Beam, reactions: Action[], residual: number[]) {
  const actions = [...forces, ...reactions];
  const at = (x: number, right = true) => cut(actions, loads, x, right);
  const knots = [
    ...new Set([0, length, ...hinges, ...actions.map((f) => f.x), ...loads.flatMap((l) => [l.a, l.b])]),
  ].sort((a, b) => a - b);
  const samples = [at(0)];
  for (let i = 1; i < knots.length; i++) {
    const a = knots[i - 1],
      b = knots[i],
      h = b - a;
    const start = at(a),
      end = at(b, false);
    // In t=(x-a)/h, V = A t² + B t + C. Include the exact
    // stationary points of V and M, independently of plot resolution.
    const C = start.v;
    const A = 2 * (end.v + C - 2 * at(a + h / 2).v);
    const B = end.v - C - A;
    const points = new Set<number>();
    if (A !== 0) points.add(-B / (2 * A));
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const q = -0.5 * (B + (B < 0 ? -1 : 1) * Math.sqrt(disc));
      if (A !== 0) points.add(q / A);
      if (q !== 0) points.add(C / q);
    }
    for (let j = 1; j < 24; j++) points.add(j / 24);
    if (i > 1) samples.push(start);
    for (const t of [...points].filter((t) => t > 0 && t < 1).sort((a, b) => a - b)) {
      const x = a + h * t;
      if (x > samples[samples.length - 1].x && x < b) samples.push(at(x));
    }
    samples.push(end);
  }
  check(
    samples.every((s) => Object.values(s).every(Number.isFinite)),
    'precision',
  );
  return { reactions, samples, residual, at };
}

export interface Joint {
  x: number;
  y: number;
  fx: number;
  fy: number;
  type: 'free' | 'pin' | 'roller' | 'wall';
}
export interface Bar {
  from: number;
  to: number;
}

export function trussGeometry(nodes: Joint[], bars: Bar[]) {
  check(nodes.length >= 2 && new Set(nodes.map((p) => [p.x, p.y].join(','))).size === nodes.length, 'geometry');
  const rows: number[][] = Array.from({ length: nodes.length * 2 }, () => []);
  const edges = new Set<string>();
  for (const { from, to } of bars) {
    const a = from - 1,
      b = to - 1;
    const key = [a, b].sort().join(',');
    check(
      Number.isInteger(a) && Number.isInteger(b) && Boolean(nodes[a] && nodes[b]) && a !== b && !edges.has(key),
      'connection',
    );
    edges.add(key);
    const dx = nodes[b].x - nodes[a].x,
      dy = nodes[b].y - nodes[a].y;
    const length = Math.hypot(dx, dy);
    rows.forEach((row, i) => {
      const node = Math.floor(i / 2);
      row.push(((node === a ? 1 : node === b ? -1 : 0) * (i % 2 ? dy : dx)) / length);
    });
  }
  const restraints: number[] = [];
  nodes.forEach(({ type }, i) => {
    if (type === 'pin' || type === 'wall') restraints.push(2 * i);
    if (type === 'pin' || type === 'roller') restraints.push(2 * i + 1);
  });
  return { rows, restraints };
}

export function solveTruss(nodes: Joint[], bars: Bar[]) {
  const { rows, restraints } = trussGeometry(nodes, bars);
  rows.forEach((row, i) => row.push(...restraints.map((j) => Number(i === j))));
  const { values, residual } = equilibrate(
    rows,
    nodes.flatMap((p) => [-p.fx, -p.fy]),
  );
  const reactions = nodes.map(() => ({ fx: 0, fy: 0 }));
  restraints.forEach((d, i) => {
    reactions[Math.floor(d / 2)][d % 2 ? 'fy' : 'fx'] = values[bars.length + i];
  });
  return { axial: values.slice(0, bars.length), reactions, residual };
}

export type Vector = [number, number, number];
export function resultant(origin: Vector, actions: { position: Vector; force: Vector; couple: Vector }[]) {
  const force: Vector = [0, 0, 0],
    moment: Vector = [0, 0, 0];
  for (const f of actions) {
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3,
        k = (i + 2) % 3;
      force[i] += f.force[i];
      moment[i] +=
        f.couple[i] + (f.position[j] - origin[j]) * f.force[k] - (f.position[k] - origin[k]) * f.force[j];
    }
  }
  return { force, moment };
}
