// Two inflations of the same cortical surface.
//
// inflate():     inside the skull. The surface unfolds and presses against the bone; what does not
//                fit leaves through the exits. Three things act on every vertex each step:
//                  - a push: toward the brain's hull while the vertex is still down in a sulcus,
//                    along the surface normal once it is out, and only while the surface as a whole
//                    is smaller than its folded area;
//                  - surface tension (a pull toward the average of its neighbours);
//                  - a slide along the surface that evens out how much cortex sits on each patch,
//                    so that cortex crowded against the bone flows out through the exits into the
//                    bulges instead of the bulges stretching.
//                Then a collision test against the bone distance field.
//                It ends when the surface is back to its folded area and the cortex is spread evenly
//                over it: an inflation that keeps area, like the ones in fMRI figures.
//
// inflateFree(): no skull. Smoothing with the total area held fixed, the way FreeSurfer inflates.
import { areaVolume } from './mesh.js';
import { SDF_SCALE } from './surface.js';

export const SIM_DEFAULTS = {
  maxFrames: 44,
  frameLin: 2.5,      // keyframe k is taken at step k*frameLin + k*k*frameQuad
  frameQuad: 0.15,
  push: 0.3,          // mm of outward push per step
  tension: 0.4,       // curvature smoothing
  slide: 0.2,         // local tangential relaxation (keeps triangles sane)
  flow: 0.6,          // how much of the area imbalance each flow solve tries to remove
  flowSpeed: 1.0,     // mm per step, the fastest any cortex travels along the surface
  flowSmooth: 8,     // averaging passes over the flow field
  margin: 0.9,        // mm kept between cortex and bone
  areaTarget: 1.0,    // the surface stops growing at this multiple of its folded area
  freeFrames: 24,     // keyframes of the no-skull inflation
  freeSteps: 800,     // smoothing steps of the no-skull inflation
};

// Positions are stored as int16 at 0.03 mm, centred on the grid.
export const Q_STEP = 0.03;
export function quantiser(dims, vox) {
  return { lo: [0, 1, 2].map(k => dims[k] * vox / 2 - 32768 * Q_STEP), step: Q_STEP };
}
function quantise(pos, q) {
  const f = new Int16Array(pos.length);
  for (let i = 0; i < pos.length; i++) { const v = Math.round((pos[i] - q.lo[i % 3]) / q.step) - 32768; f[i] = v < -32768 ? -32768 : v > 32767 ? 32767 : v; }
  return f;
}

// trilinear sampler with gradient for a byte volume
function makeSampler(vol, scale, outside) {
  const [nx, ny, nz] = vol.dims, nxy = nx * ny, S = vol.data, inv = 1 / vol.vox, g = new Float64Array(3);
  const f = (x, y, z) => {
    const fx = x * inv, fy = y * inv, fz = z * inv;
    if (!(fx >= 0 && fy >= 0 && fz >= 0 && fx < nx - 1 && fy < ny - 1 && fz < nz - 1)) { g[0] = g[1] = g[2] = 0; return outside; }
    const x0 = fx | 0, y0 = fy | 0, z0 = fz | 0, tx = fx - x0, ty = fy - y0, tz = fz - z0;
    const i = x0 + nx * y0 + nxy * z0;
    const c000 = S[i], c100 = S[i + 1], c010 = S[i + nx], c110 = S[i + nx + 1];
    const c001 = S[i + nxy], c101 = S[i + nxy + 1], c011 = S[i + nxy + nx], c111 = S[i + nxy + nx + 1];
    const a00 = c000 + (c100 - c000) * tx, a10 = c010 + (c110 - c010) * tx, a01 = c001 + (c101 - c001) * tx, a11 = c011 + (c111 - c011) * tx;
    const b0 = a00 + (a10 - a00) * ty, b1 = a01 + (a11 - a01) * ty;
    g[0] = ((c100 - c000) * (1 - ty) + (c110 - c010) * ty) * (1 - tz) + ((c101 - c001) * (1 - ty) + (c111 - c011) * ty) * tz;
    g[1] = (a10 - a00) * (1 - tz) + (a11 - a01) * tz;
    g[2] = b1 - b0;
    return (b0 + (b1 - b0) * tz) * scale;
  };
  f.g = g;
  return f;
}

// Area-weighted vertex normals, plus per-vertex area measured on the envelope: a triangle that faces
// away from the locally averaged normal `ns` counts negative, so a patch that has folded over on
// itself counts once (forward - backward + forward), not three times. Vertices of triangles that
// face sideways or backward are flagged in `bad` so they can be smoothed out.
function normalsAndArea(pos, tri, nrm, area, ns, bad) {
  nrm.fill(0); area.fill(0);
  if (bad) bad.fill(0);
  for (let t = 0; t < tri.length; t += 3) {
    const ia = tri[t], ib = tri[t + 1], ic = tri[t + 2], a = ia * 3, b = ib * 3, c = ic * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const ux = pos[b] - ax, uy = pos[b + 1] - ay, uz = pos[b + 2] - az;
    const vx = pos[c] - ax, vy = pos[c + 1] - ay, vz = pos[c + 2] - az;
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    nrm[a] += x; nrm[a + 1] += y; nrm[a + 2] += z;
    nrm[b] += x; nrm[b + 1] += y; nrm[b + 2] += z;
    nrm[c] += x; nrm[c + 1] += y; nrm[c + 2] += z;
    let ar = Math.sqrt(x * x + y * y + z * z);
    if (ns) {
      const sx = ns[a] + ns[b] + ns[c], sy = ns[a + 1] + ns[b + 1] + ns[c + 1], sz = ns[a + 2] + ns[b + 2] + ns[c + 2];
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (sl > 1e-9 && ar > 1e-12) {
        const cos = (x * sx + y * sy + z * sz) / (ar * sl);
        if (cos < 0.3 && bad) { bad[ia] = 1; bad[ib] = 1; bad[ic] = 1; }
        if (cos < 0) ar = -ar;
      }
    }
    area[ia] += ar; area[ib] += ar; area[ic] += ar;
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.sqrt(nrm[i] * nrm[i] + nrm[i + 1] * nrm[i + 1] + nrm[i + 2] * nrm[i + 2]) || 1;
    nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
  }
}

export function inflate(mesh, sdf, cavity, depth, userOpts = {}, onFrame = () => {}) {
  const o = { ...SIM_DEFAULTS, ...userOpts };
  const { tri, adj } = mesh;
  const pos = Float32Array.from(mesh.pos);
  const nV = pos.length / 3;
  const { start, nbr } = adj;
  const [nx, ny, nz] = sdf.dims, nxy = nx * ny, inv = 1 / sdf.vox;
  const q = quantiser(sdf.dims, sdf.vox);
  const bone = makeSampler(sdf, 1 / SDF_SCALE, 10), g = bone.g;
  const deep = makeSampler(depth, 1 / depth.scale, 0), dg = deep.g;

  const nrm = new Float32Array(nV * 3), ns = new Float32Array(nV * 3), tmp = new Float32Array(nV * 3);
  const area = new Float32Array(nV), area0 = new Float32Array(nV), bad = new Uint8Array(nV);
  // distance to bone and the direction of the nearest bone, from each vertex's last collision test
  const clear = new Float32Array(nV).fill(10), wall = new Float32Array(nV * 3);
  // flow solve
  const phi = new Float32Array(nV), rhs = new Float32Array(nV), rr = new Float32Array(nV), pp = new Float32Array(nV), Ap = new Float32Array(nV);
  const vel = new Float32Array(nV * 3), speed = new Float32Array(nV);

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

  const isOutside = (i) => {
    const x = Math.round(pos[i * 3] * inv), y = Math.round(pos[i * 3 + 1] * inv), z = Math.round(pos[i * 3 + 2] * inv);
    return (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !cavity[x + nx * y + nxy * z]) ? 1 : 0;
  };

  // graph Laplacian: (L x)_i = deg_i x_i - sum_j x_j
  const lap = (x, out) => {
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1];
      let s = 0; for (let k = a; k < b; k++) s += x[nbr[k]];
      out[i] = (b - a) * x[i] - s;
    }
  };

  // Where is there too much cortex per unit of surface, and where too little? Solve for the potential
  // whose downhill direction carries cortex from the one to the other, and turn it into a velocity.
  let spread = 0;
  const solveFlow = (iters) => {
    let sm = 0, sa = 0;
    for (let i = 0; i < nV; i++) { if (area[i] < 0) area[i] = 0; sm += area0[i]; sa += area[i]; }
    const rho = sm / sa;
    let dev = 0;
    for (let i = 0; i < nV; i++) { rhs[i] = area0[i] - rho * area[i]; dev += Math.abs(rhs[i]); }
    spread = dev / sm;
    // conjugate gradients, warm-started from the last potential
    lap(phi, Ap);
    let rs = 0;
    for (let i = 0; i < nV; i++) { rr[i] = rhs[i] - Ap[i]; pp[i] = rr[i]; rs += rr[i] * rr[i]; }
    for (let it = 0; it < iters && rs > 1e-12; it++) {
      lap(pp, Ap);
      let pAp = 0; for (let i = 0; i < nV; i++) pAp += pp[i] * Ap[i];
      if (!(pAp > 0)) break;
      const al = rs / pAp;
      let rs2 = 0;
      for (let i = 0; i < nV; i++) { phi[i] += al * pp[i]; rr[i] -= al * Ap[i]; rs2 += rr[i] * rr[i]; }
      const be = rs2 / rs; rs = rs2;
      for (let i = 0; i < nV; i++) pp[i] = rr[i] + be * pp[i];
    }
    // velocity = -grad(phi), tangential; scaled so one step removes a fraction `flow` of the imbalance
    const kappa = o.flow / (3.46 * rho);
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1], o3 = i * 3;
      const px = pos[o3], py = pos[o3 + 1], pz = pos[o3 + 2], f0 = phi[i];
      let gx = 0, gy = 0, gz = 0, w = 0;
      for (let k = a; k < b; k++) {
        const jv = nbr[k], j = jv * 3, ex = pos[j] - px, ey = pos[j + 1] - py, ez = pos[j + 2] - pz, df = phi[jv] - f0;
        gx += df * ex; gy += df * ey; gz += df * ez; w += ex * ex + ey * ey + ez * ez;
      }
      w = w > 1e-9 ? -2 * kappa / w : 0;
      gx *= w; gy *= w; gz *= w;
      const n0 = nrm[o3], n1 = nrm[o3 + 1], n2 = nrm[o3 + 2], gn = gx * n0 + gy * n1 + gz * n2;
      gx -= gn * n0; gy -= gn * n1; gz -= gn * n2;
      vel[o3] = gx; vel[o3 + 1] = gy; vel[o3 + 2] = gz;
    }
    // Only the long-range part of this field is wanted. Vertex-to-vertex differences in it are noise
    // from uneven triangles, and following them tangles the mesh, so average them away.
    for (let pass = 0; pass < o.flowSmooth; pass++) {
      for (let i = 0; i < nV; i++) {
        const a = start[i], b = start[i + 1], o3 = i * 3;
        let sx = vel[o3], sy = vel[o3 + 1], sz = vel[o3 + 2];
        for (let k = a; k < b; k++) { const j = nbr[k] * 3; sx += vel[j]; sy += vel[j + 1]; sz += vel[j + 2]; }
        const d = 1 / (b - a + 1);
        tmp[o3] = sx * d; tmp[o3 + 1] = sy * d; tmp[o3 + 2] = sz * d;
      }
      vel.set(tmp);
    }
    for (let i = 0; i < nV; i++) {
      const o3 = i * 3, n0 = nrm[o3], n1 = nrm[o3 + 1], n2 = nrm[o3 + 2];
      const gn = vel[o3] * n0 + vel[o3 + 1] * n1 + vel[o3 + 2] * n2;
      const gx = vel[o3] - gn * n0, gy = vel[o3 + 1] - gn * n1, gz = vel[o3 + 2] - gn * n2;
      vel[o3] = gx; vel[o3 + 1] = gy; vel[o3 + 2] = gz;
      speed[i] = Math.sqrt(gx * gx + gy * gy + gz * gz);
    }
    // keep the field's shape: scale everything so the fast tail travels at flowSpeed, then clip the stragglers
    const sample = new Float32Array(Math.ceil(nV / 16));
    for (let i = 0, k = 0; i < nV; i += 16, k++) sample[k] = speed[i];
    sample.sort();
    const hi = sample[Math.floor(sample.length * 0.995)] || 0;
    const sc = hi > o.flowSpeed ? o.flowSpeed / hi : 1;
    for (let i = 0; i < nV; i++) {
      const o3 = i * 3;
      const s = speed[i] * sc > o.flowSpeed ? o.flowSpeed / speed[i] : sc;
      vel[o3] *= s; vel[o3 + 1] *= s; vel[o3 + 2] *= s;
    }
  };

  normalsAndArea(pos, tri, nrm, area, null, null);
  area0.set(area);
  for (let i = 0; i < nV; i++) if (!(area0[i] > 1e-6)) area0[i] = 1e-6;
  ns.set(nrm);
  for (let k = 0; k < 120; k++) diffuseNormals(0);

  const av0 = areaVolume(pos, tri);
  let total = av0.area;
  const frames = [], stats = [];
  const record = (it) => {
    const av = areaVolume(pos, tri);
    let out = 0, all = 0;
    for (let i = 0; i < nV; i++) { all += area0[i]; if (isOutside(i)) out += area0[i]; }
    const st = { iter: it, area: av.area, envelope: total, volume: av.volume, outside: out / all, spread };
    const f = quantise(pos, q);
    frames.push(f); stats.push(st);
    onFrame(f, st, frames.length - 1);
    return st;
  };
  record(0);

  let it = 0, k = 1, settled = 0, lastOut = 0;
  const frameAt = (j) => Math.round(j * o.frameLin + j * j * o.frameQuad);
  const maxIter = frameAt(o.maxFrames - 1);
  const { push, tension, slide, margin } = o;
  const goal = av0.area * o.areaTarget;
  while (it < maxIter) {
    normalsAndArea(pos, tri, nrm, area, ns, bad);
    diffuseNormals(0.015);
    if (it % 3 === 0) {
      // envelope area: what the surface would measure with every fold-over ironed flat
      let s = 0; for (let i = 0; i < nV; i++) s += area[i];
      total = s / 6;
      solveFlow(it < 4 ? 60 : 24);
    }
    // the bulges grow only while the whole surface is short of its folded area
    const grow = total < goal ? Math.min(1, (goal - total) / (0.02 * goal)) : 0;
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1], o3 = i * 3;
      const px = pos[o3], py = pos[o3 + 1], pz = pos[o3 + 2];
      const n0 = nrm[o3], n1 = nrm[o3 + 1], n2 = nrm[o3 + 2];
      let sx = 0, sy = 0, sz = 0;
      for (let k2 = a; k2 < b; k2++) { const j = nbr[k2] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
      const d = 1 / (b - a || 1);
      const lx = sx * d - px, ly = sy * d - py, lz = sz * d - pz;
      const ln = lx * n0 + ly * n1 + lz * n2;
      // push direction: the locally averaged normal, bent toward the hull while still below it,
      // so both banks of a sulcus (or of the midline fissure) rise together instead of crossing
      let m0 = ns[o3], m1 = ns[o3 + 1], m2 = ns[o3 + 2];
      const ml = Math.sqrt(m0 * m0 + m1 * m1 + m2 * m2) || 1; m0 /= ml; m1 /= ml; m2 /= ml;
      const dp = deep(px, py, pz);
      // cortex still inside the cavity is always pressed outward; what has left grows only on budget,
      // briskly while it is still threading a canal and gently once it is a free bulge, so the wide
      // exits do not spend the whole budget before the narrow ones have delivered anything
      const outside = isOutside(i), cl = clear[i] - margin;
      let pr = push * (outside ? grow * (cl < 4 ? 1.7 : cl > 8 ? 0.7 : 1.7 - (cl - 4) / 4) : 1);
      if (dp > 0.25) {
        const gl = Math.sqrt(dg[0] * dg[0] + dg[1] * dg[1] + dg[2] * dg[2]);
        if (gl > 1e-6) {
          const w = dp >= 2 ? 1 : dp * 0.5;
          m0 = (1 - w) * m0 - w * dg[0] / gl; m1 = (1 - w) * m1 - w * dg[1] / gl; m2 = (1 - w) * m2 - w * dg[2] / gl;
          const l2 = Math.sqrt(m0 * m0 + m1 * m1 + m2 * m2) || 1; m0 /= l2; m1 /= l2; m2 /= l2;
          pr = push * (1.5 * w + (1 - w));            // unfolding does not wait for the area budget
        }
      }
      // folded-over or sideways patches get the full smoothing step, which irons them flat
      // (free bulges have no wall to keep them flat, so they get more of both too)
      const tn = bad[i] ? 1 : outside ? 0.8 : tension, ts = bad[i] ? 1 : outside ? 0.5 : slide;
      // close to bone, press straight at it: any sideways component would make the lining creep and crumple
      if (cl < 2) {
        const w0 = wall[o3], w1 = wall[o3 + 1], w2 = wall[o3 + 2];
        if (w0 * w0 + w1 * w1 + w2 * w2 > 0.25) {
          const w = cl <= 0.5 ? 1 : (2 - cl) / 1.5;
          m0 = (1 - w) * m0 - w * w0; m1 = (1 - w) * m1 - w * w1; m2 = (1 - w) * m2 - w * w2;
          const l2 = Math.sqrt(m0 * m0 + m1 * m1 + m2 * m2) || 1; m0 /= l2; m1 /= l2; m2 /= l2;
        }
      }
      let dx = tn * ln * n0 + ts * (lx - ln * n0) + pr * m0;
      let dy = tn * ln * n1 + ts * (ly - ln * n1) + pr * m1;
      let dz = tn * ln * n2 + ts * (lz - ln * n2) + pr * m2;
      const dl2 = dx * dx + dy * dy + dz * dz;
      if (dl2 > 0.49) { const f = 0.7 / Math.sqrt(dl2); dx *= f; dy *= f; dz *= f; }
      dx += vel[o3]; dy += vel[o3 + 1]; dz += vel[o3 + 2];
      // rigid skull; long moves are walked so thin bone is never skipped
      let x = px + dx, y = py + dy, z = pz + dz;
      const len2 = dx * dx + dy * dy + dz * dz;
      if (len2 > 0.5625) {
        const nsub = Math.ceil(Math.sqrt(len2) / 0.75);
        for (let sI = 1; sI < nsub; sI++) {
          const f = sI / nsub, qx = px + dx * f, qy = py + dy * f, qz = pz + dz * f;
          if (bone(qx, qy, qz) < margin) { x = qx; y = qy; z = qz; break; }
        }
      }
      let s2 = 10;
      for (let pass = 0; pass < 2; pass++) {
        s2 = bone(x, y, z);
        const gl = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
        if (gl > 1e-6) { wall[o3] = g[0] / gl; wall[o3 + 1] = g[1] / gl; wall[o3 + 2] = g[2] / gl; } else { wall[o3] = wall[o3 + 1] = wall[o3 + 2] = 0; }
        if (s2 >= margin || gl < 1e-6) break;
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
      // done when the surface has its area back and cortex has all but stopped leaving the skull
      settled = (total >= goal * 0.985 && Math.abs(st.outside - lastOut) < 0.0025) ? settled + 1 : 0;
      lastOut = st.outside;
      if (settled >= 2) break;
    }
  }
  return { frames, stats, quant: q, area0: av0.area, volume0: av0.volume };
}

// No skull: smooth, and after every step scale about the centroid so the total area never changes.
export function inflateFree(mesh, q, userOpts = {}, onFrame = () => {}) {
  const o = { ...SIM_DEFAULTS, ...userOpts };
  const { tri, adj } = mesh, { start, nbr } = adj;
  const pos = Float32Array.from(mesh.pos), nV = pos.length / 3, tmp = new Float32Array(nV * 3);
  const av0 = areaVolume(pos, tri);
  const frames = [], stats = [];
  const record = (it) => {
    const av = areaVolume(pos, tri);
    const st = { iter: it, area: av.area, volume: av.volume, outside: 0 };
    const f = quantise(pos, q);
    frames.push(f); stats.push(st);
    onFrame(f, st, frames.length - 1);
  };
  record(0);
  const K = o.freeFrames, N = o.freeSteps;
  const frameAt = (j) => Math.max(j, Math.round(N * Math.pow(j / (K - 1), 2.2)));
  // keep the brain where it was: remember the starting centroid
  let k = 1;
  for (let it = 1; it <= N; it++) {
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1], o3 = i * 3;
      let sx = 0, sy = 0, sz = 0;
      for (let k2 = a; k2 < b; k2++) { const j = nbr[k2] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
      const d = 0.5 / (b - a || 1);
      tmp[o3] = 0.5 * pos[o3] + sx * d; tmp[o3 + 1] = 0.5 * pos[o3 + 1] + sy * d; tmp[o3 + 2] = 0.5 * pos[o3 + 2] + sz * d;
    }
    pos.set(tmp);
    if (it % 2 === 0 || it === frameAt(k)) {
      const av = areaVolume(pos, tri), s = Math.sqrt(av0.area / av.area);
      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < nV; i++) { cx += pos[i * 3]; cy += pos[i * 3 + 1]; cz += pos[i * 3 + 2]; }
      cx /= nV; cy /= nV; cz /= nV;
      for (let i = 0; i < nV; i++) { const o3 = i * 3; pos[o3] = cx + (pos[o3] - cx) * s; pos[o3 + 1] = cy + (pos[o3 + 1] - cy) * s; pos[o3 + 2] = cz + (pos[o3 + 2] - cz) * s; }
    }
    while (k < K && it === frameAt(k)) { record(it); k++; }
  }
  return { frames, stats, area0: av0.area, volume0: av0.volume };
}
