// T1 -> head, brain, cranial cavity and skull masks. Classical morphology, no atlas, no network.
import { edtSq, dilate, erode, closing, flood, largestComponent, fillHoles, bbox, otsu } from './volume.js';

export const SEG_DEFAULTS = {
  erodeMm: 3,          // erosion used to detach brain from scalp/eyes
  csfShellMm: 2,       // CSF gap left between brain hull and inner skull
  hullCloseMm: 6,      // closing radius that turns the brain into its hull
  boneCloseMm: 1.8,    // closing on the dark (bone/air) mask: fills marrow, seals hairline canals
  skinMm: 3,           // nothing this close to the skin counts as bone
  sealVault: 2,        // 2: a guaranteed shell all round the braincase, so the only ways out are the carved
                       // exits; 1: shell on the top and sides only, the skull base is left to the scan; 0: no shell
  neckCutMm: 75,       // drop "skull" this far below the foramen magnum (keeps the jaw, loses the neck)
  exits: 1,            // 1: carve the exits anatomy says are there but a T1 cannot resolve
  orbitMm: 6.5,        // radius of the passage from cavity to each orbit (optic canal + superior orbital fissure)
  noseMm: 6,           // radius of the passage through the cribriform plate and nasal cavity
  magnumMm: 13,        // radius of the foramen magnum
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


// connected components (6-connected) with volume, centroid and bounding box
function components(mask, dims, minVox) {
  const [nx, ny, nz] = dims, nxy = nx * ny, n = mask.length;
  const seen = new Uint8Array(n), out = [];
  let stack = new Int32Array(1 << 15);
  for (let s0 = 0; s0 < n; s0++) {
    if (!mask[s0] || seen[s0]) continue;
    let sp = 0, vol = 0, sx = 0, sy = 0, sz = 0;
    const lo = [nx, ny, nz], hi = [0, 0, 0];
    stack[sp++] = s0; seen[s0] = 1;
    while (sp > 0) {
      const i = stack[--sp];
      const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / nxy) | 0;
      vol++; sx += x; sy += y; sz += z;
      if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x; if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y; if (z < lo[2]) lo[2] = z; if (z > hi[2]) hi[2] = z;
      if (sp + 6 > stack.length) { const t = new Int32Array(stack.length * 2); t.set(stack); stack = t; }
      let j;
      if (x > 0 && mask[j = i - 1] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
      if (x < nx - 1 && mask[j = i + 1] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
      if (y > 0 && mask[j = i - nx] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
      if (y < ny - 1 && mask[j = i + nx] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
      if (z > 0 && mask[j = i - nxy] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
      if (z < nz - 1 && mask[j = i + nxy] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
    }
    if (vol >= minVox) out.push({ vol, c: [sx / vol, sy / vol, sz / vol], lo, hi, seed: s0 });
  }
  return out;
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
  progress('Reading tissue contrast', 0.08);
  const depth = edtSq(H, dims, true, scratch);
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
  B = fillHoles(closing(B, dims, mm(1.5), scratch), dims);

  // ---- Cranial cavity: brain hull plus a thin CSF shell ----
  progress('Carving the cranial cavity', 0.26);
  const hull = fillHoles(closing(B, dims, mm(o.hullCloseMm), scratch), dims);
  const cavD = edtSq(hull, dims, false, scratch);
  const cavity = new Uint8Array(n), shellR2 = mm(o.csfShellMm) * mm(o.csfShellMm) + 1e-6;
  for (let i = 0; i < n; i++) cavity[i] = (cavD[i] <= shellR2 && H[i]) ? 1 : 0;
  const cb = bbox(cavity, dims);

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
  let dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark[i] = ((H[i] && !cavity[i] && I[i] < tLo && skinD[i] > skin2 && ((i / nxy) | 0) >= zNeck) || seal[i]) ? 1 : 0;
  // the raw dark mask, without the seal, is where the eyeballs are looked for
  const dark0 = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark0[i] = (dark[i] && !seal[i]) ? 1 : 0;
  // keep what hangs together with the braincase
  let core = largestComponent(erode(dark, dims, 1, scratch), dims).mask;
  let sd = edtSq(core, dims, false, scratch), sr2 = 1.6 * 1.6;
  for (let i = 0; i < n; i++) dark[i] = (dark[i] && sd[i] <= sr2) ? 1 : 0;
  core = null;
  // fill marrow and hairline gaps
  let skull = closing(dark, dims, mm(o.boneCloseMm), scratch);
  edtSq(H, dims, true, scratch);
  for (let i = 0; i < n; i++) skull[i] = ((skull[i] && H[i] && !cavity[i] && scratch[i] > skin2) || seal[i]) ? 1 : 0;
  // thin strands and crumbs go; bone that backs onto the cavity is protected by treating the two as one solid
  {
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = (skull[i] || cavity[i]) ? 1 : 0;
    const opened = dilate(erode(solid, dims, mm(1.3), scratch), dims, mm(1.3), scratch);
    for (let i = 0; i < n; i++) if (skull[i] && !opened[i] && !seal[i]) skull[i] = 0;
  }

  // ---- Known exits. A 1 mm T1 does not resolve the canals that connect the cranial cavity to the
  // orbits and the nose, so they are carved where anatomy puts them, from landmarks found in the scan.
  const exits = [];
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
      exits.push({ name: 'foramen magnum', at: fm });
    }
    // eyeballs: dark balls of the right size, off the midline, in front of the brain
    const er = mm(2.5);
    const balls = components(erode(dark0, dims, er, scratch), dims, Math.round(250 / vmm3)).filter(b => {
      const ext = [0, 1, 2].map(k => (b.hi[k] - b.lo[k] + 1) * vox);
      const fill = b.vol / ((b.hi[0] - b.lo[0] + 1) * (b.hi[1] - b.lo[1] + 1) * (b.hi[2] - b.lo[2] + 1));
      const side = Math.abs(b.c[0] - mid) * vox;
      return ext.every(e => e >= 9 && e <= 26) && fill > 0.36 && fill < 0.75 && side > 20 && side < 46
        && b.c[1] > cb.lo[1] + 0.72 * (cb.hi[1] - cb.lo[1]) && b.c[2] < cb.lo[2] + 0.5 * (cb.hi[2] - cb.lo[2]) && b.c[2] > zFm - mm(25);
    });
    const eyes = [];
    for (const sgn of [-1, 1]) {
      const c = balls.filter(b => (b.c[0] - mid) * sgn > 0).sort((a, b) => b.c[1] - a.c[1])[0];
      if (c) eyes.push({ sgn, c: c.c });
    }
    if (eyes.length === 2 && Math.abs(eyes[0].c[2] - eyes[1].c[2]) * vox > 14) eyes.length = 0;   // not a pair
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
      exits.push({ name: e.sgn < 0 ? 'left orbit' : 'right orbit', at: E });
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
        exits.push({ name: 'nose', at: N2, path: [K, N1, N2, N3] });
      }
    } else notes.push('Could not find both eyes, so the orbits and nose were left as the scan shows them.');
    // carving can leave crumbs: keep the one piece
    skull = largestComponent(skull, dims).mask;
  }
  dark = null;

  let bv = 0, cv = 0, sv = 0; for (let i = 0; i < n; i++) { bv += B[i]; cv += cavity[i]; sv += skull[i]; }
  if (headVox < bv * 1.8 || sv < bv * 0.12) notes.push('There is hardly any head around this brain. If the scan was skull-stripped or defaced down to the brain, there is no skull to hold anything in.');
  return {
    I, dims, origin, vox, head: H, brain: B, hull, cavity, skull, exits, fm,
    tissue: { CSF, GM, WM, tLo, tHi, tAir },
    stats: { brainMl: bv * vmm3 / 1000, cavityMl: cv * vmm3 / 1000, usedErode },
    notes,
  };
}
