import { check } from './statics';

export type Matrix = Float64Array[];
export const zeros = (n: number): Matrix => Array.from({ length: n }, () => new Float64Array(n));

export function dot(a: ArrayLike<number>, b: ArrayLike<number>) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export function assemble(matrix: Matrix, indices: number[], local: number[][], factor: number) {
  indices.forEach((a, i) =>
    indices.forEach((b, j) => {
      matrix[a][b] += factor * local[i][j];
    }),
  );
}

// Use prescribed zero displacements, retaining the original rows for reactions.
export function solveConstrained(K: Matrix, load: Float64Array, supports: Set<number>) {
  const free = K.map((_, i) => i).filter((i) => !supports.has(i));
  const n = free.length,
    L = zeros(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      const a = K[free[i]][free[j]];
      let v = a;
      for (let k = 0; k < j; k++) v -= L[i][k] * L[j][k];
      if (i === j) {
        check(v > 1e-12 * a, 'unstable');
        L[i][j] = Math.sqrt(v);
      } else L[i][j] = v / L[j][j];
    }
  }
  function forward(v: Float64Array) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) v[i] -= L[i][j] * v[j];
      v[i] /= L[i][i];
    }
    return v;
  }
  function back(v: Float64Array) {
    const u = new Float64Array(K.length);
    for (let i = n - 1; i >= 0; i--) {
      let x = v[i];
      for (let j = i + 1; j < n; j++) x -= L[j][i] * u[free[j]];
      u[free[i]] = x / L[i][i];
    }
    return u;
  }
  const u = back(forward(Float64Array.from(free, (i) => load[i])));
  const residual = K.map((row, i) => dot(row, u) - load[i]);
  check(
    u.every(Number.isFinite) &&
      residual.every(Number.isFinite) &&
      Math.max(0, ...free.map((i) => Math.abs(residual[i]))) <= 1e-6 * Math.max(1, ...load.map(Math.abs)),
    'precision',
  );
  return { u, residual, free, forward, back };
}

// Symmetric Jacobi rotations on L⁻¹ M L⁻ᵀ. The largest eigenvalues
// are 1/ω² of the lowest modes. Returned vectors satisfy φᵀKφ=1.
export function normalModes(system: ReturnType<typeof solveConstrained>, mass: Matrix) {
  const { free, forward, back } = system;
  const n = free.length;
  check(n > 0, 'vibration');
  const left = free.map((i) => forward(Float64Array.from(free, (j) => mass[j][i])));
  const a = free.map((_, j) => forward(Float64Array.from(left, (row) => row[j])));
  const vec = zeros(n);
  vec.forEach((row, i) => {
    row[i] = 1;
  });
  let converged = false;
  for (let sweep = 0; sweep < 40; sweep++) {
    let rotated = false;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const off = a[i][j];
        if (Math.abs(off) <= 1e-13 * Math.sqrt(Math.abs(a[i][i] * a[j][j]))) continue;
        const delta = (a[j][j] - a[i][i]) / (2 * off);
        const t = (delta < 0 ? -1 : 1) / (Math.abs(delta) + Math.hypot(1, delta));
        const c = 1 / Math.hypot(1, t),
          s = c * t;
        a[i][i] -= t * off;
        a[j][j] += t * off;
        a[i][j] = a[j][i] = 0;
        for (let k = 0; k < n; k++) {
          if (k !== i && k !== j) {
            const x = a[i][k],
              y = a[j][k];
            a[k][i] = a[i][k] = c * x - s * y;
            a[k][j] = a[j][k] = s * x + c * y;
          }
          const u = vec[i][k],
            v = vec[j][k];
          vec[i][k] = c * u - s * v;
          vec[j][k] = s * u + c * v;
        }
        rotated = true;
      }
    if (!rotated) {
      converged = true;
      break;
    }
  }
  check(converged && a.every((row, i) => row[i] > 0 && Number.isFinite(row[i])), 'precision');
  return vec
    .map((v, i) => ({ hz: 1 / (2 * Math.PI * Math.sqrt(a[i][i])), shape: back(v) }))
    .sort((x, y) => x.hz - y.hz);
}
