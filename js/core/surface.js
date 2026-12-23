// Brain and skull surfaces from the segmentation.
import { edtSq, blur, fillHoles, largestComponent, dilate, erode } from './volume.js';
import { growBall } from './topo.js';
import { marchingCubes } from './mc.js';
import { adjacency, largestPiece, taubin, eulerCharacteristic, areaVolume, curvature } from './mesh.js';

export const SURF_DEFAULTS = {
  surfMm: 1.4,         // grid spacing for the brain surface (smaller = more folds, more vertices, more time)
  sulcus: 0.62,        // 0 = threshold at CSF, 1 = at grey matter; higher opens the sulci wider
  areaCap: 1,          // see brainSurface; 0 turns it off
  deepFillMm: 22,      // everything deeper than this under the hull is solid (ventricles, deep nuclei)
  deepHemiMm: 20,      // the same for each hemisphere on its own (no skull)
  split: 1,            // with no skull: 1 two hemispheres without cerebellum and brainstem, 0 the whole brain in one piece
  skullMm: 1.6,        // grid spacing for the displayed skull
};

// trilinear resample of a float volume onto a coarser grid
export function downsample(F, dims, s) {
  if (Math.abs(s - 1) < 1e-6) return { data: F, dims };
  const [nx, ny, nz] = dims, nxy = nx * ny;
  const m = [Math.floor((nx - 1) / s) + 1, Math.floor((ny - 1) / s) + 1, Math.floor((nz - 1) / s) + 1];
  const out = new Float32Array(m[0] * m[1] * m[2]);
  let o = 0;
  for (let z = 0; z < m[2]; z++) {
    const fz = z * s, z0 = Math.min(nz - 2, Math.floor(fz)), tz = fz - z0;
    for (let y = 0; y < m[1]; y++) {
      const fy = y * s, y0 = Math.min(ny - 2, Math.floor(fy)), ty = fy - y0;
      for (let x = 0; x < m[0]; x++, o++) {
        const fx = x * s, x0 = Math.min(nx - 2, Math.floor(fx)), tx = fx - x0;
        const i = x0 + nx * y0 + nxy * z0;
        const a = F[i] * (1 - tx) + F[i + 1] * tx, b = F[i + nx] * (1 - tx) + F[i + nx + 1] * tx;
        const c = F[i + nxy] * (1 - tx) + F[i + nxy + 1] * tx, d = F[i + nxy + nx] * (1 - tx) + F[i + nxy + nx + 1] * tx;
        out[o] = (a * (1 - ty) + b * ty) * (1 - tz) + (c * (1 - ty) + d * ty) * tz;
      }
    }
  }
  return { data: out, dims: m };
}

// Veins crossing from the cortex to the dura come out as threads that inflate into horns. A thread is a
// piece too thin to survive a one-voxel erosion that is long for how little there is of it; the thin
// blades of narrow gyri are just as thin but have breadth, and stay.
function dropThreads(m, dims, vox) {
  const [nx, ny, nz] = dims, nxy = nx * ny, n = m.length, fat = dilate(erode(m, dims, 1), dims, 1.8), rest = new Uint8Array(n), st = new Int32Array(n);
  for (let i = 0; i < n; i++) rest[i] = m[i] && !fat[i] ? 1 : 0;
  for (let s = 0; s < n; s++) {
    if (!rest[s]) continue;
    let h = 0, t = 0; st[t++] = s; rest[s] = 0; const lo = [1e9, 1e9, 1e9], hi = [-1, -1, -1];
    while (h < t) {
      const i = st[h++], x = i % nx, y = ((i / nx) | 0) % ny, z = (i / nxy) | 0;
      if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z; if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z;
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const X = x + a, Y = y + b, Z = z + c; if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz) continue; const j = X + nx * Y + nxy * Z; if (rest[j]) { rest[j] = 0; st[t++] = j; } }
    }
    const len = Math.hypot(hi[0] - lo[0] + 1, hi[1] - lo[1] + 1, hi[2] - lo[2] + 1);
    if (len * vox > 6 && t / len < 3.2) for (let k = 0; k < t; k++) m[st[k]] = 0;
  }
}

// A sharp scan resolves sulci so deep that the brain has far more surface than the inflation can work out
// through a few holes, and it knots up inside. So the sulci are cut only as deep as keeps the folded area
// within `areaCap` of what goes with the size of the cavity.
export function brainSurface(seg, userOpts = {}, progress = () => {}) {
  const o = { ...SURF_DEFAULTS, ...userOpts };
  const cap = o.areaCap * 1000 * Math.pow(seg.stats.cavityMl, 2 / 3);
  let m;
  for (let su = o.sulcus; ; su -= 0.07) {
    m = traceCortex(seg, { ...o, sulcus: su }, progress); m.sulcus = su;
    if (!(o.areaCap > 0) || m.area <= cap || su < 0.2) return m;
  }
}

function traceCortex(seg, o, progress) {
  const { I, dims, vox, brain, hull, tissue } = seg;
  const n = I.length;
  const iso = tissue.CSF + o.sulcus * (tissue.GM - tissue.CSF);

  progress('Tracing the cortex', 0.40);
  // intensity field, pinned low outside the brain and high deep under the hull
  const F = blur(I, dims, 1);
  const hd = edtSq(hull, dims, true);
  const deep2 = (o.deepFillMm / vox) * (o.deepFillMm / vox);
  const hi = tissue.WM, lo = Math.min(tissue.CSF, iso - 20);
  // the cord is not cortex: stop the surface just below the foramen magnum
  const nxy = dims[0] * dims[1], zCut = seg.fm ? Math.round(seg.fm[2] - 5 / vox) : -1;
  for (let i = 0; i < n; i++) {
    if (!brain[i] || ((i / nxy) | 0) < zCut) F[i] = Math.min(F[i], lo);
    else if (hd[i] > deep2) F[i] = Math.max(F[i], hi);
    else if (F[i] > hi) F[i] = hi;
  }
  const s = o.surfMm / vox;
  const ds = downsample(F, dims, s);
  const G = ds.data, gd = ds.dims;

  progress('Mending the topology', 0.46);
  return meshField(G, gd, iso, hi, o, progress);
}

// The boundary of G > iso as one closed surface with the topology of a sphere, in mm.
export function meshField(G, gd, iso, hi, o, progress = () => {}) {
  const gn = G.length;
  let cand = new Uint8Array(gn);
  for (let i = 0; i < gn; i++) cand[i] = G[i] > iso ? 1 : 0;
  cand = fillHoles(largestComponent(cand, gd).mask, gd);
  dropThreads(cand, gd, o.surfMm);
  cand = largestComponent(cand, gd).mask;
  const dist = edtSq(cand, gd, true);
  const prio = new Uint8Array(gn);
  let seed = 0, best = -1;
  for (let i = 0; i < gn; i++) {
    if (!cand[i]) continue;
    const d = Math.sqrt(dist[i]);
    // thick tissue first; among equals, brighter first
    prio[i] = Math.min(255, Math.round(d * 12) + (G[i] > iso + 0.5 * (hi - iso) ? 1 : 0));
    if (d > best) { best = d; seed = i; }
  }
  const grown = growBall(cand, prio, gd, seed);
  let cut = 0;
  const eps = Math.max(2, 0.15 * (hi - iso));
  for (let i = 0; i < gn; i++) {
    if (grown.obj[i]) { if (G[i] < iso + eps) G[i] = iso + eps; }
    else { if (cand[i]) cut++; if (G[i] > iso - eps) G[i] = iso - eps; }
  }

  progress('Meshing the cortex', 0.54);
  let mesh = marchingCubes(G, gd, iso);
  mesh = largestPiece(mesh.pos, mesh.tri);
  const sc = o.surfMm;   // voxel index on the coarse grid -> mm in the cropped frame
  for (let i = 0; i < mesh.pos.length; i++) mesh.pos[i] *= sc;
  const adj = adjacency(mesh.tri, mesh.pos.length / 3);
  taubin(mesh.pos, adj, 6);
  const chi = eulerCharacteristic(mesh.tri, mesh.pos.length / 3);
  const av = areaVolume(mesh.pos, mesh.tri);
  // normalised so that +-1 is a firmly convex crown / firmly concave valley on any scan
  const curv = curvature(mesh.pos, mesh.tri, adj, 4);
  let mean = 0; for (let i = 0; i < curv.length; i++) mean += Math.abs(curv[i]);
  mean = (mean / curv.length || 1) * 2.5;
  for (let i = 0; i < curv.length; i++) curv[i] = Math.max(-1, Math.min(1, curv[i] / mean));
  return { pos: mesh.pos, tri: mesh.tri, adj, curv, euler: chi, area: av.area, volume: av.volume, cutVoxels: cut, pieces: mesh.pieces };
}

export function skullSurface(seg, userOpts = {}, progress = () => {}) {
  const o = { ...SURF_DEFAULTS, ...userOpts };
  const { dims, vox, skull } = seg;
  progress('Meshing the skull', 0.60);
  const F = blur(skull, dims, 2);
  const s = o.skullMm / vox;
  const ds = downsample(F, dims, s);
  let mesh = marchingCubes(ds.data, ds.dims, 0.5);
  for (let i = 0; i < mesh.pos.length; i++) mesh.pos[i] *= o.skullMm;
  const adj = adjacency(mesh.tri, mesh.pos.length / 3);
  taubin(mesh.pos, adj, 8);
  // the braincase gets far more smoothing than the face: at 1 mm its gentle curves come out in terraces
  if (seg.fm) {
    const nV = mesh.pos.length / 3, w = new Float32Array(nV), p = mesh.pos, t = new Float32Array(p.length), { start, nbr } = adj, z0 = (seg.fm[2] + 45) * vox, z1 = z0 + 20;
    for (let i = 0; i < nV; i++) w[i] = Math.max(0, Math.min(1, (p[3 * i + 2] - z0) / (z1 - z0)));
    for (let it = 0; it < 90; it++) {
      const f = it % 2 ? -0.505 : 0.5;
      for (let i = 0; i < nV; i++) { const o = 3 * i; if (!w[i]) { t[o] = p[o]; t[o + 1] = p[o + 1]; t[o + 2] = p[o + 2]; continue; } let x = 0, y = 0, z = 0; for (let k = start[i]; k < start[i + 1]; k++) { const j = 3 * nbr[k]; x += p[j]; y += p[j + 1]; z += p[j + 2]; } const d = 1 / (start[i + 1] - start[i] || 1), g = f * w[i]; t[o] = p[o] + g * (x * d - p[o]); t[o + 1] = p[o + 1] + g * (y * d - p[o + 1]); t[o + 2] = p[o + 2] + g * (z * d - p[o + 2]); }
      p.set(t);
    }
  }
  return { pos: mesh.pos, tri: mesh.tri };
}

// Signed distance to bone in mm (negative inside bone), int8 at 1/12 mm, clamped to about +-10 mm.
export const SDF_SCALE = 12;
export function skullSDF(seg, progress = () => {}) {
  const { dims, vox, skull } = seg;
  progress('Hardening the skull', 0.64);
  const n = skull.length;
  const out = new Int8Array(n);
  const d = edtSq(skull, dims, false);
  for (let i = 0; i < n; i++) if (!skull[i]) { const v = (Math.sqrt(d[i]) - 0.5) * vox * SDF_SCALE; out[i] = v > 127 ? 127 : v; }
  edtSq(skull, dims, true, d);
  for (let i = 0; i < n; i++) if (skull[i]) { const v = -(Math.sqrt(d[i]) - 0.5) * vox * SDF_SCALE; out[i] = v < -127 ? -127 : v; }
  return { data: out, dims, vox };
}

// Depth below the brain's hull in mm (0 outside it), as bytes at 0.25 mm. Its downhill direction is
// "out of the sulcus", which is where the inflation pushes cortex that is still folded in.
export function hullDepth(seg) {
  const { dims, vox, hull } = seg;
  const d = edtSq(hull, dims, true), out = new Uint8Array(hull.length);
  for (let i = 0; i < out.length; i++) if (hull[i]) { const v = Math.sqrt(d[i]) * vox * 4; out[i] = v > 255 ? 255 : v; }
  return { data: out, dims, vox, scale: 4 };
}

// Area of the inside of the braincase, mm2: all that the cortex left inside can cover once it is flat.
export function wallArea(seg) {
  const F = downsample(blur(seg.cavity, seg.dims, 2), seg.dims, 3 / seg.vox), m = marchingCubes(F.data, F.dims, 0.5);
  for (let i = 0; i < m.pos.length; i++) m.pos[i] *= 3;
  return areaVolume(m.pos, m.tri).area;
}
