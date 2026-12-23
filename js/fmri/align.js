// Lining things up. Two problems: every volume of a run onto one reference volume (the head moves), and that
// reference onto the T1 (different contrast). Both look for a rigid motion.
import { blur } from '../core/volume.js';
import { mul4, inv4, apply4, eye4, rigid, unrigid, cholSolve, simplex } from './mat.js';

// ---------- head motion ----------
// Gauss-Newton on squared differences, with the gradient taken from the reference once and for all, so an
// iteration costs one look-up per point. ref: Float32Array on `dims`, affine: voxel -> mm.
export class Tracker {
  constructor(ref, dims, affine, { points = 22000 } = {}) {
    this.dims = dims; this.A = affine; this.iA = inv4(affine); const [nx, ny, nz] = dims, nxy = nx * ny, n = ref.length, R = blur(ref, dims, 1); this.R = R;
    let sum = 0, c = 0; for (let i = 0; i < n; i++) if (ref[i] > 0) { sum += ref[i]; c++; } const thr = 0.8 * sum / (c || 1);
    const pts = []; for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) { const i = x + nx * y + nxy * z; if (R[i] > thr) pts.push(i); }
    const every = Math.max(1, Math.floor(pts.length / points)); this.pts = Int32Array.from(pts.filter((_, k) => k % every === 0)); const m = this.pts.length;
    this.c = [0, 0, 0]; const P = this.P = new Float64Array(3 * m); for (let k = 0; k < m; k++) { const i = this.pts[k], w = apply4(affine, i % nx, ((i / nx) | 0) % ny, (i / nxy) | 0); P.set(w, 3 * k); for (let q = 0; q < 3; q++) this.c[q] += w[q] / m; }
    // d intensity / d motion parameters, plus a column for overall brightness
    const J = this.J = new Float64Array(7 * m), iA = this.iA, H = new Float64Array(49), d = [1, nx, nxy];
    for (let k = 0; k < m; k++) {
      const i = this.pts[k], g = d.map(s => (R[i + s] - R[i - s]) / 2), G = [0, 1, 2].map(q => g[0] * iA[q] + g[1] * iA[4 + q] + g[2] * iA[8 + q]), x = P[3 * k] - this.c[0], y = P[3 * k + 1] - this.c[1], z = P[3 * k + 2] - this.c[2];
      J.set([G[0], G[1], G[2], G[2] * y - G[1] * z, G[0] * z - G[2] * x, G[1] * x - G[0] * y, R[i]], 7 * k);
    }
    for (let k = 0; k < m; k++) for (let a = 0; a < 7; a++) for (let b = a; b < 7; b++) H[7 * a + b] += J[7 * k + a] * J[7 * k + b]; for (let a = 0; a < 7; a++) for (let b = 0; b < a; b++) H[7 * a + b] = H[7 * b + a];
    this.H = H; this.tmp = new Float32Array(n);
  }
  // where the reference's tissue is in `vol`: returns M (mm -> mm) with vol(M x) = ref(x)
  find(vol, start = eye4(), iters = 24) {
    const { dims, P, J, H, R, pts, A, iA, c } = this, [nx, ny, nz] = dims, nxy = nx * ny, V = blur(vol, dims, 1), m = pts.length; let M = start, last = 1e9, gain = 1;
    for (let it = 0; it < iters; it++) {
      const T = mul4(iA, M), b = new Float64Array(7); let s = 0, cnt = 0;
      for (let k = 0; k < m; k++) {
        const X = P[3 * k], Y = P[3 * k + 1], Z = P[3 * k + 2], x = T[0] * X + T[1] * Y + T[2] * Z + T[3], y = T[4] * X + T[5] * Y + T[6] * Z + T[7], z = T[8] * X + T[9] * Y + T[10] * Z + T[11];
        if (!(x >= 0 && y >= 0 && z >= 0 && x < nx - 1 && y < ny - 1 && z < nz - 1)) continue; const x0 = x | 0, y0 = y | 0, z0 = z | 0, u = x - x0, v = y - y0, w = z - z0, i = x0 + nx * y0 + nxy * z0;
        const p = (V[i] * (1 - u) + V[i + 1] * u) * (1 - v) + (V[i + nx] * (1 - u) + V[i + nx + 1] * u) * v, q = (V[i + nxy] * (1 - u) + V[i + nxy + 1] * u) * (1 - v) + (V[i + nxy + nx] * (1 - u) + V[i + nxy + nx + 1] * u) * v, r = gain * (p + (q - p) * w) - R[pts[k]];
        for (let a = 0; a < 7; a++) b[a] += J[7 * k + a] * r; s += r * r; cnt++;
      }
      const e = cholSolve(H, b, 7); gain *= 1 - Math.max(-0.2, Math.min(0.2, e[6]));
      M = mul4(M, inv4(rigid([e[0], e[1], e[2], e[3], e[4], e[5]], c))); const step = Math.hypot(e[0], e[1], e[2]) + 60 * Math.hypot(e[3], e[4], e[5]);
      if (step < 0.002 || (it > 6 && s / cnt > last * 0.99999)) break; last = s / cnt;
    }
    return M;
  }
}
export { unrigid };

// Read volume `t` of a run at motion M, on the reference's own grid, for the listed voxels only.
// Cubic (Keys) in all three directions: 64 neighbours, no blurring to speak of.
const key = (t) => { const u = t * t, v = u * t; return [-0.5 * v + u - 0.5 * t, 1.5 * v - 2.5 * u + 1, -1.5 * v + 2 * u + 0.5 * t, 0.5 * v - 0.5 * u]; };
export function resliceInto(vol, dims, A, M, idx, out, outStart, outStep) {
  const [nx, ny, nz] = dims, nxy = nx * ny, T = mul4(inv4(A), mul4(M, A)), cl = (v, n) => (v < 0 ? 0 : v >= n ? n - 1 : v);
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k], X = i % nx, Y = ((i / nx) | 0) % ny, Z = (i / nxy) | 0, x = T[0] * X + T[1] * Y + T[2] * Z + T[3], y = T[4] * X + T[5] * Y + T[6] * Z + T[7], z = T[8] * X + T[9] * Y + T[10] * Z + T[11];
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z), a = key(x - x0), b = key(y - y0), c = key(z - z0); let s = 0;
    for (let q = 0; q < 4; q++) { const zz = nxy * cl(z0 + q - 1, nz); let sy = 0; for (let r = 0; r < 4; r++) { const yy = zz + nx * cl(y0 + r - 1, ny); sy += b[r] * (a[0] * vol[yy + cl(x0 - 1, nx)] + a[1] * vol[yy + cl(x0, nx)] + a[2] * vol[yy + cl(x0 + 1, nx)] + a[3] * vol[yy + cl(x0 + 2, nx)]); } s += c[q] * sy; }
    out[outStart + k * outStep] = s;
  }
}

// ---------- functional to anatomy ----------
const trilinear = (V, dims, x, y, z) => { const [nx, ny, nz] = dims, nxy = nx * ny; if (!(x >= 0 && y >= 0 && z >= 0 && x < nx - 1 && y < ny - 1 && z < nz - 1)) return NaN; const x0 = x | 0, y0 = y | 0, z0 = z | 0, u = x - x0, v = y - y0, w = z - z0, i = x0 + nx * y0 + nxy * z0; const p = (V[i] * (1 - u) + V[i + 1] * u) * (1 - v) + (V[i + nx] * (1 - u) + V[i + nx + 1] * u) * v, q = (V[i + nxy] * (1 - u) + V[i + nxy + 1] * u) * (1 - v) + (V[i + nxy + nx] * (1 - u) + V[i + nxy + nx + 1] * u) * v; return p + (q - p) * w; };

// How much the two images tell about each other, over brain points of the T1. Shared intensities are binned softly.
function mutual(epi, ed, E, pts, lab, M, top) {
  const B = 32, L = 32, H = new Float64Array(B * L), T = mul4(E, M); let n = 0;
  for (let k = 0; k < lab.length; k++) {
    const X = pts[3 * k], Y = pts[3 * k + 1], Z = pts[3 * k + 2], v = trilinear(epi, ed, T[0] * X + T[1] * Y + T[2] * Z + T[3], T[4] * X + T[5] * Y + T[6] * Z + T[7], T[8] * X + T[9] * Y + T[10] * Z + T[11]); let b = v === v ? v / top * (B - 1) : 0; if (b > B - 1.001) b = B - 1.001; if (b < 0) b = 0;
    const b0 = b | 0, w = b - b0; H[lab[k] * B + b0] += 1 - w; H[lab[k] * B + b0 + 1] += w; n++;
  }
  const pa = new Float64Array(L), pb = new Float64Array(B); let hab = 0, ha = 0, hb = 0;
  for (let a = 0; a < L; a++) for (let b = 0; b < B; b++) { const p = H[a * B + b] / n; if (p > 0) { hab -= p * Math.log(p); pa[a] += p; pb[b] += p; } }
  for (const p of pa) if (p > 0) ha -= p * Math.log(p); for (const p of pb) if (p > 0) hb -= p * Math.log(p); return (ha + hb) / hab;
}

// anat: { I, dims, vox, origin, brain, tissue }  (world mm = origin + voxel * vox).
// edge: { p, n }: points on the grey/white boundary and which way is out (toward grey), world mm.
// Returns the motion that takes T1 mm to functional mm, and how sure the last stage was.
export function toAnatomy(epi, dims, affine, anat, edge, progress = () => {}) {
  const { I, vox, origin, brain } = anat, [ax, ay] = anat.dims, iE = inv4(affine), sm = blur(epi, dims, 1), sorted = Float32Array.from(epi).sort(), top = sorted[Math.floor(sorted.length * 0.995)] || 1;
  // brain points, thinned, with the T1 in 32 grey levels; and a shell round it, so that the outline counts too
  const mk = (step) => { const p = [], l = []; for (let z = 0; z < anat.dims[2]; z += step) for (let y = 0; y < ay; y += step) for (let x = 0; x < ax; x += step) { const i = x + ax * (y + ay * z); if (!anat.near[i]) continue; p.push(origin[0] + x * vox, origin[1] + y * vox, origin[2] + z * vox); l.push(brain[i] ? 1 + Math.min(30, (I[i] * 31 / 256) | 0) : 0); } return [Float64Array.from(p), Uint8Array.from(l)]; };
  const [pc, lc] = mk(Math.round(5 / vox)), [pf, lf] = mk(Math.round(3 / vox)), c = [0, 0, 0]; for (let i = 0; i < pc.length; i++) c[i % 3] += pc[i] / (pc.length / 3);
  // starts: the scanner's own coordinates, and the two centres of mass laid on each other
  const m = [0, 0, 0]; let w = 0; for (let i = 0, k = 0; k < dims[2]; k++) for (let j = 0; j < dims[1]; j++) for (let h = 0; h < dims[0]; h++, i++) if (sm[i] > 0.4 * top) { const q = apply4(affine, h, j, k); for (let r = 0; r < 3; r++) m[r] += q[r]; w++; }
  const shift = [0, 1, 2].map(r => m[r] / w - c[r]), nm = (pts, lab, vol) => (p) => -mutual(vol, dims, iE, pts, lab, rigid(p, c), top);
  progress('Aligning to the T1', 0.1); let best = null; const cost = nm(pc, lc, sm);
  const starts = [[0, 0, 0, 0, 0, 0], [...shift, 0, 0, 0]]; for (const s of [starts[0], starts[1]]) for (const rx of [-0.25, 0.25]) starts.push([s[0], s[1], s[2], rx, 0, 0]);
  const far = Math.hypot(...shift) > 25;                     // headers that disagree by this much cannot both be believed
  for (const s of far ? starts : starts.filter(q => q[0] === 0 || q[3] === 0)) { const r = simplex(cost, s, [6, 6, 6, 0.08, 0.08, 0.08], { iters: 140, tol: 1e-5 }); if (!best || r.v < best.v) best = r; }
  progress('Aligning to the T1', 0.4);
  best = simplex(nm(pf, lf, epi), best.x, [2, 2, 2, 0.03, 0.03, 0.03], { iters: 220, tol: 1e-7 }); best = simplex(nm(pf, lf, epi), best.x, [-1, -1, -1, -0.015, -0.015, -0.015], { iters: 200, tol: 1e-7 });
  const mi = best.x.slice();
  if (!edge || !edge.p.length) return { M: rigid(best.x, c), mi: rigid(mi, c), contrast: null };
  // boundary-based: slide until the step in brightness across the grey/white boundary is steepest everywhere
  progress('Fitting the cortex', 0.7); const N = edge.p.length / 3, dg = 1.6, dw = 1.8;
  const bbr = (every) => (x) => { const T = mul4(iE, rigid(x, c)); let s = 0, k = 0; for (let i = 0; i < N; i += every) { const o = 3 * i, at = (d) => { const X = edge.p[o] + d * edge.n[o], Y = edge.p[o + 1] + d * edge.n[o + 1], Z = edge.p[o + 2] + d * edge.n[o + 2]; return trilinear(epi, dims, T[0] * X + T[1] * Y + T[2] * Z + T[3], T[4] * X + T[5] * Y + T[6] * Z + T[7], T[8] * X + T[9] * Y + T[10] * Z + T[11]); }, g = at(dg), h = at(-dw); if (g !== g || h !== h || g + h < 0.3 * top) { s += 1; k++; continue; } const q = 200 * (g - h) / (g + h); s += 1 - Math.tanh(0.5 * q * 0.2); k++; } return s / k; };
  const quick = bbr(4), full = bbr(1); let b = { x: mi, v: quick(mi) };
  for (const r of [3, 1.5]) for (const s of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const x = mi.slice(); for (let q = 0; q < 3; q++) x[q] += r * s[q]; const v = quick(x); if (v < b.v) b = { x, v }; }
  b = simplex(quick, b.x, [1.5, 1.5, 1.5, 0.02, 0.02, 0.02], { iters: 160, tol: 1e-6 }); b = simplex(full, b.x, [0.8, 0.8, 0.8, 0.01, 0.01, 0.01], { iters: 160, tol: 1e-7 }); b = simplex(full, b.x, [-0.4, -0.4, -0.4, -0.005, -0.005, -0.005], { iters: 120, tol: 1e-8 });
  const moved = Math.hypot(b.x[0] - mi[0], b.x[1] - mi[1], b.x[2] - mi[2]) + 60 * Math.hypot(b.x[3] - mi[3], b.x[4] - mi[4], b.x[5] - mi[5]);
  const good = moved < 12; return { M: rigid(good ? b.x : mi, c), mi: rigid(mi, c), bbr: b.v, bbrStart: full(mi), moved, used: good ? 'boundary' : 'mutual information' };
}
