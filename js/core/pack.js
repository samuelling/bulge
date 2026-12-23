// .bulge bundle: one gzip stream holding a JSON header and the binary sections it describes.
// Sections are optional, so the same format carries a whole subject, or just one frame sequence.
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

// Keyframes are stored as what is left after predicting each vertex to keep moving as it just did
// (scaled by the step count between keyframes), in units of q * 0.03 mm, with a dead zone so that
// vertices at rest cost nothing. The encoder tracks what the decoder will see, so errors do not build up.
function encodeFrames(frames, steps, T, q) {
  const n = frames[0].length, K = frames.length, fr = new Int16Array(n * K);
  fr.set(frames[0], 0);
  const last = Int16Array.from(frames[0]), prev = Int16Array.from(frames[0]);
  for (let k = 1; k < K; k++) {
    const c = frames[k], o = k * n;
    const r = k > 1 && steps[k - 1] > steps[k - 2] ? (steps[k] - steps[k - 1]) / (steps[k - 1] - steps[k - 2]) : 0;
    for (let i = 0; i < n; i++) {
      const p = last[i] + Math.round((last[i] - prev[i]) * r);
      let d = c[i] - p; if (d <= T && d >= -T) d = 0;
      const dq = Math.round(d / q);
      fr[o + i] = dq; prev[i] = last[i]; last[i] = p + dq * q;
    }
  }
  return shuffle(u8(fr), 2);
}
function decodeFrames(bytes, K, steps, q) {
  const fr = new Int16Array(unshuffle(bytes, 2).buffer), n = fr.length / K;
  const frames = [fr.subarray(0, n)];
  for (let k = 1; k < K; k++) {
    const a = frames[k - 1], pv = k > 1 ? frames[k - 2] : a, c = fr.subarray(k * n, (k + 1) * n);
    const r = k > 1 && steps[k - 1] > steps[k - 2] ? (steps[k] - steps[k - 1]) / (steps[k - 1] - steps[k - 2]) : 0;
    for (let i = 0; i < n; i++) c[i] = a[i] + Math.round((a[i] - pv[i]) * r) + c[i] * q;
    frames.push(c);
  }
  return frames;
}

export function quantiseStatic(pos, q) {
  const out = new Int16Array(pos.length);
  for (let i = 0; i < pos.length; i++) out[i] = Math.max(-32768, Math.min(32767, Math.round((pos[i] - q.lo[i % 3]) / q.step) - 32768));
  return out;
}

// pair: the two hemispheres of the inflation with no skull, when freeFrames is about them and not about brainTri
// b: { meta (with stats / freeStats giving each keyframe's step), brainTri?, curv?, frames?, freeFrames?, pair?, skullPos?, skullTri?, deadZone?, quant? }
export async function packBundle(b) {
  const T = b.deadZone ?? 8, q = b.quant ?? 3, sections = [], counts = { codec: { q } };
  const steps = (st, K) => (st && st.length === K) ? st.map(x => x.iter) : Array.from({ length: K }, (_, k) => k);
  if (b.brainTri) sections.push(['brainTri', shuffle(u8(deltaTri(b.brainTri)), 4)]);
  if (b.curv) {
    const curv = new Int8Array(b.curv.length);
    for (let i = 0; i < curv.length; i++) curv[i] = Math.round(127 * Math.max(-1, Math.min(1, b.curv[i])));
    sections.push(['curv', u8(curv)]);
  }
  if (b.who) { sections.push(['who', u8(b.who)]); sections.push(['when', u8(b.when)]); }
  if (b.frames) { sections.push(['frames', encodeFrames(b.frames, steps(b.meta.stats, b.frames.length), T, q)]); counts.frames = b.frames.length; }
  if (b.freeFrames) { sections.push(['freeFrames', encodeFrames(b.freeFrames, steps(b.meta.freeStats, b.freeFrames.length), T, q)]); counts.freeFrames = b.freeFrames.length; }
  if (b.pair) {
    const { tri, curv, wall, nL, links } = b.pair, c8 = new Int8Array(curv.length); for (let i = 0; i < c8.length; i++) c8[i] = Math.round(127 * Math.max(-1, Math.min(1, curv[i])));
    sections.push(['pairTri', shuffle(u8(deltaTri(tri)), 4)], ['pairCurv', u8(c8)], ['pairWall', u8(wall)]); counts.pair = { nL, links };
  }
  if (b.skullPos) sections.push(['skullPos', shuffle(u8(b.skullPos), 2)]);
  if (b.skullTri) sections.push(['skullTri', shuffle(u8(deltaTri(b.skullTri)), 4)]);
  const header = { ...b.meta, ...counts, sections: sections.map(([name, d]) => ({ name, bytes: d.length })) };
  const hb = new TextEncoder().encode(MAGIC + JSON.stringify(header) + '\n');
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, hb.length, true);
  const gz = new Blob([len, hb, ...sections.map(s => s[1])]).stream().pipeThrough(new CompressionStream('gzip'));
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
  const out = { meta }, q = (meta.codec && meta.codec.q) || 1;
  const steps = (st, K) => (st && st.length === K) ? st.map(x => x.iter) : Array.from({ length: K }, (_, k) => k);
  if (sec.frames) out.frames = decodeFrames(sec.frames, meta.frames, steps(meta.stats, meta.frames), q);
  if (sec.freeFrames) out.freeFrames = decodeFrames(sec.freeFrames, meta.freeFrames, steps(meta.freeStats, meta.freeFrames), q);
  if (sec.curv) { const c8 = new Int8Array(sec.curv.buffer); out.curv = new Float32Array(c8.length); for (let i = 0; i < c8.length; i++) out.curv[i] = c8[i] / 127; }
  if (sec.who) { out.who = new Int8Array(sec.who.buffer); out.when = sec.when; }
  if (sec.pairTri) { const c8 = new Int8Array(sec.pairCurv.buffer), curv = new Float32Array(c8.length); for (let i = 0; i < c8.length; i++) curv[i] = c8[i] / 127; out.pair = { ...meta.pair, curv, wall: sec.pairWall, tri: undeltaTri(new Int32Array(unshuffle(sec.pairTri, 4).buffer)) }; }
  if (sec.brainTri) out.brainTri = undeltaTri(new Int32Array(unshuffle(sec.brainTri, 4).buffer));
  if (sec.skullPos) out.skullPos = new Int16Array(unshuffle(sec.skullPos, 2).buffer);
  if (sec.skullTri) out.skullTri = undeltaTri(new Int32Array(unshuffle(sec.skullTri, 4).buffer));
  return out;
}
export { quantiser };
