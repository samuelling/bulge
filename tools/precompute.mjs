// node tools/precompute.mjs <t1> <out.bulge> [key=value ...] [meta.key=value ...]
// Writes <out.bulge> (skull, cortex, and the inflation inside the skull) and <out>.free.bulge
// (the inflation with no skull), so a page can fetch the second only when it is asked for.
import fs from 'node:fs';
import { prepare, build } from '../js/core/pipeline.js';
import { packBundle } from '../js/core/pack.js';
const [f, out, ...kv] = process.argv.slice(2);
const opts = {}, meta = {}; let deadZone;
for (const a of kv) { const i = a.indexOf('='), k = a.slice(0, i), v = a.slice(i + 1); if (k.startsWith('meta.')) meta[k.slice(5)] = v; else if (k === 'deadZone') deadZone = +v; else opts[k] = isNaN(+v) ? v : +v; }
const buf = fs.readFileSync(f);
const t0 = Date.now();
const p = await prepare(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), f, opts, (m, x) => console.log(x.toFixed(2), m));
console.log('exits:', p.seg.exits.map(e => e.name).join(', ') || 'none', '| notes:', p.seg.notes.join(' ') || 'none');
const r = build(p.seg, opts, (m, x) => console.log(x.toFixed(2), m), (head, which, fr, st, k) => {
  if (k % 4 === 0) console.log(which, 'frame', k, 'step', st.iter, 'area', (st.area / 100).toFixed(0), 'vol', (st.volume / 1000).toFixed(0), 'outside', (100 * st.outside).toFixed(1) + '%', st.over ? 'OVER' : '', st.bulges ? st.bulges.map(a => Math.round(a / 100)).join('/') : '', st.eyes ? st.eyes.map(e => e.p.map(Math.round).join(',')).join(' | ') : '');
});
console.log('euler', r.euler, 'verts', r.frames[0].length / 3, 'frames', r.frames.length, '+', r.freeFrames.length, 'secs', (Date.now() - t0) / 1000);
const common = { ...meta, quant: r.quant, centre: r.centre, origin: r.origin, area0: r.area0, volume0: r.volume0, brainMl: r.brainMl, cavityMl: r.cavityMl, euler: r.euler, exits: r.exits.map(e => e.name), exitsAt: r.exitsAt, opts };
const main = await packBundle({ meta: { ...common, stats: r.stats }, brainTri: r.brainTri, curv: r.curv, who: r.who, when: r.when, frames: r.frames, skullPos: r.skullPos, skullTri: r.skullTri, deadZone });
fs.writeFileSync(out, main);
const free = await packBundle({ meta: { freeStats: r.freeStats }, freeFrames: r.freeFrames, pair: r.pair, deadZone });
fs.writeFileSync(out.replace(/\.bulge$/, '') + '.free.bulge', free);
console.log(r.pair ? `hemispheres: ${r.pair.nL} + ${r.pair.curv.length - r.pair.nL} vertices, ${r.pair.links.kind.length} fibres` : 'no hemispheres', r.notes.join(' '));
console.log('bundle MB', (main.length / 1e6).toFixed(2), '+ free', (free.length / 1e6).toFixed(2));
