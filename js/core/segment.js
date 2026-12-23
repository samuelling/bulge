// T1 -> head, brain, cranial cavity and skull masks. Classical morphology, no atlas, no network.
import { evenShading } from './bias.js';
import { edtSq, dilate, erode, closing, flood, largestComponent, fillHoles, bbox, otsu, blur } from './volume.js';

export const SEG_DEFAULTS = {
  evenShading: 1,      // 1: correct receive-coil shading before anything reads an intensity
  erodeMm: 3,          // erosion used to detach brain from scalp/eyes
  csfShellMm: 2,       // CSF gap left between brain hull and inner skull
  hullCloseMm: 6,      // closing radius that turns the brain into its hull
  boneStrict: 0.3,     // how dark a voxel must be to count as bone on its own, 0 (as fluid) to 0.5 (halfway to grey)
  boneEdgeMm: 2,       // how far from such a voxel a merely darkish one still counts
  faceCloseMm: 3.6,    // closing over the face, where marrow and thin walls leave the bone in shreds
  vaultSmoothMm: 5,    // smoothing of the outside of the braincase
  plateMm: 25,         // how far thin plates of bone are followed out into the face
  boneCloseMm: 1.8,    // closing on the dark (bone/air) mask: fills marrow, seals hairline canals
  skinMm: 3,           // nothing this close to the skin counts as bone
  sealVault: 2,        // 2: a guaranteed shell all round the braincase, so the only ways out are the carved
                       // exits; 1: shell on the top and sides only, the skull base is left to the scan; 0: no shell
  neckCutMm: 75,       // drop "skull" this far below the foramen magnum (keeps the jaw, loses the neck)
  exits: 1,            // 1: carve the exits anatomy says are there but a T1 cannot resolve
  orbitMm: 6.5,        // radius of the passage from cavity to each orbit (optic canal + superior orbital fissure)
  noseMm: 6,           // radius of the passage through the cribriform plate and nasal cavity
  magnumMm: 13,        // radius of the foramen magnum
  deface: 0,           // 1: tear the face off an intact scan, the way defacing does
  earMm: 5,            // radius of the way out through the ear (0 leaves the ears shut)
  backMm: 0,           // radius of two holes cut at the back, one over the visual cortex of each half. No skull has these
  vaultCloseMm: 6,     // closing radius over the forehead and crown, where bright marrow leaves craters
};

function padCrop(data, dims, lo, hi, pad) {
  const [nx, ny] = dims;
  const m = [hi[0] - lo[0] + 1 + 2 * pad, hi[1] - lo[1] + 1 + 2 * pad, hi[2] - lo[2] + 1 + 2 * pad];
  const out = new Uint8Array(m[0] * m[1] * m[2]);
  const w = hi[0] - lo[0] + 1;
  for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) {
    const s = lo[0] + nx * (y + ny * z);
    out.set(data.subarray(s, s + w), pad + m[0] * (y - lo[1] + pad + m[1] * (z - lo[2] + pad)));
  }
  return { data: out, dims: m };
}

function peak(h, a, b) {
  let best = a, bv = -1;
  for (let i = Math.max(2, a); i <= Math.min(253, b); i++) {
    const v = h[i - 2] + 2 * h[i - 1] + 3 * h[i] + 2 * h[i + 1] + h[i + 2];
    if (v > bv) { bv = v; best = i; }
  }
  return best;
}


// Eyeballs: smooth dark balls of 12 mm radius with something brighter around them, one either side of the
// midline at about the same height and depth. Scored by a matched filter rather than cut out by a
// threshold, because on many scans the globe runs into eyelid and muscle that are just as dark.
function findEyes(I, H, dims, vox, a) {
  const [nx, ny, nz] = dims, nxy = nx * ny, inner = [], shell = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (const [r, m, to] of [[2.5, 8, inner], [5, 22, inner], [7.5, 40, inner], [9.5, 60, inner], [13.5, 70, shell], [15.5, 90, shell]])
    for (let k = 0; k < m; k++) { const z = 1 - 2 * (k + 0.5) / m, q = Math.sqrt(1 - z * z), t = k * golden; to.push([Math.round(Math.cos(t) * q * r / vox), Math.round(Math.sin(t) * q * r / vox), Math.round(z * r / vox)]); }
  const oi = inner.map(p => p[0] + nx * p[1] + nxy * p[2]), os = shell.map(p => p[0] + nx * p[1] + nxy * p[2]);
  const scale = a.GM - a.CSF, pad = Math.ceil(17 / vox);
  const score = (x, y, z) => {
    if (x < pad || y < pad || z < pad || x >= nx - pad || y >= ny - pad || z >= nz - pad) return -9;
    const c = x + nx * y + nxy * z;
    if (!H[c]) return -9;
    let m = 0, m2 = 0; for (let k = 0; k < oi.length; k++) { const v = I[c + oi[k]]; m += v; m2 += v * v; }
    m /= oi.length; const sd = Math.sqrt(Math.max(0, m2 / oi.length - m * m));
    let sh = 0, dim = 0; for (let k = 0; k < os.length; k++) { const v = Math.min(I[c + os[k]], a.GM * 1.3); sh += v; if (v < m + 0.12 * scale) dim++; }
    sh /= os.length;
    // sinuses are dark balls too, but full of air: fluid is brighter than that
    const air = Math.max(0, 0.45 * a.CSF - m) / (0.45 * a.CSF);
    return (sh - m) / scale - 1.1 * sd / scale - 0.8 * dim / os.length - 1.5 * air;
  };
  const find = (sgn) => {
    const hits = [];
    for (let z = Math.round(a.fm[2] + 14 / vox); z <= a.fm[2] + 72 / vox; z += 2)
      for (let y = Math.round(a.cb.hi[1] - 30 / vox); y <= a.cb.hi[1] + 34 / vox; y += 2)
        for (let d = 21; d <= 43; d += 2) {
          const x = Math.round(a.mid + sgn * d / vox), v = score(x, y, z);
          if (v > -0.35) hits.push({ v: v - Math.abs(d - 32) * 0.006, x, y, z });
        }
    hits.sort((p, q) => q.v - p.v);
    return hits.slice(0, 400);
  };
  const L = find(-1), R = find(1);
  let best = null, bv = -1e9;
  for (const l of L) for (const r of R) {
    const dz = (l.z - r.z) * vox, dy = (l.y - r.y) * vox, dx = Math.abs((r.x - a.mid) - (a.mid - l.x)) * vox;
    const v = l.v + r.v - (dz / 7) ** 2 * 0.25 - (dy / 7) ** 2 * 0.25 - (dx / 9) ** 2 * 0.2;
    if (v > bv) { bv = v; best = [l, r]; }
  }
  if (!best || bv < 0.15) return [];
  // settle each on the voxel
  return best.map((h, k) => {
    let c = h, cv = score(h.x, h.y, h.z);
    for (let g = 0; g < 4; g++) { const o = c; for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = score(o.x + dx, o.y + dy, o.z + dz); if (v > cv) { cv = v; c = { x: o.x + dx, y: o.y + dy, z: o.z + dz }; } } if (c === o) break; }
    return { sgn: k ? 1 : -1, c: [c.x, c.y, c.z], score: cv };
  });
}

// Gaussian blur as three box passes along each axis
function blur3(F, dims, sigma) {
  const [nx, ny, nz] = dims, nxy = nx * ny, r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)), len = 2 * r + 1;
  let a = F, b = new Float32Array(F.length);
  const pass = (n1, s1, n2, s2, n3, s3) => {
    for (let k = 0; k < n3; k++) for (let j = 0; j < n2; j++) {
      const o = j * s2 + k * s3; let s = 0;
      for (let i = -r; i <= r; i++) s += a[o + s1 * (i < 0 ? 0 : i >= n1 ? n1 - 1 : i)];
      for (let i = 0; i < n1; i++) { b[o + s1 * i] = s / len; const p = i + r + 1, q = i - r; s += a[o + s1 * (p >= n1 ? n1 - 1 : p)] - a[o + s1 * (q < 0 ? 0 : q)]; }
    }
    const t = a === F ? new Float32Array(F.length) : a; a = b; b = t;
  };
  for (let it = 0; it < 3; it++) { pass(nx, 1, ny, nx, nz, nxy); pass(ny, nx, nx, 1, nz, nxy); pass(nz, nxy, nx, 1, ny, nx); }
  return a;
}

// clear every voxel of `mask` within r of the segment a-b (voxel units)
function carveCapsule(mask, dims, a, b, r) {
  const [nx, ny, nz] = dims, nxy = nx * ny;
  const lo = [0, 1, 2].map(k => Math.max(0, Math.floor(Math.min(a[k], b[k]) - r))), hi = [0, 1, 2].map(k => Math.min(dims[k] - 1, Math.ceil(Math.max(a[k], b[k]) + r)));
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2] || 1e-9, r2 = r * r;
  let cut = 0;
  for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
    let t = ((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / dd; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = x - a[0] - t * d[0], ey = y - a[1] - t * d[1], ez = z - a[2] - t * d[2];
    if (ex * ex + ey * ey + ez * ez <= r2) { const i = x + nx * y + nxy * z; if (mask[i]) { mask[i] = 0; cut++; } }
  }
  return cut;
}

// nearest set voxel of `mask` to point p, searched within `reach` voxels
function nearestIn(mask, dims, p, reach) {
  const [nx, ny, nz] = dims, nxy = nx * ny;
  let best = null, bd = Infinity;
  const lo = [0, 1, 2].map(k => Math.max(0, Math.round(p[k] - reach))), hi = [0, 1, 2].map(k => Math.min(dims[k] - 1, Math.round(p[k] + reach)));
  for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
    if (!mask[x + nx * y + nxy * z]) continue;
    const d = (x - p[0]) ** 2 + (y - p[1]) ** 2 + (z - p[2]) ** 2;
    if (d < bd) { bd = d; best = [x, y, z]; }
  }
  return best;
}

export function segment(ras, userOpts = {}, progress = () => {}) {
  const o = { ...SEG_DEFAULTS, ...userOpts };
  const vox = ras.vox, mm = (r) => r / vox;
  const notes = [];

  // ---- Head ----
  progress('Finding the head', 0.02);
  let I = ras.data, dims = ras.dims;
  const hist = new Float64Array(256);
  for (let i = 0; i < I.length; i++) hist[I[i]]++;
  const tAir = Math.max(6, Math.round(otsu(hist) * 0.45));
  let fg = new Uint8Array(I.length);
  for (let i = 0; i < I.length; i++) fg[i] = I[i] > tAir ? 1 : 0;
  fg = largestComponent(fg, dims).mask;
  let H = fillHoles(closing(fg, dims, mm(4)), dims, true);
  fg = null;
  const bb = bbox(H, dims);
  if (bb.hi[0] < 0) throw new Error('Could not find a head in this volume.');
  const pad = Math.round(mm(8));
  const origin = [0, 1, 2].map(k => ras.origin[k] + (bb.lo[k] - pad) * vox);
  I = padCrop(I, dims, bb.lo, bb.hi, pad).data;
  const pc = padCrop(H, dims, bb.lo, bb.hi, pad);
  H = pc.data; dims = pc.dims;
  const [nx, ny, nz] = dims, n = nx * ny * nz, nxy = nx * ny;
  const scratch = new Float32Array(n);

  // ---- Tissue intensities, from voxels deep inside the upper head ----
  progress('Evening out the shading', 0.07);
  const depth = edtSq(H, dims, true, scratch);
  const depth0 = Float32Array.from(depth);
  let shading = 1;
  if (o.evenShading) { const zt = bb.hi[2] - bb.lo[2] + pad, e = evenShading(I, H, dims, vox, depth, zt - Math.min(zt - pad, mm(125)), tAir); I = e.data; shading = e.range; }
  progress('Reading tissue contrast', 0.09);
  const deep2 = mm(15) * mm(15), shallow2 = mm(5) * mm(5);
  // no brain lies within 5 mm of the skin; used below to catch a brain mask that has leaked into scalp
  const shallow = new Uint8Array(n);
  let headVox = 0;
  for (let i = 0; i < n; i++) { if (H[i]) { headVox++; if (depth[i] < shallow2) shallow[i] = 1; } }
  const zTop = bb.hi[2] - bb.lo[2] + pad, zCut = zTop - Math.min(zTop - pad, mm(110));
  const dh = new Float64Array(256);
  for (let i = 0; i < n; i++) if (depth[i] > deep2 && ((i / nxy) | 0) > zCut) dh[I[i]]++;
  let tot = 0; for (let i = 0; i < 256; i++) tot += dh[i];
  if (tot < 1000) throw new Error('The head in this volume is too small or too thin to work with.');
  let top = 255, acc = 0; while (top > 1 && acc + dh[top] < tot * 0.004) acc += dh[top--];
  const t1 = otsu(dh, 0, top), t2 = otsu(dh, t1 + 1, top);
  let WM = peak(dh, t2 + 1, top), GM = peak(dh, t1 + 1, t2), CSF = peak(dh, 1, t1);
  // With strong grey/white contrast the split falls inside the white peak: "grey" is then only the white peak's shoulder,
  // and the real grey peak is the one below it
  if (GM >= t2 - 1 && CSF < t1 - 4 && CSF > 0.42 * WM && CSF < 0.88 * WM) { GM = CSF; CSF = Math.round(0.35 * GM); }
  if (!(GM < 0.93 * WM && GM > 0.4 * WM)) { GM = Math.round(0.74 * WM); notes.push('Grey/white contrast looked odd; used a typical ratio.'); }
  if (!(CSF < 0.75 * GM)) { CSF = Math.round(0.35 * GM); }
  const tLo = Math.round(CSF + 0.5 * (GM - CSF)), tHi = Math.min(255, Math.round(WM + 0.9 * (WM - GM)));

  // ---- Brain: tissue-range voxels, eroded until the brain lets go of everything else ----
  progress('Finding the brain', 0.14);
  const T = new Uint8Array(n);
  for (let i = 0; i < n; i++) T[i] = (H[i] && I[i] >= tLo && I[i] <= tHi) ? 1 : 0;
  let B = null, bestScore = Infinity, usedErode = 0;
  const vmm3 = vox * vox * vox;
  for (const re of [o.erodeMm, o.erodeMm + 1, o.erodeMm + 2]) {
    const core = largestComponent(erode(T, dims, mm(re), scratch), dims).mask;
    const d = edtSq(core, dims, false, scratch), r2 = mm(re + 1.5) * mm(re + 1.5);
    const cand = new Uint8Array(n);
    let vol = 0, leak = 0;
    for (let i = 0; i < n; i++) if (T[i] && d[i] <= r2) { if (shallow[i]) leak++; else { cand[i] = 1; vol++; } }
    const litres = vol * vmm3 / 1e6, leaked = leak / (vol + 1);
    const score = (litres < 0.85 ? 0.85 - litres : litres > 1.75 ? litres - 1.75 : 0) + (leaked > 0.005 ? 0.2 + leaked * 5 : 0) + 0.01 * (re - o.erodeMm);
    if (score < bestScore) { bestScore = score; B = cand; usedErode = re; }
    if (score < 0.005) break;
    progress('Finding the brain', 0.14 + 0.03 * (re - o.erodeMm + 1));
  }
  if (bestScore > 0.5) notes.push('Brain extraction is shaky on this scan; try the workshop sliders.');
  else if (bestScore > 0.1) notes.push('The brain outline may include some non-brain tissue; raising "Brain detach" in the workshop can help.');
  // the erosion that frees the brain can also cost it thin gyri at the crown: grow back into brain-like
  // tissue there, in short steps so it cannot run along the dura into the scalp
  {
    const b0 = bbox(B, dims), zMid = b0.lo[2] + 0.62 * (b0.hi[2] - b0.lo[2]), safe = mm(9) * mm(9);
    // (not on the midline: that is the superior sagittal sinus, a vein as grey as cortex on some scans)
    let mx = 0, mc = 0; for (let i = 0; i < n; i += 3) if (B[i]) { mx += i % nx; mc++; }
    const midB = mx / (mc || 1), strip = mm(6);
    const sure = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (T[i] && Math.abs(i % nx - midB) > strip && I[i] >= tLo + 0.35 * (GM - tLo) && I[i] < WM + 0.3 * (WM - GM) && depth0[i] > safe && ((i / nxy) | 0) > zMid) sure[i] = 1;
    const thick = dilate(erode(sure, dims, mm(1.2), scratch), dims, mm(1.6), scratch);
    for (let i = 0; i < n; i++) thick[i] = (thick[i] && sure[i]) ? 1 : 0;
    for (let pass = 0; pass < 4; pass++) {
      const d = edtSq(B, dims, false, scratch), r2 = mm(2) * mm(2); let add = 0;
      for (let i = 0; i < n; i++) if (thick[i] && !B[i] && d[i] <= r2) { B[i] = 1; add++; }
      if (add * vmm3 < 200) break;
    }
  }
  // the sinus itself, where it did get in: along the midline, tissue at the very top with a dark gap close under it
  {
    const b0 = bbox(B, dims), zMid = b0.lo[2] + 0.6 * (b0.hi[2] - b0.lo[2]); let mx = 0, mc = 0; for (let i = 0; i < n; i += 3) if (B[i]) { mx += i % nx; mc++; }
    const midB = mx / (mc || 1);
    for (let y = b0.lo[1]; y <= b0.hi[1]; y++) for (let x = Math.ceil(midB - mm(7)); x <= midB + mm(7); x++) {
      let z = b0.hi[2]; while (z > zMid && !B[x + nx * y + nxy * z]) z--;
      const top = z; while (z > zMid && I[x + nx * y + nxy * z] >= tLo * 1.08) z--;
      if (z > zMid && top - z < mm(10)) for (let k = z; k <= top; k++) B[x + nx * y + nxy * k] = 0;
    }
    B = largestComponent(B, dims).mask;
  }
  B = fillHoles(closing(B, dims, mm(1.5), scratch), dims);

  // ---- Cranial cavity: brain hull plus a thin CSF shell ----
  progress('Carving the cranial cavity', 0.26);
  const hull = fillHoles(closing(B, dims, mm(o.hullCloseMm), scratch), dims);
  const cavD = edtSq(hull, dims, false, scratch);
  const cavity = new Uint8Array(n), shellR2 = mm(o.csfShellMm) * mm(o.csfShellMm) + 1e-6;
  for (let i = 0; i < n; i++) cavity[i] = (cavD[i] <= shellR2 && H[i]) ? 1 : 0;
  const cb = bbox(cavity, dims);
  // Over the crown the inside of the skull is smooth. Little hills in it are marrow taken for brain where
  // the skull is thin: average them out, and trim the brain to what is left.
  if (o.vaultSmoothMm > 0) {
    const h0 = cb.hi[2] - cb.lo[2], z0 = cb.lo[2] + 0.55 * h0, z1 = cb.lo[2] + 0.68 * h0;
    const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = cavity[i];
    const sm = blur3(f, dims, mm(o.vaultSmoothMm));
    for (let z = Math.ceil(z0); z < nz; z++) {
      const w = Math.min(1, (z - z0) / (z1 - z0));
      for (let i = z * nxy, e = i + nxy; i < e; i++) { cavity[i] = (w * sm[i] + (1 - w) * f[i] > 0.5 && H[i]) ? 1 : 0; if (!cavity[i]) { B[i] = 0; hull[i] = 0; } }
    }
    edtSq(cavity, dims, false, cavD); for (let i = 0; i < n; i++) cavD[i] = (Math.sqrt(cavD[i]) + mm(o.csfShellMm - 0.7)) ** 2;
  }

  // ---- Skull: whatever is dark, inside the head and not cavity. A T1 cannot tell bone from air,
  // so sinuses come out solid; eyeballs (dark, but not attached to the braincase) are dropped.
  progress('Building the skull', 0.32);
  // foramen magnum: going down, the level where the cavity narrows to the cord
  const slab = new Float64Array(nz), slx = new Float64Array(nz), sly = new Float64Array(nz);
  for (let i = 0; i < n; i++) if (cavity[i]) { const z = (i / nxy) | 0; slab[z]++; slx[z] += i % nx; sly[z] += ((i / nx) | 0) % ny; }
  let zFm = cb.lo[2];
  const narrow = 650 / (vox * vox);
  for (let z = Math.round(cb.lo[2] + 0.45 * (cb.hi[2] - cb.lo[2])); z >= cb.lo[2]; z--) { if (slab[z] < narrow) { zFm = z; break; } }
  const fm = [slx[zFm] / (slab[zFm] || 1), sly[zFm] / (slab[zFm] || 1), zFm];
  const zNeck = Math.max(0, Math.round(zFm - mm(o.neckCutMm)));
  // vault seal: a guaranteed shell on cavity walls that face sideways or up
  let seal = new Uint8Array(n);
  if (o.sealVault) {
    const rOut = mm(o.csfShellMm + 2.2), rOut2 = rOut * rOut;
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
      const i = x + nx * (y + ny * z);
      if (cavity[i] || !H[i] || cavD[i] > rOut2) continue;
      const gx = Math.sqrt(cavD[i + 1]) - Math.sqrt(cavD[i - 1]);
      const gy = Math.sqrt(cavD[i + nx]) - Math.sqrt(cavD[i - nx]);
      const gz = Math.sqrt(cavD[i + nxy]) - Math.sqrt(cavD[i - nxy]);
      const gl = Math.hypot(gx, gy, gz) || 1;
      const up = gz / gl, side = Math.abs(gx) / gl, hgt = (z - zFm) / (cb.hi[2] - zFm);
      if (o.sealVault >= 2 || (side > 0.6 && hgt > 0.1 && up > -0.5) || (up > -0.25 && hgt > 0.4)) seal[i] = 1;
    }
  }
  const skinD = edtSq(H, dims, true, scratch), skin2 = mm(o.skinMm) * mm(o.skinMm);
  // below the foramen magnum the coil's signal falls away and muscle starts to pass for bone, so the
  // bone threshold follows the brightness of each slice down
  const thr = new Float64Array(nz).fill(tLo);
  {
    const med = (z) => {
      const h = new Float64Array(256); let c = 0;
      for (let i = z * nxy, e = i + nxy; i < e; i++) if (H[i] && I[i] > tAir && skinD[i] > skin2) { h[I[i]]++; c++; }
      let a = 0, v = 0; while (v < 255 && a + h[v] < c * 0.6) a += h[v++];
      return c > 200 ? v : 0;
    };
    const ref = med(Math.max(0, Math.round(zFm)));
    for (let z = 0; z < zFm; z++) { const m = med(z); if (m && ref) thr[z] = tLo * Math.max(0.35, Math.min(1, m / ref)); }
  }
  // muscle sits between bone and grey matter, so a voxel only counts as bone if it is properly dark, or
  // fairly dark and right beside one that is (the blurred edges of thin bone)
  let dark = new Uint8Array(n);
  {
    const strict = (CSF + o.boneStrict * (GM - CSF)) / tLo, near2 = mm(o.boneEdgeMm) * mm(o.boneEdgeMm);
    const seedB = new Uint8Array(n), inHead = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const z = (i / nxy) | 0; if (H[i] && !cavity[i] && skinD[i] > skin2 && z >= zNeck) { inHead[i] = 1; if (I[i] < thr[z] * strict) seedB[i] = 1; } }
    const bd = edtSq(seedB, dims, false, scratch);
    for (let i = 0; i < n; i++) dark[i] = ((inHead[i] && I[i] < thr[(i / nxy) | 0] && bd[i] <= near2) || seal[i]) ? 1 : 0;
  }
  // keep what hangs together with the braincase
  let core = largestComponent(erode(dark, dims, 1, scratch), dims).mask;
  let sd = edtSq(core, dims, false, scratch), sr2 = 1.6 * 1.6;
  // (in the face thin plates count too, as far as they connect: the cheekbone is an eggshell round marrow)
  {
    const y0 = Math.round(fm[1] + mm(48)), zTopF = zFm + 0.40 * (cb.hi[2] - zFm), zLowF = zFm - mm(40), thin = mm(o.plateMm);
    const keep = new Uint8Array(n); for (let i = 0; i < n; i++) keep[i] = (dark[i] && sd[i] <= sr2) ? 1 : 0;
    if (o.plateMm > 0) for (let step = 0; step < thin; step++) {
      const add = [];
      for (let z = Math.max(1, Math.ceil(zLowF)); z < zTopF; z++) for (let y = y0; y < ny - 1; y++) for (let x = 1, i = 1 + nx * (y + ny * z); x < nx - 1; x++, i++)
        if (dark[i] && !keep[i] && I[i] < tLo * 0.92 && (keep[i - 1] || keep[i + 1] || keep[i - nx] || keep[i + nx] || keep[i - nxy] || keep[i + nxy])) add.push(i);
      if (!add.length) break;
      for (const i of add) keep[i] = 1;
    }
    dark = keep;
  }
  core = null;
  // fill marrow and hairline gaps
  let skull = closing(dark, dims, mm(o.boneCloseMm), scratch);
  edtSq(H, dims, true, scratch);
  for (let i = 0; i < n; i++) skull[i] = ((skull[i] && H[i] && !cavity[i] && scratch[i] > skin2) || seal[i]) ? 1 : 0;
  // crown and forehead: marrow is as bright as brain, so the bone there comes out cratered. Close the vault
  // (bone plus cavity as one solid) with a bigger radius, well above the orbits and near the braincase only.
  if (o.vaultCloseMm > 0) {
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = (skull[i] || cavity[i]) ? 1 : 0;
    const shut = closing(solid, dims, mm(o.vaultCloseMm), scratch);
    const zV = zFm + 0.42 * (cb.hi[2] - zFm), reach2 = mm(13) * mm(13);
    edtSq(hull, dims, false, scratch);
    for (let i = 0; i < n; i++) if (shut[i] && !solid[i] && H[i] && scratch[i] < reach2 && ((i / nxy) | 0) > zV) skull[i] = 1;
  }
  // thin strands and crumbs go; bone that backs onto the cavity is protected by treating the two as one solid
  {
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = (skull[i] || cavity[i]) ? 1 : 0;
    const opened = dilate(erode(solid, dims, mm(1.3), scratch), dims, mm(1.3), scratch);
    for (let i = 0; i < n; i++) if (skull[i] && !opened[i] && !seal[i]) skull[i] = 0;
  }

  // the face: thin plates around air and around marrow as bright as fat. Closed harder than the rest
  if (o.faceCloseMm > 0) {
    const yF = Math.round(fm[1] + mm(45)), zF = zFm + 0.42 * (cb.hi[2] - zFm), shut = closing(skull, dims, mm(o.faceCloseMm), scratch);
    edtSq(H, dims, true, scratch);
    for (let i = 0; i < n; i++) if (shut[i] && !skull[i] && !cavity[i] && H[i] && scratch[i] > skin2 && ((i / nxy) | 0) < zF && (((i / nx) | 0) % ny) > yF) skull[i] = 1;
  }
  // the outside of the braincase: marrow, sutures and scalp vessels make it lumpy at 1 mm, bone is not
  if (o.vaultSmoothMm > 0) {
    const solid = new Float32Array(n); for (let i = 0; i < n; i++) solid[i] = (skull[i] || cavity[i]) ? 1 : 0;
    const sm = blur3(solid, dims, mm(o.vaultSmoothMm)), z0 = zFm + 0.40 * (cb.hi[2] - zFm), z1 = zFm + 0.55 * (cb.hi[2] - zFm);
    for (let z = Math.ceil(z0); z < nz; z++) {
      const w = Math.min(1, (z - z0) / (z1 - z0));
      for (let i = z * nxy, e = i + nxy; i < e; i++) { if (cavity[i]) continue; const v = w * sm[i] + (1 - w) * solid[i]; skull[i] = ((v > 0.5 && H[i]) || seal[i]) ? 1 : 0; }
    }
  }

  // ---- Known exits. A 1 mm T1 does not resolve the canals that connect the cranial cavity to the
  // orbits and the nose, so they are carved where anatomy puts them, from landmarks found in the scan.
  const exits = [], eyeballs = []; let ghost = 0, faceless = false, guessed = false, torn = null;
  let cvol = 0; for (let i = 0; i < n; i++) cvol += cavity[i];
  if (o.exits) {
    progress('Opening the exits', 0.36);
    // midline from the cavity itself
    let mx = 0, mc = 0; for (let i = 0; i < n; i += 3) if (cavity[i]) { mx += i % nx; mc++; }
    const mid = mx / mc;
    // foramen magnum: widen to its real size, and take the spine and airway away below it
    if (slab[zFm] > 0) {
      const r = mm(o.magnumMm);
      carveCapsule(skull, dims, [fm[0], fm[1], fm[2] + mm(6)], [fm[0], fm[1], fm[2] - mm(8)], r);
      const rs = mm(38), rs2 = rs * rs, zTop = Math.round(fm[2] - mm(4));
      for (let z = 0; z <= zTop; z++) {
        // follow the canal's own centre where the cord is still in view
        const cxz = slab[z] > 8 ? slx[z] / slab[z] : fm[0], cyz = slab[z] > 8 ? sly[z] / slab[z] : fm[1];
        for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
          const ex = x - cxz, ey = y - cyz;
          // the cylinder reaches further back (spinous processes) than forward (keep the jaw)
          if (ex * ex + ey * ey * (ey > 0 ? 2.2 : 0.55) <= rs2) skull[x + nx * y + nxy * z] = 0;
        }
      }
      exits.push({ name: 'foramen magnum', at: fm, gate: [fm[0], fm[1], fm[2]] });
      // what is left of the neck behind the jaw is muscle and vessel, not skull
      const yJaw = Math.round(fm[1] + mm(30));
      for (let z = 0; z < Math.round(fm[2] - mm(12)); z++) for (let y = 0; y < Math.min(ny, yJaw); y++) skull.fill(0, nx * (y + ny * z), nx * (y + ny * z) + nx);
    }
    let eyes = findEyes(I, H, dims, vox, { mid, fm, cb, CSF, GM, tAir });
    if (eyes.length < 2) {
      // Defaced, or eyes this cannot make out: put the sockets where they sit on other heads, scaled to this
      // braincase (measured on eight intact ones: 31 mm off the midline, 94 mm below the crown, 13 mm behind
      // the foremost point of the cavity and 98 mm in front of the foramen magnum, each within 5 mm or so)
      const L = Math.cbrt(cvol * vmm3 / 1.5e6), y = 0.5 * (cb.hi[1] - mm(13 * L)) + 0.5 * (fm[1] + mm(98 * L)), z = cb.hi[2] - mm(94 * L);
      eyes = [-1, 1].map(sgn => ({ sgn, c: [mid + sgn * mm(31 * L), y, z] }));
      // is there anything where the eyes should be?
      let air = 0, all = 0; const R = Math.round(mm(11));
      for (const e of eyes) for (let c = -R; c <= R; c += 2) for (let b = -R; b <= R; b += 2) for (let a = -R; a <= R; a += 2) { const X = Math.round(e.c[0]) + a, Y = Math.round(e.c[1]) + b, Z = Math.round(e.c[2]) + c; all++; if (X < 0 || Y < 0 || Z < 0 || X >= nx || Y >= ny || Z >= nz || I[X + nx * (Y + ny * Z)] <= tAir) air++; }
      faceless = air / all > 0.3; guessed = true;
      notes.push(faceless ? 'No face on this scan (defaced?). The eye sockets and nose are opened where they usually are, and the eyes went with the face.' : 'Could not make out the eyes, so the eye sockets and nose are opened where they usually are.');
    }
    if (o.deface && !faceless) {
      // do to the skull what defacing does to a scan: shear off everything in front of a sloping cut
      const y0 = (eyes[0].c[1] + eyes[1].c[1]) / 2 - mm(16), zT = (eyes[0].c[2] + eyes[1].c[2]) / 2 + mm(17);
      for (let z = 0; z < Math.min(nz, zT); z++) for (let y = Math.max(0, Math.ceil(y0 - (zT - z) * 0.22)); y < ny; y++) for (let x = 0; x < nx; x++) {
        const i = x + nx * (y + ny * z); if (!seal[i]) skull[i] = 0;
      }
      faceless = true;
    }
    for (const e of eyes) {
      const E = e.c;
      // orbital apex: behind the globe and toward the midline; then on into the cavity
      const apex = [E[0] - e.sgn * mm(15), E[1] - mm(40), E[2] + mm(2)];
      let T = nearestIn(cavity, dims, apex, mm(30));
      if (!T) continue;
      const dl = Math.hypot(T[0] - apex[0], T[1] - apex[1], T[2] - apex[2]) || 1;
      const inside = [0, 1, 2].map(k => T[k] + (T[k] - apex[k]) / dl * mm(5));
      carveCapsule(skull, dims, E, [E[0], E[1] + mm(30), E[2]], mm(13));        // the socket, open to the front
      carveCapsule(skull, dims, E, apex, mm(o.orbitMm + 1.5));                  // the cone of the orbit
      carveCapsule(skull, dims, apex, inside, mm(o.orbitMm));                   // optic canal + superior orbital fissure
      exits.push({ name: e.sgn < 0 ? 'left orbit' : 'right orbit', at: E, gate: T });
      const ax = [E[0] - apex[0], E[1] - apex[1], E[2] - apex[2]], al = Math.hypot(...ax);
      if (!faceless) eyeballs.push({ sgn: e.sgn, c: E, axis: [ax[0] / al * 0.6, ax[1] / al, ax[2] / al], r: mm(12) });
    }
    if (eyes.length === 2) {
      // nose: down through the cribriform plate between the orbits, forward through the nasal cavity, out the front
      const ey = (eyes[0].c[1] + eyes[1].c[1]) / 2, ez = (eyes[0].c[2] + eyes[1].c[2]) / 2;
      const kx = Math.round(mid), ky = Math.round(ey - mm(10));
      let kz = -1;
      for (let z = Math.round(ez - mm(10)); z < nz; z++) if (cavity[kx + nx * ky + nxy * z]) { kz = z; break; }
      if (kz >= 0 && (kz - ez) * vox < 35) {
        const r = mm(o.noseMm);
        const K = [mid, ky, kz + mm(4)], N1 = [mid, ky + mm(3), kz - mm(16)], N2 = [mid, ey + mm(13), ez - mm(27)], N3 = [mid, ey + mm(34), ez - mm(34)];
        carveCapsule(skull, dims, K, N1, r);
        carveCapsule(skull, dims, N1, N2, r);
        carveCapsule(skull, dims, N2, N3, r + mm(3));
        carveCapsule(skull, dims, N2, [mid, N2[1], N2[2] + mm(9)], r + mm(2));   // the tall, pear-shaped opening
        // what stands out in front of that opening is the cartilage of the nose, not bone
        const yN = Math.round(N2[1] - mm(3)), zA = Math.round(N2[2] - mm(15)), zB = Math.round(ez - mm(13)), w = mm(21);
        for (let z = Math.max(0, zA); z <= zB; z++) for (let y = yN; y < ny; y++) for (let x = Math.max(0, Math.round(mid - w)); x <= mid + w; x++) {
          // the edge of the opening leans back as it goes out to the cheek, and up the bridge
          if (y - yN > mm(1) + Math.abs(x - mid) * 0.1 + Math.max(0, z - zB + mm(8)) * 1.1 + Math.max(0, mm(4) - (z - zA)) * 1.5) skull[x + nx * (y + ny * z)] = 0;
        }
        exits.push({ name: 'nose', at: N2, gate: K, path: [K, N1, N2, N3] });
      }
    }
    if (faceless) torn = [mid, eyes[0].c[1] - mm(12), eyes[0].c[2] - mm(18)];
    // ears: the ear canal is an air-filled tube through bright soft tissue, just outside the temporal bone.
    // Its roof (the tegmen) is the thin floor of the temporal lobe, a place where brain really does herniate.
    if (o.earMm > 0) for (const sgn of [-1, 1]) {
      let best = null, bs = Infinity;
      for (let z = Math.round(fm[2] + mm(0)); z <= fm[2] + mm(28); z++) for (let y = Math.round(fm[1] + mm(12)); y <= fm[1] + mm(44); y++) {
        if (z < 1 || y < 1 || z >= nz - 1 || y >= ny - 1) continue;
        // outermost bone on this line
        let xb = -1;
        for (let x = sgn < 0 ? 0 : nx - 1; Math.abs(x - mid) > mm(35); x -= sgn) if (skull[x + nx * y + nxy * z]) { xb = x; break; }
        if (xb < 0 || Math.abs(xb - mid) > mm(82)) continue;
        let sum = 0, c = 0;
        for (let k = 2; k <= mm(12); k++) { const x = xb + sgn * k; if (x < 1 || x >= nx - 1) break; for (let q = -1; q <= 1; q++) { sum += I[x + nx * (y + q) + nxy * z] + I[x + nx * y + nxy * (z + q)]; c += 2; } if (!H[x + nx * y + nxy * z]) { sum += 400; } }
        if (!c) continue;
        const s = sum / c / tLo + (((y - fm[1]) * vox - 28) / 22) ** 2 * 0.5 + (((z - fm[2]) * vox - 13) / 14) ** 2 * 0.5;
        if (s < bs) { bs = s; best = [xb, y, z]; }
      }
      if (!best) continue;
      const mouth = [best[0] + sgn * mm(16), best[1], best[2]], drum = [best[0] - sgn * mm(13), best[1], best[2] + mm(1)];
      const T = nearestIn(cavity, dims, drum, mm(26));
      if (!T) continue;
      const dl = Math.hypot(T[0] - drum[0], T[1] - drum[1], T[2] - drum[2]) || 1, r = mm(o.earMm);
      carveCapsule(skull, dims, drum, [0, 1, 2].map(k => T[k] + (T[k] - drum[k]) / dl * mm(5)), r);
      carveCapsule(skull, dims, drum, mouth, r);
      exits.push({ name: sgn < 0 ? 'left ear' : 'right ear', at: mouth, gate: T });
    }
    // holes at the back: through the bone behind each occipital pole, for watching the visual cortex come out
    if (o.backMm > 0) for (const sgn of [-1, 1]) {
      const r = mm(o.backMm), x0 = Math.round(mid + sgn * Math.max(mm(18), r + mm(6.5))), w = Math.round(mm(3)); let by = ny;
      const zA = Math.round(fm[2] + mm(28)), zB = Math.min(nz - 1, Math.round(fm[2] + mm(80))), rows = [];
      for (let z = zA; z <= zB; z++) { let y1 = ny; for (let x = x0 - w; x <= x0 + w; x++) for (let y = 0; y < y1; y++) if (cavity[x + nx * y + nxy * z]) { y1 = y; break; } rows.push(y1); if (y1 < by) by = y1; }
      if (by >= ny) continue;
      // the occipital pole sits at the foot of the flat back of the brain, just above where it turns under to the cerebellum
      const z0 = zA + rows.findIndex(y => y <= by + mm(4)) + mm(2), pole = [x0, by, z0], out = [x0 + sgn * mm(9), by - mm(42), z0];
      carveCapsule(skull, dims, [pole[0], pole[1] + mm(6), pole[2]], pole, r); carveCapsule(skull, dims, pole, out, r);
      exits.push({ name: sgn < 0 ? 'left back' : 'right back', at: [x0 + sgn * mm(2), by - mm(8), pole[2]], gate: pole });
    }
    // Plates a voxel thick vanish when the skull is drawn but would still stop the cortex, like a cage
    // nobody can see. What is not solid enough to show is not solid (the braincase's own shell excepted).
    {
      const f = blur(skull, dims, 2); let gone = 0;
      for (let i = 0; i < n; i++) if (skull[i] && !(f[i] > 0.5) && !seal[i]) { skull[i] = 0; gone++; }
      ghost = gone * vmm3 / 1000;
    }
    // carving can leave crumbs: keep the one piece
    skull = largestComponent(skull, dims).mask;
  }
  dark = null;

  let bv = 0, cv = 0, sv = 0; for (let i = 0; i < n; i++) { bv += B[i]; cv += cavity[i]; sv += skull[i]; }
  if (headVox < bv * 1.8 || sv < bv * 0.12) notes.push('There is hardly any head around this brain. If the scan was skull-stripped or defaced down to the brain, there is no skull to hold anything in.');
  return {
    I, dims, origin, vox, head: H, brain: B, hull, cavity, skull, exits, eyeballs, fm, faceless, guessed, torn,
    tissue: { CSF, GM, WM, tLo, tHi, tAir },
    stats: { brainMl: bv * vmm3 / 1000, cavityMl: cv * vmm3 / 1000, usedErode, shading, ghostMl: ghost },
    notes,
  };
}
