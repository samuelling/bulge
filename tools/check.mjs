// quick end-to-end check on any volume: node tools/check.mjs <file> [outdir]
import fs from 'node:fs';
import { prepare, build } from '../js/core/pipeline.js';
const f = process.argv[2], out = process.argv[3];
const buf = fs.readFileSync(f);
const t0 = Date.now();
try {
  const p = await prepare(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), f, {});
  const s = p.seg;
  console.log(f.split('/').pop(), p.vol.format, p.vol.dims.join('x'), 'grid', s.dims.join('x'), 'tissue', JSON.stringify(s.tissue), 'brain', Math.round(s.stats.brainMl), 'cavity', Math.round(s.stats.cavityMl), 'erode', s.stats.usedErode, s.notes.join(' | '));
  if (out) { for (const k of ['I', 'brain', 'cavity', 'skull']) fs.writeFileSync(`${out}/${k}.u8`, s[k]); fs.writeFileSync(`${out}/dims.json`, JSON.stringify({ dims: s.dims })); }
  const r = build(s, { maxFrames: 12 });
  const last = r.stats[r.stats.length - 1];
  console.log('  verts', r.frames[0].length / 3, 'euler', r.euler, 'frames', r.frames.length, 'vol', Math.round(last.volume / 1000), 'out', (100 * last.outside).toFixed(1) + '%', 'secs', ((Date.now() - t0) / 1000).toFixed(1));
} catch (e) { console.log(f.split('/').pop(), 'FAILED:', e.message); }
