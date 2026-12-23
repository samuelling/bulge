// The analysis suite without its face: holds the runs, does the work, answers questions about a point on the
// surface. Lives in the worker; `say` posts progress and half-finished maps back.
import { readSeries } from '../core/nifti.js';
import { Prep } from './prep.js';
import { anatomy, whiteEdge } from './edge.js';
import { sampler, project, touched, smoothRows, neighbours, fieldSign, PER } from './surfmap.js';
import { buildDesign, inflation, jumps, cosines } from './design.js';
import { fitRun, contrast } from './glm.js';
import { prfModel, fitPrf, prfCurve } from './prf.js';
import { lnTailT, lnTailF, tFromP, fFromP, fdr } from './stats.js';
import { normalInverse, mul4, inv4, apply4 } from './mat.js';
import { unpackRuns, unsqueeze, nifti } from './pack4.js';
import { GLM_DEFAULTS, PRF_DEFAULTS } from './defaults.js';

export class Engine {
  constructor(say = () => {}) { this.say = say; this.sets = {}; this.surf = null; }

  // the folded surfaces, scanner mm: { skull: { pos, tri }, pair?: { pos, tri } }
  setSurfaces(s) { this.surf = s; this.adj = {}; for (const k in s) this.adj[k] = neighbours(s[k].tri, s[k].pos.length / 3); for (const d of Object.values(this.sets)) this._sample(d); }
  _sample(d) { if (!this.surf || !d.vox) return; const row = new Int32Array(d.dims[0] * d.dims[1] * d.dims[2]).fill(-1); d.vox.forEach((v, i) => { row[v] = i; }); d.S = {}; for (const k in this.surf) d.S[k] = sampler(this.surf[k].pos, this.surf[k].tri, d.M, d.affine, d.dims, i => row[i]); }
  onSurf(d, map, w) { const o = {}; for (const k in d.S) o[k] = project(d.S[k], map, w); return o; }

  // ---------- data ----------
  async load(buf, key) {
    const { meta, parts } = await unpackRuns(buf), d = { ...meta, key, vox: parts.vox }; d.runs = meta.runs.map((r, i) => ({ ...r, Y: unsqueeze({ q: parts['q' + i], mean: parts['m' + i], step: parts['s' + i] }, r.frames) }));
    if (parts.stim) d.stim = { ...meta.stim, x: Float64Array.from(meta.stim.x), y: Float64Array.from(meta.stim.y), frames: parts.stim }; if (parts.check) d.check = { ...meta.check, data: new Uint8ClampedArray(parts.check.buffer) };
    if (parts.region) d.region = parts.region; if (parts.px) d.prf = Object.fromEntries(['x', 'y', 'size', 'amp', 'r2'].map(k => [k, parts['p' + k] || parts['p' + k[0]]])); this.sets[key] = d; this._sample(d); return this.describe(key);
  }
  describe(key) { const d = this.sets[key]; return { key, name: d.name, credit: d.credit, notes: d.notes, nv: d.vox.length, fit: d.fit, check: d.check, contrasts: d.contrasts, hasPrf: !!d.prf, stim: d.stim, regions: d.region && d.S ? { names: d.regions, at: Object.fromEntries(Object.keys(d.S).map(k => [k, labels(d.S[k], d.region)])) } : null, runs: d.runs.map(r => ({ name: r.name, file: r.file, frames: r.frames, tr: r.tr, t0: r.t0, events: r.events, order: r.order, motion: r.motion, jumps: r.motion ? jumps(r.motion) : null })) }; }

  // your own runs: files [{ name, buffer }], seg: the segmented T1
  async read(files) { this.raw = this.raw || []; const out = []; for (const f of files) { this.say({ type: 'step', msg: 'Reading ' + f.name, p: out.length / files.length }); const s = await readSeries(f.buffer, f.name); if (s.frames < 10) throw new Error(`${f.name} has ${s.frames} volume${s.frames === 1 ? '' : 's'}, so it is not a functional run.`); this.raw.push({ name: f.name, s }); out.push({ name: f.name, dims: s.dims, voxel: s.voxel, frames: s.frames, tr: s.tr }); } return out; }
  drop(name) { this.raw = (this.raw || []).filter(r => r.name !== name); }
  // info: { [name]: { tr, sliceTimes, events, order, stim } }
  prep(seg, info) {
    if (!seg) throw new Error('The T1 itself is needed to line the runs up with it. Load it with “Use your T1” first.');
    const say = (msg, p) => this.say({ type: 'step', msg, p }), P = new Prep(anatomy(seg), whiteEdge(seg, seg.hind)); for (const r of this.raw) P.add(r.s, { name: r.name, ...info[r.name] });
    P.motion((m, p) => say(m, 0.55 * p)); const fit = P.align((m, p) => say(m, 0.55 + 0.15 * p)), F = P.runs[0], n = F.n, low = 0.18 * Float32Array.from(P.mean).sort()[Math.floor(n * 0.98)];
    say('Finding the cortex in the functional images', 0.72); const S = Object.values(this.surf).map(s => sampler(s.pos, s.tri, P.M, F.affine, F.dims, i => (P.mean[i] > low ? i : -1))), vox = touched(S); if (vox.length < 500) throw new Error('The functional runs hardly touch the brain in this T1. Are they from the same person and session?');
    const Y = P.extract(vox, (m, p) => say(m, 0.75 + 0.25 * p)), d = { key: 'own', name: 'Your runs', vox, dims: F.dims, affine: Array.from(F.affine), M: Array.from(P.M), fit: { used: fit.used, moved: fit.moved, bbr: fit.bbr }, check: picture(P.mean, F.dims, F.affine, P.M, P.edge) };
    d.runs = P.runs.map((r, i) => ({ name: info[r.name]?.label || r.name, file: r.name, frames: r.frames, tr: r.tr, t0: r.tr / 2, motion: r.motion, events: info[r.name]?.events || null, order: info[r.name]?.order || null, Y: Y[i] })); this.sets.own = d; this._sample(d); this.raw = null; return this.describe('own');
  }
  setRun(key, i, patch) { const d = this.sets[key]; Object.assign(d.runs[i], patch); d.glm = null; return this.describe(key); }
  setStim(key, stim, orders) { const d = this.sets[key]; d.stim = stim; for (const i in orders) d.runs[i].order = orders[i]; d.prf = null; return this.describe(key); }

  // ---------- GLM ----------
  design(key, opts, only) { const d = this.sets[key], o = { ...GLM_DEFAULTS, ...opts }, use = d.runs.map((_, i) => i).filter(i => d.runs[i].events && d.runs[i].events.length && (!only || only.includes(i))), names = [...new Set(use.flatMap(i => d.runs[i].events.map(e => e.name)))].sort(); return { o, use, names, designs: use.map(i => buildDesign(d.runs[i], names, o)) }; }
  preview(key, opts, i = 0) { const { designs, names, use } = this.design(key, opts), D = designs[i]; if (!D) return null; return { names, use, run: i, X: Float32Array.from(D.X), T: D.T, n: D.n, cols: D.names, kinds: D.kinds, vif: inflation(D), spikes: D.names.filter(n => n.startsWith('spike')).length }; }
  glm(key, opts) {
    const d = this.sets[key], { o, use, names, designs } = this.design(key, opts); if (!use.length) throw new Error('No run has events yet, so there is nothing to model.'); const D0 = designs[0]; if (D0.n >= D0.T - 5) throw new Error(`The model has ${D0.n} columns for ${D0.T} volumes. Take some out.`);
    if (d.smoothed !== o.smooth) { d.YS = d.runs.map((r, i) => { this.say({ type: 'step', msg: 'Smoothing', p: 0.3 * i / d.runs.length }); return smoothRows(r.Y, r.frames, d.vox, d.dims, d.affine, o.smooth); }); d.smoothed = o.smooth; }
    const fits = use.map((i, k) => fitRun(d.YS[i], d.vox.length, designs[k], { ar: o.ar, progress: (p) => this.say({ type: 'step', msg: `Fitting run ${k + 1} of ${use.length}`, p: 0.3 + 0.7 * (k + p) / use.length }) })); d.glm = { o, use, names, designs, fits };
    return { names, use, df: fits.reduce((s, f) => s + f.df, 0), columns: designs[0].n, rho: median(fits[0].label) / 100 };
  }
  // rows: [{ condition: weight }]. aside: only asking, the map to save stays the one before
  contrast(key, rows, aside) {
    const d = this.sets[key], c = contrast(d.glm.fits, d.glm.o.hrf.startsWith('fir') ? rows.map(r => this._bins(d, r)) : rows), nv = d.vox.length, ps = new Float64Array(nv), two = c.kind === 't'; for (let v = 0; v < nv; v++) ps[v] = c.stat[v] ? Math.exp(two ? Math.LN2 + lnTailT(c.stat[v], c.df) : lnTailF(c.stat[v], c.q, c.df)) : 1;
    const crit = (p) => (two ? tFromP(p / 2, c.df) : fFromP(p, c.q, c.df)), q = fdr(ps, 0.05); if (!aside) d.con = { ...c, rows };
    return { kind: c.kind, df: c.df, q: c.q, runs: c.runs, rows, stat: this.onSurf(d, c.stat), eff: this.onSurf(d, c.eff), fdr: q > 0 ? crit(q) : Infinity, bonf: crit(0.05 / nv), p001: crit(0.001), top: c.stat.reduce((m, v) => Math.max(m, Math.abs(v)), 0), passed: q > 0 ? ps.filter(p => p <= q).length : 0, nv };
  }

  // with a free-form response there is a column per delay: a condition then means its average from 4 s in to 6 s after it ends
  _bins(d, row) { const o = {}, D = d.glm.designs[0], tr = d.runs[d.glm.use[0]].tr; for (const k in row) { if (!row[k]) continue; const dur = Math.max(...d.runs[d.glm.use[0]].events.filter(e => e.name === k).map(e => e.duration), 0), cols = D.names.map((n, j) => [n, j]).filter(([n]) => n.startsWith(k + ' +')).filter((_, i) => i * tr >= 4 && i * tr <= Math.max(8, dur + 6)); cols.forEach(([n]) => { o[n] = row[k] / cols.length; }); } return o; }

  // ---------- pRF ----------
  prfInput(key, opts) {
    const d = this.sets[key], o = { ...PRF_DEFAULTS, ...opts }, use = d.runs.map((_, i) => i).filter(i => d.runs[i].order && d.runs[i].order.some(v => v >= 0)); if (!d.stim || !use.length) throw new Error('No run has a stimulus yet: the fit needs to know what was on the screen when.');
    const m = prfModel(d.stim, use.map(i => ({ order: d.runs[i].order, tr: d.runs[i].tr, motion: d.runs[i].motion })), o), nv = d.vox.length, Y = new Float32Array(nv * m.T); let t0 = 0;
    for (const i of use) { const r = d.runs[i], T = r.frames, src = o.smooth ? smoothRows(r.Y, T, d.vox, d.dims, d.affine, o.smooth) : r.Y; for (let v = 0; v < nv; v++) { let a = 0; for (let t = 0; t < T; t++) a += src[v * T + t]; a /= T; const k = 100 / Math.max(a, 1); for (let t = 0; t < T; t++) Y[v * m.T + t0 + t] = src[v * T + t] * k - 100; } t0 += T; } return { d, o, m, Y, use, nv };
  }
  prf(key, opts) {
    const { d, o, m, Y, use, nv } = this.prfInput(key, opts); let last = 0; d.prf = fitPrf(m, Y, nv, { floor: o.floor, negative: o.negative, sink: (what, p, out) => { const now = Date.now(); this.say({ type: 'step', msg: what === 'grid' ? 'Grid search, 2,000 pRFs per voxel' : 'Refining the good fits', p: what === 'grid' ? 0.35 * p : 0.35 + 0.65 * p }); if (now - last > 700) { last = now; d.prf = out; this.say({ type: 'partial', key, maps: this.prfMaps(key, false) }); } } });
    d.prfModel = { m, Y, use, negative: !!o.negative }; return this.prfMaps(key);
  }
  prfMaps(key, sign = true) {
    const d = this.sets[key], p = d.prf, r2 = this.onSurf(d, p.r2), x = this.onSurf(d, p.x, p.r2), y = this.onSurf(d, p.y, p.r2), size = this.onSurf(d, p.size, p.r2), amp = this.onSurf(d, p.amp, p.r2), out = { r2, x, y, size, amp }; let far = 0; const f = d.stim; for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w; i++) for (let u = 0; u < f.frames.length; u += f.w * f.h) if (f.frames[u + j * f.w + i] > 127) { far = Math.max(far, Math.hypot(f.x[i], f.y[j])); break; } out.far = far;
    if (sign) { out.sign = {}; for (const k in d.S) out.sign[k] = fieldSign(this.surf[k].tri, x[k], y[k], r2[k], this.adj[k], outward(this.surf[k])); } out.good = p.r2.reduce((s, v) => s + (v > 0.1 ? 1 : 0), 0); out.nv = p.r2.length; return out;
  }

  // ---------- correlation with a point ----------
  // Time courses with drift and motion (and, if asked, the task and the whole-brain average) taken out, each scaled to length 1
  seedReady(key, opts = {}) {
    const d = this.sets[key], id = JSON.stringify(opts); if (d.Z && d.Zid === id) return d; const nv = d.vox.length, use = d.runs.map((_, i) => i), T = use.reduce((s, i) => s + d.runs[i].frames, 0), Z = new Float32Array(nv * T); let t0 = 0;
    for (const i of use) { const r = d.runs[i], n = r.frames, Y = opts.smooth ? smoothRows(r.Y, n, d.vox, d.dims, d.affine, opts.smooth) : r.Y, N = [...cosines(n, r.tr, opts.cutoff ?? 100), new Float64Array(n).fill(1)]; if (r.motion) for (let q = 0; q < 6; q++) { const m = r.motion.reduce((s, p) => s + p[q], 0) / n; N.push(Float64Array.from(r.motion, p => p[q] - m)); }
      if (opts.task && r.events) { const D = buildDesign({ ...r, motion: null }, [...new Set(r.events.map(e => e.name))], { hrf: 'spm+time', cutoff: 0 }); for (let c = 0; c < D.n - 1; c++) N.push(Float64Array.from({ length: n }, (_, t) => D.X[t * D.n + c])); }
      if (opts.global) { const g = new Float64Array(n); for (let v = 0; v < nv; v++) { let a = 0; for (let t = 0; t < n; t++) a += Y[v * n + t]; a = Math.max(a / n, 1); for (let t = 0; t < n; t++) g[t] += Y[v * n + t] / a / nv; } N.push(g); }
      const k = N.length, X = new Float64Array(n * k); N.forEach((v, j) => { for (let t = 0; t < n; t++) X[t * k + j] = v[t]; }); const { inv } = normalInverse(X, n, k), b = new Float64Array(k), c = new Float64Array(k), y = new Float64Array(n);
      for (let v = 0; v < nv; v++) { b.fill(0); c.fill(0); for (let t = 0; t < n; t++) { y[t] = Y[v * n + t]; for (let j = 0; j < k; j++) b[j] += X[t * k + j] * y[t]; } for (let a = 0; a < k; a++) for (let j = 0; j < k; j++) c[a] += inv[a * k + j] * b[j]; let ss = 0; for (let t = 0; t < n; t++) { let f = 0; for (let j = 0; j < k; j++) f += X[t * k + j] * c[j]; y[t] -= f; ss += y[t] ** 2; } ss = Math.sqrt(ss * use.length) || 1; for (let t = 0; t < n; t++) Z[v * T + t0 + t] = y[t] / ss; }
      t0 += n; this.say({ type: 'step', msg: 'Cleaning the time courses', p: t0 / T }); }
    d.Z = Z; d.Zid = id; d.ZT = T; return d;
  }
  seed(key, surface, vertex, opts) { const d = this.seedReady(key, opts), S = d.S[surface], T = d.ZT, Z = d.Z, s = new Float64Array(T); if (S.cover[vertex] < 0.34) return null; for (let k = vertex * PER; k < vertex * PER + PER && S.idx[k] >= 0; k++) { const o = S.idx[k] * T; for (let t = 0; t < T; t++) s[t] += S.w[k] * Z[o + t]; } let l = 0; for (const v of s) l += v * v; l = Math.sqrt(l) || 1; const f = Float32Array.from(s, v => v / l), nv = d.vox.length, r = new Float32Array(nv); for (let v = 0; v < nv; v++) { let q = 0; const o = v * T; for (let t = 0; t < T; t++) q += Z[o + t] * f[t]; r[v] = q; } d.seedMap = r; return { r: this.onSurf(d, r), vertex, surface }; }

  // ---------- the scan as a film ----------
  // Drift and motion out, a little blur, in units of each voxel's own ups and downs. A stimulus that goes round and round
  // is averaged over its rounds, the first one left out: the brain has not caught up with it yet.
  film(key, i, surface) {
    const d = this.sets[key], r = d.runs[i], T = r.frames, nv = d.vox.length, S = d.S[surface], Y = smoothRows(r.Y, T, d.vox, d.dims, d.affine, 4), N = [...cosines(T, r.tr, 128), new Float64Array(T).fill(1)]; if (r.motion) for (let q = 0; q < 6; q++) { const m = r.motion.reduce((s, p) => s + p[q], 0) / T; N.push(Float64Array.from(r.motion, p => p[q] - m)); } const k = N.length, X = new Float64Array(T * k); N.forEach((v, j) => { for (let t = 0; t < T; t++) X[t * k + j] = v[t]; }); const { inv } = normalInverse(X, T, k);
    let per = 0, from = 0, rounds = 0; if (r.order) { const a = r.order.findIndex(v => v >= 0), b = T - [...r.order].reverse().findIndex(v => v >= 0); for (let p = 4; p <= (b - a) / 3 && !per; p++) { let ok = true; for (let t = a; t + p < b; t++) if (r.order[t] !== r.order[t + p]) { ok = false; break; } if (ok) per = p; } if (per) { from = a + per; rounds = Math.floor((b - from) / per); } }
    const n = per || T, Z = new Float32Array(nv * n), b = new Float64Array(k), c = new Float64Array(k), y = new Float64Array(T); for (let v = 0; v < nv; v++) { b.fill(0); c.fill(0); for (let t = 0; t < T; t++) { y[t] = Y[v * T + t]; for (let j = 0; j < k; j++) b[j] += X[t * k + j] * y[t]; } for (let a = 0; a < k; a++) for (let j = 0; j < k; j++) c[a] += inv[a * k + j] * b[j]; let ss = 0; for (let t = 0; t < T; t++) { let f = 0; for (let j = 0; j < k; j++) f += X[t * k + j] * c[j]; y[t] -= f; ss += y[t] ** 2; } const g = 1 / (Math.sqrt(ss / T) || 1); if (per) for (let t = 0; t < per; t++) { let s = 0; for (let q = 0; q < rounds; q++) s += y[from + q * per + t]; Z[v * n + t] = g * s / rounds; } else for (let t = 0; t < T; t++) Z[v * n + t] = g * (0.5 * y[t] + 0.25 * (y[Math.max(0, t - 1)] + y[Math.min(T - 1, t + 1)])); }
    const nV = S.nV, z = new Int8Array(n * nV); for (let v = 0; v < nV; v++) { if (S.cover[v] < 0.34) continue; for (let t = 0; t < n; t++) { let s = 0; for (let q = v * PER; q < v * PER + PER && S.idx[q] >= 0; q++) s += S.w[q] * Z[S.idx[q] * n + t]; z[t * nV + v] = Math.max(-127, Math.min(127, Math.round(40 * s))); } }
    return { n, nV, tr: r.tr, z, loop: !!per, rounds, surface, run: i, name: r.name, lo: per ? 0.45 : r.events ? 0.8 : 1.1, hi: per ? 1.35 : r.events ? 2.3 : 2.8, pics: r.order ? Array.from({ length: n }, (_, t) => r.order[(per ? from : 0) + t]) : null, on: r.events ? Array.from({ length: n }, (_, t) => r.events.filter(e => (r.t0 || 0) + t * r.tr >= e.onset && (r.t0 || 0) + t * r.tr < e.onset + e.duration).map(e => e.name)) : null };
  }

  // ---------- one point ----------
  _mix(d, S, vertex, Y, T) { const y = new Float64Array(T); for (let k = vertex * PER; k < vertex * PER + PER && S.idx[k] >= 0; k++) { const o = S.idx[k] * T; for (let t = 0; t < T; t++) y[t] += S.w[k] * Y[o + t]; } let m = 0; for (const v of y) m += v / T; const s = 100 / Math.max(m, 1); return y.map(v => v * s - 100); }
  probe(key, surface, vertex, what) {
    const d = this.sets[key], S = d.S[surface]; if (S.cover[vertex] < 0.34) return null; const P = this.surf[surface].pos, out = { mm: [P[3 * vertex], P[3 * vertex + 1], P[3 * vertex + 2]], what };
    if (what === 'glm' && d.glm) {
      const { fits, use, designs, names } = d.glm; out.runs = use.map((i, k) => { const T = d.runs[i].frames, y = this._mix(d, S, vertex, d.YS[i], T), D = designs[k], F = fits[k], fit = new Float64Array(T), base = new Float64Array(T), b = new Float64Array(D.n); for (let q = vertex * PER; q < vertex * PER + PER && S.idx[q] >= 0; q++) for (let j = 0; j < D.n; j++) b[j] += S.w[q] * F.beta[S.idx[q] * D.n + j]; for (let t = 0; t < T; t++) for (let j = 0; j < D.n; j++) { const v = b[j] * D.X[t * D.n + j]; if (D.kinds[j] === 'task' || D.kinds[j] === 'shape') fit[t] += v; else base[t] += v; } return { name: d.runs[i].name, tr: d.runs[i].tr, y: Float32Array.from(y, (v, t) => v - base[t]), fit: Float32Array.from(fit), events: d.runs[i].events, b: Array.from(b), cols: D.names }; });
      // average response to each condition, from 4 s before to a good while after, against the seconds just before it
      const tr = out.runs[0].tr, dur = Math.max(...d.runs[use[0]].events.map(e => e.duration)), from = -4, to = Math.min(40, dur + 16), step = tr, nb = Math.round((to - from) / step) + 1; out.avg = { from, step, dur, cond: names.map(n => { const s = new Float64Array(nb), s2 = new Float64Array(nb), c = new Float64Array(nb), f = new Float64Array(nb); out.runs.forEach((r, k) => { const t0 = d.runs[use[k]].t0 || 0; for (const e of r.events) { if (e.name !== n) continue; const v = [], g = []; for (let j = 0; j < nb; j++) { const u = (e.onset + from + j * step - t0) / r.tr, a = Math.floor(u); if (a < 0 || a >= r.y.length - 1) { v.push(NaN); g.push(NaN); continue; } v.push(r.y[a] + (r.y[a + 1] - r.y[a]) * (u - a)); g.push(r.fit[a] + (r.fit[a + 1] - r.fit[a]) * (u - a)); } const pre = v.slice(0, Math.round(-from / step) + 1).filter(x => x === x), z = pre.length ? pre.reduce((p, q) => p + q, 0) / pre.length : 0, pg = g.slice(0, Math.round(-from / step) + 1).filter(x => x === x), zg = pg.length ? pg.reduce((p, q) => p + q, 0) / pg.length : 0; v.forEach((x, j) => { if (x === x) { s[j] += x - z; s2[j] += (x - z) ** 2; f[j] += g[j] - zg; c[j]++; } }); } }); return { name: n, n: Math.max(...c), mean: Float32Array.from(s, (x, j) => x / (c[j] || 1)), se: Float32Array.from(s2, (x, j) => Math.sqrt(Math.max(0, x / (c[j] || 1) - (s[j] / (c[j] || 1)) ** 2) / Math.max(1, c[j] - 1))), fit: Float32Array.from(f, (x, j) => x / (c[j] || 1)) }; }) };
      const fir = d.glm.o.hrf.startsWith('fir'), take = (r, n) => { if (!fir) return r.b[r.cols.indexOf(n)]; const w = this._bins(d, { [n]: 1 }); let s = 0; for (const c in w) { const j = r.cols.indexOf(c); if (j < 0) return undefined; s += w[c] * r.b[j]; } return s; }, mean = (v) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
      out.beta = names.map(n => { const v = out.runs.map(r => take(r, n)).filter(x => x !== undefined); return { name: n, b: mean(v), runs: v }; });
      if (fir) out.fir = names.map(n => ({ name: n, b: designs[0].names.filter(c => c.startsWith(n + ' +')).map(c => mean(out.runs.map(r => r.b[r.cols.indexOf(c)]).filter(x => x !== undefined))) }));
    } else if (what === 'prf' && d.prf) {
      if (!d.prfModel) { const { m, Y, use } = this.prfInput(key, {}); d.prfModel = { m, Y, use }; } const { m, Y, use } = d.prfModel, y = new Float32Array(m.T); let W = 0; for (let k = vertex * PER; k < vertex * PER + PER && S.idx[k] >= 0; k++) { const i = S.idx[k], w = S.w[k]; W += w; for (let t = 0; t < m.T; t++) y[t] += w * Y[i * m.T + t]; } for (let t = 0; t < m.T; t++) y[t] /= W || 1;
      // fitted to this spot's own time course: the average of its voxels' fields need not fit any of them
      const own = fitPrf(m, y, 1, { floor: 0.02, negative: !!d.prfModel.negative }), p = { x: own.x[0], y: own.y[0], size: own.size[0], amp: own.amp[0], r2: own.r2[0] }; out.p = p; Object.assign(out, prfCurve(m, y, p)); out.lens = use.map(i => d.runs[i].frames); out.names = use.map(i => d.runs[i].name); out.tr = d.runs[use[0]].tr; out.orders = use.map(i => d.runs[i].order); { let my = 0, ss = 0, sr = 0; for (const v of out.y) my += v / out.y.length; out.y.forEach((v, t) => { ss += (v - my) ** 2; sr += (v - out.fit[t]) ** 2; }); out.r2 = 1 - sr / (ss || 1); }
    } else { out.runs = d.runs.map(r => ({ name: r.name, tr: r.tr, y: Float32Array.from(this._mix(d, S, vertex, r.Y, r.frames)), events: r.events })); }
    return out;
  }
  // receptive fields of all the vertices within `mm` of one, along the folded sheet
  patch(key, surface, vertex, mm) { const { pos } = this.surf[surface], A = this.adj[surface], dist = new Map([[vertex, 0]]), q = [vertex]; for (let h = 0; h < q.length; h++) { const v = q[h], d0 = dist.get(v); for (let k = A.start[v]; k < A.start[v + 1]; k++) { const u = A.nbr[k], d = d0 + Math.hypot(pos[3 * u] - pos[3 * v], pos[3 * u + 1] - pos[3 * v + 1], pos[3 * u + 2] - pos[3 * v + 2]); if (d <= mm && !(dist.get(u) <= d)) { if (!dist.has(u)) q.push(u); dist.set(u, d); } } } return Int32Array.from(q); }

  async save(key, what) { const d = this.sets[key], vol = new Float32Array(d.dims[0] * d.dims[1] * d.dims[2]), map = { stat: d.con?.stat, effect: d.con?.eff, r2: d.prf?.r2, x: d.prf?.x, y: d.prf?.y, size: d.prf?.size, seed: d.seedMap }[what]; if (!map) throw new Error('That map has not been made yet.'); d.vox.forEach((v, i) => { vol[v] = map[i]; }); return nifti(vol, d.dims, d.affine, 'Bulge ' + what); }
}
// which labelled region, if any, most of what each vertex reads belongs to
function labels(S, lab) { const o = new Uint8Array(S.nV); for (let v = 0; v < S.nV; v++) { if (S.cover[v] < 0.34) continue; const m = {}; for (let k = v * PER; k < v * PER + PER && S.idx[k] >= 0; k++) { const l = lab[S.idx[k]]; m[l] = (m[l] || 0) + S.w[k]; } let b = 0, w = 0; for (const l in m) if (m[l] > w) { w = m[l]; b = +l; } o[v] = b; } return o; }
const median = (a) => { const s = Float32Array.from(a).sort(); return s[s.length >> 1]; };
// which way the triangles wind: +1 if the visual field reads the right way round for someone looking at the cortex from outside
function outward({ pos, tri }) { let v = 0; for (let t = 0; t < tri.length; t += 3) { const a = 3 * tri[t], b = 3 * tri[t + 1], c = 3 * tri[t + 2]; v += (pos[a] - pos[0]) * ((pos[b + 1] - pos[1]) * (pos[c + 2] - pos[2]) - (pos[b + 2] - pos[2]) * (pos[c + 1] - pos[1])) - (pos[a + 1] - pos[1]) * ((pos[b] - pos[0]) * (pos[c + 2] - pos[2]) - (pos[b + 2] - pos[2]) * (pos[c] - pos[0])) + (pos[a + 2] - pos[2]) * ((pos[b] - pos[0]) * (pos[c + 1] - pos[1]) - (pos[b + 1] - pos[1]) * (pos[c] - pos[0])); } return v > 0 ? 1 : -1; }

// Three slices through the average functional image with the T1's grey/white boundary drawn over it: does it fit?
export function picture(mean, dims, affine, M, edge) {
  const [nx, ny, nz] = dims, T = mul4(inv4(affine), M), top = Float32Array.from(mean).sort()[Math.floor(mean.length * 0.995)] || 1, d = [0, 1, 2].map(k => Math.hypot(affine[k], affine[4 + k], affine[8 + k])), sc = 1.15, pts = []; const c = [0, 0, 0]; for (let i = 0; i < edge.p.length; i += 3) { const q = apply4(T, edge.p[i], edge.p[i + 1], edge.p[i + 2]); pts.push(q); for (let k = 0; k < 3; k++) c[k] += q[k] / (edge.p.length / 3); }
  const at = (x, y, z) => { const a = Math.max(0, Math.min(nx - 1.001, x)), b = Math.max(0, Math.min(ny - 1.001, y)), e = Math.max(0, Math.min(nz - 1.001, z)), i = (a | 0) + nx * ((b | 0) + ny * (e | 0)), u = a % 1, v = b % 1; return ((mean[i] * (1 - u) + mean[i + 1] * u) * (1 - v) + (mean[i + nx] * (1 - u) + mean[i + nx + 1] * u) * v); };
  const pan = [[0, 1, 2], [0, 2, 1], [1, 2, 0]].map(([h, v, s]) => { const W = Math.round(dims[h] * d[h] * sc), H = Math.round(dims[v] * d[v] * sc), im = new Uint8ClampedArray(W * H * 4), S = c[s] + (s === 0 ? 8 : 0), flip = affine[4 * 0 + 0] < 0 && h === 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const q = [0, 0, 0]; q[h] = (flip ? W - 1 - i : i) / sc / d[h]; q[v] = (H - 1 - j) / sc / d[v]; q[s] = Math.round(S); const g = Math.min(255, 235 * at(...q) / top), o = 4 * (j * W + i); im[o] = im[o + 1] = im[o + 2] = g; im[o + 3] = 255; } for (const q of pts) if (Math.abs(q[s] - Math.round(S)) < 0.35 / d[s] * 1.5) { let i = Math.round(q[h] * d[h] * sc); if (flip) i = W - 1 - i; const j = H - 1 - Math.round(q[v] * d[v] * sc); if (i < 0 || j < 0 || i >= W || j >= H) continue; const o = 4 * (j * W + i); im[o] = 255; im[o + 1] = 120; im[o + 2] = 60; } return { W, H, im }; });
  const W = pan.reduce((s, p) => s + p.W, 0) + 8, H = Math.max(...pan.map(p => p.H)), out = new Uint8ClampedArray(W * H * 4); let x = 0; for (const p of pan) { const y0 = (H - p.H) >> 1; for (let j = 0; j < p.H; j++) out.set(p.im.subarray(j * p.W * 4, (j + 1) * p.W * 4), 4 * ((j + y0) * W + x)); x += p.W + 4; } return { w: W, h: H, data: out };
}
