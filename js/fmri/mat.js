// Small dense linear algebra and rigid motions. Matrices are row-major; 4 x 4 affines take column vectors.
export const mul4 = (A, B) => { const o = new Float64Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += A[4 * r + k] * B[4 * k + c]; o[4 * r + c] = s; } return o; };
export { invertAffine as inv4 } from '../core/volume.js';
export const eye4 = () => Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export const apply4 = (A, x, y, z) => [A[0] * x + A[1] * y + A[2] * z + A[3], A[4] * x + A[5] * y + A[6] * z + A[7], A[8] * x + A[9] * y + A[10] * z + A[11]];

// p: three shifts (mm) and three rotations (radians, about x, y, z), turning about c
export function rigid(p, c = [0, 0, 0]) {
  const [a, b, g] = [p[3], p[4], p[5]], ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  const R = [cb * cg, sa * sb * cg - ca * sg, ca * sb * cg + sa * sg, cb * sg, sa * sb * sg + ca * cg, ca * sb * sg - sa * cg, -sb, sa * cb, ca * cb], o = eye4();
  for (let r = 0; r < 3; r++) { let t = p[r] + c[r]; for (let k = 0; k < 3; k++) { o[4 * r + k] = R[3 * r + k]; t -= R[3 * r + k] * c[k]; } o[4 * r + 3] = t; }
  return o;
}
export function unrigid(M, c = [0, 0, 0]) {
  const b = Math.asin(Math.max(-1, Math.min(1, -M[8]))), a = Math.atan2(M[9], M[10]), g = Math.atan2(M[4], M[0]), p = [0, 0, 0, a, b, g];
  for (let r = 0; r < 3; r++) p[r] = M[4 * r + 3] - c[r] + M[4 * r] * c[0] + M[4 * r + 1] * c[1] + M[4 * r + 2] * c[2]; return p;
}

// solve A x = b for symmetric positive definite A (n x n); b may hold m right-hand sides, n x m
export function cholSolve(A, b, n, m = 1) {
  const L = Float64Array.from(A), x = Float64Array.from(b);
  for (let j = 0; j < n; j++) { for (let i = j; i < n; i++) { let s = L[i * n + j]; for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k]; if (i === j) L[j * n + j] = Math.sqrt(Math.max(s, 1e-14)); else L[i * n + j] = s / L[j * n + j]; } }
  for (let c = 0; c < m; c++) {
    for (let i = 0; i < n; i++) { let s = x[i * m + c]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k * m + c]; x[i * m + c] = s / L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let s = x[i * m + c]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k * m + c]; x[i * m + c] = s / L[i * n + i]; }
  }
  return x;
}

// eigenvalues and vectors of a symmetric matrix (Jacobi); vectors in columns
export function eigSym(A0, n) {
  const A = Float64Array.from(A0), V = new Float64Array(n * n); for (let i = 0; i < n; i++) V[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0, dia = 0; for (let i = 0; i < n; i++) { dia += A[i * n + i] ** 2; for (let j = i + 1; j < n; j++) off += A[i * n + j] ** 2; } if (off < 1e-24 * (dia + 1e-300)) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      const g = A[p * n + q]; if (Math.abs(g) < 1e-300) continue; const th = (A[q * n + q] - A[p * n + p]) / (2 * g), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const a = A[k * n + p], b = A[k * n + q]; A[k * n + p] = c * a - s * b; A[k * n + q] = s * a + c * b; }
      for (let k = 0; k < n; k++) { const a = A[p * n + k], b = A[q * n + k]; A[p * n + k] = c * a - s * b; A[q * n + k] = s * a + c * b; }
      for (let k = 0; k < n; k++) { const a = V[k * n + p], b = V[k * n + q]; V[k * n + p] = c * a - s * b; V[k * n + q] = s * a + c * b; }
    }
  }
  return { val: Float64Array.from({ length: n }, (_, i) => A[i * n + i]), vec: V };
}
// (X'X)^-1 that survives redundant columns, and the rank of X (T x n). Columns are put on one scale first.
export function normalInverse(X, T, n) {
  const sc = new Float64Array(n), G = new Float64Array(n * n);
  for (let j = 0; j < n; j++) { let s = 0; for (let t = 0; t < T; t++) s += X[t * n + j] ** 2; sc[j] = s > 0 ? 1 / Math.sqrt(s) : 0; }
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) { let s = 0; for (let t = 0; t < T; t++) s += X[t * n + i] * X[t * n + j]; G[i * n + j] = G[j * n + i] = s * sc[i] * sc[j]; }
  const { val, vec } = eigSym(G, n), top = Math.max(...val), out = new Float64Array(n * n); let rank = 0;
  for (let k = 0; k < n; k++) { if (val[k] < 1e-10 * top) continue; rank++; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i * n + j] += vec[i * n + k] * vec[j * n + k] / val[k]; }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i * n + j] *= sc[i] * sc[j];
  return { inv: out, rank };
}

// Nelder-Mead
export function simplex(f, x0, step, { iters = 200, tol = 1e-5 } = {}) {
  const n = x0.length, S = [{ x: x0.slice(), v: f(x0) }]; for (let i = 0; i < n; i++) { const x = x0.slice(); x[i] += step[i]; S.push({ x, v: f(x) }); }
  const at = (c, d, t) => c.map((v, i) => v + t * (d[i] - v));
  for (let it = 0; it < iters; it++) {
    S.sort((a, b) => a.v - b.v); if (Math.abs(S[n].v - S[0].v) < tol * (Math.abs(S[0].v) + 1e-12)) break;
    const c = new Array(n).fill(0); for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) c[k] += S[i].x[k] / n;
    const w = S[n], r = at(c, w.x, -1), rv = f(r);
    if (rv < S[0].v) { const e = at(c, w.x, -2), ev = f(e); S[n] = ev < rv ? { x: e, v: ev } : { x: r, v: rv }; }
    else if (rv < S[n - 1].v) S[n] = { x: r, v: rv };
    else { const k = rv < w.v ? at(c, r, 0.5) : at(c, w.x, 0.5), kv = f(k); if (kv < Math.min(rv, w.v)) S[n] = { x: k, v: kv }; else for (let i = 1; i <= n; i++) { S[i].x = at(S[0].x, S[i].x, 0.5); S[i].v = f(S[i].x); } }
  }
  S.sort((a, b) => a.v - b.v); return S[0];
}
