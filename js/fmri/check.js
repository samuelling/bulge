// The picture people judge the line-up by: three upright slices through the mean functional image, with the edge of the
// white matter drawn on them where the T1 has it. If the fit is good, the line runs along the folds of the blurry image.
import { mul4, inv4, apply4 } from './mat.js';
import { blur } from '../core/volume.js';

// mean: the first run's mean image; M: T1 mm -> that run's mm; anat: from edge.js; edge: its points on the white matter's edge
export function picture(mean, dims, affine, M, anat, edge) {
  const [nx, ny, nz] = dims, [ax, ay, az] = anat.dims, { vox, origin, brain, tissue } = anat, R = 2, T = mul4(inv4(affine), M), F = blur(anat.I, anat.dims, 0.8), iso = (tissue.GM + tissue.WM) / 2, out = tissue.CSF;
  for (let i = 0; i < F.length; i++) if (!brain[i]) F[i] = Math.min(F[i], out);
  const tri = (V, X, Y, Z, x, y, z, none) => { if (x < 0 || y < 0 || z < 0 || x > X - 1 || y > Y - 1 || z > Z - 1) return none; const a = Math.min(X - 2, x | 0), b = Math.min(Y - 2, y | 0), c = Math.min(Z - 2, z | 0), u = x - a, v = y - b, w = z - c, i = a + X * (b + Y * c), k = X * Y, m = (o) => (V[o] * (1 - u) + V[o + 1] * u) * (1 - v) + (V[o + X] * (1 - u) + V[o + X + 1] * u) * v; return m(i) * (1 - w) + m(i + k) * w; };
  const white = (p) => tri(F, ax, ay, az, (p[0] - origin[0]) / vox, (p[1] - origin[1]) / vox, (p[2] - origin[2]) / vox, out), epi = (p) => { const q = apply4(T, p[0], p[1], p[2]); return tri(mean, nx, ny, nz, q[0], q[1], q[2], 0); };
  // through the middle of the white matter, the side view well off the midline; as large as the brain and a little more
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], mid = [0, 0, 0], n = edge.p.length / 3; for (let i = 0; i < edge.p.length; i++) { const k = i % 3, v = edge.p[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; mid[k] += v / n; } for (let k = 0; k < 3; k++) { lo[k] -= 13; hi[k] += 13; }
  const bright = []; for (let i = 0; i < edge.p.length; i += 21) { const v = epi([edge.p[i], edge.p[i + 1], edge.p[i + 2]]); if (v > 0) bright.push(v); } bright.sort((a, b) => a - b); const mu = bright[bright.length >> 1] || 1, top = 1.62 * mu, base = 0.42 * mu;
  const pan = [[0, 1, 2, mid[2] + 4], [0, 2, 1, mid[1] - 8], [1, 2, 0, mid[0] + 24]].map(([h, v, s, at]) => {
    const W = Math.round((hi[h] - lo[h]) * R), H = Math.round((hi[v] - lo[v]) * R), im = new Uint8ClampedArray(W * H * 4), f = new Float32Array(W * H), p = [0, 0, 0]; p[s] = at;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { p[h] = lo[h] + (i + 0.5) / R; p[v] = hi[v] - (j + 0.5) / R; const o = j * W + i, g = 225 * Math.max(0, (epi(p) - base) / (top - base)); f[o] = white(p) - iso; im[4 * o] = im[4 * o + 1] = im[4 * o + 2] = g; im[4 * o + 3] = 255; }
    // how far each pixel is from the line, from the field and its slope: a smooth line of the same width everywhere
    const least = 0.025 * (tissue.WM - tissue.GM); for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const o = j * W + i, g = Math.hypot(f[o + 1] - f[o - 1], f[o + W] - f[o - W]) / 2; if (g < least) continue; const a = Math.max(0, Math.min(1, 1.7 - Math.abs(f[o]) / g)); if (!a) continue; for (const [k, c] of [[0, 255], [1, 74], [2, 92]]) im[4 * o + k] = im[4 * o + k] * (1 - a) + c * a; }
    return { W, H, im };
  });
  // from above on the left; from behind and from the side on the right
  const gap = 8, [A, B, C] = pan, W = A.W + gap + Math.max(B.W, C.W), H = Math.max(A.H, B.H + gap + C.H), data = new Uint8ClampedArray(W * H * 4), put = (q, x, y) => { for (let j = 0; j < q.H; j++) data.set(q.im.subarray(j * q.W * 4, (j + 1) * q.W * 4), 4 * ((j + y) * W + x)); }; for (let i = 3; i < data.length; i += 4) data[i] = 255;
  const wide = Math.max(B.W, C.W); put(A, 0, (H - A.H) >> 1); put(B, A.W + gap + ((wide - B.W) >> 1), (H - B.H - C.H - gap) >> 1); put(C, A.W + gap + ((wide - C.W) >> 1), ((H - B.H - C.H - gap) >> 1) + B.H + gap); return { w: W, h: H, data };
}
