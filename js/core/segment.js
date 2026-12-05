// T1 -> head, brain, cranial cavity and skull masks. Classical morphology, no atlas, no network.
import { edtSq, dilate, erode, closing, flood, largestComponent, fillHoles, bbox, otsu } from './volume.js';

export const SEG_DEFAULTS = {
  erodeMm: 3,          // erosion used to detach brain from scalp/eyes
  csfShellMm: 2,       // CSF gap left between brain hull and inner skull
  hullCloseMm: 6,      // closing radius that turns the brain into its hull
  boneCloseMm: 1.8,    // closing on the dark (bone/air) mask: fills marrow, seals hairline canals
  skinMm: 3,           // nothing this close to the skin counts as bone
  sealVault: true,     // guarantee a closed shell wherever the cavity wall does not face down
  neckCutMm: 45,       // drop "skull" this far below the cavity floor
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
  const zNeck = Math.max(0, Math.round(cb.lo[2] - mm(o.neckCutMm)));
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
      const up = gz / gl, side = Math.abs(gx) / gl, hgt = (z - cb.lo[2]) / (cb.hi[2] - cb.lo[2]);
      if ((side > 0.6 && hgt > 0.14 && up > -0.5) || (up > -0.25 && hgt > 0.42)) seal[i] = 1;
    }
  }
  const skinD = edtSq(H, dims, true, scratch), skin2 = mm(o.skinMm) * mm(o.skinMm);
  let dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark[i] = ((H[i] && !cavity[i] && I[i] < tLo && skinD[i] > skin2 && ((i / nxy) | 0) >= zNeck) || seal[i]) ? 1 : 0;
  // keep what hangs together with the braincase
  let core = largestComponent(erode(dark, dims, 1, scratch), dims).mask;
  let sd = edtSq(core, dims, false, scratch), sr2 = 1.6 * 1.6;
  for (let i = 0; i < n; i++) dark[i] = (dark[i] && sd[i] <= sr2) ? 1 : 0;
  core = null;
  // fill marrow and hairline gaps
  let skull = closing(dark, dims, mm(o.boneCloseMm), scratch);
  edtSq(H, dims, true, scratch);
  for (let i = 0; i < n; i++) skull[i] = ((skull[i] && H[i] && !cavity[i] && scratch[i] > skin2) || seal[i]) ? 1 : 0;
  dark = null;

  let bv = 0, cv = 0, sv = 0; for (let i = 0; i < n; i++) { bv += B[i]; cv += cavity[i]; sv += skull[i]; }
  if (headVox < bv * 1.8 || sv < bv * 0.12) notes.push('There is hardly any head around this brain. If the scan was skull-stripped or defaced down to the brain, there is no skull to hold anything in.');
  return {
    I, dims, origin, vox, head: H, brain: B, hull, cavity, skull,
    tissue: { CSF, GM, WM, tLo, tHi, tAir },
    stats: { brainMl: bv * vmm3 / 1000, cavityMl: cv * vmm3 / 1000, usedErode },
    notes,
  };
}
