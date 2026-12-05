// Inflate the cortical surface like a balloon while the skull stays rigid.
//
// Each step every vertex gets
//   - an outward push (pressure), along a locally averaged normal so that the two banks of a
//     sulcus rise together instead of through each other,
//   - a pull toward the average of its neighbours (surface tension: the normal part unfolds the
//     sulci, the tangential part keeps the triangles even),
// and is then tested against the bone distance field. Where there is bone the surface stops and
// slides; where there is none it keeps going. Once the sulci have opened out, whatever lines the
// bone sets in place and only the parts that found a way out keep growing. The run ends when the surface encloses
// about three times its folded volume, roughly what the same cortex encloses once it has been
// unfolded with nothing in its way.
//
// This is a balloon, not a sheet of fixed area: the part that escapes stretches, as rubber would.
import { areaVolume } from './mesh.js';
import { SDF_SCALE } from './surface.js';

export const SIM_DEFAULTS = {
  maxFrames: 44,
  frameLin: 2,        // keyframe k is taken at step k*frameLin + k*k*frameQuad:
  frameQuad: 0.06,    // dense while the sulci unfold, sparser while the bulges grow
  push: 0.2,          // outward pressure, mm per step
  tension: 0.4,       // curvature smoothing (unfolds the sulci, rounds the bulges)
  slide: 0.7,         // tangential relaxation
  margin: 0.9,        // mm kept between cortex and bone
  settle: 50,         // after this many steps the cortex lining the bone sets in place; before
                      // that it slides freely, which is what lets the sulci open out
  settleBand: 3,      // mm from bone within which it sets
  maxStep: 0.6,       // mm per step, small enough that thin bone is never skipped
  maxVolume: 3.0,     // stop at this multiple of the folded volume
};

// Positions are stored as int16 at 0.03 mm, centred on the grid.
export const Q_STEP = 0.03;
export function quantiser(dims, vox) {
  return { lo: [0, 1, 2].map(k => dims[k] * vox / 2 - 32768 * Q_STEP), step: Q_STEP };
}

export function inflate(mesh, sdf, cavity, userOpts = {}, onFrame = () => {}) {
  const o = { ...SIM_DEFAULTS, ...userOpts };
  const { tri, adj } = mesh;
  const pos = Float32Array.from(mesh.pos);
  const nV = pos.length / 3;
  const { start, nbr } = adj;
  const [nx, ny, nz] = sdf.dims, nxy = nx * ny, S = sdf.data, inv = 1 / sdf.vox, ds = 1 / SDF_SCALE;
  const q = quantiser(sdf.dims, sdf.vox);

  const nrm = new Float32Array(nV * 3), ns = new Float32Array(nV * 3), tmp = new Float32Array(nV * 3);
  const g = new Float64Array(3);
  const area = new Float32Array(nV), area0 = new Float32Array(nV), clear = new Float32Array(nV);

  // area-weighted vertex normals and per-vertex area in one pass over the triangles
  const normalsAndArea = () => {
    nrm.fill(0); area.fill(0);
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t] * 3, b = tri[t + 1] * 3, c = tri[t + 2] * 3;
      const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
      const ux = pos[b] - ax, uy = pos[b + 1] - ay, uz = pos[b + 2] - az;
      const vx = pos[c] - ax, vy = pos[c + 1] - ay, vz = pos[c + 2] - az;
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      nrm[a] += x; nrm[a + 1] += y; nrm[a + 2] += z;
      nrm[b] += x; nrm[b + 1] += y; nrm[b + 2] += z;
      nrm[c] += x; nrm[c + 1] += y; nrm[c + 2] += z;
      const ar = Math.sqrt(x * x + y * y + z * z);
      area[tri[t]] += ar; area[tri[t + 1]] += ar; area[tri[t + 2]] += ar;
    }
    for (let i = 0; i < nrm.length; i += 3) {
      const l = Math.sqrt(nrm[i] * nrm[i] + (nrm[i + 1]) * (nrm[i + 1]) + (nrm[i + 2]) * (nrm[i + 2])) || 1;
      nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
    }
  };

  const isOutside = (i) => {
    const x = Math.round(pos[i * 3] * inv), y = Math.round(pos[i * 3 + 1] * inv), z = Math.round(pos[i * 3 + 2] * inv);
    return (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !cavity[x + nx * y + nxy * z]) ? 1 : 0;
  };

  // signed distance to bone (mm) and its gradient, trilinear
  const sample = (x, y, z) => {
    const fx = x * inv, fy = y * inv, fz = z * inv;
    if (!(fx >= 0 && fy >= 0 && fz >= 0 && fx < nx - 1 && fy < ny - 1 && fz < nz - 1)) { g[0] = g[1] = g[2] = 0; return 10; }
    const x0 = fx | 0, y0 = fy | 0, z0 = fz | 0, tx = fx - x0, ty = fy - y0, tz = fz - z0;
    const i = x0 + nx * y0 + nxy * z0;
    const c000 = S[i], c100 = S[i + 1], c010 = S[i + nx], c110 = S[i + nx + 1];
    const c001 = S[i + nxy], c101 = S[i + nxy + 1], c011 = S[i + nxy + nx], c111 = S[i + nxy + nx + 1];
    const a00 = c000 + (c100 - c000) * tx, a10 = c010 + (c110 - c010) * tx, a01 = c001 + (c101 - c001) * tx, a11 = c011 + (c111 - c011) * tx;
    const b0 = a00 + (a10 - a00) * ty, b1 = a01 + (a11 - a01) * ty;
    g[0] = (((c100 - c000) * (1 - ty) + (c110 - c010) * ty) * (1 - tz) + ((c101 - c001) * (1 - ty) + (c111 - c011) * ty) * tz);
    g[1] = ((a10 - a00) * (1 - tz) + (a11 - a01) * tz);
    g[2] = b1 - b0;
    return (b0 + (b1 - b0) * tz) * ds;
  };

  const diffuseNormals = (alpha) => {
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1];
      let sx = 0, sy = 0, sz = 0;
      for (let k = a; k < b; k++) { const j = nbr[k] * 3; sx += ns[j]; sy += ns[j + 1]; sz += ns[j + 2]; }
      const d = 1 / (b - a || 1), o3 = i * 3;
      tmp[o3] = (1 - alpha) * sx * d + alpha * nrm[o3];
      tmp[o3 + 1] = (1 - alpha) * sy * d + alpha * nrm[o3 + 1];
      tmp[o3 + 2] = (1 - alpha) * sz * d + alpha * nrm[o3 + 2];
    }
    ns.set(tmp);
  };

  normalsAndArea();
  area0.set(area);
  for (let i = 0; i < nV; i++) if (!(area0[i] > 1e-6)) area0[i] = 1e-6;
  ns.set(nrm);
  for (let k = 0; k < 120; k++) diffuseNormals(0);

  const av0 = areaVolume(pos, tri);
  const frames = [];
  const stats = [];
  const record = (it) => {
    const f = new Int16Array(nV * 3);
    for (let i = 0; i < nV; i++) {
      for (let k = 0; k < 3; k++) f[i * 3 + k] = Math.max(-32768, Math.min(32767, Math.round((pos[i * 3 + k] - q.lo[k]) / q.step) - 32768));
    }
    const av = areaVolume(pos, tri);
    // share of the cortex (by folded area) that is outside the cranial cavity
    let out = 0, all = 0;
    for (let i = 0; i < nV; i++) { all += area0[i]; if (isOutside(i)) out += area0[i]; }
    const st = { iter: it, area: av.area, volume: av.volume, outside: out / all };
    frames.push(f); stats.push(st);
    onFrame(f, st, frames.length - 1);
    return st;
  };
  record(0);

  let it = 0, k = 1;
  const frameAt = (j) => Math.round(j * o.frameLin + j * j * o.frameQuad);
  const maxIter = frameAt(o.maxFrames - 1);
  const { push, tension, slide, maxStep, margin } = o;
  const maxStep2 = maxStep * maxStep, setWithin = margin + o.settleBand;
  for (let i = 0; i < nV; i++) clear[i] = sample(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  while (it < maxIter) {
    normalsAndArea();
    diffuseNormals(0.015);
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1], o3 = i * 3;
      const px = pos[o3], py = pos[o3 + 1], pz = pos[o3 + 2];
      if (it >= o.settle && clear[i] < setWithin) { tmp[o3] = px; tmp[o3 + 1] = py; tmp[o3 + 2] = pz; continue; }
      const n0 = nrm[o3], n1 = nrm[o3 + 1], n2 = nrm[o3 + 2];
      let sx = 0, sy = 0, sz = 0;
      for (let k2 = a; k2 < b; k2++) { const j = nbr[k2] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
      const d = 1 / (b - a || 1);
      const lx = sx * d - px, ly = sy * d - py, lz = sz * d - pz;
      const ln = lx * n0 + ly * n1 + lz * n2;
      let m0 = ns[o3], m1 = ns[o3 + 1], m2 = ns[o3 + 2];
      const ml = Math.sqrt(m0 * m0 + m1 * m1 + m2 * m2) || 1; m0 /= ml; m1 /= ml; m2 /= ml;
      let dx = tension * ln * n0 + slide * (lx - ln * n0) + push * m0;
      let dy = tension * ln * n1 + slide * (ly - ln * n1) + push * m1;
      let dz = tension * ln * n2 + slide * (lz - ln * n2) + push * m2;
      const dl2 = dx * dx + dy * dy + dz * dz;
      if (dl2 > maxStep2) { const f = maxStep / Math.sqrt(dl2); dx *= f; dy *= f; dz *= f; }
      // rigid skull
      let x = px + dx, y = py + dy, z = pz + dz, s2 = 0;
      for (let pass = 0; pass < 2; pass++) {
        s2 = sample(x, y, z);
        if (s2 >= margin) break;
        const gl = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
        if (gl < 1e-6) break;
        const mv = Math.min(1.5, margin - s2) / gl;
        x += g[0] * mv; y += g[1] * mv; z += g[2] * mv;
        s2 = margin;
      }
      clear[i] = s2;
      tmp[o3] = x; tmp[o3 + 1] = y; tmp[o3 + 2] = z;
    }
    pos.set(tmp);
    it++;
    if (it === frameAt(k)) {
      const st = record(it); k++;
      if (st.volume >= av0.volume * o.maxVolume) break;
    }
  }
  return { frames, stats, quant: q, area0: av0.area, volume0: av0.volume };
}
