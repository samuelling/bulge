// Builds the demo of the fMRI lab from the studyforrest dataset (OpenNeuro ds000113, subject 01; PDDL).
//   node tools/fmri-demo.mjs <folder with the downloads> <stimulus apertures, 32 x 51 x 64 bytes> <surfaces.bulge> <out prefix>
// Writes <prefix>.prf.fmri and <prefix>.glm.fmri. See demo/README.md for where the files come from.
import fs from 'node:fs';
import { prepare } from '../js/core/pipeline.js';
import { findHindbrain, midSurface, findCallosum } from '../js/core/hemi.js';
import { unpackBundle } from '../js/core/pack.js';
import { readSeries, readVolume } from '../js/core/nifti.js';
import { Prep } from '../js/fmri/prep.js';
import { anatomy, whiteEdge } from '../js/fmri/edge.js';
import { sampler, touched } from '../js/fmri/surfmap.js';
import { packRuns, squeeze } from '../js/fmri/pack4.js';
import { Engine } from '../js/fmri/engine.js';
import { picture } from '../js/fmri/check.js';
import { mul4, inv4, apply4 } from '../js/fmri/mat.js';
const [dir, apertures, bundle, out] = process.argv.slice(2), rd = (f) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const { seg } = await prepare(rd(dir + '/T1.nii.gz'), 'T1.nii.gz'), { mid } = midSurface(seg), hind = findHindbrain(seg, mid, findCallosum(seg, mid)), P = new Prep(anatomy(seg), whiteEdge(seg, hind)), sliceTimes = JSON.parse(fs.readFileSync(dir + '/side.json', 'utf8')).SliceTiming;
const R = [['retmapcon', 'Rings, expanding'], ['retmapccw', 'Wedge, counterclockwise'], ['retmapexp', 'Rings, contracting'], ['retmapclw', 'Wedge, clockwise'], ['loc1', 'Localizer 1'], ['loc2', 'Localizer 2'], ['loc3', 'Localizer 3'], ['loc4', 'Localizer 4']];
for (const [f, name] of R) P.add(await readSeries(rd(`${dir}/${f}.nii.gz`), f), { name, tr: 2, sliceTimes }); P.motion(); const fit = P.align(); console.log('aligned by', fit.used, fit.moved.toFixed(2), 'mm from the first guess');
const A = await unpackBundle(rd(bundle)), B = await unpackBundle(rd(bundle.replace(/\.bulge$/, '.free.bulge'))), q = A.meta.quant, o = A.meta.origin, world = (F) => Float32Array.from(F, (v, i) => (v + 32768) * q.step + q.lo[i % 3] + o[i % 3]), F = P.runs[0], low = 0.18 * Float32Array.from(P.mean).sort()[Math.floor(F.n * 0.98)];
const surf = { skull: { pos: world(A.frames[0]), tri: A.brainTri }, pair: { pos: world(B.freeFrames[0]), tri: B.pair.tri } }, S = Object.values(surf).map(s => sampler(s.pos, s.tri, P.M, F.affine, F.dims, i => (P.mean[i] > low ? i : -1))), all = touched(S);
// retinotopy only needs the back of the brain
const back = mul4(inv4(P.M), F.affine), y = all.map ? Float32Array.from(all, i => apply4(back, i % F.dims[0], ((i / F.dims[0]) | 0) % F.dims[1], (i / (F.dims[0] * F.dims[1])) | 0)[1]) : [], ys = Float32Array.from(y).sort(), cut = ys[0] + 0.42 * (ys[ys.length - 1] - ys[0]), rear = all.filter((_, k) => y[k] < cut); console.log('voxels', all.length, 'at the back', rear.length);
const w = 64, h = 51, px = 26.5 / 64, deg = (v) => +(Math.atan(v / 63) * 180 / Math.PI).toFixed(4), stim = { w, h, x: Array.from({ length: w }, (_, i) => deg((i - 31.5) * px)), y: Array.from({ length: h }, (_, j) => deg((25 - j) * 21.2 / 51)) }, cyc = (f) => Array.from({ length: 90 }, (_, v) => (v < 2 || v >= 82 ? -1 : f((v - 2) % 16)));
const order = [cyc(k => k), cyc(k => 31 - k), cyc(k => 15 - k), cyc(k => 16 + k)], check = picture(P.mean, F.dims, F.affine, P.M, P.anat, P.edge), base = { dims: F.dims, affine: Array.from(F.affine), M: Array.from(P.M), fit: { used: fit.used, moved: +fit.moved.toFixed(2) }, check: { w: check.w, h: check.h }, credit: 'studyforrest · OpenNeuro ds000113, subject 01 · public domain (PDDL)' }, trim = (m) => m.map(p => p.map(v => +v.toFixed(5)));
const make = async (runs, vox, meta, more = {}) => { const keep = P.runs; P.runs = [keep[0], ...runs.map(i => keep[i])]; const Y = P.extract(vox).slice(1); P.runs = keep; const parts = { vox, check: new Uint8Array(check.data.buffer), ...more }; Y.forEach((v, k) => { const z = squeeze(v, keep[runs[k]].frames); parts['q' + k] = z.q; parts['m' + k] = z.mean; parts['s' + k] = z.step; }); return { meta: { ...base, ...meta }, parts }; };
const p1 = await make([0, 1, 2, 3], rear, { name: 'Retinotopy', stim, runs: [0, 1, 2, 3].map(i => ({ name: R[i][1], frames: 90, tr: 2, t0: 1, order: order[i], motion: trim(P.runs[i].motion) })), notes: 'The two ring runs are labelled the other way round in the dataset. Read as labelled, eccentricity would grow toward the occipital pole, in this person and in subject 04. They are swapped here.' }, { stim: new Uint8Array(rd(apertures)) });
{ // fit it once, so that the page has maps to show at once
  const E = new Engine(); E.setSurfaces(surf); await E.load(await packRuns(p1.meta, p1.parts), 'prf'); const m = E.prf('prf', {}), f = E.sets.prf.prf; console.log('pRF: voxels over 10%', m.good, 'of', m.nv); Object.assign(p1.parts, { px: f.x, py: f.y, psize: f.size, pamp: f.amp, pr2: f.r2 }); }
const events = (i) => fs.readFileSync(`${dir}/loc${i}.tsv`, 'utf8').trim().split(/\r?\n/).slice(1).map(l => { const [a, d, c] = l.split('\t'); return { onset: +a, duration: +d, name: { face: 'faces', house: 'houses', body: 'bodies', object: 'objects', scene: 'scenes', scramble: 'scrambled' }[c] }; });
// The regions the dataset's authors isolated by hand from the same runs (visualrois/sub-01/rois), brought over from their
// template. TPL is template mm -> T1 mm: their template's head.nii.gz registered to the first run's average (r = 0.99).
const TPL = [0.9955, 0.05464, 0.07744, -5.28966, -0.04281, 0.98822, -0.14693, -3.28416, -0.08456, 0.14296, 0.98611, 10.65268, 0, 0, 0, 1], CALL = { VIS: 'early visual', lEBA: 'left EBA', rEBA: 'right EBA', lFFA: 'left FFA', rFFA: 'right FFA', lLOC: 'left LOC', rLOC: 'right LOC', lPPA: 'left PPA', rPPA: 'right PPA' }, names = [], region = new Uint8Array(all.length);
for (const f of fs.existsSync(dir + '/rois') ? fs.readdirSync(dir + '/rois').sort() : []) {
  const r = await readVolume(rd(`${dir}/rois/${f}`), f), name = CALL[f.split('_')[0]], T = mul4(inv4(mul4(TPL, r.affine)), back); let k = names.indexOf(name); if (k < 0) k = names.push(name) - 1;
  all.forEach((v, i) => { const q = apply4(T, v % F.dims[0], ((v / F.dims[0]) | 0) % F.dims[1], (v / (F.dims[0] * F.dims[1])) | 0).map(Math.round); if (q.every((c, a) => c >= 0 && c < r.dims[a]) && r.data[q[0] + r.dims[0] * (q[1] + r.dims[1] * q[2])] > 0 && !region[i]) region[i] = k + 1; });
} console.log('regions', names.map((n, k) => n + ' ' + region.filter(v => v === k + 1).length).join(', '));
const p2 = await make([4, 5, 6, 7], all, { name: 'Faces, houses, scenes…', runs: [4, 5, 6, 7].map(i => ({ name: R[i][1], frames: 156, tr: 2, t0: 1, events: events(i - 3), motion: trim(P.runs[i].motion) })), contrasts: [{ name: 'Faces', w: { faces: 1, houses: -1, objects: -1, scenes: -1 } }, { name: 'Places', w: { houses: 1, scenes: 1, faces: -1, objects: -1 } }, { name: 'Bodies', w: { bodies: 1, objects: -1, houses: -1 } }, { name: 'Objects', w: { objects: 1, scrambled: -1 } }, { name: 'Anything', w: { bodies: 1, faces: 1, houses: 1, objects: 1, scenes: 1, scrambled: 1 } }], regions: names }, names.length ? { region } : {});
for (const [k, p] of [['prf', p1], ['glm', p2]]) { const b = await packRuns(p.meta, p.parts); fs.writeFileSync(`${out}.${k}.fmri`, b); console.log(k, (b.length / 1e6).toFixed(1), 'MB'); }
