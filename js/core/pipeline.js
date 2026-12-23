// T1 bytes in, inflation bundle out. Runs the same in a browser worker and in node.
import { readVolume } from './nifti.js';
import { resampleRAS } from './volume.js';
import { segment, SEG_DEFAULTS } from './segment.js';
import { brainSurface, skullSurface, skullSDF, hullDepth, wallArea, SURF_DEFAULTS } from './surface.js';
import { inflate, inflateFree, inflatePair, quantiser, SIM_DEFAULTS } from './inflate.js';
import { hemispheres, plausible } from './hemi.js';
import { quantiseStatic } from './pack.js';

export const DEFAULTS = { ...SEG_DEFAULTS, ...SURF_DEFAULTS, ...SIM_DEFAULTS };

export async function prepare(arrayBuffer, name, opts = {}, progress = () => {}) {
  progress('Reading the volume', 0.0);
  const vol = await readVolume(arrayBuffer, name);
  const ras = resampleRAS(vol, 1);
  const seg = segment(ras, opts, progress);
  return { vol: { dims: vol.dims, voxel: vol.voxel, format: vol.format, oriented: vol.oriented }, seg };
}

export function build(seg, opts = {}, progress = () => {}, onFrame = () => {}) {
  const brain = brainSurface(seg, opts, progress);
  const skull = skullSurface(seg, opts, progress);
  const sdf = skullSDF(seg, progress);
  const q = quantiser(seg.dims, seg.vox);
  const skullPos = quantiseStatic(skull.pos, q);
  // centre of the cranial cavity, for framing the camera
  const [nx, ny] = seg.dims; let cx = 0, cy = 0, cz = 0, cn = 0;
  for (let i = 0; i < seg.cavity.length; i += 7) if (seg.cavity[i]) { cx += i % nx; cy += ((i / nx) | 0) % ny; cz += (i / (nx * ny)) | 0; cn++; }
  const centre = [cx / cn * seg.vox, cy / cn * seg.vox, cz / cn * seg.vox];
  const head = {
    quant: q, centre, dims: seg.dims, vox: seg.vox, origin: seg.origin,
    brainTri: brain.tri, curv: brain.curv, skullPos, skullTri: skull.tri,
    // where blood goes: round every exit, and all over where a face used to be
    exitsAt: [...seg.exits, ...(seg.torn ? [{ name: 'face', at: seg.torn }] : [])].map(e => ({ name: e.name, at: e.at.map(v => +(v * seg.vox).toFixed(1)), ...(e.gate ? { gate: e.gate.map(v => +(v * seg.vox).toFixed(1)) } : {}) })),
    euler: brain.euler, cutVoxels: brain.cutVoxels,
    tissue: seg.tissue, brainMl: seg.stats.brainMl, cavityMl: seg.stats.cavityMl, notes: seg.notes,
  };
  progress('Inflating', 0.7);
  const depth = hullDepth(seg);
  const sim = inflate(brain, sdf, seg.cavity, depth, opts, onFrame.bind(null, head, 'skull'), { exits: seg.exits, eyeballs: seg.eyeballs, wall: wallArea(seg) });
  // and once more with nothing in the way: the two hemispheres, each a surface of its own. Without them (a scan the
  // split makes no sense of) the whole brain goes in one piece.
  let free = null, pair = null;
  if (opts.split !== 0) {
    try {
      const h = hemispheres(seg, { ...SURF_DEFAULTS, ...opts }, progress);
      seg.hind = h.hind;
      if (plausible(h, seg)) pair = joinPair(h);
      else head.notes = [...head.notes, 'The two hemispheres could not be told apart on this scan, so with no skull the brain inflates in one piece.'];
      progress('Inflating each hemisphere', 0.96);
      if (pair) free = inflatePair(h.sides, q, opts, onFrame.bind(null, { ...head, pair }, 'free'));
    } catch (e) { console.warn('hemispheres:', e); pair = null; free = null; }
  }
  if (!free) free = inflateFree(brain, q, opts, onFrame.bind(null, head, 'free'));
  return { ...head, frames: sim.frames, stats: sim.stats, pair, freeFrames: free.frames, freeStats: free.stats, who: sim.who, when: sim.when, area0: sim.area0, volume0: sim.volume0, exits: seg.exits };
}

// both hemispheres in one set of arrays, left first, with the pairs of vertices that callosum and commissures tie together
export function joinPair({ sides: [a, b], links }) {
  const nL = a.pos.length / 3, nV = nL + b.pos.length / 3, tri = new Uint32Array(a.tri.length + b.tri.length), curv = new Float32Array(nV), wall = new Uint8Array(nV);
  tri.set(a.tri); for (let i = 0; i < b.tri.length; i++) tri[a.tri.length + i] = b.tri[i] + nL;
  curv.set(a.curv); curv.set(b.curv, nL); wall.set(a.wall); wall.set(b.wall, nL);
  return { nL, tri, curv, wall, links: { y: links.map(l => +l.y.toFixed(1)), z: links.map(l => +l.z.toFixed(1)), kind: links.map(l => l.kind), r: links.map(l => l.r), a: links.map(l => l.a), b: links.map(l => l.b + nL) } };
}
