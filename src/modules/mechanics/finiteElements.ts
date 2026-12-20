import {
  beamEquations,
  beamSections,
  check,
  trussGeometry,
  validateBeam,
  type Beam,
  type Joint,
  type Bar,
} from './statics';
import { assemble, dot, normalModes, solveConstrained, zeros } from './matrix';

// SI internally. Convert kN and kN·m at the model boundary.
export interface Section {
  eGPa: number;
  widthMM: number;
  heightMM: number;
}
export interface Excitation {
  density: number;
  hz: number;
  dampingPercent: number;
}
export function rectangle(input: Section) {
  const { eGPa, widthMM, heightMM } = input;
  check(
    [eGPa, widthMM, heightMM].every((v) => Number.isFinite(v) && v > 0),
    'material',
  );
  const b = widthMM / 1000,
    h = heightMM / 1000;
  const E = eGPa * 1e9,
    A = b * h,
    I = (b * h ** 3) / 12;
  return { ...input, E, A, I, W: (2 * I) / h };
}

export function stresses(section: ReturnType<typeof rectangle>, cut: { n: number; v: number; m: number }) {
  const axial = cut.n / (1000 * section.A),
    bending = cut.m / (1000 * section.W);
  return { top: axial - bending, bottom: axial + bending, shear: (1.5 * cut.v) / (1000 * section.A) };
}

function stations(beam: Beam, divisions: number) {
  check(Number.isInteger(divisions) && divisions >= 2 && divisions <= 40, 'mesh');
  const breaks = [
    ...new Set([
      0,
      beam.length,
      ...beam.hinges,
      ...beam.forces.map((f) => f.x),
      ...beam.supports.map((s) => s.x),
      ...beam.loads.flatMap((l) => [l.a, l.b]),
    ]),
  ].sort((a, b) => a - b);
  const x = [0];
  for (let i = 1; i < breaks.length; i++) {
    const a = breaks[i - 1],
      length = breaks[i] - a;
    const count = Math.max(1, Math.ceil((divisions * length) / beam.length - 1e-10));
    for (let k = 1; k < count; k++) x.push(a + (length * k) / count);
    x.push(breaks[i]);
  }
  check(x.length <= 49 && x.every((v, i) => !i || v - x[i - 1] > 1e-6 * beam.length), 'mesh');
  return x;
}

// Evaluate the cubic displacement field within each element, including
// the local rotation on the correct side of each hinge.
function interpolate(xs: number[], slopes: number[], values: Float64Array, x: number) {
  check(x >= 0 && x <= xs[xs.length - 1], 'geometry');
  const end = xs.findIndex((v) => v >= x);
  if (end === 0) return values[0];
  const i = end - 1,
    l = xs[end] - xs[i],
    t = (x - xs[i]) / l,
    u = 1 - t;
  return (
    u * u * (1 + 2 * t) * values[2 * i] +
    l * t * u * u * values[slopes[i]] +
    t * t * (3 - 2 * t) * values[2 * end] -
    l * t * t * u * values[2 * end + 1]
  );
}
// Include stationary points of the FE displacement field as well as a
// regular plotting grid. The peak is independent of the number of plot samples.
function samplePoints(xs: number[], slopes: number[], values: Float64Array) {
  const points = new Set(xs);
  for (let i = 0; i < xs.length - 1; i++) {
    const length = xs[i + 1] - xs[i];
    for (let k = 1; k < 12; k++) points.add(xs[i] + (length * k) / 12);
    const delta = values[2 * i + 2] - values[2 * i],
      m0 = values[slopes[i]] * length,
      m1 = values[2 * i + 3] * length;
    const a = 3 * (m0 + m1 - 2 * delta),
      b = 2 * (3 * delta - 2 * m0 - m1),
      c = m0;
    const disc = b * b - 4 * a * c;
    if (disc < 0) continue;
    const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(disc));
    for (const t of [q / a, c / q]) if (t > 1e-10 && t < 1 - 1e-10) points.add(xs[i] + t * length);
  }
  return [...points].sort((a, b) => a - b);
}

export function harmonicMotion(amplitudeMM: number, phaseDeg: number, hz: number, cycle: number) {
  const angle = 2 * Math.PI * cycle + (phaseDeg * Math.PI) / 180;
  const omega = 2 * Math.PI * hz;
  const displacement = amplitudeMM * Math.cos(angle);
  return {
    displacement,
    velocity: (-omega * amplitudeMM * Math.sin(angle)) / 1000,
    acceleration: (-(omega ** 2) * displacement) / 1000,
  };
}

function forcedVibration(
  system: ReturnType<typeof solveConstrained>,
  mass: ReturnType<typeof zeros>,
  loads: Float64Array,
  excitation: Excitation,
  xs: number[],
  slopes: number[],
  points: number[],
) {
  const { density, hz, dampingPercent } = excitation;
  check(
    [density, hz, dampingPercent].every(Number.isFinite) &&
      density > 0 &&
      hz >= 0 &&
      dampingPercent >= 0 &&
      dampingPercent <= 100,
    'vibration',
  );
  const modes = normalModes(system, mass);
  const real = new Float64Array(loads.length),
    imag = new Float64Array(loads.length);
  const zeta = dampingPercent / 100;
  // The static vertical loads and couples are the cosine load amplitudes.
  // Sum all bending modes, including the ones omitted from the display.
  for (const { hz: f, shape } of modes) {
    const ratio = hz / f,
      a = 1 - ratio * ratio,
      b = 2 * zeta * ratio;
    check(Math.hypot(a, b) > 1e-8, 'vibration');
    const scale = dot(shape, loads) / (a * a + b * b);
    for (let i = 0; i < shape.length; i++) {
      real[i] += scale * a * shape[i];
      imag[i] -= scale * b * shape[i];
    }
  }
  const responseAt = (x: number) => {
    const re = interpolate(xs, slopes, real, x),
      im = interpolate(xs, slopes, imag, x);
    return { x, amplitude: 1000 * Math.hypot(re, im), phase: (Math.atan2(im, re) * 180) / Math.PI };
  };
  const response = points.map(responseAt);
  const peak = response.reduce((a, b) => (b.amplitude > a.amplitude ? b : a));
  const displayed = modes.slice(0, 3).map(({ hz, shape }) => {
    const values = points.map((x) => interpolate(xs, slopes, shape, x));
    const max = Math.max(...values.map(Math.abs));
    return { hz, values: values.map((v) => (max ? v / max : 0)) };
  });
  check(
    response.every((r) => Number.isFinite(r.amplitude)),
    'precision',
  );
  return { excitation, modes: displayed, response, peak, responseAt };
}

export function beamFEM(beam: Beam, input: Section, divisions: number, excitation?: Excitation) {
  validateBeam(beam);
  const section = rectangle(input),
    { E, A, I } = section;
  const xs = stations(beam, divisions);
  const count = xs.length,
    size = 2 * count + beam.hinges.length;
  const axial = zeros(count),
    K = zeros(size),
    mass = zeros(size);
  const px = new Float64Array(count),
    py = new Float64Array(size);
  const fixedX = new Set<number>(),
    fixedY = new Set<number>();
  // Each hinge shares translations, but the outgoing slope has a separate DOF.
  const rightSlope = xs.map((x, i) => {
    const hinge = beam.hinges.indexOf(x);
    return hinge < 0 ? 2 * i + 1 : 2 * count + hinge;
  });
  for (const support of beam.supports) {
    const i = xs.indexOf(support.x);
    fixedY.add(2 * i);
    if (support.type !== 'roller') fixedX.add(i);
    if (support.type === 'fixed') fixedY.add(2 * i + 1);
  }
  for (const f of beam.forces) {
    const i = xs.indexOf(f.x);
    px[i] += 1000 * f.fx;
    py[2 * i] += 1000 * f.fy;
    py[2 * i + 1] += 1000 * f.m;
  }
  for (let i = 0; i < count - 1; i++) {
    const a = xs[i],
      b = xs[i + 1],
      l = b - a,
      l2 = l * l;
    const ids = [2 * i, rightSlope[i], 2 * i + 2, 2 * i + 3];
    assemble(
      axial,
      [i, i + 1],
      [
        [1, -1],
        [-1, 1],
      ],
      (E * A) / l,
    );
    assemble(
      K,
      ids,
      [
        [12, 6 * l, -12, 6 * l],
        [6 * l, 4 * l2, -6 * l, 2 * l2],
        [-12, -6 * l, 12, -6 * l],
        [6 * l, 2 * l2, -6 * l, 4 * l2],
      ],
      (E * I) / l ** 3,
    );
    if (excitation)
      assemble(
        mass,
        ids,
        [
          [156, 22 * l, 54, -13 * l],
          [22 * l, 4 * l2, 13 * l, -3 * l2],
          [54, 13 * l, 156, -22 * l],
          [-13 * l, -3 * l2, -22 * l, 4 * l2],
        ],
        (excitation.density * A * l) / 420,
      );
    for (const load of beam.loads) {
      if (a < load.a || b > load.b) continue;
      const slope = (load.qb - load.qa) / (load.b - load.a);
      const q0 = 1000 * (load.qa + slope * (a - load.a)),
        q1 = 1000 * (load.qa + slope * (b - load.a));
      // Exact Hermite equivalent nodal forces and couples for a linear load.
      py[ids[0]] += (l * (7 * q0 + 3 * q1)) / 20;
      py[ids[1]] += (l2 * (3 * q0 + 2 * q1)) / 60;
      py[ids[2]] += (l * (3 * q0 + 7 * q1)) / 20;
      py[ids[3]] -= (l2 * (2 * q0 + 3 * q1)) / 60;
    }
  }
  const horizontal = solveConstrained(axial, px, fixedX);
  const vertical = solveConstrained(K, py, fixedY);
  const reactions = beam.supports.map(({ x, type }) => {
    const i = xs.indexOf(x);
    return {
      x,
      fx: type === 'roller' ? 0 : horizontal.residual[i] / 1000,
      fy: vertical.residual[2 * i] / 1000,
      m: type === 'fixed' ? vertical.residual[2 * i + 1] / 1000 : 0,
    };
  });
  const residual = beamEquations(beam, [...beam.forces, ...reactions], beam.loads);
  const scale = Math.max(
    1,
    ...reactions.flatMap((f) => [Math.abs(f.fy), Math.abs(f.fx), Math.abs(f.m / beam.length)]),
  );
  check(
    residual.every((v) => Math.abs(v) < 1e-6 * scale),
    'precision',
  );
  const statics = beamSections(beam, reactions, residual);
  const displacements = xs.map((x, i) => ({
    x,
    ux: horizontal.u[i] * 1000,
    uy: vertical.u[i * 2] * 1000,
    left: vertical.u[2 * i + 1],
    right: vertical.u[rightSlope[i]],
  }));
  const points = samplePoints(xs, rightSlope, vertical.u);
  const atX = (x: number) => 1000 * interpolate(xs, rightSlope, vertical.u, x);
  const curve = points.map((x) => ({ x, uy: atX(x) }));
  const deflection = curve.reduce((a, b) => (Math.abs(a.uy) >= Math.abs(b.uy) ? a : b));
  const stress = statics.samples.map((s) => ({ x: s.x, ...stresses(section, s) }));
  const normal = stress
    .flatMap((s) => [
      { x: s.x, value: s.top },
      { x: s.x, value: s.bottom },
    ])
    .reduce((a, b) => (Math.abs(a.value) >= Math.abs(b.value) ? a : b));
  const shear = stress.reduce((a, b) => (Math.abs(a.shear) >= Math.abs(b.shear) ? a : b));
  const dynamics = excitation
    ? forcedVibration(vertical, mass, py, excitation, xs, rightSlope, points)
    : undefined;
  return {
    ...statics,
    fem: {
      energy: (dot(px, horizontal.u) + dot(py, vertical.u)) / 2,
      section,
      divisions,
      curve,
      atX,
      displacements,
      deflection,
      stress,
      normal,
      shear,
      dynamics,
    },
  };
}

export function trussFEM(nodes: Joint[], bars: Bar[], input: Section) {
  const section = rectangle(input),
    { E, A } = section;
  const { rows, restraints } = trussGeometry(nodes, bars);
  const K = zeros(rows.length);
  const members = bars.map(({ from, to }, i) => {
    const a = from - 1,
      b = to - 1;
    const indices = [2 * a, 2 * a + 1, 2 * b, 2 * b + 1];
    const length = Math.hypot(nodes[b].x - nodes[a].x, nodes[b].y - nodes[a].y);
    const projection = indices.map((j) => -rows[j][i]);
    assemble(
      K,
      indices,
      projection.map((u) => projection.map((v) => u * v)),
      (E * A) / length,
    );
    return { indices, length, projection };
  });
  const load = Float64Array.from(nodes.flatMap((p) => [p.fx * 1000, p.fy * 1000]));
  const fixed = new Set(restraints);
  const { u, residual } = solveConstrained(K, load, fixed);
  const strains = members.map(
    ({ indices, length, projection }) =>
      dot(
        projection,
        indices.map((j) => u[j]),
      ) / length,
  );
  const stress = strains.map((v) => (v * E) / 1e6);
  const axial = strains.map((v) => (v * E * A) / 1000);
  const reactions = nodes.map((_, i) => ({
    fx: fixed.has(2 * i) ? residual[2 * i] / 1000 : 0,
    fy: fixed.has(2 * i + 1) ? residual[2 * i + 1] / 1000 : 0,
  }));
  const displacements = nodes.map((_, i) => ({ ux: 1000 * u[2 * i], uy: 1000 * u[2 * i + 1] }));
  return {
    reactions,
    axial,
    residual: residual.map((v, i) => (fixed.has(i) ? 0 : v / 1000)),
    fem: { energy: dot(load, u) / 2, section, displacements, strains, stress },
  };
}
