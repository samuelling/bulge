// .bulge bundle: one gzip stream holding a JSON header and the binary sections it describes.
import { quantiser } from './inflate.js';

const MAGIC = 'BULGE1\n';

function shuffle(bytes, width) {
  const n = bytes.length / width, out = new Uint8Array(bytes.length);
  for (let b = 0; b < width; b++) for (let i = 0; i < n; i++) out[b * n + i] = bytes[i * width + b];
  return out;
}
function unshuffle(bytes, width) {
  const n = bytes.length / width, out = new Uint8Array(bytes.length);
  for (let b = 0; b < width; b++) for (let i = 0; i < n; i++) out[i * width + b] = bytes[b * n + i];
  return out;
}
const u8 = (ta) => new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);

function deltaTri(tri) { const d = new Int32Array(tri.length); let p = 0; for (let i = 0; i < tri.length; i++) { d[i] = tri[i] - p; p = tri[i]; } return d; }
function undeltaTri(d) { const t = new Uint32Array(d.length); let p = 0; for (let i = 0; i < d.length; i++) { p += d[i]; t[i] = p; } return t; }

export function quantiseStatic(pos, q) {
  const out = new Int16Array(pos.length);
  for (let i = 0; i < pos.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round((pos[i] - q.lo[i % 3]) / q.step) - 32768));
  return out;
}

export async function packBundle(b) {
  // b: { meta, brainTri, curv(Float32), frames[Int16Array], skullPos(Int16), skullTri, headPos?, headTri? }
  const nV = b.frames[0].length / 3, K = b.frames.length;
  const fr = new Int16Array(nV * 3 * K);
  fr.set(b.frames[0], 0);
  // frame-to-frame differences, with a 0.09 mm dead zone so vertices resting on bone cost nothing
  const last = Int16Array.from(b.frames[0]), T = b.deadZone ?? 3;
  for (let k = 1; k < K; k++) {
    const c = b.frames[k], o = k * nV * 3;
    for (let i = 0; i < c.length; i++) { let d = c[i] - last[i]; if (d <= T && d >= -T) d = 0; fr[o + i] = d; last[i] += d; }
  }
  // curvature arrives normalised to [-1, 1]; int8 is plenty for a two-tone pattern
  const curv = new Int8Array(b.curv.length);
  for (let i = 0; i < curv.length; i++) curv[i] = Math.round(127 * Math.max(-1, Math.min(1, b.curv[i])));
  const sections = [
    ['brainTri', shuffle(u8(deltaTri(b.brainTri)), 4)],
    ['curv', u8(curv)],
    ['frames', shuffle(u8(fr), 2)],
    ['skullPos', shuffle(u8(b.skullPos), 2)],
    ['skullTri', shuffle(u8(deltaTri(b.skullTri)), 4)],
  ];
  const header = { ...b.meta, nV, frames: K, nSkullV: b.skullPos.length / 3, sections: sections.map(([name, d]) => ({ name, bytes: d.length })) };
  const hb = new TextEncoder().encode(MAGIC + JSON.stringify(header) + '\n');
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, hb.length, true);
  const blob = new Blob([len, hb, ...sections.map(s => s[1])]);
  const gz = blob.stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(gz).arrayBuffer());
}

export async function unpackBundle(arrayBuffer) {
  const raw = new Uint8Array(await new Response(new Blob([arrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const hl = new DataView(raw.buffer, raw.byteOffset, 4).getUint32(0, true);
  const text = new TextDecoder().decode(raw.subarray(4, 4 + hl));
  if (!text.startsWith(MAGIC)) throw new Error('Not a .bulge file.');
  const meta = JSON.parse(text.slice(MAGIC.length));
  let off = 4 + hl;
  const sec = {};
  for (const s of meta.sections) { sec[s.name] = raw.slice(off, off + s.bytes); off += s.bytes; }
  const nV = meta.nV, K = meta.frames;
  const fr = new Int16Array(unshuffle(sec.frames, 2).buffer);
  const frames = [fr.subarray(0, nV * 3)];
  for (let k = 1; k < K; k++) { const a = frames[k - 1], c = fr.subarray(k * nV * 3, (k + 1) * nV * 3); for (let i = 0; i < c.length; i++) c[i] += a[i]; frames.push(c); }
  const curv8 = new Int8Array(sec.curv.buffer);
  const curv = new Float32Array(curv8.length); for (let i = 0; i < curv.length; i++) curv[i] = curv8[i] / 127;
  return {
    meta, frames, curv,
    brainTri: undeltaTri(new Int32Array(unshuffle(sec.brainTri, 4).buffer)),
    skullPos: new Int16Array(unshuffle(sec.skullPos, 2).buffer),
    skullTri: undeltaTri(new Int32Array(unshuffle(sec.skullTri, 4).buffer)),
  };
}
export { quantiser };
