// node tools/precompute.mjs <t1.nii.gz> <out.bulge> [key=value ...]
import fs from 'node:fs';
import { prepare, build } from '../js/core/pipeline.js';
import { packBundle } from '../js/core/pack.js';
const [f, out, ...kv] = process.argv.slice(2);
const opts = {}; let meta = {}; let deadZone;
for (const a of kv) { const [k, v] = a.split('='); if (k.startsWith('meta.')) meta[k.slice(5)] = v; else if (k === 'deadZone') deadZone = +v; else opts[k] = isNaN(+v) ? v : +v; }
const buf = fs.readFileSync(f);
const t0 = Date.now();
const p = await prepare(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), f, opts, (m, x) => console.log(x.toFixed(2), m));
const r = build(p.seg, opts, (m, x) => console.log(x.toFixed(2), m), (head, fr, st, k) => console.log('frame', k, 'iter', st.iter, 'area', (st.area / 100).toFixed(0), 'vol', (st.volume / 1000).toFixed(0), 'out', (100 * st.outside).toFixed(1) + '%'));
console.log('euler', r.euler, 'verts', r.frames[0].length / 3, 'frames', r.frames.length, 'secs', (Date.now() - t0) / 1000);
const bundle = await packBundle({
  meta: { ...meta, quant: r.quant, centre: r.centre, stats: r.stats, area0: r.area0, volume0: r.volume0, brainMl: r.brainMl, cavityMl: r.cavityMl, euler: r.euler, opts },
  brainTri: r.brainTri, curv: r.curv, frames: r.frames, skullPos: r.skullPos, skullTri: r.skullTri, deadZone,
});
fs.writeFileSync(out, bundle);
console.log('bundle MB', (bundle.length / 1e6).toFixed(2));
