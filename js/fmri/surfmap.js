// Between functional voxels and the cortical surfaces.
import { mul4, inv4 } from './mat.js';

// For every vertex, which analysis voxels it reads and with what weight: three looks into the cortex along the way in,
// each a trilinear blend. pos: folded surface in scanner mm. M: T1 mm -> functional mm. row: voxel index -> row of the data, or -1
export const PER = 10;
export function sampler(pos, tri, M, affine, dims, row, depths = [0.6, 1.4, 2.2]) {
  const nV = pos.length / 3, N = new Float32Array(pos.length), [nx, ny, nz] = dims, nxy = nx * ny, T = mul4(inv4(affine), M); let vol = 0;
  for (let t = 0; t < tri.length; t += 3) { const a = 3 * tri[t], b = 3 * tri[t + 1], c = 3 * tri[t + 2], ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const o of [a, b, c]) { N[o] += x; N[o + 1] += y; N[o + 2] += z; } vol += x * (pos[a] - pos[0]) + y * (pos[a + 1] - pos[1]) + z * (pos[a + 2] - pos[2]); }
  const sg = vol > 0 ? 1 : -1, idx = new Int32Array(nV * PER).fill(-1), w = new Float32Array(nV * PER), cover = new Float32Array(nV), m = new Map();
  for (let v = 0; v < nV; v++) {
    const o = 3 * v, l = Math.hypot(N[o], N[o + 1], N[o + 2]) || 1; m.clear(); let all = 0, got = 0;
    for (const d of depths) {
      const k = -sg * d / l, X = pos[o] + k * N[o], Y = pos[o + 1] + k * N[o + 1], Z = pos[o + 2] + k * N[o + 2], x = T[0] * X + T[1] * Y + T[2] * Z + T[3], y = T[4] * X + T[5] * Y + T[6] * Z + T[7], z = T[8] * X + T[9] * Y + T[10] * Z + T[11], x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
      for (let c = 0; c < 8; c++) { const a = x0 + (c & 1), b = y0 + ((c >> 1) & 1), e = z0 + (c >> 2), q = Math.abs(1 - (c & 1) - (x - x0)) * Math.abs(1 - ((c >> 1) & 1) - (y - y0)) * Math.abs(1 - (c >> 2) - (z - z0)); all += q; if (q < 0.01 || a < 0 || b < 0 || e < 0 || a >= nx || b >= ny || e >= nz) continue; const r = row(a + nx * b + nxy * e); if (r < 0) continue; got += q; m.set(r, (m.get(r) || 0) + q); }
    }
    cover[v] = got / all; const s = [...m].sort((a, b) => b[1] - a[1]).slice(0, PER); let t = 0; for (const p of s) t += p[1]; s.forEach((p, i) => { idx[v * PER + i] = p[0]; w[v * PER + i] = p[1] / t; });
  }
  return { nV, idx, w, cover };
}
// a voxel map on the surface; NaN where the functional data do not reach
export function project(S, map, weight) {
  const o = new Float32Array(S.nV); for (let v = 0; v < S.nV; v++) { if (S.cover[v] < 0.34) { o[v] = NaN; continue; } let s = 0, t = 0; for (let k = v * PER; k < v * PER + PER; k++) { const i = S.idx[k]; if (i < 0) break; const q = weight ? S.w[k] * weight[i] : S.w[k]; s += q * map[i]; t += q; } o[v] = t > 0 ? s / t : NaN; } return o;
}
// the voxels any of the samplers reads
export const touched = (S) => { const s = new Set(); for (const a of S) for (const i of a.idx) if (i >= 0) s.add(i); return Int32Array.from(s).sort(); };

// Smooth the time courses among the analysis voxels only, so that nothing from outside the brain is blurred in. fwhm in mm
export function smoothRows(Y, T, vox, dims, affine, fwhm, progress = () => {}) {
  if (!(fwhm > 0)) return Y; const [nx, ny, nz] = dims, nxy = nx * ny, n = vox.length, row = new Int32Array(nx * ny * nz).fill(-1); for (let i = 0; i < n; i++) row[vox[i]] = i;
  const s = fwhm / 2.3548, d = [0, 1, 2].map(k => Math.hypot(affine[k], affine[4 + k], affine[8 + k])), R = d.map(v => Math.ceil(2.6 * s / v)), K = []; for (let c = -R[2]; c <= R[2]; c++) for (let b = -R[1]; b <= R[1]; b++) for (let a = -R[0]; a <= R[0]; a++) { const q = (a * d[0]) ** 2 + (b * d[1]) ** 2 + (c * d[2]) ** 2; if (q <= (2.6 * s) ** 2 + 1e-6) K.push([a, b, c, Math.exp(-q / (2 * s * s))]); }
  const out = new Float32Array(n * T);
  for (let i = 0; i < n; i++) { if (i % 4000 === 0) progress(i / n); const x = vox[i] % nx, y = ((vox[i] / nx) | 0) % ny, z = (vox[i] / nxy) | 0, o = i * T; let W = 0; for (const [a, b, c, w] of K) { const X = x + a, Q = y + b, Z = z + c; if (X < 0 || Q < 0 || Z < 0 || X >= nx || Q >= ny || Z >= nz) continue; const r = row[X + nx * Q + nxy * Z]; if (r < 0) continue; W += w; const p = r * T; for (let t = 0; t < T; t++) out[o + t] += w * Y[p + t]; } for (let t = 0; t < T; t++) out[o + t] /= W; }
  return out;
}

// ---------- on the mesh ----------
export function neighbours(tri, nV) { const deg = new Int32Array(nV + 1); for (let t = 0; t < tri.length; t++) deg[tri[t] + 1] += 2; for (let i = 0; i < nV; i++) deg[i + 1] += deg[i]; const at = deg.slice(), nb = new Int32Array(deg[nV]); for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) { const a = tri[t + k]; nb[at[a]++] = tri[t + (k + 1) % 3]; nb[at[a]++] = tri[t + (k + 2) % 3]; } return { start: deg, nbr: nb }; }
// average with neighbours, `its` times, ignoring NaN; w: how much each vertex's own value is worth
export function relax(map, adj, its, w) { let a = Float32Array.from(map), b = new Float32Array(a.length); for (let it = 0; it < its; it++) { for (let v = 0; v < a.length; v++) { let s = 0, t = 0; const own = w ? w[v] : 1; if (a[v] === a[v] && own > 0) { s = 2 * own * a[v]; t = 2 * own; } for (let k = adj.start[v]; k < adj.start[v + 1]; k++) { const u = adj.nbr[k], q = 0.5 * (w ? w[u] : 1); if (a[u] === a[u] && q > 0) { s += q * a[u]; t += q; } } b[v] = t > 0 ? s / t : NaN; } [a, b] = [b, a]; } return a; }
// Is the patch of visual field round here seen the right way round (+1) or mirrored (-1)? Neighbouring visual areas alternate.
export function fieldSign(tri, x, y, r2, adj, flip = 1) {
  const nV = x.length, w = Float32Array.from(r2, v => (v === v ? Math.max(0, v - 0.03) : 0)), sx = relax(x, adj, 14, w), sy = relax(y, adj, 14, w), o = new Float32Array(nV), c = new Float32Array(nV);
  for (let t = 0; t < tri.length; t += 3) { const [a, b, d] = [tri[t], tri[t + 1], tri[t + 2]], q = (sx[b] - sx[a]) * (sy[d] - sy[a]) - (sx[d] - sx[a]) * (sy[b] - sy[a]); if (q !== q) continue; const s = flip * Math.sign(q); for (const v of [a, b, d]) { o[v] += s; c[v]++; } }
  for (let v = 0; v < nV; v++) o[v] = c[v] ? o[v] / c[v] : NaN; return relax(o, adj, 10);
}
// clusters of vertices that pass, with their area: { id per vertex (0 none), size[] in mm2, peak[] vertex }
export function clusters(pass, value, tri, pos, adj) {
  const nV = pass.length, area = new Float32Array(nV); for (let t = 0; t < tri.length; t += 3) { const a = 3 * tri[t], b = 3 * tri[t + 1], c = 3 * tri[t + 2], u = [0, 1, 2].map(k => pos[b + k] - pos[a + k]), v = [0, 1, 2].map(k => pos[c + k] - pos[a + k]), q = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 6; area[tri[t]] += q; area[tri[t + 1]] += q; area[tri[t + 2]] += q; }
  const id = new Int32Array(nV), size = [0], peak = [-1], st = new Int32Array(nV); let n = 0;
  for (let s = 0; s < nV; s++) { if (!pass[s] || id[s]) continue; n++; let t = 0, h = 0, A = 0, p = s; st[t++] = s; id[s] = n; const sg = Math.sign(value[s]); while (h < t) { const v = st[h++]; A += area[v]; if (Math.abs(value[v]) > Math.abs(value[p])) p = v; for (let k = adj.start[v]; k < adj.start[v + 1]; k++) { const u = adj.nbr[k]; if (pass[u] && !id[u] && Math.sign(value[u]) === sg) { id[u] = n; st[t++] = u; } } } size.push(A); peak.push(p); }
  return { id, size, peak };
}
