import { check } from './statics';

export const strengthGroups = {
  profile: ['parts', 'actions', 'column'],
  plane: ['tensor', 'isotropic'],
  shaft: ['tube', 'twist'],
  thermal: ['rod', 'temperature'],
  plastic: ['strip', 'curvature'],
} as const;
export type StrengthKind = keyof typeof strengthGroups;
export const strengthColumns = {
  parts: ['y₀ [mm]', 'z₀ [mm]', 'b [mm]', 'h [mm]'],
  actions: ['N [kN]', 'My [kN·m]', 'Mz [kN·m]', 'ey [mm]', 'ez [mm]'],
  column: ['E [GPa]', 'L [m]', 'K', 'fy [MPa]'],
  tensor: ['σx [MPa]', 'σz [MPa]', 'τxz [MPa]', 'θ [°]'],
  isotropic: ['E [GPa]', 'ν', 'α [10⁻⁶/K]', 'ΔT [K]'],
  tube: ['D [mm]', 'd [mm]', 'L [m]'],
  twist: ['G [GPa]', 'T [kN·m]'],
  rod: ['A [mm²]', 'L [m]', 'E [GPa]'],
  temperature: ['α [10⁻⁶/K]', 'ΔT [K]'],
  strip: ['b [mm]', 'h [mm]', 'E [GPa]', 'fy [MPa]'],
  curvature: ['κ [1/m]'],
};
const examples: Record<StrengthKind, number[][][]> = {
  profile: [
    [
      [0, 0, 180, 20],
      [80, 20, 20, 200],
      [0, 220, 180, 20],
    ],
    [[-100, 12, 2, 0, 0]],
    [[210, 4, 1, 235]],
  ],
  plane: [[[80, 20, 40, 30]], [[210, 0.3, 12, 0]]],
  shaft: [[[60, 40, 2]], [[80, 1]]],
  thermal: [[[1000, 3, 210]], [[12, 40]]],
  plastic: [[[100, 200, 210, 235]], [[0.02]]],
};
export function strengthExample(kind: StrengthKind) {
  return examples[kind].map((table) => table.map((row) => row.map(String)));
}

const deg = 180 / Math.PI;
function positive(...values: number[]) {
  check(
    values.every((v) => v > 0),
    'material',
  );
}

// Adjacent, fully bonded rectangles. y points right, z down. Coordinates
// are measured from each rectangle's upper left corner in the common frame.
function geometry(rows: number[][]) {
  check(rows.length > 0, 'profileError');
  const parts = rows.map(([y, z, b, h]) => {
    positive(b, h);
    check(y + b > y && z + h > z, 'profileError');
    return { y, z, b, h, area: b * h };
  });
  const links = parts.map(() => new Set<number>());
  parts.forEach((p, i) => {
    for (let j = 0; j < i; j++) {
      const q = parts[j];
      const dy = Math.min(p.y + p.b, q.y + q.b) - Math.max(p.y, q.y);
      const dz = Math.min(p.z + p.h, q.z + q.h) - Math.max(p.z, q.z);
      const tol =
        32 *
        Number.EPSILON *
        Math.max(Math.abs(p.y), Math.abs(q.y), Math.abs(p.z), Math.abs(q.z), p.b, p.h, q.b, q.h);
      check(dy <= tol || dz <= tol, 'profileError');
      if ((Math.abs(dy) <= tol && dz > tol) || (Math.abs(dz) <= tol && dy > tol)) {
        links[i].add(j);
        links[j].add(i);
      }
    }
  });
  const connected = new Set([0]);
  for (const i of connected) for (const j of links[i]) connected.add(j);
  check(connected.size === parts.length, 'profileError');

  // Accumulate relative to a local origin so translating the section does
  // not introduce a subtraction of two large raw moments.
  const y0 = parts[0].y,
    z0 = parts[0].z;
  const sum = (fn: (p: (typeof parts)[number]) => number) => parts.reduce((s, p) => s + fn(p), 0);
  const A = sum((p) => p.area);
  const yc = sum((p) => p.area * (p.y - y0 + p.b / 2)) / A;
  const zc = sum((p) => p.area * (p.z - z0 + p.h / 2)) / A;
  const Iy = sum((p) => p.area * (p.h ** 2 / 12 + (p.z - z0 + p.h / 2 - zc) ** 2));
  const Iz = sum((p) => p.area * (p.b ** 2 / 12 + (p.y - y0 + p.b / 2 - yc) ** 2));
  const Iyz = sum((p) => p.area * (p.y - y0 + p.b / 2 - yc) * (p.z - z0 + p.h / 2 - zc));
  const det = Iy * Iz - Iyz ** 2;
  check(det > 1e-12 * Iy * Iz, 'precision');
  const radius = Math.hypot((Iy - Iz) / 2, Iyz);
  const I1 = (Iy + Iz) / 2 + radius,
    I2 = det / I1;
  const angle = radius > 1e-13 * I1 ? (Math.atan2(-2 * Iyz, Iy - Iz) * deg) / 2 : undefined;
  return { parts, A, y: yc + y0, z: zc + z0, Iy, Iz, Iyz, I1, I2, angle, det };
}

function profile([rows, [actions], [column]]: number[][][]) {
  const section = geometry(rows);
  const { parts, A, y, z, Iy, Iz, Iyz, I1, I2, angle, det } = section;
  const [N, My, Mz, ey, ez] = actions;
  const [E, L, K, fy] = column;
  positive(E, L, K, fy);
  // My = ∫zσ dA, Mz = −∫yσ dA. Include r × N before solving
  // the coupled centroidal moment equations, including the product term.
  const my = My * 1e6 + N * 1000 * ez,
    mz = Mz * 1e6 - N * 1000 * ey;
  const gy = (-Iy * mz - Iyz * my) / det,
    gz = (Iz * my + Iyz * mz) / det;
  const mean = (N * 1000) / A;
  const corners = parts.flatMap((p) =>
    [p.y, p.y + p.b].flatMap((u) =>
      [p.z, p.z + p.h].map((v) => ({
        y: u,
        z: v,
        sigma: mean + gy * (u - y) + gz * (v - z),
      })),
    ),
  );
  const min = corners.reduce((a, b) => (a.sigma <= b.sigma ? a : b));
  const max = corners.reduce((a, b) => (a.sigma >= b.sigma ? a : b));
  const i = Math.sqrt(I2 / A),
    lambda = (K * L * 1000) / i;
  const critical = (Math.PI ** 2 * E * 1000) / lambda ** 2;
  const values = {
    N_kN: N,
    ey_mm: ey,
    ez_mm: ez,
    E_GPa: E,
    L_m: L,
    K,
    fy_MPa: fy,
    A_mm2: A,
    yc_mm: y,
    zc_mm: z,
    Iy_mm4: Iy,
    Iz_mm4: Iz,
    Iyz_mm4: Iyz,
    Ip_mm4: Iy + Iz,
    I1_mm4: I1,
    I2_mm4: I2,
    theta1_deg: angle,
    MyTotal_kNm: my / 1e6,
    MzTotal_kNm: mz / 1e6,
    sigma0_MPa: mean,
    gy_MPaPerMm: gy,
    gz_MPaPerMm: gz,
    sigmaMin_MPa: min.sigma,
    yMinStress_mm: min.y,
    zMinStress_mm: min.z,
    sigmaMax_MPa: max.sigma,
    yMaxStress_mm: max.y,
    zMaxStress_mm: max.z,
    iMin_mm: i,
    Leff_m: K * L,
    lambda,
    lambdaY: Math.PI * Math.sqrt((E * 1000) / fy),
    sigmaEuler_MPa: critical,
    NEuler_kN: (critical * A) / 1000,
    EulerAtOrAboveYield: Number(critical >= fy),
  };
  return { model: 'profile' as const, section, values, min, max, aboveYield: critical >= fy };
}

function plane([[tensor], [material]]: number[][][]) {
  const [sx, sz, tau, theta] = tensor,
    [E, nu, alpha, delta] = material;
  positive(E);
  check(nu > -1 && nu < 0.5, 'poissonError');
  const mean = (sx + sz) / 2,
    half = (sx - sz) / 2,
    radius = Math.hypot(half, tau);
  const a = (2 * (theta % 180)) / deg;
  const normal = mean + half * Math.cos(a) + tau * Math.sin(a);
  const shear = tau * Math.cos(a) - half * Math.sin(a);
  const G = E / (2 * (1 + nu)),
    heat = alpha * delta;
  const values = {
    sigmaX_MPa: sx,
    sigmaZ_MPa: sz,
    tauXZ_MPa: tau,
    theta_deg: theta,
    E_GPa: E,
    nu,
    alpha_microPerK: alpha,
    deltaT_K: delta,
    sigma1_MPa: mean + radius,
    sigma2_MPa: mean - radius,
    theta1_deg: radius ? (Math.atan2(tau, half) * deg) / 2 : undefined,
    center_MPa: mean,
    tauMaxPlane_MPa: radius,
    sigmaN_MPa: normal,
    sigmaT_MPa: 2 * mean - normal,
    tauNT_MPa: shear,
    G_GPa: G,
    epsilonX_micro: ((sx - nu * sz) * 1000) / E + heat,
    epsilonZ_micro: ((sz - nu * sx) * 1000) / E + heat,
    epsilonY_micro: (-nu * (sx + sz) * 1000) / E + heat,
    gammaXZ_micro: (tau * 1000) / G,
  };
  return { model: 'plane' as const, values, sx, tau };
}

function shaft([[tube], [twist]]: number[][][]) {
  const [D, d, L] = tube,
    [G, T] = twist;
  check(d >= 0 && D > d, 'diameterError');
  positive(L, G);
  const J = (Math.PI * (D - d) * (D + d) * (D * D + d * d)) / 32;
  const phi = (T * 1e6 * L) / (G * J);
  return {
    model: 'shaft' as const,
    D,
    d,
    values: {
      D_mm: D,
      d_mm: d,
      L_m: L,
      G_GPa: G,
      T_kNm: T,
      J_mm4: J,
      Wp_mm3: (2 * J) / D,
      tauOuter_MPa: (T * 1e6 * D) / (2 * J),
      tauInner_MPa: (T * 1e6 * d) / (2 * J),
      phi_rad: phi,
      phi_deg: phi * deg,
      U_J: T * 500 * phi,
    },
  };
}

function thermal([[rod], [temperature]]: number[][][]) {
  const [A, L, E] = rod,
    [alpha, delta] = temperature;
  positive(A, L, E);
  const strain = alpha * delta,
    stress = (-E * strain) / 1000;
  return {
    model: 'thermal' as const,
    values: {
      A_mm2: A,
      L_m: L,
      E_GPa: E,
      alpha_microPerK: alpha,
      deltaT_K: delta,
      epsilonFree_micro: strain,
      deltaFree_mm: (strain * L) / 1000,
      sigmaFixed_MPa: stress,
      NFixed_kN: (stress * A) / 1000,
      UFixed_J: (stress ** 2 * A * L) / (2000 * E),
    },
  };
}

function plastic([[strip], [curve]]: number[][][]) {
  const [b, h, E, fy] = strip,
    [k] = curve;
  positive(b, h, E, fy);
  // Symmetric elastic core of half-depth c. Integrate the linear core
  // and the two constant yield blocks for monotonic pure bending.
  const ky = (2 * fy) / (E * h),
    c = Math.abs(k) <= ky ? h / 2 : fy / (E * Math.abs(k));
  const My = (fy * b * h ** 2) / 6e6,
    Mp = 1.5 * My;
  const M = Math.abs(k) <= ky ? (My * k) / ky : (Math.sign(k) * fy * b * ((h * h) / 4 - (c * c) / 3)) / 1e6;
  return {
    model: 'plastic' as const,
    h,
    fy,
    values: {
      b_mm: b,
      h_mm: h,
      E_GPa: E,
      fy_MPa: fy,
      kappa_perM: k,
      kappaY_perM: ky,
      My_kNm: My,
      Mp_kNm: Mp,
      M_kNm: M,
      core_mm: 2 * c,
      sigmaBottom_MPa: Math.sign(k) * Math.min(fy, (Math.abs(k) * E * h) / 2),
    },
  };
}

export function strength(kind: StrengthKind, tables: number[][][]) {
  const data = { profile, plane, shaft, thermal, plastic }[kind](tables);
  check(
    Object.values(data.values).every((v) => v === undefined || Number.isFinite(v)),
    'precision',
  );
  return { kind: 'strength' as const, data };
}
export type StrengthData = ReturnType<typeof strength>['data'];
