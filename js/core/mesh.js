// Triangle-mesh helpers on flat typed arrays.

export function adjacency(tri, nV) {
  // unique undirected neighbours per vertex, CSR
  const deg = new Int32Array(nV + 1);
  const nT = tri.length / 3;
  for (let t = 0; t < tri.length; t++) deg[tri[t] + 1] += 2;
  const start = new Int32Array(nV + 1);
  for (let i = 0; i < nV; i++) start[i + 1] = start[i] + deg[i + 1];
  const tmp = new Int32Array(start[nV]), fill = new Int32Array(nV);
  for (let t = 0; t < nT; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    tmp[start[a] + fill[a]++] = b; tmp[start[a] + fill[a]++] = c;
    tmp[start[b] + fill[b]++] = a; tmp[start[b] + fill[b]++] = c;
    tmp[start[c] + fill[c]++] = a; tmp[start[c] + fill[c]++] = b;
  }
  // dedupe each list
  const s2 = new Int32Array(nV + 1);
  let w = 0;
  for (let i = 0; i < nV; i++) {
    const a = start[i], b = start[i + 1];
    const seg = tmp.subarray(a, b); seg.sort();
    s2[i] = w;
    let last = -1;
    for (let k = a; k < b; k++) { const v = tmp[k]; if (v !== last) { tmp[w++] = v; last = v; } }
  }
  s2[nV] = w;
  return { start: s2, nbr: tmp.slice(0, w) };
}

export function eulerCharacteristic(tri, nV) {
  const adj = adjacency(tri, nV);
  const E = adj.nbr.length / 2, F = tri.length / 3;
  return nV - E + F;
}

export function areaVolume(pos, tri) {
  let A = 0, V = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const bx = pos[b], by = pos[b + 1], bz = pos[b + 2];
    const cx = pos[c], cy = pos[c + 1], cz = pos[c + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    A += 0.5 * Math.sqrt(nx * nx + ny * ny + nz * nz);
    V += (ax * nx + ay * ny + az * nz) / 6;
  }
  return { area: A, volume: V };
}

export function vertexNormals(pos, tri, out) {
  out.fill(0);
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const ux = pos[b] - ax, uy = pos[b + 1] - ay, uz = pos[b + 2] - az;
    const vx = pos[c] - ax, vy = pos[c + 1] - ay, vz = pos[c + 2] - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    out[a] += nx; out[a + 1] += ny; out[a + 2] += nz;
    out[b] += nx; out[b + 1] += ny; out[b + 2] += nz;
    out[c] += nx; out[c + 1] += ny; out[c + 2] += nz;
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.sqrt(out[i] * out[i] + out[i + 1] * out[i + 1] + out[i + 2] * out[i + 2]) || 1;
    out[i] /= l; out[i + 1] /= l; out[i + 2] /= l;
  }
  return out;
}

// Keep only the largest connected piece; returns a compacted mesh.
export function largestPiece(pos, tri) {
  const nV = pos.length / 3;
  const parent = new Int32Array(nV); for (let i = 0; i < nV; i++) parent[i] = i;
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let t = 0; t < tri.length; t += 3) {
    const a = find(tri[t]), b = find(tri[t + 1]), c = find(tri[t + 2]);
    if (a !== b) parent[b] = a;
    const a2 = find(a); if (c !== a2) parent[find(c)] = a2;
  }
  const count = new Int32Array(nV);
  for (let i = 0; i < nV; i++) count[find(i)]++;
  let best = 0; for (let i = 1; i < nV; i++) if (count[i] > count[best]) best = i;
  const map = new Int32Array(nV).fill(-1);
  let m = 0; for (let i = 0; i < nV; i++) if (find(i) === best) map[i] = m++;
  const p2 = new Float32Array(m * 3);
  for (let i = 0; i < nV; i++) if (map[i] >= 0) { p2[map[i] * 3] = pos[i * 3]; p2[map[i] * 3 + 1] = pos[i * 3 + 1]; p2[map[i] * 3 + 2] = pos[i * 3 + 2]; }
  let nt = 0; const t2 = new Uint32Array(tri.length);
  for (let t = 0; t < tri.length; t += 3) if (map[tri[t]] >= 0) { t2[nt++] = map[tri[t]]; t2[nt++] = map[tri[t + 1]]; t2[nt++] = map[tri[t + 2]]; }
  return { pos: p2, tri: t2.slice(0, nt), pieces: count.reduce((s, c) => s + (c > 0 ? 1 : 0), 0) };
}

// Taubin smoothing: removes voxel stair-steps without shrinking.
export function taubin(pos, adj, iters = 10, lambda = 0.5, mu = -0.53) {
  const nV = pos.length / 3, tmp = new Float32Array(pos.length);
  const { start, nbr } = adj;
  const step = (f) => {
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1];
      let sx = 0, sy = 0, sz = 0;
      for (let k = a; k < b; k++) { const j = nbr[k] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
      const d = b - a || 1, o = i * 3;
      tmp[o] = pos[o] + f * (sx / d - pos[o]); tmp[o + 1] = pos[o + 1] + f * (sy / d - pos[o + 1]); tmp[o + 2] = pos[o + 2] + f * (sz / d - pos[o + 2]);
    }
    pos.set(tmp);
  };
  for (let it = 0; it < iters; it++) { step(lambda); step(mu); }
  return pos;
}

// Smoothed mean-curvature sign: > 0 on convex crowns (gyri), < 0 in concave valleys (sulci).
export function curvature(pos, tri, adj, smoothIters = 6) {
  const nV = pos.length / 3, { start, nbr } = adj;
  const nrm = vertexNormals(pos, tri, new Float32Array(pos.length));
  let c = new Float32Array(nV), t = new Float32Array(nV);
  for (let i = 0; i < nV; i++) {
    const a = start[i], b = start[i + 1], o = i * 3;
    let sx = 0, sy = 0, sz = 0;
    for (let k = a; k < b; k++) { const j = nbr[k] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
    const d = b - a || 1;
    // (centroid - x) . n is negative on convex bumps, so flip the sign
    c[i] = -((sx / d - pos[o]) * nrm[o] + (sy / d - pos[o + 1]) * nrm[o + 1] + (sz / d - pos[o + 2]) * nrm[o + 2]);
  }
  for (let it = 0; it < smoothIters; it++) {
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1];
      let s = 0; for (let k = a; k < b; k++) s += c[nbr[k]];
      t[i] = 0.5 * c[i] + 0.5 * s / (b - a || 1);
    }
    const x = c; c = t; t = x;
  }
  return c;
}
