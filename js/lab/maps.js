// Numbers to colours, for the cortex and for the keys that explain it.
const hex = (h) => [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16));
function table(stops, n = 256) { const c = stops.map(hex), o = new Uint8Array(n * 3); for (let i = 0; i < n; i++) { const f = i / (n - 1) * (c.length - 1), a = Math.min(c.length - 2, Math.floor(f)), w = f - a; for (let k = 0; k < 3; k++) o[3 * i + k] = Math.round(c[a][k] * (1 - w) + c[a + 1][k] * w); } return o; }
// lightness and strength of colour held level, hue going round: no angle looks more important than another
function oklch(L, C, h) { const a = C * Math.cos(h), b = C * Math.sin(h), l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3; return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(v => { v = Math.max(0, Math.min(1, v)); return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); }); }
const WHEEL = new Uint8Array(1080); for (let i = 0; i < 360; i++) { const c = oklch(0.76, 0.17, (i - 65) * Math.PI / 180); WHEEL.set(c, 3 * i); }

export const LUT = {
  warm: table(['#b32b00', '#f05a00', '#ff9a00', '#ffd23c', '#fff6c2']), cool: table(['#1b3fd1', '#1f78f0', '#17b3ef', '#7de3f2', '#e4fcff']),
  ecc: table(['#3b1c78', '#3e4e9c', '#2f7e9e', '#22a08a', '#4fc06a', '#b4dc3a', '#fdea3c']), size: table(['#12305c', '#1b5f94', '#2592b0', '#5cc4b4', '#b6e6bd', '#f5fbdc']), r2: table(['#4a148c', '#a3257f', '#e2544f', '#fb9b2e', '#fdf19a']),
  sign: table(['#2fb4ff', '#1f5fae', '#4c4a52', '#a8651a', '#ffb02e']),
};
export const css = (lut) => 'linear-gradient(to right, ' + Array.from({ length: 9 }, (_, i) => { const k = 3 * Math.round(i / 8 * 255); return `rgb(${lut[k]},${lut[k + 1]},${lut[k + 2]})`; }).join(', ') + ')';
// angle in radians, 0 to the right, counterclockwise. half: the two halves of the view share the colours, mirrored left to right
export function wheel(a, half) { if (half) { a = Math.abs(Math.atan2(Math.cos(a), Math.sin(a))); a = a * 1.8; } const i = ((Math.round(a * 180 / Math.PI) % 360) + 360) % 360; return 3 * i; }
export { WHEEL };
export const eccPos = (e, far) => Math.log(1 + e / (0.12 * far)) / Math.log(1 + 1 / 0.12);   // cortex gives the centre most of the room, so the colours do too

const put = (o, i, lut, t, a) => { const k = 3 * Math.max(0, Math.min(255, Math.round(255 * t))); o[4 * i] = lut[k]; o[4 * i + 1] = lut[k + 1]; o[4 * i + 2] = lut[k + 2]; o[4 * i + 3] = a; };
// two-sided maps. by: what decides (a t value), show: what is coloured. fade: under the threshold it thins out instead of stopping
export function paintStat(by, show, { thr, lo, top, fade, neg = true, pass = null }) {
  const n = by.length, o = new Uint8Array(4 * n); for (let i = 0; i < n; i++) { const v = by[i], a = Math.abs(v); if (a !== a || (!neg && v < 0)) continue; const on = pass ? pass[i] : a >= thr; if (!on && !fade) continue; const s = show[i], m = (Math.abs(s) - lo) / Math.max(1e-6, top - lo); put(o, i, s < 0 ? LUT.cool : LUT.warm, 0.08 + 0.92 * m, on ? 255 : Math.round(210 * Math.min(1, a / Math.max(thr, 1e-6)) ** 3)); } return o;
}
export function paintPrf(m, k, map, { r2: thr, half, near = 0, farther = 1e9, fade, far, sizeTop }) {
  const R = m.r2[k], X = m.x[k], Y = m.y[k], n = R.length, o = new Uint8Array(4 * n); for (let i = 0; i < n; i++) {
    const r = R[i]; if (!(r > (fade ? 0.02 : thr))) continue; const e = Math.hypot(X[i], Y[i]); if (e !== e || e < near || e > farther) continue; const a = r >= thr ? 255 : Math.round(220 * (r / thr) ** 2);
    if (map === 'angle') { const q = wheel(Math.atan2(Y[i], X[i]), half); o[4 * i] = WHEEL[q]; o[4 * i + 1] = WHEEL[q + 1]; o[4 * i + 2] = WHEEL[q + 2]; o[4 * i + 3] = a; } else if (map === 'ecc') put(o, i, LUT.ecc, eccPos(e, far), a); else if (map === 'size') put(o, i, LUT.size, m.size[k][i] / sizeTop, a); else if (map === 'r2') put(o, i, LUT.r2, r / 0.8, a); else if (map === 'sign') { const s = m.sign[k][i]; if (s === s) put(o, i, LUT.sign, 0.5 + 0.5 * s, a); }
  } return o;
}
// how much each spot's window covers one place in the view
export function paintField(m, k, at, thr) { const R = m.r2[k], X = m.x[k], Y = m.y[k], S = m.size[k], n = R.length, o = new Uint8Array(4 * n), pad = (0.5 * at.r) ** 2; for (let i = 0; i < n; i++) { if (!(R[i] >= thr)) continue; const d = (X[i] - at.x) ** 2 + (Y[i] - at.y) ** 2, g = Math.exp(-d / (2 * (S[i] * S[i] + pad))); if (g > 0.12) put(o, i, LUT.warm, g, Math.round(255 * Math.min(1, g * 2.2))); } return o; }
// one moment of the scan. f: frame to frame + 1, w the way between them; ok: which vertices to colour at all
export function paintFilm(F, f, w, ok) { const n = F.nV, o = new Uint8Array(4 * n), a = (f % F.n) * n, b = (F.loop ? (f + 1) % F.n : Math.min(F.n - 1, f + 1)) * n; for (let i = 0; i < n; i++) { if (ok && !ok[i]) continue; const v = (F.z[a + i] * (1 - w) + F.z[b + i] * w) / 40, m = Math.abs(v); if (m < F.lo) continue; put(o, i, v < 0 ? LUT.cool : LUT.warm, Math.min(1, (m - F.lo) / (F.hi - F.lo)), Math.round(255 * Math.min(1, (m - F.lo) / (0.35 * (F.hi - F.lo))))); } return o; }
