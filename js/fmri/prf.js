// Population receptive fields (Dumoulin & Wandell 2008): each voxel is a round Gaussian window on the visual field.
// Its predicted time course is the overlap of window and stimulus, blurred by the haemodynamic response.
//
// Everything about the experiment is folded into small matrices first. With U different stimulus pictures, a window's
// overlap with each is a list r of U numbers, and the fit to a voxel needs only q = H'y (U numbers) and M = H'H
// (U x U), where H is "which picture when", convolved and with drifts taken out. So the length of the scan drops out,
// and trying a window costs next to nothing.
import { hrf, cosines } from './design.js';
import { normalInverse, cholSolve } from './mat.js';

// stim: { w, h, x: deg per column, y: deg per row (up positive), frames: Uint8Array(U * w * h, 0..255) }
// runs: [{ order: picture shown during each volume, -1 for none; tr; motion? }], o: { hrf, cutoff, power }
export function prfModel(stim, runs, o = {}) {
  const { w, h } = stim, U = stim.frames.length / (w * h), over = 10, blocks = []; let T = 0; for (const r of runs) T += r.order.length;
  const H = new Float64Array(T * U); let t0 = 0;
  for (const r of runs) {
    const n = r.order.length, k = hrf(o.hrf || 'spm', r.tr / over), len = Math.ceil(k.length / over) + 1, K = new Float64Array(len);
    // the response, averaged over how it lands on a volume: a picture is on for a whole volume, and the volume is read at its middle
    for (let j = 0; j < len; j++) { let s = 0; for (let a = 0; a < over; a++) { const i = j * over + over / 2 - a; if (i >= 0 && i < k.length) s += k[i]; } K[j] = s; }
    for (let t = 0; t < n; t++) for (let j = 0; j < len && j <= t; j++) { const u = r.order[t - j]; if (u >= 0) H[(t0 + t) * U + u] += K[j]; }
    const N = [...cosines(n, r.tr, o.cutoff ?? 128), new Float64Array(n).fill(1)]; if (r.motion && o.motion !== 0) for (let q = 0; q < 6; q++) { let m = 0, s = 0; for (const p of r.motion) m += p[q] / n; for (const p of r.motion) s += (p[q] - m) ** 2; N.push(Float64Array.from(r.motion, p => (p[q] - m) / Math.sqrt(s || 1))); }
    const m = N.length, X = new Float64Array(n * m); for (let j = 0; j < m; j++) for (let t = 0; t < n; t++) X[t * m + j] = N[j][t]; blocks.push({ t0, n, m, X, inv: normalInverse(X, n, m).inv }); t0 += n;
  }
  const clean = (v, step = 1, off = 0) => { for (const B of blocks) { const b = new Float64Array(B.m), c = new Float64Array(B.m); for (let t = 0; t < B.n; t++) { const x = v[(B.t0 + t) * step + off]; for (let j = 0; j < B.m; j++) b[j] += B.X[t * B.m + j] * x; } for (let i = 0; i < B.m; i++) for (let j = 0; j < B.m; j++) c[i] += B.inv[i * B.m + j] * b[j]; for (let t = 0; t < B.n; t++) { let f = 0; for (let j = 0; j < B.m; j++) f += B.X[t * B.m + j] * c[j]; v[(B.t0 + t) * step + off] -= f; } } };
  for (let u = 0; u < U; u++) clean(H, U, u);
  const M = new Float64Array(U * U); for (let t = 0; t < T; t++) for (let a = 0; a < U; a++) { const p = H[t * U + a]; if (p) for (let b = 0; b < U; b++) M[a * U + b] += p * H[t * U + b]; }
  // pixel area in square degrees, so that an amplitude means percent signal per full window
  const S = new Float32Array(U * w * h), dx = stim.x.map((v, i) => Math.abs((stim.x[Math.min(w - 1, i + 1)] - stim.x[Math.max(0, i - 1)]) / (i && i < w - 1 ? 2 : 1))), dy = stim.y.map((v, i) => Math.abs((stim.y[Math.min(h - 1, i + 1)] - stim.y[Math.max(0, i - 1)]) / (i && i < h - 1 ? 2 : 1)));
  for (let u = 0; u < U; u++) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) S[u * w * h + j * w + i] = stim.frames[u * w * h + j * w + i] / 255 * dx[i] * dy[j];
  let far = 0; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let on = 0; for (let u = 0; u < U; u++) on = Math.max(on, stim.frames[u * w * h + j * w + i]); if (on > 127) far = Math.max(far, Math.hypot(stim.x[i], stim.y[j])); }
  return { U, T, w, h, x: stim.x, y: stim.y, S, H, M, clean, blocks, far, power: o.power || 1 };
}

// overlap of a window with every picture, and how it changes with x, y and log size
function overlap(m, x0, y0, s, r, dr) {
  const { w, h, S, U, x, y, power } = m, gx = new Float64Array(w), gy = new Float64Array(h), v = 1 / (2 * s * s), nrm = 1 / (2 * Math.PI * s * s); let i0 = w, i1 = -1, j0 = h, j1 = -1;
  for (let i = 0; i < w; i++) { const d = x[i] - x0; gx[i] = Math.exp(-d * d * v); if (gx[i] > 1e-4) { if (i < i0) i0 = i; i1 = i; } } for (let j = 0; j < h; j++) { const d = y[j] - y0; gy[j] = Math.exp(-d * d * v); if (gy[j] > 1e-4) { if (j < j0) j0 = j; j1 = j; } }
  for (let u = 0; u < U; u++) {
    let a = 0, ax = 0, ay = 0, as = 0; const o = u * w * h;
    for (let j = j0; j <= j1; j++) { let b = 0, bx = 0, bs = 0; const q = o + j * w; if (dr) for (let i = i0; i <= i1; i++) { const p = S[q + i]; if (!p) continue; const g = p * gx[i], d = x[i] - x0; b += g; bx += g * d; bs += g * d * d; } else for (let i = i0; i <= i1; i++) b += S[q + i] * gx[i]; const e = y[j] - y0; a += gy[j] * b; if (dr) { ax += gy[j] * bx; ay += gy[j] * b * e; as += gy[j] * (bs + b * e * e); } }
    a *= nrm; r[u] = a; if (dr) { const k = nrm / (s * s); dr[0][u] = ax * k; dr[1][u] = ay * k; dr[2][u] = as * k - 2 * a; }
  }
  if (power !== 1) for (let u = 0; u < U; u++) { const a = Math.max(r[u], 1e-9), k = power * Math.pow(a, power - 1); r[u] = Math.pow(a, power); if (dr) for (const d of dr) d[u] *= k; }
}
const quad = (M, a, b, U) => { let s = 0; for (let i = 0; i < U; i++) { const p = a[i]; if (!p) continue; let t = 0; for (let j = 0; j < U; j++) t += M[i * U + j] * b[j]; s += p * t; } return s; };

export function prfGrid(m) {
  const g = [], F = m.far, ecc = [0]; for (let k = 1; k <= 13; k++) ecc.push(1.25 * F * (k / 13) ** 1.7); const size = []; for (let k = 0; k < 9; k++) size.push(0.03 * F * Math.pow(0.9 / 0.03, k / 8));
  for (const e of ecc) { const na = e ? 18 : 1; for (let a = 0; a < na; a++) for (const s of size) { if (s < 0.05 * e) continue; g.push([e * Math.cos(2 * Math.PI * (a + 0.25) / na), e * Math.sin(2 * Math.PI * (a + 0.25) / na), s]); } }
  const U = m.U, n = g.length, R = new Float32Array(n * U), r = new Float64Array(U); let k = 0; const keep = [];
  for (const p of g) { overlap(m, ...p, r); const d = quad(m.M, r, r, U); if (!(d > 1e-10)) continue; const f = 1 / Math.sqrt(d); for (let u = 0; u < U; u++) R[k * U + u] = r[u] * f; keep.push(p); k++; }
  return { p: keep, R: R.subarray(0, k * U), n: k };
}

// Y: Float32Array, voxel after voxel, m.T values each (percent signal). Results: x, y, size, amplitude, r2 per voxel.
// Voxels below `floor` keep their grid answer. sink(k, out) is called now and then so that a map can fill in while it runs.
export function fitPrf(m, Y, nv, { floor = 0.06, order = null, sink = null, negative = false } = {}) {
  const { U, T, H, M } = m, G = m.grid || (m.grid = prfGrid(m)), out = { x: new Float32Array(nv), y: new Float32Array(nv), size: new Float32Array(nv), amp: new Float32Array(nv), r2: new Float32Array(nv) }, y = new Float64Array(T), q = new Float64Array(U), Q = new Float32Array(nv * U), YY = new Float64Array(nv);
  for (let v = 0; v < nv; v++) {
    for (let t = 0; t < T; t++) y[t] = Y[v * T + t]; m.clean(y); let yy = 0; q.fill(0); for (let t = 0; t < T; t++) { const a = y[t]; yy += a * a; const o = t * U; for (let u = 0; u < U; u++) q[u] += H[o + u] * a; } YY[v] = yy; for (let u = 0; u < U; u++) Q[v * U + u] = q[u];
    let best = 0, bi = -1; if (yy > 0) for (let g = 0; g < G.n; g++) { let s = 0; const o = g * U; for (let u = 0; u < U; u++) s += G.R[o + u] * q[u]; if (negative ? Math.abs(s) > Math.abs(best) : s > best) { best = s; bi = g; } }
    if (bi >= 0) { out.r2[v] = best * best / yy; [out.x[v], out.y[v], out.size[v]] = G.p[bi]; }
    if (sink && v % 2000 === 1999) sink('grid', v / nv, out);
  }
  if (sink) sink('grid', 1, out);
  const todo = Array.from({ length: nv }, (_, v) => v).filter(v => out.r2[v] > floor); if (order) todo.sort((a, b) => order[a] - order[b]); else todo.sort((a, b) => out.r2[b] - out.r2[a]);
  const r = new Float64Array(U), dr = [0, 1, 2].map(() => new Float64Array(U)), A = new Float64Array(16), g = new Float64Array(4), Mr = new Float64Array(U), far = 1.6 * m.far, smin = 0.012 * m.far, smax = 1.6 * m.far;
  todo.forEach((v, k) => {
    const qv = Q.subarray(v * U, v * U + U); let x = out.x[v], yy0 = out.y[v], s = out.size[v], lam = 0.01, cur = -1;
    const look = (a, b, c, d) => { overlap(m, a, b, c, r, d); let n = 0; for (let i = 0; i < U; i++) { let t = 0; for (let j = 0; j < U; j++) t += M[i * U + j] * r[j]; Mr[i] = t; n += t * r[i]; } let p = 0; for (let u = 0; u < U; u++) p += qv[u] * r[u]; return n > 0 && (negative || p > 0) ? [p * p / n, p / n] : [0, 0]; };
    let [sc, b] = look(x, yy0, s, dr); cur = sc;
    for (let it = 0; it < 14; it++) {
      // normal equations for amplitude, x, y, log size, all through M and q
      const D = [r, dr[0], dr[1], dr[2]], f = [1, b, b, b], MD = D.map(d => { const o = new Float64Array(U); for (let i = 0; i < U; i++) { let t = 0; for (let j = 0; j < U; j++) t += M[i * U + j] * d[j]; o[i] = t; } return o; });
      for (let i = 0; i < 4; i++) { let t = 0; for (let u = 0; u < U; u++) t += D[i][u] * (qv[u] - b * MD[0][u]); g[i] = f[i] * t; for (let j = i; j < 4; j++) { let c = 0; for (let u = 0; u < U; u++) c += D[i][u] * MD[j][u]; A[4 * i + j] = A[4 * j + i] = c * f[i] * f[j]; } }
      let ok = false; const sv = [r.slice(), dr.map(d => d.slice())];
      for (let tries = 0; tries < 5; tries++) {
        const B = Float64Array.from(A); for (let i = 0; i < 4; i++) B[5 * i] += lam * A[5 * i] + 1e-12; const e = cholSolve(B, g, 4), cap = Math.max(1, Math.hypot(e[1], e[2]) / (1.5 * s + 0.3)); const nx = x + e[1] / cap, ny = yy0 + e[2] / cap, ns = Math.min(smax, Math.max(smin, s * Math.exp(Math.max(-0.5, Math.min(0.5, e[3]))))), ec = Math.hypot(nx, ny), k2 = ec > far ? far / ec : 1;
        const [sc2, b2] = look(nx * k2, ny * k2, ns, dr); if (sc2 > cur) { const d = sc2 - cur; x = nx * k2; yy0 = ny * k2; s = ns; b = b2; cur = sc2; lam = Math.max(1e-5, lam / 5); ok = d > 1e-6 * cur; break; } lam *= 6; r.set(sv[0]); dr.forEach((a, i) => a.set(sv[1][i]));
      }
      if (!ok) break;
    }
    out.x[v] = x; out.y[v] = yy0; out.size[v] = s; out.amp[v] = b; out.r2[v] = cur / YY[v]; if (sink && k % 300 === 299) sink('fit', k / todo.length, out);
  });
  if (sink) sink('fit', 1, out); return out;
}
// one voxel's data and fit, drifts removed, for a plot
export function prfCurve(m, y0, p) { const { U, T, H } = m, y = Float64Array.from(y0), r = new Float64Array(U), f = new Float32Array(T); m.clean(y); overlap(m, p.x, p.y, Math.max(p.size, 1e-3), r); let a = 0, b = 0; for (let t = 0; t < T; t++) { let s = 0; for (let u = 0; u < U; u++) s += H[t * U + u] * r[u]; f[t] = s; a += s * y[t]; b += s * s; } const k = b > 0 ? a / b : 0; return { y: Float32Array.from(y), fit: f.map(v => v * k) }; }

// ---------- stimuli built from a recipe ----------
// kind 'wedge' | 'ring' | 'bar'. Gives { stim, order }. deg: radius of the field; steps per cycle, cycles, seconds per step
export function makeStimulus(q) {
  const n = 64, R = q.radius, x = Float64Array.from({ length: n }, (_, i) => (i + 0.5) / n * 2 * R - R), y = x.map(v => -v), pics = [], seq = [], disc = (f) => { const p = new Uint8Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let c = 0; for (let k = 0; k < 9; k++) { const a = x[i] + ((k % 3) - 1) * 2 * R / n / 3, b = y[j] + (((k / 3) | 0) - 1) * 2 * R / n / 3; if ((q.square || Math.hypot(a, b) <= R) && Math.hypot(a, b) >= (q.hole || 0) && f(a, b)) c++; } p[j * n + i] = Math.round(255 * c / 9); } return p; };
  if (q.kind === 'wedge') for (let k = 0; k < q.steps; k++) { const c = (q.start || 0) * Math.PI / 180 + (q.dir || 1) * 2 * Math.PI * k / q.steps, hw = q.width * Math.PI / 360; pics.push(disc((a, b) => Math.abs(Math.atan2(Math.sin(Math.atan2(b, a) - c), Math.cos(Math.atan2(b, a) - c))) <= hw)); seq.push(k); }
  else if (q.kind === 'ring') for (let k = 0; k < q.steps; k++) { const c = (q.dir < 0 ? q.steps - 1 - k : k) + 0.5, hw = q.width / 2, m = c / q.steps * R; pics.push(disc((a, b) => Math.abs(Math.hypot(a, b) - m) <= hw)); seq.push(k); }
  else for (const d of q.directions || [0, 90, 180, 270]) { const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180); for (let k = 0; k < q.steps; k++) { const m = -R + (k + 0.5) / q.steps * 2 * R; seq.push(pics.length); pics.push(disc((a, b) => Math.abs(a * c + b * s - m) <= q.width / 2)); } for (let k = 0; k < (q.gap || 0); k++) seq.push(-1); }
  const order = []; for (let k = 0; k < (q.before || 0); k++) order.push(-1); for (let c = 0; c < (q.cycles || 1); c++) for (const u of seq) for (let k = 0; k < (q.hold || 1); k++) order.push(u); while (order.length < q.volumes) order.push(-1); order.length = q.volumes;
  const f = new Uint8Array(pics.length * n * n); pics.forEach((p, k) => f.set(p, k * n * n)); return { stim: { w: n, h: n, x, y, frames: f }, order };
}
// several stimuli as one list of pictures. They must share a grid
export function joinStimuli(list) { const a = list[0].stim, px = a.w * a.h, f = new Uint8Array(list.reduce((s, l) => s + l.stim.frames.length, 0)); let o = 0; const orders = list.map(l => { const u = o / px; f.set(l.stim.frames, o); o += l.stim.frames.length; return l.order.map(v => (v < 0 ? -1 : v + u)); }); return { stim: { ...a, frames: f }, orders }; }
