// Evens out receive-coil shading: a smooth multiplicative field, as a polynomial in x, y, z, found by
// alternating between "which voxels are white and which are grey" and "what smooth field explains how far
// each strays from its class". The idea of N3/N4 and of SPM's unified segmentation, in miniature.

function basis(deg) {
  const t = [];
  for (let s = 0; s <= deg; s++) for (let a = s; a >= 0; a--) for (let b = s - a; b >= 0; b--) t.push([a, b, s - a - b]);
  return t;
}
function evalAt(terms, coef, x, y, z) {
  let s = 0;
  for (let k = 0; k < terms.length; k++) { const [a, b, c] = terms[k]; let v = coef[k]; for (let i = 0; i < a; i++) v *= x; for (let i = 0; i < b; i++) v *= y; for (let i = 0; i < c; i++) v *= z; s += v; }
  return s;
}
// ridge least squares by Cholesky
function fit(P, terms, val, wt, ridge) {
  const m = terms.length, A = new Float64Array(m * m), b = new Float64Array(m), f = new Float64Array(m);
  let W = 0;
  for (let i = 0; i < val.length; i++) {
    const w = wt[i]; if (!(w > 0)) continue; W += w;
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    for (let k = 0; k < m; k++) { const [p, q, r] = terms[k]; let v = 1; for (let j = 0; j < p; j++) v *= x; for (let j = 0; j < q; j++) v *= y; for (let j = 0; j < r; j++) v *= z; f[k] = v; }
    for (let k = 0; k < m; k++) { const g = w * f[k]; b[k] += g * val[i]; for (let l = 0; l <= k; l++) A[k * m + l] += g * f[l]; }
  }
  for (let k = 1; k < m; k++) A[k * m + k] += ridge * W * (terms[k][0] + terms[k][1] + terms[k][2]);
  A[0] += 1e-9 * W;
  for (let j = 0; j < m; j++) {
    for (let i = j; i < m; i++) { let s = A[i * m + j]; for (let k = 0; k < j; k++) s -= A[i * m + k] * A[j * m + k]; if (i === j) A[j * m + j] = Math.sqrt(Math.max(s, 1e-12)); else A[i * m + j] = s / A[j * m + j]; }
  }
  for (let i = 0; i < m; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= A[i * m + k] * b[k]; b[i] = s / A[i * m + i]; }
  for (let i = m - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < m; k++) s -= A[k * m + i] * b[k]; b[i] = s / A[i * m + i]; }
  return b;
}
const quant = (arr, q) => { const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

// depth: squared distance (voxels) to the outside of the head. Returns { data, range } where range is the
// ratio of the brightest to the dimmest spot of the field over the brain.
export function evenShading(I, H, dims, vox, depth, zCut, tAir) {
  const [nx, ny, nz] = dims, step = Math.max(1, Math.round(3 / vox)), deep2 = (13 / vox) ** 2;
  const idx = [];
  let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let z = Math.max(0, zCut | 0); z < nz; z += step) for (let y = 0; y < ny; y += step) for (let x = 0; x < nx; x += step) {
    const i = x + nx * (y + ny * z); if (depth[i] < deep2 || I[i] <= tAir || I[i] >= 254) continue;
    idx.push(x, y, z); if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z; if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z;
  }
  const n = idx.length / 3; if (n < 2000) return { data: I, range: 1 };
  const c = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2), h = [0, 1, 2].map(k => (hi[k] - lo[k]) / 2 || 1);
  const P = new Float64Array(3 * n), lv = new Float64Array(n);
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) P[3 * i + k] = (idx[3 * i + k] - c[k]) / h[k]; lv[i] = Math.log(I[idx[3 * i] + nx * (idx[3 * i + 1] + ny * idx[3 * i + 2])]); }

  // first guess: how bright the bright tissue is, block by block
  const cells = new Map(), bl = Math.round(22 / vox);
  for (let i = 0; i < n; i++) { const key = ((idx[3 * i] / bl) | 0) + 64 * (((idx[3 * i + 1] / bl) | 0) + 64 * ((idx[3 * i + 2] / bl) | 0)); let a = cells.get(key); if (!a) cells.set(key, a = []); a.push(i); }
  const BP = [], bv = [];
  for (const a of cells.values()) { if (a.length < 60) continue; let x = 0, y = 0, z = 0; for (const i of a) { x += P[3 * i]; y += P[3 * i + 1]; z += P[3 * i + 2]; } BP.push(x / a.length, y / a.length, z / a.length); bv.push(quant(a.map(i => lv[i]), 0.72)); }
  if (bv.length < 20) return { data: I, range: 1 };
  let terms = basis(2), bw = bv.map(() => 1), coef;
  for (let it = 0; it < 6; it++) { coef = fit(BP, terms, bv, bw, 2e-3); bw = bv.map((v, i) => { const r = (v - evalAt(terms, coef, BP[3 * i], BP[3 * i + 1], BP[3 * i + 2])) / 0.12; return 1 / (1 + r * r); }); }

  const f = new Float64Array(n), val = new Float64Array(n), wt = new Float64Array(n), hist = new Float64Array(400);
  for (let it = 0; it < 12; it++) {
    let m0 = 0; for (let i = 0; i < n; i++) { f[i] = evalAt(terms, coef, P[3 * i], P[3 * i + 1], P[3 * i + 2]); m0 += f[i]; } m0 /= n;
    // log-intensity histogram of the evened head: white is its upper peak, grey the next one down
    hist.fill(0); for (let i = 0; i < n; i++) { const b = Math.round((lv[i] - f[i]) * 100 + 250); if (b > 1 && b < 398) { hist[b] += 2; hist[b - 1]++; hist[b + 1]++; } }
    const sm = (b) => { let s = 0; for (let k = -3; k <= 3; k++) s += hist[b + k] || 0; return s; };
    let wm = 0, wv = -1; for (let b = 225; b < 300; b++) { const v = sm(b); if (v > wv) { wv = v; wm = b; } }
    let gm = 0, gv = -1; for (let b = wm - 48; b <= wm - 16; b++) { const v = sm(b) - 0.25 * sm(b + 8) - 0.25 * sm(b - 8); if (v > gv) { gv = v; gm = b; } }
    // the tallest peak can be grey matter: if there is another good peak above it, that one is white
    let up = 0, uv = -1; for (let b = wm + 14; b <= wm + 45; b++) { const v = sm(b); if (v > uv && v > sm(b - 6) && v >= sm(b + 6)) { uv = v; up = b; } }
    if (uv > 0.45 * wv) { gm = wm; wm = up; }
    const W = (wm - 250) / 100, G = (gm - 250) / 100;
    for (let i = 0; i < n; i++) {
      const r = lv[i] - f[i], dw = r - W, dg = r - G, d = Math.abs(dw) < Math.abs(dg) ? dw : dg;
      val[i] = f[i] + d;
      const amb = Math.min(1, Math.abs(Math.abs(dw) - Math.abs(dg)) / (0.5 * (W - G)));
      const s = d / 0.10; wt[i] = amb / (1 + s * s) / (1 + s * s) * (Math.abs(dw) < Math.abs(dg) ? 1 : 0.35);
    }
    terms = basis(it < 3 ? 2 : it < 8 ? 3 : 4); coef = fit(P, terms, val, wt, 1e-3);
  }
  // apply, with the field held at its edge value outside the brain so it cannot run away in the neck
  let mean = 0; for (let i = 0; i < n; i++) mean += evalAt(terms, coef, P[3 * i], P[3 * i + 1], P[3 * i + 2]); mean /= n;
  const g = 6, gx = Math.ceil(nx / g) + 2, gy = Math.ceil(ny / g) + 2, gz = Math.ceil(nz / g) + 2, F = new Float32Array(gx * gy * gz), cl = (v) => v < -1 ? -1 : v > 1 ? 1 : v;
  let fmin = 9, fmax = -9;
  for (let z = 0, i = 0; z < gz; z++) for (let y = 0; y < gy; y++) for (let x = 0; x < gx; x++, i++) {
    const v = Math.max(-0.7, Math.min(0.7, evalAt(terms, coef, cl((x * g - c[0]) / h[0]), cl((y * g - c[1]) / h[1]), cl((z * g - c[2]) / h[2])) - mean));
    F[i] = Math.exp(-v);
  }
  for (let i = 0; i < n; i++) { const v = evalAt(terms, coef, P[3 * i], P[3 * i + 1], P[3 * i + 2]) - mean; if (v < fmin) fmin = v; if (v > fmax) fmax = v; }
  const out = new Uint8Array(I.length);
  for (let z = 0; z < nz; z++) { const cz = z / g | 0, tz = z / g - cz; for (let y = 0; y < ny; y++) { const cy = y / g | 0, ty = y / g - cy; let i = nx * (y + ny * z); const b = gx * (cy + gy * cz);
    for (let x = 0; x < nx; x++, i++) {
      if (!I[i]) continue; const cx = x / g | 0, tx = x / g - cx, q = b + cx, r = q + gx, s = q + gx * gy, t = s + gx;
      const k0 = (F[q] * (1 - tx) + F[q + 1] * tx) * (1 - ty) + (F[r] * (1 - tx) + F[r + 1] * tx) * ty, k1 = (F[s] * (1 - tx) + F[s + 1] * tx) * (1 - ty) + (F[t] * (1 - tx) + F[t + 1] * tx) * ty;
      const v = I[i] * (k0 * (1 - tz) + k1 * tz); out[i] = v > 255 ? 255 : v + 0.5;
    } } }
  return { data: out, range: Math.exp(fmax - fmin) };
}
