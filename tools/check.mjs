// quick end-to-end check on any volume: node tools/check.mjs <file>
import fs from 'node:fs';
import { prepare, build } from '../js/core/pipeline.js';
const f = process.argv[2];
const buf = fs.readFileSync(f);
const t0 = Date.now();
try {
  const p = await prepare(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), f, {});
  const s = p.seg;
  console.log(f.split('/').pop(), p.vol.format, p.vol.dims.join('x'), 'brain', Math.round(s.stats.brainMl), 'mL, cavity', Math.round(s.stats.cavityMl), 'mL, exits:', s.exits.map(e => e.name).join(', ') || 'none', s.notes.join(' | '));
  const r = build(s, { maxFrames: 14, freeFrames: 6, freeSteps: 60 });
  const last = r.stats[r.stats.length - 1];
  console.log('  verts', r.frames[0].length / 3, 'euler', r.euler, 'frames', r.frames.length, '+', r.freeFrames.length, 'outside', (100 * last.outside).toFixed(1) + '%', 'secs', ((Date.now() - t0) / 1000).toFixed(1));
} catch (e) { console.log(f.split('/').pop(), 'FAILED:', e.message); }
