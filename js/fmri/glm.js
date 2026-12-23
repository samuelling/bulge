// The general linear model, voxel by voxel, one run at a time, with first-order autocorrelated noise. The
// autocorrelation is estimated from the plain fit's residuals, rounded to hundredths, and the data and model whitened with it.
import { normalInverse, cholSolve } from './mat.js';

const solver = (X, T, n) => { const { inv, rank } = normalInverse(X, T, n), P = new Float64Array(n * T); for (let i = 0; i < n; i++) for (let t = 0; t < T; t++) { let s = 0; for (let k = 0; k < n; k++) s += inv[i * n + k] * X[t * n + k]; P[i * T + t] = s; } return { P, cov: inv, rank }; };
const whiten = (X, T, n, r) => { const W = Float64Array.from(X); for (let t = T - 1; t > 0; t--) for (let k = 0; k < n; k++) W[t * n + k] -= r * X[(t - 1) * n + k]; return W; };

// Y: Float32Array, voxel after voxel, T values each. scale: turn into percent of the voxel's mean first.
export function fitRun(Y, nv, design, { ar = true, scale = true, progress = () => {} } = {}) {
  const { X, T, n } = design, ols = solver(X, T, n), y = new Float64Array(T), w = new Float64Array(T), b = new Float64Array(n), beta = new Float32Array(nv * n), disp = new Float32Array(nv), label = new Int16Array(nv), covs = new Map(), mean = new Float32Array(nv), df = T - ols.rank;
  const pct = (v) => { let m = 0; for (let t = 0; t < T; t++) { y[t] = Y[v * T + t]; m += y[t]; } m /= T; mean[v] = m; if (scale) { const d = Math.max(m, 1); for (let t = 0; t < T; t++) y[t] = 100 * (y[t] / d - 1); } return m; };
  const fit = (S, D, yy) => { let ss = 0; for (let k = 0; k < n; k++) { let s = 0; const o = k * T; for (let t = 0; t < T; t++) s += S.P[o + t] * yy[t]; b[k] = s; } for (let t = 0; t < T; t++) { let f = 0; const o = t * n; for (let k = 0; k < n; k++) f += D[o + k] * b[k]; const e = yy[t] - f; w[t] = e; ss += e * e; } return ss; };
  const sets = new Map(); if (!ar) covs.set(0, ols.cov);
  for (let v = 0; v < nv; v++) {
    if (v % 4000 === 0) progress(v / nv); pct(v); let ss = fit(ols, X, y), l = 0;
    if (ar) {
      let r1 = 0; for (let t = 1; t < T; t++) r1 += w[t] * w[t - 1]; const rho = ss > 0 ? r1 / (T - 1) / (ss / T) : 0; l = Math.trunc(Math.max(-0.99, Math.min(0.99, rho)) * 100);
      if (l) { let S = sets.get(l); if (!S) { const D = whiten(X, T, n, l / 100); S = solver(D, T, n); S.D = D; sets.set(l, S); covs.set(l, S.cov); } for (let t = T - 1; t > 0; t--) y[t] -= l / 100 * y[t - 1]; ss = fit(S, S.D, y); } else if (!covs.has(0)) covs.set(0, ols.cov);
    }
    beta.set(b, v * n); disp[v] = ss / df; label[v] = l;
  }
  return { beta, disp, label, covs, n, T, df, mean, names: design.names, nv };
}

// rows: [{ name: weight }...] over regressors. One row gives a t-map, several an F-map. Runs are put together as fixed effects.
export function contrast(fits, rows) {
  const C = fits.map(f => rows.map(r => { const c = new Float64Array(f.n); let ok = true; for (const k in r) { if (!r[k]) continue; const j = f.names.indexOf(k); if (j < 0) ok = false; else c[j] = r[k]; } return ok ? c : null; })), use = fits.map((_, i) => i).filter(i => C[i].every(Boolean));
  if (!use.length) throw new Error('No run has every condition this contrast asks for.');
  const nv = fits[0].nv, q = rows.length, eff = new Float32Array(nv), sd = new Float32Array(nv), stat = new Float32Array(nv); let df = 0; for (const i of use) df += fits[i].df;
  const cc = use.map(i => { const m = new Map(), f = fits[i], n = f.n; for (const [l, V] of f.covs) { const S = new Float64Array(q * q); for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) { let s = 0; for (let j = 0; j < n; j++) if (C[i][a][j]) for (let k = 0; k < n; k++) if (C[i][b][k]) s += C[i][a][j] * V[j * n + k] * C[i][b][k]; S[a * q + b] = s; } m.set(l, S); } return m; });
  const e = new Float64Array(q), V = new Float64Array(q * q);
  for (let v = 0; v < nv; v++) {
    e.fill(0); V.fill(0); use.forEach((i, u) => { const f = fits[i], n = f.n, S = cc[u].get(f.label[v]); for (let a = 0; a < q; a++) { let s = 0; for (let j = 0; j < n; j++) if (C[i][a][j]) s += C[i][a][j] * f.beta[v * n + j]; e[a] += s; } for (let a = 0; a < q * q; a++) V[a] += S[a] * f.disp[v]; });
    const R = use.length; if (q === 1) { eff[v] = e[0] / R; sd[v] = Math.sqrt(V[0]) / R; stat[v] = V[0] > 1e-50 ? e[0] / Math.sqrt(V[0]) : 0; }
    else { let big = 0; for (let a = 0; a < q; a++) if (Math.abs(e[a]) > Math.abs(big)) big = e[a]; eff[v] = big / R; if (V[0] > 1e-50) { const x = cholSolve(V, e, q); let s = 0; for (let a = 0; a < q; a++) s += x[a] * e[a]; stat[v] = s / q; } }
  }
  return { kind: q === 1 ? 't' : 'F', eff, sd, stat, df, q, runs: use.length };
}
