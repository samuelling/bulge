// Brain and skull surfaces from the segmentation.
import { edtSq, blur, fillHoles, largestComponent } from './volume.js';
import { growBall } from './topo.js';
import { marchingCubes } from './mc.js';
import { adjacency, largestPiece, taubin, eulerCharacteristic, areaVolume, curvature } from './mesh.js';

export const SURF_DEFAULTS = {
  surfMm: 1.4,         // grid spacing for the brain surface (smaller = more folds, more vertices, more time)
  sulcus: 0.62,        // 0 = threshold at CSF, 1 = at grey matter; higher opens the sulci wider
  deepFillMm: 22,      // everything deeper than this under the hull is solid (ventricles, deep nuclei)
  skullMm: 1.6,        // grid spacing for the displayed skull
};

// trilinear resample of a float volume onto a coarser grid
function downsample(F, dims, s) {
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

export function brainSurface(seg, userOpts = {}, progress = () => {}) {
  const o = { ...SURF_DEFAULTS, ...userOpts };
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
  const G = ds.data, gd = ds.dims, gn = G.length;

  progress('Mending the topology', 0.46);
  let cand = new Uint8Array(gn);
  for (let i = 0; i < gn; i++) cand[i] = G[i] > iso ? 1 : 0;
  cand = fillHoles(largestComponent(cand, gd).mask, gd);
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
