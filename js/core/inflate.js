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
//                When the surface is back to its folded area and the cortex has spread, that is the
//                area-preserving inflation of fMRI figures (stats mark that keyframe). After it the
//                run goes on as an overinflated balloon: the bulges outside swell and the sheet thins.
//                Each exit's bulge is tracked: it is steered toward its share of the area, bulges
//                that meet flatten against each other, and the eyeballs are pushed out ahead of the
//                ones that come through the orbits.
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
  flow: 1,          // how much of the area imbalance each flow solve tries to remove
  flowSpeed: 1.6,     // mm per step, the fastest any cortex travels along the surface
  wallRoom: 1.1,      // cortex inside the skull is never credited with covering more than this many times its wall
  flowTail: 0.995,    // the share of the cortex that is kept under that speed by slowing everything; the rest is clipped
  flowSmooth: 2,     // averaging passes over the flow field
  margin: 0.9,        // mm kept between cortex and bone
  settle: 0.002,      // the area-preserving part ends when less than this share of the cortex leaves per keyframe
  areaTarget: 1.0,    // the area-preserving stretch of the run ends at this multiple of the folded area
  over: 1.55,         // then the bulges swell until the surface is this multiple of its folded area (1 = stop there)
  overSteps: 110,     // steps that takes
  overFrames: 14,     // keyframes it gets
  overFlow: 0.9,      // share of the cortex flow that stays on while it does
  iron: 3,            // passes per step of the stiffness that irons pleats out of the free bulges
  round: 2,           // passes per step of plain smoothing that round the free bulges off as they swell
  sag: 0.035,         // mm per step a free bulge sinks under its own weight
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
// Returns the area the sheet would have if what is still inside the skull were ironed flat against it:
// triangles with all corners flagged `inn` count for their shadow on the averaged surface, by weight w.
function normalsAndArea(pos, tri, nrm, area, ns, bad, inn, w = 0) {
  let out = 0, inside = 0;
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
        if (inn && inn[ia] && inn[ib] && inn[ic]) inside += (1 - w) * ar + w * (cos > 0 ? ar * cos : 0); else out += ar;
      }
    }
    area[ia] += ar; area[ib] += ar; area[ic] += ar;
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.sqrt(nrm[i] * nrm[i] + nrm[i + 1] * nrm[i + 1] + nrm[i + 2] * nrm[i + 2]) || 1;
    nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l;
  }
  return [inside / 2, out / 2];
}

// share of the outside area each exit's bulge is steered toward
const SHARE = { 'left orbit': 0.25, 'right orbit': 0.25, 'nose': 0.12, 'foramen magnum': 0.2, 'left ear': 0.09, 'right ear': 0.09, 'left back': 0.35, 'right back': 0.35 };

export function inflate(mesh, sdf, cavity, depth, userOpts = {}, onFrame = () => {}, anatomy = {}) {
  const o = { ...SIM_DEFAULTS, ...userOpts };
  const { tri, adj } = mesh, { push, tension, slide, margin } = o;
  const pos = Float32Array.from(mesh.pos);
  const nV = pos.length / 3;
  const { start, nbr } = adj;
  const [nx, ny, nz] = sdf.dims, nxy = nx * ny, inv = 1 / sdf.vox;
  const q = quantiser(sdf.dims, sdf.vox);
  const bone = makeSampler(sdf, 1 / SDF_SCALE, 10), g = bone.g;
  const deep = makeSampler(depth, 1 / depth.scale, 0), dg = deep.g;

  const nrm = new Float32Array(nV * 3), ns = new Float32Array(nV * 3), tmp = new Float32Array(nV * 3);
  const area = new Float32Array(nV), area0 = new Float32Array(nV), bad = new Uint8Array(nV), inn = new Uint8Array(nV).fill(1);
  // distance to bone and the direction of the nearest bone, from each vertex's last collision test
  const clear = new Float32Array(nV).fill(10), wall = new Float32Array(nV * 3);
  // flow solve
  const phi = new Float32Array(nV), rhs = new Float32Array(nV), rr = new Float32Array(nV), pp = new Float32Array(nV), Ap = new Float32Array(nV);
  const vel = new Float32Array(nV * 3), speed = new Float32Array(nV), tmpFlag = new Uint8Array(nV);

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

  // ---- bulges: connected patches of cortex outside the cavity, one per exit ----
  const exits = (anatomy.exits || []).filter(e => e.gate).map(e => ({ name: e.name, gate: e.gate.map(v => v * sdf.vox), share: SHARE[e.name] || 0.1 }));
  const label = new Int8Array(nV).fill(-1), queue = new Int32Array(nV), que2 = new Int32Array(nV);
  const bulges = exits.map(e => ({ name: e.name, share: e.share, area: 0, n: 0, c: [0, 0, 0], r: 0, push: 1 }));
  let nList = 0; const list = new Int32Array(nV);      // the vertices that carry a label
  const mapBulges = () => {
    label.fill(-1); nList = 0;
    for (const b of bulges) { b.area = 0; b.n = 0; b.c = [0, 0, 0]; b.r = 0; }
    if (!bulges.length) return;
    const out = tmpFlag;
    for (let i = 0; i < nV; i++) out[i] = isOutside(i);
    for (let s0 = 0; s0 < nV; s0++) {
      if (!out[s0]) continue;
      let head = 0, tail = 0; queue[tail++] = s0; out[s0] = 0;
      const near = new Float64Array(exits.length).fill(1e9), seed = new Int32Array(exits.length).fill(-1);
      while (head < tail) {
        const i = queue[head++], o3 = i * 3;
        for (let e = 0; e < exits.length; e++) {
          const g0 = exits[e].gate, dx = pos[o3] - g0[0], dy = pos[o3 + 1] - g0[1], dz = pos[o3 + 2] - g0[2], d = dx * dx + dy * dy + dz * dz;
          if (d < near[e]) { near[e] = d; seed[e] = i; }
        }
        for (let k2 = start[i]; k2 < start[i + 1]; k2++) { const j = nbr[k2]; if (out[j]) { out[j] = 0; queue[tail++] = j; } }
      }
      if (tail < 12) continue;
      // cortex that has come out of several neighbouring holes can be one connected patch: share it out
      // by which hole each vertex is nearest along the surface
      let be = 0; for (let e = 1; e < exits.length; e++) if (near[e] < near[be]) be = e;
      const seeds = []; for (let e = 0; e < exits.length; e++) if (e === be || near[e] < 64) seeds.push(e);
      if (seeds.length > 1) {
        for (let q2 = 0; q2 < tail; q2++) label[queue[q2]] = -2;
        let h2 = 0, t2 = 0;
        for (const e of seeds) if (label[seed[e]] === -2) { label[seed[e]] = e; que2[t2++] = seed[e]; }
        while (h2 < t2) { const i = que2[h2++]; for (let k2 = start[i]; k2 < start[i + 1]; k2++) { const j = nbr[k2]; if (label[j] === -2) { label[j] = label[i]; que2[t2++] = j; } } }
      } else for (let q2 = 0; q2 < tail; q2++) label[queue[q2]] = be;
      for (let q2 = 0; q2 < tail; q2++) {
        const i = queue[q2], o3 = i * 3, b = bulges[label[i]]; list[nList++] = i;
        b.area += area[i] / 6;
        if (clear[i] > 3) { b.n++; b.c[0] += pos[o3]; b.c[1] += pos[o3 + 1]; b.c[2] += pos[o3 + 2]; b.r += area[i] / 6; }
      }
    }
    let tot = 0, sh = 0;
    for (const b of bulges) { tot += b.area; sh += b.share; if (b.n) for (let k = 0; k < 3; k++) b.c[k] /= b.n; b.r = Math.sqrt(b.r / (4 * Math.PI)); }
    for (const b of bulges) { const want = tot * b.share / sh; b.push = tot > 0 ? Math.max(phase ? 0 : 0.6, Math.min(1.8, 1 + 1.5 * (want - b.area) / (want + 1))) : 1; }
  };

  // Bulges that meet press on each other where they meet: each vertex near another bulge remembers the
  // closest bit of it and stays on its own side of that. (Buckets of 8 mm, searched every few steps.)
  const touch = new Int32Array(nV).fill(-1), next = new Int32Array(nV), HASH = 1 << 15, bucket = new Int32Array(HASH), REACH = 8;
  const key = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (HASH - 1);
  const findTouch = () => {
    touch.fill(-1); bucket.fill(-1);
    let kinds = 0; for (const b of bulges) if (b.n > 10) kinds++;
    if (kinds < 2) return;
    for (let q2 = 0; q2 < nList; q2++) { const i = list[q2], h = key(Math.floor(pos[3 * i] / REACH), Math.floor(pos[3 * i + 1] / REACH), Math.floor(pos[3 * i + 2] / REACH)); next[i] = bucket[h]; bucket[h] = i; }
    for (let q2 = 0; q2 < nList; q2++) {
      const i = list[q2]; if (clear[i] < margin + 1) continue;
      const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2], cx = Math.floor(x / REACH), cy = Math.floor(y / REACH), cz = Math.floor(z / REACH);
      let bd = REACH * REACH, bj = -1;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (let j = bucket[key(cx + a, cy + b, cz + c)]; j >= 0; j = next[j]) {
        if (label[j] === label[i]) continue;
        const dx = pos[3 * j] - x, dy = pos[3 * j + 1] - y, dz = pos[3 * j + 2] - z, d = dx * dx + dy * dy + dz * dz;
        if (d < bd && nrm[3 * i] * nrm[3 * j] + nrm[3 * i + 1] * nrm[3 * j + 1] + nrm[3 * i + 2] * nrm[3 * j + 2] < 0.3) { bd = d; bj = j; }
      }
      touch[i] = bj;
    }
  };

  // ---- eyeballs: rigid balls that the orbit bulges push out ahead of them ----
  const eyes = (anatomy.eyeballs || []).map(e => {
    const l = Math.hypot(...e.axis);
    const c = e.c.map(v => v * sdf.vox);
    return { p: c.slice(), p0: c, a: e.axis.map(v => v / l), g: [0, 1, 0], r: e.r * sdf.vox, name: e.sgn < 0 ? 'left orbit' : 'right orbit', hit: [0, 0, 0], w: 0, n: 0 };
  });
  const moveEyes = () => {
    for (const e of eyes) {
      const b = bulges.find(x => x.name === e.name);
      const gone = (e.p[0] - e.p0[0]) * e.a[0] + (e.p[1] - e.p0[1]) * e.a[1] + (e.p[2] - e.p0[2]) * e.a[2];
      const free = Math.max(0, Math.min(1, (gone - 10) / 14));          // 0 in the socket, 1 well clear of it
      if (e.w > 0) {
        // it goes as fast as it is being squeezed, not as fast as the pushes add up to: a ball gripped
        // evenly all round would otherwise sit there and plug the socket
        const hl = Math.hypot(...e.hit) || 1, sp = Math.min(1.1, 2.2 * e.w / e.n), d = [0, 1, 2].map(k => e.a[k] * (1 - 0.75 * free) + e.hit[k] / hl * free), dl = Math.hypot(...d) || 1;
        for (let k = 0; k < 3; k++) e.p[k] += sp * d[k] / dl;
      } else if (b && b.n > 30 && free > 0) {
        // stay in touch with the balloon
        const v = [b.c[0] - e.p[0], b.c[1] - e.p[1], b.c[2] - e.p[2]], d = Math.hypot(...v) || 1;
        for (let k = 0; k < 3; k++) e.p[k] += 0.35 * free * v[k] / d;
      }
      e.p[2] -= 0.05 * free;                                            // and it slides down the front
      if (b && b.n > 30 && free > 0) {
        const v = [e.p[0] - b.c[0], e.p[1] - b.c[1], e.p[2] - b.c[2]], d = Math.hypot(...v) || 1;
        for (let k = 0; k < 3; k++) e.g[k] += 0.05 * free * (v[k] / d - e.g[k]);
        const l = Math.hypot(...e.g) || 1; for (let k = 0; k < 3; k++) e.g[k] /= l;
      }
      e.hit = [0, 0, 0]; e.w = 0; e.n = 0;
    }
  };

  const isOutside = (i) => {
    const x = Math.round(pos[i * 3] * inv), y = Math.round(pos[i * 3 + 1] * inv), z = Math.round(pos[i * 3 + 2] * inv);
    return (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz || !cavity[x + nx * y + nxy * z]) ? 1 : 0;
  };

  // graph Laplacian: (L x)_i = deg_i x_i - sum_j x_j
  const lap = (x, out) => {
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1];
      if (cut) { let s = 0; for (let k = a; k < b; k++) if (!cut[k]) s += x[i] - x[nbr[k]]; out[i] = s; continue; }
      let s = 0; for (let k = a; k < b; k++) s += x[nbr[k]];
      out[i] = (b - a) * x[i] - s;
    }
  };
  // The holes at the back lie across the stream of cortex that runs down the inside of the skull to the big opening
  // underneath. Left alone, cortex would ride out over the bulge and in again below, and what sat behind the hole would
  // be the first to go. So those bulges are fed evenly all round the rim: as much as they are short of, the same for
  // every edge across it, and never back in. What was behind the hole ends up at the tip.
  const hold = exits.map(e => / back$/.test(e.name)), cut = hold.some(Boolean) ? new Uint8Array(nbr.length) : null;
  const feedRims = () => {
    cut.fill(0); const H = exits.length, need = new Float64Array(H), edges = new Int32Array(H), n = new Int32Array(H), rim = [];
    for (let q2 = 0; q2 < nList; q2++) {
      const i = list[q2], e = label[i]; if (!hold[e]) continue; need[e] -= rhs[i]; n[e]++;
      for (let k = start[i]; k < start[i + 1]; k++) { const j = nbr[k]; if (label[j] >= 0 && hold[label[j]]) continue; cut[k] = 1; for (let m = start[j]; m < start[j + 1]; m++) if (nbr[m] === i) { cut[m] = 1; break; } edges[e]++; rim.push(i, j); }
    }
    for (let r = 0; r < rim.length; r += 2) { const e = label[rim[r]], f = Math.max(0, need[e]) / edges[e]; rhs[rim[r]] += f; rhs[rim[r + 1]] -= f; }
    // cut off from each other, the parts have to balance on their own
    let rest = 0, m = 0; for (let i = 0; i < nV; i++) { const e = label[i]; if (e >= 0 && hold[e]) { if (need[e] < 0 || !edges[e]) rhs[i] += need[e] / n[e]; } else { rest += rhs[i]; m++; } }
    rest /= m; for (let i = 0; i < nV; i++) if (!(label[i] >= 0 && hold[label[i]])) rhs[i] -= rest;
  };

  // Where is there too much cortex per unit of surface, and where too little? Solve for the potential
  // whose downhill direction carries cortex from the one to the other, and turn it into a velocity.
  let spread = 0;
  let flowNow = o.flow;
  const solveFlow = (iters) => {
    let sm = 0, sa = 0;
    for (let i = 0; i < nV; i++) { if (area[i] < 0) area[i] = 0; sm += area0[i]; sa += area[i]; }
    const rho = sm / sa;
    let dev = 0;
    for (let i = 0; i < nV; i++) { rhs[i] = area0[i] - rho * area[i]; dev += Math.abs(rhs[i]); }
    spread = dev / sm;
    // conjugate gradients, warm-started from the last potential
    if (cut) feedRims();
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
    const kappa = flowNow / (3.46 * rho);
    for (let i = 0; i < nV; i++) {
      const a = start[i], b = start[i + 1], o3 = i * 3;
      const px = pos[o3], py = pos[o3 + 1], pz = pos[o3 + 2], f0 = phi[i];
      let gx = 0, gy = 0, gz = 0, w = 0;
      for (let k = a; k < b; k++) {
        if (cut && cut[k]) continue;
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
        let n1 = 1;
        for (let k = a; k < b; k++) { if (cut && cut[k]) continue; const j = nbr[k] * 3; sx += vel[j]; sy += vel[j + 1]; sz += vel[j + 2]; n1++; }
        const d = 1 / n1;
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
    const hi = sample[Math.floor(sample.length * o.flowTail)] || 0;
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
  let total = av0.area, phase = 0;
  const frames = [], stats = [];
  const when = new Uint8Array(nV).fill(255);          // the keyframe each vertex got out at (and stayed out)
  const record = (it) => {
    const av = areaVolume(pos, tri);
    let out = 0, all = 0;
    for (let i = 0; i < nV; i++) { all += area0[i]; if (isOutside(i)) { out += area0[i]; if (when[i] === 255) when[i] = frames.length; } else when[i] = 255; }
    const st = { iter: it, area: av.area, envelope: total, volume: av.volume, outside: out / all, spread, over: phase };
    if (eyes.length) st.eyes = eyes.map(e => ({ p: e.p.map(v => +v.toFixed(2)), g: e.g.map(v => +v.toFixed(3)), r: e.r }));
    if (bulges.length) st.bulges = bulges.map(b => +b.area.toFixed(0));
    const f = quantise(pos, q);
    frames.push(f); stats.push(st);
    onFrame(f, st, frames.length - 1);
    return st;
  };
  record(0);

  let it = 0, k = 1, settled = 0, lastOut = 0;
  const frameAt = (j) => Math.round(j * o.frameLin + j * j * o.frameQuad);
  const maxIter = frameAt(o.maxFrames - 1);
  const goal1 = av0.area * o.areaTarget;
  let goal = goal1, itOver = 0, kOver = 0;
  const overTo = Math.max(o.over, o.areaTarget), hasOver = overTo > o.areaTarget + 0.01 && o.overSteps > 0;
  while (true) {
    if (!phase && it >= maxIter) { if (!hasOver) break; phase = 1; itOver = it; }
    if (phase) {
      const u = Math.min(1, (it - itOver) / o.overSteps);
      goal = av0.area * (o.areaTarget + (overTo - o.areaTarget) * u);
      flowNow = o.flow * o.overFlow;               // less sliding, so the sheet stretches where it swells
      if (it - itOver >= o.overSteps + 6) break;
    }
    const ironed = normalsAndArea(pos, tri, nrm, area, ns, bad, inn, Math.min(1, it / 40));
    diffuseNormals(0.015);
    if (it % 3 === 0) {
      // the area that counts: the bulges, plus the wall that the rest covers. Cortex still folded up inside
      // must not use up the allowance, or the bulges stop before the brain has unfolded
      const u = Math.min(1, it / 80), room = (anatomy.wall || 1e9) * o.wallRoom;
      total = ironed[1] + Math.min(ironed[0], room + (1 - u) * av0.area);
      solveFlow(it < 4 ? 60 : 24);
      if (it % 6 === 0) { mapBulges(); for (let i = 0; i < nV; i++) inn[i] = label[i] < 0 ? 1 : 0; }
      findTouch();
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
      const lb = label[i], bl = outside && lb >= 0 ? bulges[lb] : null;
      let pr = push * (outside ? grow * (bl ? bl.push : 1) * (phase ? 2.4 : cl < 4 ? 1.7 : cl > 8 ? 0.8 : 1.7 - 0.9 * (cl - 4) / 4) : 1);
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
      const tn = bad[i] ? 1 : outside ? 0.55 : tension, ts = bad[i] ? 1 : outside ? 0.5 : slide;
      // inside the braincase, close to bone, press straight at it: any sideways component would make the
      // lining creep and crumple. Outside, bone is just an obstacle: a balloon slides off a cheekbone
      if (cl < 2 && !outside) {
        const w0 = wall[o3], w1 = wall[o3 + 1], w2 = wall[o3 + 2];
        if (w0 * w0 + w1 * w1 + w2 * w2 > 0.25) {
          // ...but only where the sheet lies flat on it: the front of a bulge threading a hole faces down
          // the hole, and pressing that at the rim would jam it there
          const flat = -(n0 * w0 + n1 * w1 + n2 * w2), wf = flat <= 0.35 ? 0 : flat >= 0.75 ? 1 : (flat - 0.35) / 0.4;
          const w = (cl <= 0.5 ? 1 : (2 - cl) / 1.5) * wf;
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
      if (outside && cl > 4) dz -= o.sag;
      // rigid skull; long moves are walked so thin bone is never skipped
      let x = px + dx, y = py + dy, z = pz + dz;
      if (bl) {
        for (let e = 0; e < eyes.length; e++) {
          const E = eyes[e];
          const ex = x - E.p[0], ey = y - E.p[1], ez = z - E.p[2], R = E.r + 0.8, d2 = ex * ex + ey * ey + ez * ez;
          if (d2 < R * R) {
            const d1 = Math.sqrt(d2) || 1, pen = R - d1, f = pen / d1;
            x += ex * f; y += ey * f; z += ez * f;
            E.hit[0] -= ex * f * pen; E.hit[1] -= ey * f * pen; E.hit[2] -= ez * f * pen; E.w += pen; E.n++;
          }
        }
        if (touch[i] >= 0) {
          const j = touch[i] * 3, a0 = nrm[j], a1 = nrm[j + 1], a2 = nrm[j + 2], s = (x - pos[j]) * a0 + (y - pos[j + 1]) * a1 + (z - pos[j + 2]) * a2;
          if (s < 0.8 && s > -9) { const m = Math.min(1.2, (0.8 - s) * 0.5); x += a0 * m; y += a1 * m; z += a2 * m; }
        }
        dx = x - px; dy = y - py; dz = z - pz;
      }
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
    // Free bulges are ironed with a bending stiffness: each vertex moves by how much its offset from its
    // neighbours differs from theirs. That takes out pleats and leaves a sphere alone, where plain
    // smoothing would squeeze it back through the hole it came out of.
    if (it > 12) for (let pass = 0; pass < o.iron; pass++) {
      for (let q2 = 0; q2 < nList; q2++) {
        const i = list[q2], a = start[i], b = start[i + 1], o3 = i * 3;
        let sx = 0, sy = 0, sz = 0;
        for (let k2 = a; k2 < b; k2++) { const j = nbr[k2] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
        const d = 1 / (b - a || 1);
        tmp[o3] = sx * d - pos[o3]; tmp[o3 + 1] = sy * d - pos[o3 + 1]; tmp[o3 + 2] = sz * d - pos[o3 + 2];
      }
      for (let q2 = 0; q2 < nList; q2++) {
        const i = list[q2];
        if (clear[i] < margin + 1) continue;
        const a = start[i], b = start[i + 1], o3 = i * 3;
        let sx = 0, sy = 0, sz = 0, c = 0;
        for (let k2 = a; k2 < b; k2++) { const j = nbr[k2]; if (label[j] < 0) continue; sx += tmp[j * 3]; sy += tmp[j * 3 + 1]; sz += tmp[j * 3 + 2]; c++; }
        if (c < 3) continue;
        pos[o3] += 0.3 * (tmp[o3] - sx / c); pos[o3 + 1] += 0.3 * (tmp[o3 + 1] - sy / c); pos[o3 + 2] += 0.3 * (tmp[o3 + 2] - sz / c);
      }
    }
    // while they swell, tension wins over everything else: out in the open a balloon is round
    if (phase && o.round > 0) for (let pass = 0; pass < o.round; pass++) {
      for (let q2 = 0; q2 < nList; q2++) {
        const i = list[q2], a = start[i], b = start[i + 1], o3 = i * 3;
        let sx = 0, sy = 0, sz = 0;
        for (let k2 = a; k2 < b; k2++) { const j = nbr[k2] * 3; sx += pos[j]; sy += pos[j + 1]; sz += pos[j + 2]; }
        const d = 1 / (b - a || 1);
        let dx = sx * d - pos[o3], dy = sy * d - pos[o3 + 1], dz = sz * d - pos[o3 + 2];
        // the neck, where the sheet comes through the hole, keeps its pleats; against bone it may slide, not sink in
        const G = exits[label[i]].gate, far = Math.hypot(pos[o3] - G[0], pos[o3 + 1] - G[1], pos[o3 + 2] - G[2]);
        const w = Math.max(0, Math.min(1, (far - 12) / 14)) * 0.6;
        if (clear[i] < margin + 2) { const into = dx * wall[o3] + dy * wall[o3 + 1] + dz * wall[o3 + 2]; if (into < 0) { dx -= into * wall[o3]; dy -= into * wall[o3 + 1]; dz -= into * wall[o3 + 2]; } }
        tmp[o3] = pos[o3] + w * dx; tmp[o3 + 1] = pos[o3 + 1] + w * dy; tmp[o3 + 2] = pos[o3 + 2] + w * dz;
      }
      for (let q2 = 0; q2 < nList; q2++) { const o3 = list[q2] * 3; pos[o3] = tmp[o3]; pos[o3 + 1] = tmp[o3 + 1]; pos[o3 + 2] = tmp[o3 + 2]; }
    }
    moveEyes();
    it++;
    if (phase) {
      const at = Math.round((kOver + 1) * o.overSteps / o.overFrames);
      if (it - itOver === at && kOver < o.overFrames) { record(it); kOver++; }
      continue;
    }
    if (it === frameAt(k)) {
      const st = record(it); k++;
      // done when the surface has its area back and cortex has all but stopped leaving the skull
      settled = (total >= goal * 0.985 && Math.abs(st.outside - lastOut) < o.settle) ? settled + 1 : 0;
      lastOut = st.outside;
      if (settled >= 2) { if (!hasOver) break; phase = 1; itOver = it; }
    }
  }
  // who: the exit whose bulge each vertex ends up in, -1 for what stays inside
  mapBulges(); const who = Int8Array.from(label, (l, i) => when[i] === 255 ? -1 : l);
  return { frames, stats, quant: q, area0: av0.area, volume0: av0.volume, who, when };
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
    const f = q.keep ? null : quantise(pos, q); if (q.keep) q.keep.push(pos.slice());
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
  if (q.keep) flattenHorns(q.keep, mesh, stats);
  return { frames, stats, area0: av0.area, volume0: av0.volume };
}

// The same for two hemispheres, each about its own middle. As they round out they are moved apart, just far
// enough that their inner faces never pass through each other. Vertices of the left come first in every frame.
export function inflatePair(sides, q, userOpts = {}, onFrame = () => {}) {
  const runs = sides.map(m => { const pos = []; const r = inflateFree(m, { ...q, keep: pos }, userOpts); return { ...r, pos }; });
  const K = runs[0].frames.length, nL = sides[0].pos.length, n = nL + sides[1].pos.length, frames = [], stats = [];
  for (let k = 0; k < K; k++) {
    const A = runs[0].pos[k], B = runs[1].pos[k], apart = k ? overlap(A, B) + 0.6 * Math.min(1, k / 4) : 0;
    for (let i = 0; i < A.length; i += 3) A[i] -= apart / 2; for (let i = 0; i < B.length; i += 3) B[i] += apart / 2;
    const f = new Int16Array(n); f.set(quantise(A, q), 0); f.set(quantise(B, q), nL);
    const a = runs[0].stats[k], b = runs[1].stats[k], st = { iter: a.iter, area: a.area + b.area, volume: a.volume + b.volume, outside: 0 };
    frames.push(f); stats.push(st); onFrame(f, st, k);
  }
  return { frames, stats, area0: runs[0].area0 + runs[1].area0, volume0: runs[0].volume0 + runs[1].volume0 };
}
// how far the right edge of A reaches past the left edge of B, seen from the side, mm
function overlap(A, B) {
  const c = 2.5, W = 160, a = new Float32Array(W * W).fill(-1e9), b = new Float32Array(W * W).fill(1e9);
  const cell = (p, i) => { const y = Math.round(p[i + 1] / c) + 20, z = Math.round(p[i + 2] / c) + 20; return y < 1 || z < 1 || y > W - 2 || z > W - 2 ? -1 : y + W * z; };
  for (let i = 0; i < A.length; i += 3) { const k = cell(A, i); if (k >= 0 && A[i] > a[k]) a[k] = A[i]; }
  for (let i = 0; i < B.length; i += 3) { const k = cell(B, i); if (k >= 0 && B[i] < b[k]) b[k] = B[i]; }
  let o = -1e9; for (let k = 0; k < a.length; k++) if (a[k] > -1e8 && b[k] < 1e8 && a[k] - b[k] > o) o = a[k] - b[k];
  return Math.max(0, o);
}

// A stub of vein or nerve left on the surface comes out of the smoothing as a spike. Whatever still stands off the
// inflated surface by much more than the surface itself curves is let down into it, a little more in every frame.
function flattenHorns(pos, mesh, stats) {
  const { tri, adj } = mesh, { start, nbr } = adj, last = pos[pos.length - 1], nV = last.length / 3, K = pos.length;
  const relax = (p, list) => { const t = p.slice(); for (let it = 0; it < 200; it++) for (const i of list) { let x = 0, y = 0, z = 0; for (let k = start[i]; k < start[i + 1]; k++) { const j = 3 * nbr[k]; x += t[j]; y += t[j + 1]; z += t[j + 2]; } const d = 1 / (start[i + 1] - start[i] || 1), o = 3 * i, f = it > 190 ? 1 : 1.85; t[o] += f * (x * d - t[o]); t[o + 1] += f * (y * d - t[o + 1]); t[o + 2] += f * (z * d - t[o + 2]); } return t; };
  // Sharp: the surface within a centimetre has its middle well to one side of the point. On a ball of radius r that
  // is 25/r of the way, so 0.33 is a tip tighter than 8 mm; the poles of an inflated brain are twice as blunt.
  const on = new Uint8Array(nV), R = 10, c = 2.5, lo = [1e9, 1e9, 1e9], cells = new Map(); let m = 0;
  for (let i = 0; i < 3 * nV; i++) if (last[i] < lo[i % 3]) lo[i % 3] = last[i];
  const key = (x, y, z) => x + 256 * (y + 256 * z), at = (v, k) => Math.floor((v - lo[k]) / c) + 5;
  for (let t = 0; t < tri.length; t += 3) {
    const A = 3 * tri[t], B = 3 * tri[t + 1], C = 3 * tri[t + 2], u = [0, 1, 2].map(k => last[B + k] - last[A + k]), v = [0, 1, 2].map(k => last[C + k] - last[A + k]), w = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    const p = [0, 1, 2].map(k => (last[A + k] + last[B + k] + last[C + k]) / 3), q = key(at(p[0], 0), at(p[1], 1), at(p[2], 2)); let e = cells.get(q); if (!e) cells.set(q, e = [0, 0, 0, 0]); for (let k = 0; k < 3; k++) e[k] += w * p[k]; e[3] += w;
  }
  for (const e of cells.values()) for (let k = 0; k < 3; k++) e[k] /= e[3] || 1;
  for (let i = 0; i < nV; i++) {
    const x = last[3 * i], y = last[3 * i + 1], z = last[3 * i + 2], X = at(x, 0), Y = at(y, 1), Z = at(z, 2); let sx = 0, sy = 0, sz = 0, w = 0;
    for (let e = -4; e <= 4; e++) for (let f = -4; f <= 4; f++) for (let g = -4; g <= 4; g++) { const o = cells.get(key(X + g, Y + f, Z + e)); if (!o) continue; const a = o[0] - x, b = o[1] - y, d = o[2] - z; if (a * a + b * b + d * d > R * R) continue; sx += a * o[3]; sy += b * o[3]; sz += d * o[3]; w += o[3]; }
    if (w > 0 && Math.hypot(sx, sy, sz) / w > 0.33 * R) { on[i] = 1; m++; }
  }
  mesh.horns = m; if (!m || m > nV * 0.05) return;
  for (let r = 0; r < 8; r++) { const add = []; for (let i = 0; i < nV; i++) if (!on[i]) for (let k = start[i]; k < start[i + 1]; k++) if (on[nbr[k]]) { add.push(i); break; } for (const i of add) on[i] = 1; }
  const list = []; for (let i = 0; i < nV; i++) if (on[i]) list.push(i);
  for (let k = 1; k < K; k++) { const w = Math.min(1, 1.6 * k / (K - 1)), f = relax(pos[k], list), p = pos[k]; for (const i of list) for (let q = 0; q < 3; q++) p[3 * i + q] += w * (f[3 * i + q] - p[3 * i + q]); 
    // that took a little area away; the rest of the surface takes it up
    const g = Math.sqrt(stats[0].area / areaVolume(p, tri).area), c = [0, 0, 0]; for (let i = 0; i < p.length; i++) c[i % 3] += p[i] / nV; for (let i = 0; i < p.length; i++) p[i] = c[i % 3] + (p[i] - c[i % 3]) * g;
    const av = areaVolume(p, tri); stats[k].area = av.area; stats[k].volume = av.volume;
  }
}
