// The few dense linear-algebra pieces the circle fit needs, for 2x2 and 3x3
// symmetric matrices, in closed form.

/** Eigenvalues of a symmetric 2x2 [[a, b], [b, c]], ascending. */
export function eig2(a: number, b: number, c: number): [number, number] {
  const m = 0.5 * (a + c);
  const r = Math.hypot(0.5 * (a - c), b);
  return [m - r, m + r];
}

/** Unit eigenvector of the larger eigenvalue of [[a, b], [b, c]]. */
export function majorAxis2(a: number, b: number, c: number): [number, number] {
  const [, hi] = eig2(a, b, c);
  // Use whichever row of (M - hi I) is larger for numerical stability.
  let x: number;
  let y: number;
  if (Math.abs(a - hi) + Math.abs(b) >= Math.abs(c - hi) + Math.abs(b)) {
    x = b;
    y = hi - a;
  } else {
    x = hi - c;
    y = b;
  }
  const norm = Math.hypot(x, y);
  if (norm === 0) return a >= c ? [1, 0] : [0, 1];
  return [x / norm, y / norm];
}

/**
 * Eigenvalues of a symmetric 3x3 matrix (row-major, 9 entries), ascending.
 * Trigonometric method (Smith 1961), exact for symmetric input.
 */
export function eig3(m: ArrayLike<number>): [number, number, number] {
  const a11 = m[0], a12 = m[1], a13 = m[2], a22 = m[4], a23 = m[5], a33 = m[8];
  const p1 = a12 * a12 + a13 * a13 + a23 * a23;
  if (p1 === 0) {
    const e = [a11, a22, a33].sort((x, y) => x - y);
    return [e[0], e[1], e[2]];
  }
  const q = (a11 + a22 + a33) / 3;
  const p2 = (a11 - q) ** 2 + (a22 - q) ** 2 + (a33 - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const b11 = (a11 - q) / p, b12 = a12 / p, b13 = a13 / p;
  const b22 = (a22 - q) / p, b23 = a23 / p, b33 = (a33 - q) / p;
  const detB = b11 * (b22 * b33 - b23 * b23) - b12 * (b12 * b33 - b23 * b13) + b13 * (b12 * b23 - b22 * b13);
  const r = Math.min(1, Math.max(-1, detB / 2));
  const phi = Math.acos(r) / 3;
  const e1 = q + 2 * p * Math.cos(phi);
  const e3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  const e2 = 3 * q - e1 - e3;
  return [e3, e2, e1];
}

/** Solve a 3x3 system A x = b by Gaussian elimination with partial pivoting. */
export function solve3(a: ArrayLike<number>, b: ArrayLike<number>): [number, number, number] {
  const m = [
    [a[0], a[1], a[2], b[0]],
    [a[3], a[4], a[5], b[1]],
    [a[6], a[7], a[8], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    [m[col], m[piv]] = [m[piv], m[col]];
    for (let r = col + 1; r < 3; r++) {
      const f = m[r][col] / m[col][col];
      for (let c = col; c < 4; c++) m[r][c] -= f * m[col][c];
    }
  }
  const x = [0, 0, 0];
  for (let r = 2; r >= 0; r--) {
    let s = m[r][3];
    for (let c = r + 1; c < 3; c++) s -= m[r][c] * x[c];
    x[r] = s / m[r][r];
  }
  return [x[0], x[1], x[2]];
}
