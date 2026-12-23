// .fmri: clean time courses of the cortical voxels, small enough to put on a web page. One gzip stream holding a JSON
// header and the binary parts it lists. Signals are stored per run and voxel as 8-bit steps of a fifth of that
// voxel's own volume-to-volume noise, which adds under 1% to it.
const MAGIC = 'BFMRI1\n';
export async function packRuns(meta, parts) {
  const head = new TextEncoder().encode(MAGIC + JSON.stringify({ ...meta, parts: Object.entries(parts).map(([name, a]) => ({ name, type: a.constructor.name, bytes: a.byteLength })) }) + '\n'), len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, head.length, true);
  const gz = new Blob([len, head, ...Object.values(parts).map(a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength))]).stream().pipeThrough(new CompressionStream('gzip')); return new Uint8Array(await new Response(gz).arrayBuffer());
}
export async function unpackRuns(buf) {
  const raw = new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), hl = new DataView(raw.buffer, 0, 4).getUint32(0, true), text = new TextDecoder().decode(raw.subarray(4, 4 + hl)); if (!text.startsWith(MAGIC)) throw new Error('Not a .fmri file.');
  const meta = JSON.parse(text.slice(MAGIC.length)), T = { Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Float32Array, Uint8ClampedArray }, parts = {}; let o = 4 + hl; for (const p of meta.parts) { parts[p.name] = new T[p.type](raw.slice(o, o + p.bytes).buffer); o += p.bytes; } return { meta, parts };
}
export function squeeze(Y, T) {          // -> { q: Int8Array, mean, step }
  const n = Y.length / T, q = new Int8Array(Y.length), mean = new Float32Array(n), step = new Float32Array(n);
  for (let v = 0; v < n; v++) { let m = 0, d = 0, top = 0; for (let t = 0; t < T; t++) m += Y[v * T + t] / T; for (let t = 1; t < T; t++) d += (Y[v * T + t] - Y[v * T + t - 1]) ** 2; for (let t = 0; t < T; t++) top = Math.max(top, Math.abs(Y[v * T + t] - m)); const s = Math.max(Math.sqrt(d / (T - 1) / 2) / 5, top / 127, 1e-6); mean[v] = m; step[v] = s; for (let t = 0; t < T; t++) q[v * T + t] = Math.round((Y[v * T + t] - m) / s); }
  return { q, mean, step };
}
export function unsqueeze({ q, mean, step }, T) { const Y = new Float32Array(q.length); for (let v = 0; v < mean.length; v++) for (let t = 0; t < T; t++) Y[v * T + t] = mean[v] + q[v * T + t] * step[v]; return Y; }

// a map back in the scanner's own grid, for other programs
export async function nifti(vol, dims, affine, note = '') {
  const h = new ArrayBuffer(352), d = new DataView(h), s16 = (o, v) => d.setInt16(o, v, true), f = (o, v) => d.setFloat32(o, v, true); d.setInt32(0, 348, true); [3, ...dims, 1, 1, 1, 1].forEach((v, i) => s16(40 + 2 * i, v)); s16(70, 16); s16(72, 32);
  [1, ...[0, 1, 2].map(k => Math.hypot(affine[k], affine[4 + k], affine[8 + k])), 1, 1, 1, 1].forEach((v, i) => f(76 + 4 * i, v)); f(108, 352); f(112, 1); d.setUint8(123, 10); [...note.slice(0, 79)].forEach((c, i) => d.setUint8(148 + i, c.charCodeAt(0) & 127)); s16(254, 1); for (let i = 0; i < 12; i++) f(280 + 4 * i, affine[i]); [110, 43, 49, 0].forEach((c, i) => d.setUint8(344 + i, c));
  const gz = new Blob([h, Float32Array.from(vol)]).stream().pipeThrough(new CompressionStream('gzip')); return new Uint8Array(await new Response(gz).arrayBuffer());
}
