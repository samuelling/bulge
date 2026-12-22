// Voxel-grid utilities. Volumes are flat typed arrays indexed x + nx*(y + ny*z), axes R, A, S.

export function invertAffine(A) {
  const a = A[0], b = A[1], c = A[2], d = A[4], e = A[5], f = A[6], g = A[8], h = A[9], i = A[10];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!isFinite(det) || Math.abs(det) < 1e-12) throw new Error('This volume has a degenerate orientation matrix.');
  const r = [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ];
  const tx = A[3], ty = A[7], tz = A[11];
  const out = new Float64Array(16);
  for (let k = 0; k < 3; k++) {
    out[k * 4] = r[k * 3]; out[k * 4 + 1] = r[k * 3 + 1]; out[k * 4 + 2] = r[k * 3 + 2];
    out[k * 4 + 3] = -(r[k * 3] * tx + r[k * 3 + 1] * ty + r[k * 3 + 2] * tz);
  }
  out[15] = 1;
  return out;
}

// Robust intensity window from a subsample of the raw data.
export function robustRange(data, slope, inter) {
  const n = data.length, step = Math.max(1, Math.floor(n / 1500000));
  const m = Math.floor(n / step);
  const s = new Float32Array(m);
  let k = 0;
  for (let i = 0; i < n && k < m; i += step) { const v = data[i]; s[k++] = v === v ? v : 0; }
  s.sort();
  const lo = s[Math.floor(m * 0.002)], hi = s[Math.min(m - 1, Math.floor(m * 0.998))];
  return [lo * slope + inter, (hi > lo ? hi : lo + 1) * slope + inter];
}

// Resample a raw volume into a world-aligned (RAS) isotropic grid of 8-bit intensities.
export function resampleRAS(vol, vox = 1, maxDim = 320) {
  const [sx, sy, sz] = vol.dims, A = vol.affine, src = vol.data;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const i = (c & 1) ? sx - 1 : 0, j = (c & 2) ? sy - 1 : 0, k = (c & 4) ? sz - 1 : 0;
    for (let r = 0; r < 3; r++) {
      const w = A[r * 4] * i + A[r * 4 + 1] * j + A[r * 4 + 2] * k + A[r * 4 + 3];
      if (w < mn[r]) mn[r] = w; if (w > mx[r]) mx[r] = w;
    }
  }
  const dims = [0, 0, 0], origin = [0, 0, 0];
  for (let r = 0; r < 3; r++) {
    let n = Math.floor((mx[r] - mn[r]) / vox + 1e-6) + 1;
    origin[r] = mn[r];
    if (n > maxDim) { origin[r] += (n - maxDim) * vox / 2; n = maxDim; }
    dims[r] = n;
  }
  const [nx, ny, nz] = dims;
  const inv = invertAffine(A);
  const [lo, hi] = robustRange(src, vol.slope, vol.inter);
  const sc = 255 / (hi - lo) * vol.slope, of = (vol.inter - lo) * 255 / (hi - lo);
  const out = new Uint8Array(nx * ny * nz);
  const sxy = sx * sy;
  for (let z = 0; z < nz; z++) {
    const wz = origin[2] + z * vox;
    for (let y = 0; y < ny; y++) {
      const wy = origin[1] + y * vox;
      let fx = inv[0] * origin[0] + inv[1] * wy + inv[2] * wz + inv[3];
      let fy = inv[4] * origin[0] + inv[5] * wy + inv[6] * wz + inv[7];
      let fz = inv[8] * origin[0] + inv[9] * wy + inv[10] * wz + inv[11];
      const dxx = inv[0] * vox, dyx = inv[4] * vox, dzx = inv[8] * vox;
      let o = nx * (y + ny * z);
      for (let x = 0; x < nx; x++, o++, fx += dxx, fy += dyx, fz += dzx) {
        if (fx < -0.5 || fy < -0.5 || fz < -0.5 || fx > sx - 0.5 || fy > sy - 0.5 || fz > sz - 0.5) continue;
        let x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
        let tx = fx - x0, ty = fy - y0, tz = fz - z0;
        if (x0 < 0) { x0 = 0; tx = 0; } if (y0 < 0) { y0 = 0; ty = 0; } if (z0 < 0) { z0 = 0; tz = 0; }
        const x1 = x0 < sx - 1 ? x0 + 1 : x0, y1 = y0 < sy - 1 ? y0 + 1 : y0, z1 = z0 < sz - 1 ? z0 + 1 : z0;
        const a = z0 * sxy, b = z1 * sxy, c0 = y0 * sx, c1 = y1 * sx;
        const v00 = src[a + c0 + x0] * (1 - tx) + src[a + c0 + x1] * tx;
        const v10 = src[a + c1 + x0] * (1 - tx) + src[a + c1 + x1] * tx;
        const v01 = src[b + c0 + x0] * (1 - tx) + src[b + c0 + x1] * tx;
        const v11 = src[b + c1 + x0] * (1 - tx) + src[b + c1 + x1] * tx;
        let v = ((v00 * (1 - ty) + v10 * ty) * (1 - tz) + (v01 * (1 - ty) + v11 * ty) * tz) * sc + of;
        out[o] = v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
      }
    }
  }
  return { data: out, dims, origin, vox };
}

export function crop(data, dims, lo, hi, Ctor = data.constructor) {
  const [nx, ny] = dims;
  const mx = hi[0] - lo[0] + 1, my = hi[1] - lo[1] + 1, mz = hi[2] - lo[2] + 1;
  const out = new Ctor(mx * my * mz);
  for (let z = 0; z < mz; z++) for (let y = 0; y < my; y++) {
    const s = lo[0] + nx * (y + lo[1] + ny * (z + lo[2]));
    out.set(data.subarray(s, s + mx), mx * (y + my * z));
  }
  return { data: out, dims: [mx, my, mz] };
}

export function bbox(mask, dims) {
  const [nx, ny, nz] = dims;
  const lo = [nx, ny, nz], hi = [-1, -1, -1];
  let i = 0;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) {
    if (mask[i]) {
      if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x;
      if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y;
      if (z < lo[2]) lo[2] = z; if (z > hi[2]) hi[2] = z;
    }
  }
  return { lo, hi };
}

const INF = 1e18;

// Squared Euclidean distance (in voxels) from every voxel to the nearest seed.
// Seeds are voxels where mask != 0 (or == 0 when invert is true).
// With `cap`, distances beyond it may come back as anything larger than it, which is all that dilating
// and eroding need, and most of the volume can then be skipped.
export function edtSq(mask, dims, invert = false, out = null, cap = INF) {
  const [nx, ny, nz] = dims, n = nx * ny * nz;
  const d = out || new Float32Array(n);
  const big = nx + ny + nz;
  // x pass
  for (let r = 0; r < ny * nz; r++) {
    const o = r * nx;
    let c = big;
    for (let x = 0; x < nx; x++) { const s = (mask[o + x] !== 0) !== invert; c = s ? 0 : c + 1; d[o + x] = c; }
    c = big;
    for (let x = nx - 1; x >= 0; x--) { const s = (mask[o + x] !== 0) !== invert; c = s ? 0 : c + 1; const v = d[o + x] < c ? d[o + x] : c; d[o + x] = v >= big || v * v > cap ? INF : v * v; }
  }
  // y and z passes, on slices copied into a buffer with the working axis contiguous: walking a volume
  // across its rows is mostly waiting for memory
  const m = Math.max(ny, nz), v = new Int32Array(m), zz = new Float64Array(m + 1), buf = new Float32Array(nx * m), f = new Float64Array(m);
  const slab = (len, stride, base) => {
    for (let q = 0; q < len; q++) { const o = base + q * stride; for (let x = 0; x < nx; x++) buf[x * len + q] = d[o + x]; }
    for (let x = 0; x < nx; x++) {
      const o = x * len; let lo = Infinity, hi = 0;
      for (let q = 0; q < len; q++) { const t = buf[o + q]; f[q] = t; if (t < lo) lo = t; if (t > hi) hi = t; }
      if (hi === 0 || lo >= INF * 0.99) continue;            // all seeds, or none: nothing to do
      let k = -1;
      for (let q = 0; q < len; q++) {
        if (f[q] >= INF) continue;                           // no seed here, no parabola
        const fq = f[q] + q * q; let s = -INF;
        while (k >= 0) { const p = v[k]; s = (fq - (f[p] + p * p)) / (2 * (q - p)); if (s <= zz[k]) k--; else break; }
        if (k < 0) s = -INF;
        k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (zz[k + 1] < q) k++; const p = v[k], t = (q - p) * (q - p) + f[p]; buf[o + q] = t > cap ? INF : t; }
    }
    for (let q = 0; q < len; q++) { const o = base + q * stride; for (let x = 0; x < nx; x++) d[o + x] = buf[x * len + q]; }
  };
  for (let z = 0; z < nz; z++) slab(ny, nx, nx * ny * z);
  for (let y = 0; y < ny; y++) slab(nz, nx * ny, nx * y);
  return d;
}

export function dilate(mask, dims, r, scratch) {
  const r2 = r * r + 1e-6, d = edtSq(mask, dims, false, scratch, r2), out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = d[i] <= r2 ? 1 : 0;
  return out;
}
export function erode(mask, dims, r, scratch) {
  const r2 = r * r + 1e-6, d = edtSq(mask, dims, true, scratch, r2), out = new Uint8Array(mask.length);
  for (let i = 0; i < out.length; i++) out[i] = d[i] > r2 ? 1 : 0;
  return out;
}
export function closing(mask, dims, r, scratch) {
  // Pad-free closing: dilate then erode; the volume border does not erode.
  return erode(dilate(mask, dims, r, scratch), dims, r, scratch);
}
export function opening(mask, dims, r, scratch) {
  return dilate(erode(mask, dims, r, scratch), dims, r, scratch);
}

// Flood fill through voxels where pass[i] != 0, starting from seeds (array of indices). 6-connected.
export function flood(pass, dims, seeds, out = null) {
  const [nx, ny, nz] = dims, n = nx * ny * nz, nxy = nx * ny;
  const vis = out || new Uint8Array(n);
  let stack = new Int32Array(1 << 16), sp = 0;
  const push = (i) => { if (sp === stack.length) { const t = new Int32Array(sp * 2); t.set(stack); stack = t; } stack[sp++] = i; };
  for (let s = 0; s < seeds.length; s++) { const i = seeds[s]; if (pass[i] && !vis[i]) { vis[i] = 1; push(i); } }
  let count = 0;
  while (sp > 0) {
    const i = stack[--sp]; count++;
    const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / nxy) | 0;
    let j;
    if (x > 0 && pass[j = i - 1] && !vis[j]) { vis[j] = 1; push(j); }
    if (x < nx - 1 && pass[j = i + 1] && !vis[j]) { vis[j] = 1; push(j); }
    if (y > 0 && pass[j = i - nx] && !vis[j]) { vis[j] = 1; push(j); }
    if (y < ny - 1 && pass[j = i + nx] && !vis[j]) { vis[j] = 1; push(j); }
    if (z > 0 && pass[j = i - nxy] && !vis[j]) { vis[j] = 1; push(j); }
    if (z < nz - 1 && pass[j = i + nxy] && !vis[j]) { vis[j] = 1; push(j); }
  }
  flood.lastCount = count;
  return vis;
}

export function borderSeeds(dims, skipBottom = false) {
  const [nx, ny, nz] = dims, s = [];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (x === 0 || y === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1 || (!skipBottom && z === 0)) s.push(x + nx * (y + ny * z));
    else if (x > 0 && x < nx - 1 && y > 0 && y < ny - 1) { x = nx - 2; }
  }
  return s;
}

// Largest 6-connected component of a mask. Returns {mask, size}.
export function largestComponent(mask, dims) {
  const n = mask.length;
  const vis = new Uint8Array(n);
  let best = -1, bestSize = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i] && !vis[i]) {
      flood(mask, dims, [i], vis);
      if (flood.lastCount > bestSize) { bestSize = flood.lastCount; best = i; }
    }
  }
  const out = new Uint8Array(n);
  if (best >= 0) flood(mask, dims, [best], out);
  return { mask: out, size: bestSize };
}

// Fill everything not reachable from the volume border (optionally not from the bottom face).
export function fillHoles(mask, dims, skipBottom = false) {
  const n = mask.length, pass = new Uint8Array(n);
  for (let i = 0; i < n; i++) pass[i] = mask[i] ? 0 : 1;
  const outside = flood(pass, dims, borderSeeds(dims, skipBottom));
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

// Separable [1 2 1]/4 blur, `iters` times, on a float copy.
export function blur(src, dims, iters = 1) {
  const [nx, ny, nz] = dims, n = nx * ny * nz, nxy = nx * ny;
  let a = Float32Array.from(src), b = new Float32Array(n);
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < n; i++) { const x = i % nx; b[i] = 0.5 * a[i] + 0.25 * (a[x > 0 ? i - 1 : i] + a[x < nx - 1 ? i + 1 : i]); }
    for (let i = 0; i < n; i++) { const y = ((i / nx) | 0) % ny; a[i] = 0.5 * b[i] + 0.25 * (b[y > 0 ? i - nx : i] + b[y < ny - 1 ? i + nx : i]); }
    for (let i = 0; i < n; i++) { const z = (i / nxy) | 0; b[i] = 0.5 * a[i] + 0.25 * (a[z > 0 ? i - nxy : i] + a[z < nz - 1 ? i + nxy : i]); }
    const t = a; a = b; b = t;
  }
  return a;
}

export function otsu(hist, from = 0, to = hist.length - 1) {
  let total = 0, sum = 0;
  for (let i = from; i <= to; i++) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sB = 0, best = from, bestVar = -1;
  for (let i = from; i <= to; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += i * hist[i];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > bestVar) { bestVar = v; best = i; }
  }
  return best;
}
