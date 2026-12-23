// Two hemispheres out of one brain, for the inflation with no skull. No atlas image and no network:
//   midSurface   the sheet between the hemispheres: the plane the head is most symmetric about, bent to
//                follow the dark of the fissure
//   callosum     the bright arch where that sheet runs through white matter. Its two tips give the brain a
//                coordinate frame (mm, close to the usual y = 0 at the anterior commissure), and everything
//                below is placed in that frame
//   hindbrain    cerebellum and brainstem, parted from the cerebrum by a minimum cut: the cheapest surface
//                between sure cerebellum and sure cerebrum, where cutting fluid is cheap and white matter dear
//   hemispheres  each side grown to a closed surface of its own, solid where the two were joined
//   links        which vertices of the two medial walls the callosum and the commissures tie together
import { edtSq, blur, fillHoles, largestComponent } from './volume.js';
import { meshField, downsample } from './surface.js';

// the middle line of the callosum in the frame (y forward, z up), from splenium to rostrum
const ARCH = [[-38, 7], [-39, 12], [-34, 18], [-25, 22.5], [-13, 25], [0, 25], [11, 22.5], [21, 17], [27, 10], [27.5, 3.5], [22, -0.5], [15, -2]];
// the thalamus, hypothalamus and top of the midbrain, seen from the side: joined across the middle, not cortex
const CORE = [[6, 4], [7, -8], [1, -17], [-8, -16], [-28, -4], [-41, 8]];
const ANTERIOR = [2, -4], POSTERIOR = [-25, -2];              // the two small commissures

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------- between the hemispheres ----------
export function midSurface(seg) {
  const { I, dims, vox, brain, hull, tissue } = seg, [nx, ny, nz] = dims, nxy = nx * ny, n = I.length;
  const lo = tissue.CSF, hi = tissue.WM, v = (i) => clamp((I[i] - lo) / (hi - lo), 0, 1);
  let cx = 0, cy = 0, cz = 0, c = 0; for (let i = 0; i < n; i += 3) if (hull[i]) { cx += i % nx; cy += ((i / nx) | 0) % ny; cz += (i / nxy) | 0; c++; }
  cx /= c; cy /= c; cz /= c;
  // the plane x = a + b (y - cy) + d (z - cz) that the brain is most symmetric about
  const S = blur(I, dims, 2), pts = [], st = Math.max(2, Math.round(3 / vox));
  for (let z = 0; z < nz; z += st) for (let y = 0; y < ny; y += st) for (let x = Math.round(cx); x < nx; x += st) { const i = x + nx * y + nxy * z; if (hull[i]) pts.push(x - cx + 0.5, y - cy, z - cz); }
  const at = (x, y, z) => { const x0 = Math.floor(x), t = x - x0; if (x0 < 0 || x0 >= nx - 1) return 0; const i = x0 + nx * y + nxy * z; return S[i] * (1 - t) + S[i + 1] * t; };
  const cost = (p) => {
    let s = 0;
    for (let k = 0; k < pts.length; k += 3) { const y = Math.round(pts[k + 1] + cy), z = Math.round(pts[k + 2] + cz), m = p[0] + p[1] * pts[k + 1] + p[2] * pts[k + 2]; s += Math.min(60, Math.abs(at(m + pts[k], y, z) - at(m - pts[k], y, z)) / (hi - lo) * 100); }
    return s;
  };
  let p = [cx, 0, 0], best = cost(p);
  for (const step of [[4, 0.06, 0.06], [2, 0.03, 0.03], [1, 0.015, 0.015], [0.5, 0.007, 0.007], [0.25, 0.0035, 0.0035]])
    for (let go = true, g = 0; go && g < 12; g++) { go = false; for (let k = 0; k < 3; k++) for (const s of [-1, 1]) { const q = p.slice(); q[k] += s * step[k]; const e = cost(q); if (e < best) { best = e; p = q; go = true; } } }
  // then let it bend: pulled to the darkest voxels nearby, held smooth
  const U = Math.round(9 / vox), W = 2 * U + 1, m = ny * nz, D = new Float32Array(m * W), F = blur(I, dims, 1), base = new Float32Array(m), off = new Float32Array(m), on = new Uint8Array(m);
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) {
    const k = y + ny * z; base[k] = p[0] + p[1] * (y - cy) + p[2] * (z - cz);
    for (let u = -U; u <= U; u++) {
      const x = base[k] + u, x0 = Math.floor(x), t = x - x0; let g = 0.45;
      if (x0 >= 0 && x0 < nx - 1) { const i = x0 + nx * y + nxy * z; if (hull[i]) { on[k] = 1; g = clamp(((F[i] * (1 - t) + F[i + 1] * t) - lo) / (hi - lo), 0, 1); } }
      D[k * W + u + U] = g;
    }
  }
  for (let it = 0; it < 140; it++) {
    const lam = it < 40 ? 0.12 : it < 90 ? 0.05 : 0.03;
    for (let par = 0; par < 2; par++) for (let z = 1; z < nz - 1; z++) for (let y = 1 + ((z + par) & 1); y < ny - 1; y += 2) {
      const k = y + ny * z, a = (off[k - 1] + off[k + 1] + off[k - ny] + off[k + ny]) / 4;
      if (!on[k]) { off[k] = a; continue; }
      let b = 1e9, bu = 0; const r = Math.round(a), o = k * W + U;
      for (let u = Math.max(-U, r - 4); u <= Math.min(U, r + 4); u++) { const e = D[o + u] + lam * (u - a) * (u - a); if (e < b) { b = e; bu = u; } }
      off[k] = 0.35 * bu + 0.65 * a;
    }
  }
  const mid = new Float32Array(m); for (let k = 0; k < m; k++) mid[k] = base[k] + off[k];
  return { mid, plane: p };
}

// ---------- the callosum, and the frame it gives ----------
export function findCallosum(seg, mid) {
  const { dims, vox, brain, tissue, fm, stats } = seg, [nx, ny, nz] = dims, nxy = nx * ny, m = ny * nz, F = blur(seg.I, dims, 1);
  // white through and through: the darkest of the few voxels either side of the sheet
  const M = new Float32Array(m), r = Math.max(1, Math.round(1.6 / vox)), white = tissue.WM - tissue.GM;
  for (let k = 0; k < m; k++) { const x = Math.round(mid[k]), y = k % ny, z = (k / ny) | 0; let v = 1e9; for (let u = -r; u <= r; u++) { const X = x + u, i = X + nx * y + nxy * z; v = Math.min(v, X > 0 && X < nx && brain[i] ? F[i] : 0); } M[k] = v; }
  // An arch is laid over the sheet and moved, tilted and scaled until its line runs along something bright
  // with something darker close by on both sides.
  const L = Math.cbrt(stats.cavityMl / 1500), arc = [];
  for (let i = 0; i + 1 < ARCH.length; i++) for (let j = 0; j < 4; j++) { const t = j / 4, [a, b] = [ARCH[i], ARCH[i + 1]], dy = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dy, dz); arc.push([a[0] + dy * t, a[1] + dz * t, dz / l, -dy / l]); }
  const at = (y, z) => { const a = Math.round(y), b = Math.round(z); return a < 0 || b < 0 || a >= ny || b >= nz ? 0 : Math.min(M[a + ny * b], tissue.WM * 1.1); };
  const place = ([oy, oz, th, s]) => { const c = Math.cos(th) * s, q = Math.sin(th) * s; return (y, z) => [oy + y * c - z * q, oz + y * q + z * c]; };
  const score = (p) => { const g = place(p); let v = 0; for (const [y, z, ny1, nz1] of arc) v += at(...g(y, z)) - 0.5 * at(...g(y + 7 * ny1, z + 7 * nz1)) - 0.5 * at(...g(y - 7 * ny1, z - 7 * nz1)); return v / arc.length / white - 1.2 * Math.abs(p[3] * vox / L - 1) - 0.4 * Math.abs(p[2]); };
  const c0 = fm ? [fm[1] + 38 * L / vox, fm[2] + 58 * L / vox] : [ny / 2, nz / 2]; let best = -1e9, fit = null;
  for (let a = -30; a <= 30; a += 3) for (let b = -30; b <= 30; b += 3) for (let th = -0.5; th <= 0.51; th += 0.1) for (const s of [0.88, 1, 1.12]) { const p = [c0[0] + a / vox, c0[1] + b / vox, th, s * L / vox], v = score(p); if (v > best) { best = v; fit = p; } }
  for (const st of [[2, 2, 0.05, 0.05], [1, 1, 0.025, 0.025], [0.5, 0.5, 0.012, 0.012]]) for (let go = true, g = 0; go && g < 20; g++) { go = false; for (let k = 0; k < 4; k++) for (const sg of [-1, 1]) { const p = fit.slice(); p[k] += sg * st[k] * (k === 3 ? L : 1) / (k === 2 ? 1 : vox); const v = score(p); if (v > best) { best = v; fit = p; go = true; } } }
  const [oy, oz, th, s] = fit, toGrid = place(fit), c = Math.cos(th) / s, q = Math.sin(th) / s, toFrame = (y, z) => [(y - oy) * c + (z - oz) * q, (z - oz) * c - (y - oy) * q];
  // then what is bright along that line. On a scan with no such thing to be seen, the arch itself will do
  const lab = new Uint8Array(m), near = new Float32Array(m).fill(1e9);
  for (let k = 0; k < m; k++) {
    const [y, z] = toFrame(k % ny, (k / ny) | 0); if (y < -55 || y > 45 || z < -12 || z > 42) continue;
    for (const p of arc) { const d = Math.hypot(y - p[0], z - p[1]); if (d < near[k]) { near[k] = d; } }
    if (near[k] < 6.5 && M[k] > tissue.GM + 0.12 * white) lab[k] = 1;
  }
  const mask = new Uint8Array(m), st = new Int32Array(m); let lo = 1e9, hi = -1e9;
  for (let k = 0; k < m; k++) {
    if (lab[k] !== 1) continue; let h = 0, t = 0; st[t++] = k; lab[k] = 2;
    while (h < t) { const i = st[h++]; for (const d of [1, -1, ny, -ny, ny + 1, ny - 1, -ny + 1, -ny - 1]) if (lab[i + d] === 1) { lab[i + d] = 2; st[t++] = i + d; } }
    let close = 0; for (let i = 0; i < t; i++) if (near[st[i]] < 3) close++; if (close < 0.4 * t || t * vox * vox < 12) continue;       // the fornix, a gyrus that strays over
    for (let i = 0; i < t; i++) { mask[st[i]] = 1; const y = toFrame(st[i] % ny, (st[i] / ny) | 0)[0]; if (y < lo) lo = y; if (y > hi) hi = y; }
  }
  const found = best > 0.5 && hi - lo > 50;
  // a body too thin to show in places still runs through
  for (let k = 0; k < m; k++) if (near[k] < (found ? 1.3 : 3)) mask[k] = 1;
  return { mask, M, s, tilt: th, toGrid, toFrame, found, score: best };
}

// ---------- minimum cut on a voxel grid (Dinic) ----------
// lab: 0 not in the graph, 1 undecided, 2 source, 3 sink. cap: Float32Array(6 n), capacity toward +x -x +y -y +z -z.
// On return lab holds 2 (source side) or 3 (sink side) for everything in the graph.
function gridCut(lab, dims, cap) {
  const [nx, ny, nz] = dims, n = lab.length, off = [1, -1, nx, -nx, nx * ny, -nx * ny], lev = new Int32Array(n), it = new Uint8Array(n), q = new Int32Array(n), pn = new Int32Array(n), pd = new Uint8Array(n);
  const src = []; for (let i = 0; i < n; i++) if (lab[i] === 2) { for (let d = 0; d < 6; d++) if (cap[6 * i + d] > 0 && lab[i + off[d]] !== 2) { src.push(i); break; } }
  let flow = 0;
  for (let round = 0; round < 600; round++) {
    lev.fill(-1); let h = 0, t = 0, hit = -1; for (const i of src) { lev[i] = 0; q[t++] = i; }
    while (h < t) { const u = q[h++]; if (hit >= 0 && lev[u] >= hit) break; for (let d = 0; d < 6; d++) if (cap[6 * u + d] > 1e-5) { const w = u + off[d]; if (lev[w] < 0 && lab[w] !== 2) { lev[w] = lev[u] + 1; if (lab[w] === 3) hit = lev[w]; else q[t++] = w; } } }
    if (hit < 0) break; it.fill(0);
    for (const s of src) {
      let u = s, dep = 0;
      for (;;) {
        if (lab[u] === 3) {
          let f = 1e9, back = 0; for (let k = 0; k < dep; k++) { const c = cap[6 * pn[k] + pd[k]]; if (c < f) { f = c; back = k; } }
          for (let k = 0; k < dep; k++) { const e = 6 * pn[k] + pd[k]; cap[e] -= f; cap[6 * (pn[k] + off[pd[k]]) + (pd[k] ^ 1)] += f; }
          flow += f; dep = back; u = pn[back]; continue;
        }
        let d = it[u]; for (; d < 6; d++) { if (cap[6 * u + d] > 1e-5 && lev[u + off[d]] === lev[u] + 1) break; } it[u] = d;
        if (d < 6) { pn[dep] = u; pd[dep++] = d; u += off[d]; } else { lev[u] = -2; if (!dep) break; u = pn[--dep]; it[u]++; }
      }
    }
  }
  let h = 0, t = 0; const seen = new Uint8Array(n); for (let i = 0; i < n; i++) if (lab[i] === 2) { seen[i] = 1; q[t++] = i; }
  while (h < t) { const u = q[h++]; for (let d = 0; d < 6; d++) if (cap[6 * u + d] > 1e-5) { const w = u + off[d]; if (!seen[w] && lab[w]) { seen[w] = 1; q[t++] = w; } } }
  for (let i = 0; i < n; i++) if (lab[i]) lab[i] = seen[i] ? 2 : 3;
  return flow;
}

// ---------- cerebellum and brainstem ----------
export function findHindbrain(seg, mid, cc) {
  const { I, dims, vox, brain, tissue } = seg, [nx, ny, nz] = dims, nxy = nx * ny, n = I.length;
  // how dear it is to cut here: next to nothing in fluid, a little in grey, a lot in white
  const g = new Float32Array(n); for (let i = 0; i < n; i++) { const t = clamp((I[i] - tissue.CSF) / (tissue.WM - tissue.CSF), 0, 1); g[i] = 0.02 + t * t; }
  const sure = (x, y, z) => {                                  // frame mm -> 2 cerebrum, 3 hindbrain, 1 don't know
    const X = Math.abs(x);
    if (z < -46 && y < 2 && X < 24) return 3;
    if (z < -38 && y < -38 && X < 46) return 3;
    if ((X / 9) ** 2 + ((y + 27) / 7) ** 2 + ((z + 33) / 9) ** 2 < 1) return 3;                       // pons
    if (((X - 20) / 14) ** 2 + ((y + 62) / 13) ** 2 + ((z + 36) / 9) ** 2 < 1) return 3;              // cerebellar hemispheres
    if ((X / 6) ** 2 + ((y + 64) / 9) ** 2 + ((z + 26) / 8) ** 2 < 1) return 3;                       // vermis
    const neck = -13 - 0.6 * (y + 8);                                                                  // where midbrain meets thalamus
    if ((X / 15) ** 2 + ((y + 25) / 12) ** 2 < 1 && z < Math.min(-2, neck - 1.5) && z > -30) return 3;
    if (X < 16 && y > -30 && y < -4 && z > neck + 3) return 2;
    if (z > 12 || y > 6 || (X > 26 && y > -18) || (X > 57 && z > -24) || (y < -90 && z > -10) || (X > 30 && z > -2)) return 2;
    if (((X - 11) / 6) ** 2 + ((y + 16) / 9) ** 2 + ((z - 7) / 6) ** 2 < 1) return 2;                 // thalamus
    return 1;
  };
  const F = new Float32Array(2 * ny * nz); for (let k = 0; k < ny * nz; k++) { const f = cc.toFrame(k % ny, (k / ny) | 0); F[2 * k] = f[0]; F[2 * k + 1] = f[1]; }
  // first on blocks of 2 x 2 x 2: a link costs the four fine paths between the blocks, each as cheap as its darkest voxel
  const m = [nx >> 1, ny >> 1, nz >> 1], mn = m[0] * m[1] * m[2], lab = new Uint8Array(mn), cap = new Float32Array(6 * mn), O = [1, nx, nxy], P = [1, m[0], m[0] * m[1]];
  for (let z = 1; z < m[2] - 1; z++) for (let y = 1; y < m[1] - 1; y++) for (let x = 1; x < m[0] - 1; x++) {
    const a = 2 * x + nx * 2 * y + nxy * 2 * z; let c = 0; for (let k = 0; k < 8; k++) c += brain[a + (k & 1) + nx * ((k >> 1) & 1) + nxy * (k >> 2)];
    if (c < 3) continue; const k = 2 * y + ny * 2 * z; lab[x + m[0] * y + P[2] * z] = sure((2 * x + 0.5 - mid[k]) / cc.s, F[2 * k], F[2 * k + 1]);
  }
  for (let z = 1; z < m[2] - 1; z++) for (let y = 1; y < m[1] - 1; y++) for (let x = 1; x < m[0] - 1; x++) {
    const i = x + m[0] * y + P[2] * z; if (!lab[i]) continue; const a = 2 * x + nx * 2 * y + nxy * 2 * z;
    for (let d = 0; d < 3; d++) {
      const j = i + P[d]; if (!lab[j]) continue; const u = O[(d + 1) % 3], v = O[(d + 2) % 3], w = O[d]; let s = 0;
      for (const o of [0, u, v, u + v]) s += Math.min(g[a + o], g[a + o + w], g[a + o + 2 * w], g[a + o + 3 * w]);
      cap[6 * i + 2 * d] = cap[6 * j + 2 * d + 1] = s;
    }
  }
  gridCut(lab, m, cap);
  // then again at full detail, in a band around that cut
  const fine = new Uint8Array(n), band = new Uint8Array(mn);
  for (let i = 0; i < mn; i++) if (lab[i]) for (const d of [1, -1, P[1], -P[1], P[2], -P[2]]) if (lab[i + d] && lab[i + d] !== lab[i]) band[i] = 1;
  for (let i = 0; i < mn; i++) if (band[i] === 1) for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const j = i + a + P[1] * b + P[2] * c; if (!band[j]) band[j] = 2; }
  for (let i = 0; i < n; i++) { if (!brain[i]) continue; const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / nxy) | 0, j = Math.min(m[0] - 1, x >> 1) + P[1] * Math.min(m[1] - 1, y >> 1) + P[2] * Math.min(m[2] - 1, z >> 1); fine[i] = band[j] ? 1 : lab[j]; if (!fine[i]) fine[i] = 1; }
  const cf = new Float32Array(6 * n);
  for (let i = 0; i < n; i++) if (fine[i]) for (let d = 0; d < 3; d++) { const j = i + O[d]; if (j < n && fine[j] && (fine[i] === 1 || fine[j] === 1 || fine[i] !== fine[j])) cf[6 * i + 2 * d] = cf[6 * j + 2 * d + 1] = Math.min(g[i], g[j]); }
  gridCut(fine, dims, cf);
  const hind = new Uint8Array(n); for (let i = 0; i < n; i++) hind[i] = fine[i] === 3 ? 1 : 0;
  return hind;
}

// Veins, above all the one along the top of the fissure, are as grey as cortex on some scans. But cortex is never
// more than a few millimetres from white matter, and they are.
function notCortex(seg, mid, hind) {
  const { I, dims, vox, brain, hull, tissue } = seg, nx = dims[0], n = I.length, W = new Uint8Array(n), out = new Uint8Array(n), T = tissue.GM + 0.4 * (tissue.WM - tissue.GM), F = blur(I, dims, 1);
  for (let i = 0; i < n; i++) W[i] = brain[i] && !hind[i] && F[i] > T ? 1 : 0;
  const d2 = edtSq(largestComponent(W, dims).mask, dims, false), a2 = (5 / vox) ** 2, b2 = (7.5 / vox) ** 2, dep = edtSq(hull, dims, true), c2 = (12 / vox) ** 2;
  for (let i = 0; i < n; i++) if (brain[i] && !hind[i] && dep[i] < c2 && d2[i] > (Math.abs(i % nx - mid[(i / nx) | 0]) * vox < 12 ? a2 : b2)) out[i] = 1;
  return out;
}

// ---------- the two surfaces ----------
const inPoly = (P, y, z) => { let r = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > z) !== (P[j][1] > z) && y < (P[j][0] - P[i][0]) * (z - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) r = !r; return r; };
function convexHull(p) {
  p = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const X = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), h = [];
  for (const dir of [p, p.slice().reverse()]) { const s = h.length; for (const q of dir) { while (h.length >= s + 2 && X(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop(); h.push(q); } h.pop(); }
  return h;
}

export function hemispheres(seg, o, progress = () => {}) {
  const { I, dims, vox, brain, hull, tissue } = seg, [nx, ny, nz] = dims, nxy = nx * ny, n = I.length;
  progress('Finding the fissure', 0.925);
  const { mid } = midSurface(seg), cc = findCallosum(seg, mid);
  progress('Taking off the cerebellum', 0.93);
  const hind = findHindbrain(seg, mid, cc);
  // where the two sides are joined, seen from the side: under the arch of the callosum, and the core below it
  const cells = []; for (let k = 0; k < cc.mask.length; k++) if (cc.mask[k]) cells.push([k % ny, (k / ny) | 0]);
  const arch = convexHull(cells), core = CORE.map(([y, z]) => cc.toGrid(y, z)), join = new Uint8Array(ny * nz);
  for (let k = 0; k < join.length; k++) { const y = k % ny, z = (k / ny) | 0; join[k] = cc.mask[k] || inPoly(arch, y, z) ? 1 : inPoly(core, y, z) ? 2 : 0; }
  const iso = tissue.CSF + o.sulcus * (tissue.GM - tissue.CSF), top = tissue.WM, low = Math.min(tissue.CSF, iso - 20), B = blur(I, dims, 1);
  const sinus = notCortex(seg, mid, hind);
  const sides = [];
  for (const sg of [-1, 1]) {
    progress(sg < 0 ? 'Tracing the left hemisphere' : 'Tracing the right hemisphere', sg < 0 ? 0.94 : 0.95);
    // this side, and what it can be deep inside of: the sheet counts as outside except where the halves are joined
    const own = new Uint8Array(n), body = new Uint8Array(n), F = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!hull[i]) continue; const k = (i / nx) | 0, d = sg * (i % nx - mid[k]);
      if (hind[i] || sinus[i]) continue; if (d > 0) { body[i] = 1; if (brain[i]) own[i] = 1; } else if (join[k] && d > -30 / vox) body[i] = 1;
    }
    const dep = edtSq(body, dims, true), deep2 = (o.deepHemiMm / vox) ** 2, w1 = 21 * cc.s, w2 = 13 * cc.s;
    for (let i = 0; i < n; i++) {
      const k = (i / nx) | 0, d = sg * (i % nx - mid[k]);
      if (!own[i] && !(d > 0 && join[k] && body[i])) { F[i] = Math.min(B[i], low); continue; }
      const j = join[k];
      F[i] = dep[i] > deep2 || (j === 1 && d < w1) || (j === 2 && d < w2) ? top : Math.min(B[i], top);
    }
    const s = o.surfMm / vox, ds = downsample(F, dims, s), mesh = meshField(ds.data, ds.dims, iso, top, o);
    mesh.side = sg; sides.push(mesh);
  }
  // which vertices lie on the cut: 2 where the callosum went through, 1 on the rest of the joined part
  for (const m of sides) {
    const nV = m.pos.length / 3; m.wall = new Uint8Array(nV);
    for (let i = 0; i < nV; i++) { const y = Math.round(m.pos[3 * i + 1] / vox), z = Math.round(m.pos[3 * i + 2] / vox); if (y < 0 || z < 0 || y >= ny || z >= nz) continue; const k = y + ny * z; if (join[k] && m.side * (m.pos[3 * i] / vox - mid[k]) * vox < 2.4) m.wall[i] = cc.mask[k] ? 2 : 1; }
  }
  return { sides, mid, cc, hind, sinus, join, links: tie(seg, sides, mid, cc) };
}

// Does it look like two halves of one cerebrum? If not, the brain is better left in one piece.
export function plausible(h, seg) {
  const [a, b] = h.sides, r = a.volume / b.volume; let hv = 0; for (let i = 0; i < h.hind.length; i++) hv += h.hind[i]; hv *= seg.vox ** 3 / 1000;
  return a.euler === 2 && b.euler === 2 && r > 0.75 && r < 1.33 && (a.volume + b.volume) / 1000 > 0.55 * (seg.stats.brainMl - hv) && hv < 0.3 * seg.stats.brainMl && h.links.length > 40;
}

// ---------- what still holds them together ----------
// Fibres are laid out as a hexagonal packing of the callosum's own outline on the fissure, and as a few
// strands for each small commissure. Each is a pair of vertices, one on either medial wall.
function tie(seg, sides, mid, cc) {
  const { dims, vox } = seg, [nx, ny, nz] = dims, out = [], step = 1.9 / vox;
  const add = (kind, y, z, r) => out.push({ kind, y, z, r });
  for (let a = 0, z = 0; z < nz; z += step * 0.866, a++) for (let y = (a & 1) * step / 2; y < ny; y += step) { const k = Math.round(y) + ny * Math.round(z); if (cc.mask[k]) add(0, y, z, 1.08); }
  // the brightest spot close to where each small commissure should be
  const spot = (f, reach) => { const c = cc.toGrid(...f), R = Math.round(reach / vox); let b = -1e9, at = c; for (let z = -R; z <= R; z++) for (let y = -R; y <= R; y++) { const Y = Math.round(c[0]) + y, Z = Math.round(c[1]) + z; if (y * y + z * z > R * R || Y < 1 || Z < 1 || Y >= ny - 1 || Z >= nz - 1) continue; const v = cc.M[Y + ny * Z] - (seg.tissue.WM - seg.tissue.GM) * 0.10 * (y * y + z * z) * vox * vox / 4; if (v > b) { b = v; at = [Y, Z]; } } return at; };
  const bundle = (kind, c, rings, gap, r) => { add(kind, c[0], c[1], r); for (let g = 1; g <= rings; g++) for (let q = 0; q < 6 * g; q++) { const t = q / (6 * g) * 2 * Math.PI + g; add(kind, c[0] + Math.cos(t) * g * gap / vox, c[1] + Math.sin(t) * g * gap / vox, r); } };
  bundle(1, spot(ANTERIOR, 5), 1, 1.25, 0.8);
  bundle(2, spot(POSTERIOR, 5), 1, 0.85, 0.55);
  // the hippocampal commissure: a thin sheet just under the back third of the callosum
  for (let q = 0; q < 8; q++) { const f = -36 + 1.9 * q, g = cc.toGrid(f, 0), Y = Math.round(g[0]); let z = -1; for (let k = 0; k < nz; k++) if (Y >= 0 && Y < ny && cc.mask[Y + ny * k]) { z = k; break; } if (z > 0) add(3, g[0], z - 1.6 / vox, 0.5); }
  const near = (mesh, y, z) => {
    const p = mesh.pos, x = mid[clamp(Math.round(y), 0, ny - 1) + ny * clamp(Math.round(z), 0, nz - 1)] * vox; let b = -1, bd = 1e9;
    for (let i = 0; i < p.length; i += 3) { const dy = p[i + 1] - y * vox, dz = p[i + 2] - z * vox; if (dy > 5 || dy < -5 || dz > 5 || dz < -5) continue; const dx = p[i] - x, d = 0.35 * dx * dx + dy * dy + dz * dz; if (d < bd) { bd = d; b = i / 3; } }
    return bd < 30 ? b : -1;
  };
  for (const l of out) { l.a = near(sides[0], l.y, l.z); l.b = near(sides[1], l.y, l.z); }
  return out.filter(l => l.a >= 0 && l.b >= 0);
}
