// From a segmented T1: the points on the boundary between grey and white matter, with the way out of the white
// matter at each, in scanner mm. Only where the T1 shows a clean step, grey on one side and white on the other.
import { blur, dilate, largestComponent } from '../core/volume.js';
import { downsample } from '../core/surface.js';
import { marchingCubes } from '../core/mc.js';

export function anatomy(seg) {
  const near = dilate(seg.brain, seg.dims, 8 / seg.vox); return { I: seg.I, dims: seg.dims, vox: seg.vox, origin: seg.origin, brain: seg.brain, near, tissue: seg.tissue };
}
export function whiteEdge(seg, hind) {
  const { I, dims, vox, brain, origin, tissue } = seg, [nx, ny] = dims, nxy = nx * ny, F = blur(I, dims, 1), iso = (tissue.GM + tissue.WM) / 2, G = Float32Array.from(F);
  for (let i = 0; i < G.length; i++) if (!brain[i] || (hind && hind[i])) G[i] = Math.min(G[i], tissue.CSF);
  const s = 2 / vox, ds = downsample(G, dims, s), m = marchingCubes(ds.data, ds.dims, iso), p = [], n = [], at = (x, y, z) => { const a = Math.round(x), b = Math.round(y), c = Math.round(z), i = a + nx * b + nxy * c; return F[i] === undefined ? 0 : F[i]; };
  for (let i = 0; i < m.pos.length; i += 3) {
    const x = m.pos[i] * s, y = m.pos[i + 1] * s, z = m.pos[i + 2] * s; let gx = at(x - 1, y, z) - at(x + 1, y, z), gy = at(x, y - 1, z) - at(x, y + 1, z), gz = at(x, y, z - 1) - at(x, y, z + 1); const l = Math.hypot(gx, gy, gz); if (l < 0.15 * (tissue.WM - tissue.GM)) continue; gx /= l; gy /= l; gz /= l;
    const g = at(x + 1.8 / vox * gx, y + 1.8 / vox * gy, z + 1.8 / vox * gz), w = at(x - 1.8 / vox * gx, y - 1.8 / vox * gy, z - 1.8 / vox * gz), span = tissue.WM - tissue.GM;
    if (g < tissue.CSF + 0.55 * (tissue.GM - tissue.CSF) || g > tissue.GM + 0.45 * span || w < tissue.WM - 0.4 * span) continue;
    p.push(origin[0] + x * vox, origin[1] + y * vox, origin[2] + z * vox); n.push(gx, gy, gz);
  }
  return { p: Float64Array.from(p), n: Float64Array.from(n) };
}
