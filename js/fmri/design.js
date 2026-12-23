// From events to a design matrix. Conventions follow nilearn (oversampled boxcars, SPM's or Glover's haemodynamic
// response, cosine drifts), so that a model built here and one built there give the same numbers.
import { lnGamma } from './stats.js';
import { normalInverse } from './mat.js';

const gammaPdf = (x, a, s) => (x <= 0 ? 0 : Math.exp((a - 1) * Math.log(x / s) - x / s - lnGamma(a)) / s);
const HRFS = { spm: { delay: 6, undershoot: 16, disp: 1, udisp: 1, ratio: 0.167 }, glover: { delay: 6, undershoot: 12, disp: 0.9, udisp: 0.9, ratio: 0.48 } };
export function hrf(kind, dt, { len = 32, onset = 0, disp = null } = {}) {
  const h = HRFS[kind] || HRFS.spm, n = Math.round(len / dt), o = new Float64Array(n), d = disp ?? h.disp; let s = 0;
  for (let i = 0; i < n; i++) { const t = i * len / (n - 1) - onset - dt; o[i] = gammaPdf(t, h.delay / d, d) - h.ratio * gammaPdf(t, h.undershoot / h.udisp, h.udisp); s += o[i]; }
  for (let i = 0; i < n; i++) o[i] /= s; return o;
}
// the response, and if asked for how it changes when it comes a little later or lasts a little longer
export function kernels(model, dt) {
  const [base, ...more] = model.split('+'), out = [hrf(base, dt)];
  if (more.includes('time')) { const a = hrf(base, dt), b = hrf(base, dt, { onset: 0.1 }); out.push(a.map((v, i) => (v - b[i]) / 0.1)); }
  if (more.includes('width')) { const d0 = HRFS[base].disp, a = hrf(base, dt), b = hrf(base, dt, { disp: d0 + 0.01 }); out.push(a.map((v, i) => (v - b[i]) / 0.01)); }
  return out;
}
export const SUFFIX = ['', ' · time', ' · width'];

const BEFORE = 24, OVER = 50;
// one condition's regressors on the scan times; ev: [{ onset, duration, weight }]
export function regress(ev, times, tr, model) {
  const T = times.length, start = times[0] - BEFORE, end = times[T - 1] + times[T - 1] / (T - 1 || 1), n = Math.round((T - 1) / (times[T - 1] - times[0]) * (end - start) * OVER) + 1, dt = (end - start) / (n - 1), box = new Float64Array(n);
  const at = (t) => { const k = Math.ceil((t - start) / dt - 1e-9); return Math.max(0, Math.min(n - 1, k)); };
  // an event without a duration is one spike, as tall as it takes to weigh as much as a second of stimulus: t does not care, and percent change stays a number that means something
  for (const e of ev) { const a = at(e.onset), w = (e.weight ?? 1) * (e.duration > 0 ? 1 : 1 / dt); let b = at(e.onset + e.duration); if (b === a && b < n - 1) b++; box[a] += w; box[b] -= w; }
  for (let i = 1; i < n; i++) box[i] += box[i - 1];
  // convolve by adding up a running difference: the boxcar only changes at onsets and offsets
  const jumps = []; for (let i = 0; i < n; i++) { const d = box[i] - (i ? box[i - 1] : 0); if (Math.abs(d) > 1e-12) jumps.push(i, d); }
  if (model.startsWith('fir')) { const bins = +(model.split(':')[1] || 10), out = []; for (let b = 0; b < bins; b++) out.push(Float64Array.from({ length: T }, (_, i) => { const t = times[i] - b * tr; let s = 0; for (const e of ev) if (t >= e.onset - 1e-6 && t < e.onset + Math.max(tr, e.duration) - 1e-6) s += e.weight ?? 1; return s; })); return out; }
  return kernels(model, tr / OVER).map(h => {
    const c = new Float64Array(h.length + 1); for (let i = 0; i < h.length; i++) c[i + 1] = c[i] + h[i];
    const val = (i) => { let s = 0; for (let j = 0; j < jumps.length; j += 2) { const k = i - jumps[j] + 1; if (k > 0) s += jumps[j + 1] * c[Math.min(k, h.length)]; } return s; };
    return Float64Array.from({ length: T }, (_, i) => { const f = (times[i] - start) / dt, a = Math.min(n - 2, Math.floor(f)), w = f - a; return val(a) * (1 - w) + val(a + 1) * w; });
  });
}
export function cosines(T, tr, cutoff) {   // cutoff in seconds; 0 for none. The constant is added by the caller
  const out = []; if (!(cutoff > 0)) return out; const m = Math.min(T - 1, Math.floor(2 * T * tr / cutoff));
  for (let k = 1; k <= m; k++) out.push(Float64Array.from({ length: T }, (_, i) => Math.sqrt(2 / T) * Math.cos(Math.PI / T * (i + 0.5) * k))); return out;
}

// run: { frames, tr, t0, events: [{ onset, duration, name, weight }], motion: [[6]...], confounds: { name: [..] } }
// o: { hrf, cutoff, motion: 0 | 6 | 12 | 24, spikes }
export function buildDesign(run, names, o) {
  const T = run.frames, tr = run.tr, times = Float64Array.from({ length: T }, (_, i) => (run.t0 || 0) + i * tr), cols = [], lab = [], kind = [];
  const add = (v, n, k) => { cols.push(v); lab.push(n); kind.push(k); };
  for (const n of names) { const ev = run.events.filter(e => e.name === n); if (!ev.length) continue; const r = regress(ev, times, tr, o.hrf || 'spm'); r.forEach((v, i) => { if (i && !o.hrf.startsWith('fir')) for (let j = 0; j < i; j++) { let a = 0, b = 0; for (let t = 0; t < T; t++) { a += v[t] * r[j][t]; b += r[j][t] ** 2; } for (let t = 0; t < T; t++) v[t] -= a / (b || 1) * r[j][t]; } add(v, o.hrf.startsWith('fir') ? `${n} +${(i * tr).toFixed(tr % 1 ? 1 : 0)}s` : n + SUFFIX[i], i && !o.hrf.startsWith('fir') ? 'shape' : 'task'); }); }
  if (run.motion && o.motion) {
    const M = run.motion, m = [0, 0, 0, 0, 0, 0].map((_, q) => { const v = Float64Array.from({ length: T }, (_, t) => M[t][q]), a = v.reduce((x, y) => x + y, 0) / T; return v.map(x => x - a); }), nm = ['x', 'y', 'z', 'pitch', 'roll', 'yaw'];
    const more = [...m]; if (o.motion >= 12) m.forEach(v => more.push(v.map((x, i) => x - v[Math.max(0, i - 1)]))); if (o.motion >= 24) more.slice(0, 12).forEach(v => more.push(v.map(x => x * x)));
    more.forEach((v, i) => { let s = 0, a = 0; for (const x of v) a += x / T; for (const x of v) s += (x - a) ** 2; s = Math.sqrt(s / T); add(v.map(x => (i < 12 ? x : x - a) / (s || 1)), nm[i % 6] + ['', ' change', ' ²', ' change ²'][Math.floor(i / 6)], 'motion'); });
  }
  if (o.spikes && run.motion) spikes(run.motion, o.spikes).forEach(t => add(Float64Array.from({ length: T }, (_, i) => (i === t ? 1 : 0)), `spike ${t + 1}`, 'motion'));
  for (const k in run.confounds || {}) add(Float64Array.from(run.confounds[k]), k, 'other');
  cosines(T, tr, o.cutoff).forEach((v, i) => add(v, `drift ${i + 1}`, 'drift')); add(new Float64Array(T).fill(1), 'constant', 'constant');
  const n = cols.length, X = new Float64Array(T * n); for (let j = 0; j < n; j++) for (let t = 0; t < T; t++) X[t * n + j] = cols[j][t];
  return { X, T, n, names: lab, kinds: kind, times };
}
// how far the head jumped between volumes, mm (Power et al.'s framewise displacement: turns count on a 50 mm sphere)
export const jumps = (M) => M.map((p, t) => (t ? [0, 1, 2].reduce((s, q) => s + Math.abs(p[q] - M[t - 1][q]) + 50 * Math.abs(p[3 + q] - M[t - 1][3 + q]), 0) : 0));
export const spikes = (M, mm) => jumps(M).map((v, t) => (v > mm ? t : -1)).filter(t => t >= 0);

// how well each condition can be told from the rest: 1 / (1 - R2) of its regressor on all the others
export function inflation(d) {
  const { X, T, n } = d, out = []; for (let j = 0; j < n; j++) { if (d.kinds[j] !== 'task') { out.push(null); continue; }
    const Z = new Float64Array(T * (n - 1)); for (let t = 0; t < T; t++) for (let k = 0, c = 0; k < n; k++) if (k !== j) Z[t * (n - 1) + c++] = X[t * n + k];
    const { inv } = normalInverse(Z, T, n - 1), b = new Float64Array(n - 1); let mean = 0; for (let t = 0; t < T; t++) { mean += X[t * n + j] / T; for (let k = 0; k < n - 1; k++) b[k] += Z[t * (n - 1) + k] * X[t * n + j]; }
    const w = new Float64Array(n - 1); for (let a = 0; a < n - 1; a++) for (let k = 0; k < n - 1; k++) w[a] += inv[a * (n - 1) + k] * b[k]; let res = 0, tot = 0; for (let t = 0; t < T; t++) { let f = 0; for (let k = 0; k < n - 1; k++) f += Z[t * (n - 1) + k] * w[k]; res += (X[t * n + j] - f) ** 2; tot += (X[t * n + j] - mean) ** 2; }
    out.push(tot / Math.max(res, 1e-12)); } return out;
}
