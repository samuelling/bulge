// Pial vessels: trees of shortest paths over the folded cortex, arteries climbing from the base and veins
// draining to the top midline and the back. Thickness follows how many twigs a branch feeds. Each point on
// a vessel is a blend of nearby mesh vertices, so the trees ride along, and stretch, as the cortex inflates.
import { adjacency } from './core/mesh.js';

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function dijkstra(n, start, nbr, cost, roots) {
  const dist = new Float32Array(n).fill(Infinity), parent = new Int32Array(n).fill(-1);
  let heap = new Int32Array(n * 4), key = new Float32Array(n * 4), size = 0;
  const push = (v, k) => { let i = size++; while (i > 0) { const p = (i - 1) >> 1; if (key[p] <= k) break; heap[i] = heap[p]; key[i] = key[p]; i = p; } heap[i] = v; key[i] = k; };
  const pop = () => { const v = heap[0]; const lv = heap[--size], lk = key[size]; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= size) break; if (c + 1 < size && key[c + 1] < key[c]) c++; if (key[c] >= lk) break; heap[i] = heap[c]; key[i] = key[c]; i = c; } heap[i] = lv; key[i] = lk; return v; };
  const done = new Uint8Array(n);
  for (const r of roots) { dist[r] = 0; push(r, 0); }
  while (size) {
    const v = pop(); if (done[v]) continue; done[v] = 1;
    for (let k = start[v]; k < start[v + 1]; k++) { const w = nbr[k]; if (done[w]) continue; const d = dist[v] + cost(v, w); if (d < dist[w]) { dist[w] = d; parent[w] = v; if (size < heap.length - 1) push(w, d); } }
  }
  return { dist, parent };
}

// pos0: folded positions centred on the head (mm, right/front/up); stretch: per-vertex 0..1, how far the
// sheet ends up stretched, so the parts that will be on show get their share of twigs.
// eyes: for each eyeball { at: where it ends up, neck: where its socket opens }, and posEnd: the inflated shape.
export function growVessels(pos0, tri, curv, stretch, posEnd, eyes = []) {
  const n = curv.length, { start, nbr } = adjacency(tri, n), rand = rng(7);
  const jitter = new Float32Array(n); for (let i = 0; i < n; i++) jitter[i] = rand();
  for (let p = 0; p < 6; p++) { const t = jitter.slice(); for (let i = 0; i < n; i++) { let s = t[i], c = 1; for (let k = start[i]; k < start[i + 1]; k++) { s += t[nbr[k]]; c++; } jitter[i] = s / c; } }
  let lo = 1, hi = 0; for (let i = 0; i < n; i++) { if (jitter[i] < lo) lo = jitter[i]; if (jitter[i] > hi) hi = jitter[i]; }
  for (let i = 0; i < n; i++) jitter[i] = (jitter[i] - lo) / (hi - lo);
  const nearest = (x, y, z) => { let b = 0, bd = 1e12; for (let i = 0; i < n; i++) { const d = (pos0[3 * i] - x) ** 2 + (pos0[3 * i + 1] - y) ** 2 + (pos0[3 * i + 2] - z) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
  const shown = [], any = []; for (let i = 0; i < n; i++) { any.push(i); if (stretch[i] > 0.12) shown.push(i); }
  const pick = (count, share) => { const s = new Set(); let g = 0; while (s.size < count && g++ < count * 20) { const src = shown.length > 200 && rand() < share ? shown : any; s.add(src[(rand() * src.length) | 0]); } return [...s]; };
  const grow = (roots, targets, prefersSulci, rScale, rMax, kind) => {
    const { parent } = dijkstra(n, start, nbr, (a, b) => {
      const l = Math.hypot(pos0[3 * a] - pos0[3 * b], pos0[3 * a + 1] - pos0[3 * b + 1], pos0[3 * a + 2] - pos0[3 * b + 2]);
      return l * (0.45 + 3.2 * jitter[b] * jitter[b]) * (curv[b] < 0 ? prefersSulci : 1);
    }, roots);
    const load = new Float32Array(n);
    for (const t of targets) for (let v = t, g = 0; v >= 0 && g < 4000; v = parent[v], g++) load[v]++;
    const used = new Uint8Array(n), lines = [];
    for (const t of targets.slice().sort((a, b) => load[b] - load[a])) {
      const path = []; let v = t;
      while (v >= 0) { path.push(v); if (used[v]) break; used[v] = 1; v = parent[v]; }
      if (path.length >= 6) lines.push({ path, r: path.map((u, i) => Math.min(rMax, rScale * Math.pow(load[u], 0.43)) * Math.min(1, 0.35 + i / 10)), kind });
    }
    return lines;
  };
  const arteries = grow([nearest(-38, 14, -22), nearest(38, 14, -22), nearest(-5, 48, -18), nearest(5, 48, -18), nearest(-14, -22, -30), nearest(14, -22, -30), nearest(0, -18, -55)], pick(900, 0.6), 0.75, 0.15, 1.0, 0);
  const vr = []; for (let y = 55; y >= -75; y -= 13) { vr.push(nearest(-6, y, 78 - 0.007 * (y + 10) ** 2), nearest(6, y, 78 - 0.007 * (y + 10) ** 2)); } vr.push(nearest(-48, -52, -28), nearest(48, -52, -28));
  const veins = grow(vr, pick(560, 0.6), 0.9, 0.20, 1.3, 1);
  // What still ties each eyeball to its socket: the optic nerve and two straps of muscle, laid over the bulge.
  // The far end is led to the back of the ball when the tubes are placed.
  const cords = [];
  eyes.forEach((e, ei) => {
    const nearEnd = (p, ok) => { let b = -1, bd = 1e12; for (let i = 0; i < n; i++) { if (ok && !ok(i)) continue; const d = (posEnd[3 * i] - p[0]) ** 2 + (posEnd[3 * i + 1] - p[1]) ** 2 + (posEnd[3 * i + 2] - p[2]) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
    const root = nearEnd(e.at); if (root < 0) return;
    const { dist, parent } = dijkstra(n, start, nbr, (a, b) => Math.hypot(posEnd[3 * a] - posEnd[3 * b], posEnd[3 * a + 1] - posEnd[3 * b + 1], posEnd[3 * a + 2] - posEnd[3 * b + 2]) * (0.8 + 0.8 * jitter[b]), [root]);
    [[0, 0, 0, 2.1, 2], [0, 9, 9, 2.3, 3], [0, -9, -7, 2.0, 3]].forEach(([x, y, z, r, kind]) => {
      let v = nearEnd([e.neck[0] + x, e.neck[1] + y, e.neck[2] + z], i => dist[i] < 1e6); if (v < 0) return;
      const path = []; for (let g = 0; v >= 0 && g < 4000; v = parent[v], g++) path.push(v);
      if (path.length >= 10) cords.push({ path, r: path.map((_, i) => r * (kind === 3 ? 0.75 + 0.35 * Math.sin(i / path.length * Math.PI) : 1)), kind, eye: ei });
    });
  });
  return pack([...arteries, ...veins, ...cords]);
}

// Each point blends six path vertices: a smooth curve (binomial smoothing followed by a cubic B-spline),
// sampled SUB times per mesh step. Four points across a half-tube.
const SUB = 3, W6 = Array.from({ length: SUB }, (_, s) => {
  const f = s / SUB, B = [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6], w = new Float64Array(6);
  B.forEach((b, i) => [0.25, 0.5, 0.25].forEach((t, j) => { w[i + j] += b * t; })); return w;
}), ANG = [-1.35, -0.5, 0.5, 1.35];
function pack(lines) {
  const len = (l) => (l.path.length - 1) * SUB + 1;
  let m = 0, seg = 0; for (const l of lines) { m += len(l); seg += len(l) - 1; }
  const src = new Int32Array(m * 6), ph = new Uint8Array(m), rad = new Float32Array(m), line = new Int32Array(lines.length * 2), kind = new Float32Array(m * 4), idx = new Uint32Array(seg * 18), ca = new Float32Array(m * 4);
  let k = 0, q = 0, own = 0;                                 // own: how much of the index is vessels; the cords come after
  lines.forEach((l, li) => {
    const P = l.path.length, L = len(l); line[2 * li] = k; line[2 * li + 1] = L;
    for (let i = 0; i < L; i++, k++) {
      const c = Math.floor(i / SUB), f = i / SUB - c; ph[k] = i % SUB;
      for (let j = 0; j < 6; j++) src[k * 6 + j] = l.path[Math.max(0, Math.min(P - 1, c + j - 2))];
      rad[k] = l.r[c] + ((l.r[c + 1] ?? l.r[c]) - l.r[c]) * f;
      for (let j = 0; j < 4; j++) { kind[k * 4 + j] = l.kind; ca[k * 4 + j] = ANG[j] / 1.35; }
      if (i) for (let j = 0; j < 3; j++) { const a = (k - 1) * 4 + j, b = k * 4 + j; idx[q++] = a; idx[q++] = a + 1; idx[q++] = b; idx[q++] = a + 1; idx[q++] = b + 1; idx[q++] = b; }
    }
    if (l.kind < 2) own = q;
  });
  return { own, m, src, ph, rad, line, kind, ca, idx, eye: lines.map(l => l.eye ?? -1), pos: new Float32Array(m * 12), nrm: new Float32Array(m * 12), thin: new Float32Array(m * 4), c: new Float32Array(m * 3), n: new Float32Array(m * 3) };
}

// place the trees on the current shape of the cortex
export function layVessels(v, pos, nrm, thin, eyes = []) {
  const { m, src, ph, rad, line, c, n } = v, cs = ANG.map(Math.cos), sn = ANG.map(Math.sin);
  for (let i = 0; i < m; i++) {
    let x = 0, y = 0, z = 0, a = 0, b = 0, d = 0, t = 0;
    const W = W6[ph[i]], fr = ph[i] / SUB;
    for (let j = 0; j < 6; j++) { const w = W[j], u = src[i * 6 + j], o = u * 3; x += w * pos[o]; y += w * pos[o + 1]; z += w * pos[o + 2]; a += w * nrm[o]; b += w * nrm[o + 1]; d += w * nrm[o + 2]; t += w * thin[u]; }
    const l = Math.sqrt(a * a + b * b + d * d) || 1;
    // the blend cuts corners: lift it back to the surface it was taken from
    const o = src[i * 6 + 2] * 3, p = src[i * 6 + 3] * 3; a /= l; b /= l; d /= l;
    const lift = (pos[o] + (pos[p] - pos[o]) * fr - x) * a + (pos[o + 1] + (pos[p + 1] - pos[o + 1]) * fr - y) * b + (pos[o + 2] + (pos[p + 2] - pos[o + 2]) * fr - z) * d;
    x += a * lift; y += b * lift; z += d * lift;
    c[3 * i] = x; c[3 * i + 1] = y; c[3 * i + 2] = z; n[3 * i] = a; n[3 * i + 1] = b; n[3 * i + 2] = d;
    v.thin[4 * i] = v.thin[4 * i + 1] = v.thin[4 * i + 2] = v.thin[4 * i + 3] = t;
  }
  for (let li = 0; li < line.length; li += 2) {
    const s = line[li], L = line[li + 1], E = eyes[v.eye[li / 2]];
    if (E) {
      // lead the end of the cord onto the back of the eyeball
      const e3 = 3 * (s + L - 1), M = Math.min(L - 1, 14 * SUB), fan = v.kind[(s) * 4] > 2.5 ? (li / 2 % 2 ? 0.5 : -0.5) : 0;
      const bx = E.p[0] - E.g[0] * E.r * 0.86 , by = E.p[1] - E.g[1] * E.r * 0.86, bz = E.p[2] - E.g[2] * E.r * 0.86 + fan * E.r;
      const ox = bx - c[e3], oy = by - c[e3 + 1], oz = bz - c[e3 + 2];
      for (let i = L - 1 - M; i < L; i++) { let w = (i - (L - 1 - M)) / M; w = w * w * (3 - 2 * w); const o = 3 * (s + i); c[o] += ox * w; c[o + 1] += oy * w; c[o + 2] += oz * w; }
    }
    for (let i = 0; i < L; i++) {
      const k = s + i, p = 3 * (s + Math.max(0, i - 1)), q = 3 * (s + Math.min(L - 1, i + 1)), o = 3 * k;
      const tx = c[q] - c[p], ty = c[q + 1] - c[p + 1], tz = c[q + 2] - c[p + 2];
      const nx = n[o], ny = n[o + 1], nz = n[o + 2];
      let sx = ty * nz - tz * ny, sy = tz * nx - tx * nz, sz = tx * ny - ty * nx; const sl = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1; sx /= sl; sy /= sl; sz /= sl;
      const r = rad[k] * (1 + 0.7 * v.thin[4 * k]);
      for (let j = 0; j < 4; j++) {
        const e = (k * 4 + j) * 3, cc = cs[j], ss = sn[j];
        v.nrm[e] = nx * cc + sx * ss; v.nrm[e + 1] = ny * cc + sy * ss; v.nrm[e + 2] = nz * cc + sz * ss;
        v.pos[e] = c[o] + r * (sx * ss + nx * (0.62 * cc - 0.16)); v.pos[e + 1] = c[o + 1] + r * (sy * ss + ny * (0.62 * cc - 0.16)); v.pos[e + 2] = c[o + 2] + r * (sz * ss + nz * (0.62 * cc - 0.16));
      }
    }
  }
}
