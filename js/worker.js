// Runs the T1 pipeline off the main thread. The scan never leaves this worker.
import { readVolume } from './core/nifti.js';
import { resampleRAS } from './core/volume.js';
import { segment } from './core/segment.js';
import { build } from './core/pipeline.js';

import { Engine } from './fmri/engine.js';

let lab = null, ras = null, volInfo = null, seg = null;
const progress = (msg, p) => postMessage({ type: 'progress', msg, p });

// three orthogonal slices through the cavity centre, with brain outline and skull tint
function preview(s) {
  const [nx, ny, nz] = s.dims, nxy = nx * ny;
  let cx = 0, cy = 0, cz = 0, cn = 0;
  for (let i = 0; i < s.cavity.length; i += 5) if (s.cavity[i]) { cx += i % nx; cy += ((i / nx) | 0) % ny; cz += (i / nxy) | 0; cn++; }
  cx = Math.round(cx / cn); cy = Math.round(cy / cn); cz = Math.round(cz / cn);
  const make = (w, h, at) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
      const i = at(u, h - 1 - v), o = (v * w + u) * 4;
      let r = s.I[i], g = r, b = r;
      if (s.skull[i]) { r = r * 0.35 + 150; g = g * 0.35 + 135; b = b * 0.35 + 95; }
      if (s.brain[i]) {
        const edge = !s.brain[at(Math.min(w - 1, u + 1), h - 1 - v)] || !s.brain[at(Math.max(0, u - 1), h - 1 - v)] || !s.brain[at(u, Math.min(h - 1, h - v))] || !s.brain[at(u, Math.max(0, h - 2 - v))];
        if (edge) { r = 255; g = 110; b = 130; }
      }
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
    }
    return { w, h, data: d };
  };
  return [
    make(ny, nz, (u, v) => cx + nx * u + nxy * v),      // sagittal
    make(nx, nz, (u, v) => u + nx * cy + nxy * v),      // coronal
    make(nx, ny, (u, v) => u + nx * v + nxy * cz),      // axial
  ];
}

function doSegment(opts) {
  seg = segment(ras, opts, progress);
  const images = preview(seg);
  postMessage({
    type: 'prepared', images, info: volInfo, tissue: seg.tissue, stats: seg.stats, notes: seg.notes, exits: seg.exits.map(x => x.name),
  }, images.map(i => i.data.buffer));
}

onmessage = async (e) => {
  const m = e.data;
  if (m.cmd === 'lab') {      // the fMRI lab: a call on its engine, answered with the same id
    try { lab = lab || new Engine(x => postMessage({ type: 'lab', say: x })); const args = m.call === 'prep' ? [seg, ...m.args] : m.args; postMessage({ type: 'lab', id: m.id, ok: true, result: await lab[m.call](...args) }); }
    catch (err) { console.error(err); postMessage({ type: 'lab', id: m.id, ok: false, error: (err && err.message) || String(err) }); }
    return;
  }
  try {
    if (m.cmd === 'prepare') {
      progress('Reading the volume', 0);
      const vol = await readVolume(m.buffer, m.name);
      volInfo = { dims: vol.dims, voxel: vol.voxel, format: vol.format, oriented: vol.oriented };
      ras = resampleRAS(vol, 1);
      doSegment(m.opts || {});
    } else if (m.cmd === 'resegment') {
      doSegment(m.opts || {});
    } else if (m.cmd === 'build') {
      let sentHead = false, sentPair = false;
      const r = build(seg, m.opts || {}, progress, (head, seq, frame, stat, k) => {
        if (!sentHead) {
          sentHead = true;
          postMessage({ type: 'head', head: { quant: head.quant, centre: head.centre, origin: head.origin, brainTri: head.brainTri, curv: head.curv, skullPos: head.skullPos, skullTri: head.skullTri, exitsAt: head.exitsAt, euler: head.euler, brainMl: head.brainMl, cavityMl: head.cavityMl } });
        }
        if (seq === 'free' && head.pair && !sentPair) { sentPair = true; postMessage({ type: 'pair', pair: head.pair }); }
        postMessage({ type: 'frame', seq, frame, stat, k });
      });
      postMessage({ type: 'done', area0: r.area0, volume0: r.volume0, frames: r.frames.length, exits: r.exits.map(x => x.name), who: r.who, when: r.when });
    }
  } catch (err) {
    postMessage({ type: 'error', message: (err && err.message) || String(err) });
  }
};
