// From raw runs to clean time courses: one reference volume for all runs, head motion, alignment to the T1, slice
// timing, and one single resampling that does all of it at once. Nothing is smoothed here.
import { Tracker, toAnatomy, resliceInto, unrigid } from './align.js';
import { mul4, inv4, apply4, eye4 } from './mat.js';

const cubic = (t) => { const u = t * t, v = u * t; return [-0.5 * v + u - 0.5 * t, 1.5 * v - 2.5 * u + 1, -1.5 * v + 2 * u + 0.5 * t, 0.5 * v - 0.5 * u]; };

export class Prep {
  // anat, edge: from edge.js
  constructor(anat, edge) { this.anat = anat; this.edge = edge; this.runs = []; }
  // series: readSeries() output. info: { name, tr, sliceTimes (s, one per slice along the third axis) }
  add(series, info = {}) {
    const n = series.dims[0] * series.dims[1] * series.dims[2], R = { name: info.name, dims: series.dims, affine: series.affine, frames: series.frames, tr: info.tr || series.tr, sliceTimes: info.sliceTimes || null, data: series.data, slope: series.slope, inter: series.inter, n };
    if (R.frames < 10) throw new Error(`${info.name || 'This file'} has ${R.frames} volume${R.frames === 1 ? '' : 's'}: not a functional run.`);
    if (this.runs.length && this.runs[0].dims.some((d, k) => d !== R.dims[k])) throw new Error(`${info.name || 'A run'} is ${R.dims.join(' × ')} voxels and the first run is ${this.runs[0].dims.join(' × ')}. All runs need the same grid.`);
    if (R.sliceTimes && R.sliceTimes.length !== R.dims[2]) R.sliceTimes = null; this.runs.push(R); return R;
  }
  vol(R, t) { const o = Float32Array.from(R.data.subarray(t * R.n, (t + 1) * R.n)); if (R.slope !== 1 || R.inter) for (let i = 0; i < o.length; i++) o[i] = o[i] * R.slope + R.inter; for (let i = 0; i < o.length; i++) if (!(o[i] === o[i])) o[i] = 0; return o; }
  // volume t as it would have looked had every slice been taken at the middle of the TR
  timed(R, t) {
    if (!R.sliceTimes) return this.vol(R, t); const o = new Float32Array(R.n), px = R.dims[0] * R.dims[1], D = R.data;
    for (let z = 0; z < R.dims[2]; z++) { const f = (R.tr / 2 - R.sliceTimes[z]) / R.tr, b = Math.floor(f), c = cubic(f - b), fr = [-1, 0, 1, 2].map(k => Math.max(0, Math.min(R.frames - 1, t + b + k)) * R.n + z * px); for (let i = 0; i < px; i++) { const v = c[0] * D[fr[0] + i] + c[1] * D[fr[1] + i] + c[2] * D[fr[2] + i] + c[3] * D[fr[3] + i]; o[z * px + i] = v === v ? v * R.slope + R.inter : 0; } }
    return o;
  }
  motion(progress = () => {}) {
    const F = this.runs[0], ref = this.vol(F, Math.floor(F.frames / 2)), T = this.tracker = new Tracker(ref, F.dims, F.affine), total = this.runs.reduce((s, r) => s + r.frames, 0), mean = new Float32Array(F.n), tmp = new Float32Array(F.n), all = Int32Array.from({ length: F.n }, (_, i) => i); let done = 0, k = 0;
    for (const R of this.runs) {
      const M0 = mul4(R.affine, inv4(F.affine)); let M = eye4(); R.M = []; R.motion = [];      // runs with other headers start from where those say they are
      const own = mul4(inv4(F.affine), R.affine), same = own.every((v, i) => Math.abs(v - (i % 5 ? 0 : 1)) < 1e-4); R.head = same ? null : M0;
      for (let t = 0; t < R.frames; t++) { M = T.find(this.vol(R, t), M); R.M.push(M); R.motion.push(unrigid(M, T.c)); if (t % 5 === 0) { resliceInto(this.vol(R, t), R.dims, F.affine, M, all, tmp, 0, 1); for (let i = 0; i < R.n; i++) mean[i] += tmp[i]; k++; } if (++done % 20 === 0) progress(`Following the head: ${R.name || 'run'}`, done / total); }
    }
    for (let i = 0; i < mean.length; i++) mean[i] = Math.max(0, mean[i] / k); this.mean = mean; return this.runs.map(r => r.motion);
  }
  align(progress = () => {}) { const F = this.runs[0]; this.fit = toAnatomy(this.mean, F.dims, F.affine, this.anat, this.edge, progress); this.M = this.fit.M; return this.fit; }
  // which voxels are brain: inside the T1's brain once carried over, and with signal
  brainVoxels() {
    const F = this.runs[0], [nx, ny, nz] = F.dims, A = this.anat, back = mul4(inv4(this.M), F.affine), s = Float32Array.from(this.mean).sort(), low = 0.18 * s[Math.floor(s.length * 0.98)], out = [], [ax, ay, az] = A.dims, r = Math.max(1, Math.round(1.5 / A.vox));
    for (let i = 0; i < F.n; i++) { if (this.mean[i] < low) continue; const w = apply4(back, i % nx, ((i / nx) | 0) % ny, (i / (nx * ny)) | 0), p = w.map((v, k) => Math.round((v - A.origin[k]) / A.vox)); let hit = false; for (let c = -r; c <= r && !hit; c += r) for (let b = -r; b <= r && !hit; b += r) for (let a = -r; a <= r && !hit; a += r) { const x = p[0] + a, y = p[1] + b, z = p[2] + c; if (x >= 0 && y >= 0 && z >= 0 && x < ax && y < ay && z < az && A.brain[x + ax * (y + ay * z)]) hit = true; } if (hit) out.push(i); }
    return Int32Array.from(out);
  }
  // the time courses of the voxels in `vox`: one Float32Array per run, voxel after voxel
  extract(vox, progress = () => {}) {
    const F = this.runs[0], total = this.runs.reduce((s, r) => s + r.frames, 0); let done = 0;
    return this.runs.map(R => { const Y = new Float32Array(vox.length * R.frames); for (let t = 0; t < R.frames; t++) { resliceInto(this.timed(R, t), R.dims, F.affine, R.M[t], vox, Y, t, R.frames); if (++done % 10 === 0) progress(`Resampling ${R.name || 'run'}`, done / total); } return Y; });
  }
}
