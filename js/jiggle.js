// Jiggle. The lamp hangs still in the room and the head turns in front of it, so when you rotate the view
// the bulges are masses on a turning head: they lag, swing past, and wobble to a stop.
//
// Each bulge is a handful of damped springs, not a re-run of the inflation:
//   u  the whole bulge swinging from its neck
//   v  a faster whip, tip against middle
//   S  jelly: it stretches along the swing and thins across it, volume kept, and rings on after
//   k  a twist that trails behind the rotation
// The masses are tracked in room coordinates, where a turning head needs no invented forces, and gravity
// points down the screen: tip the head and the bulges hang the other way. The vertex shader applies the
// result, scaled from nothing at the neck to all of it at the tip, and never further than the nearest bone.
import * as THREE from 'three';
import { edtSq } from './core/volume.js';

export const SLOTS = 8;
// HEFT: the bulges answer to turning as if they hung this many times further out than they do. True to scale,
// an unhurried turn barely stirs them.
const HEFT = 2.1, CELL = 2.5, MAXSPIN = 10;      // mm per cell of the bone distance map; rad/s, the fastest the head is allowed to seem to turn

// GLSL shared by every pass that draws the cortex or its vessels
export const JIGGLE_GLSL = `
uniform vec4 uJG[${SLOTS}]; uniform vec4 uJC[${SLOTS}]; uniform vec3 uJU[${SLOTS}]; uniform vec3 uJV[${SLOTS}]; uniform mat3 uJM[${SLOTS}]; uniform float uJOn;
attribute vec2 jig;                  // which bulge (0: none, else slot + 1), and how much room there is before bone
vec3 jiggle(vec3 p, inout vec3 n) {
  if (uJOn < 0.5 || jig.x < 0.5) return p;
  int i = int(jig.x + 0.5) - 1;
  vec3 r = p - uJG[i].xyz; float d = length(r) + 1e-4, span = uJC[i].w, s = clamp((d - uJG[i].w) / span, 0.0, 1.0);
  float in01 = s > 0.0 && s < 1.0 ? 1.0 : 0.0, w = s * s * (3.0 - 2.0 * s), dw = 6.0 * s * (1.0 - s) * in01 / span, w2 = s * sin(4.4 * s), dw2 = (sin(4.4 * s) + 4.4 * s * cos(4.4 * s)) * in01 / span;
  vec3 A = uJU[i] + uJM[i] * (p - uJC[i].xyz), D = w * A + w2 * uJV[i];
  float L = length(D), m = max(jig.y, 0.01), k = L > 1e-4 ? m * tanh(L / m) / L : 1.0;
  n = normalize(n - k * (r / d * (dw * dot(A, n) + dw2 * dot(uJV[i], n)) + w * (n * uJM[i])));
  return p + k * D;
}`;

const v3 = () => new THREE.Vector3();

export class Jiggle {
  constructor() {
    this.strength = 1; this.on = true;
    const arr = (f) => ({ value: Array.from({ length: SLOTS }, f) });
    this.u = { uJG: arr(() => new THREE.Vector4()), uJC: arr(() => new THREE.Vector4(0, 0, 0, 1)), uJU: arr(v3), uJV: arr(v3), uJM: arr(() => new THREE.Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0)), uJOn: { value: 0 } };
    this.R = new THREE.Quaternion(); this.fresh = true; this.b = []; this.active = false;
  }

  // the skull as a distance map, so that nothing swings through it
  setSkull(p) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < lo[k]) lo[k] = p[i]; if (p[i] > hi[k]) hi[k] = p[i]; }
    const pad = 20, dims = [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k] + 2 * pad) / CELL) + 1), m = new Uint8Array(dims[0] * dims[1] * dims[2]);
    this.g0 = lo.map(v => v - pad); this.gd = dims;
    for (let i = 0; i < p.length; i += 3) m[Math.round((p[i] - this.g0[0]) / CELL) + dims[0] * (Math.round((p[i + 1] - this.g0[1]) / CELL) + dims[1] * Math.round((p[i + 2] - this.g0[2]) / CELL))] = 1;
    this.gdist = edtSq(m, dims); for (let i = 0; i < this.gdist.length; i++) this.gdist[i] = Math.sqrt(this.gdist[i]) * CELL;
  }
  room(x, y, z) {
    const d = this.gd, i = Math.round((x - this.g0[0]) / CELL), j = Math.round((y - this.g0[1]) / CELL), k = Math.round((z - this.g0[2]) / CELL);
    if (i < 0 || j < 0 || k < 0 || i >= d[0] || j >= d[1] || k >= d[2]) return 60;
    return Math.max(0, 0.9 * (this.gdist[i + d[0] * (j + d[1] * k)] - 2.5));
  }

  // Which vertices belong to which bulge at keyframe f, and each bulge's size. `who`: the exit each vertex
  // ends up beyond, `when`: the keyframe it gets out, `exits`: [{ gate, at }] centred on the head.
  shape(pos, who, when, exits, f, out) {
    const E = exits.length, S = Array.from({ length: E }, () => ({ far: 0, n: 0, c: [0, 0, 0], w: 0 })), n = who.length;
    exits.forEach((e, i) => { S[i].d0 = Math.max(10, 0.75 * Math.hypot(e.at[0] - e.gate[0], e.at[1] - e.gate[1], e.at[2] - e.gate[2])); });
    for (let i = 0; i < n; i++) {
      const e = who[i]; if (e < 0 || when[i] > f) { out[2 * i] = 0; continue; }
      const g = exits[e].gate, x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2], d = Math.hypot(x - g[0], y - g[1], z - g[2]), s = S[e];
      out[2 * i] = e + 1; out[2 * i + 1] = this.room(x, y, z);
      if (d > s.far) s.far = d;
      const w = d - s.d0; if (w > 0) { s.n++; s.w += w; s.c[0] += w * x; s.c[1] += w * y; s.c[2] += w * z; }
    }
    this.sizes(S.map((s, i) => ({ gate: exits[i].gate, d0: s.d0, span: s.far - s.d0, c: s.w ? s.c.map(v => v / s.w) : exits[i].at, live: s.n > 40 && s.far - s.d0 > 8 })), false);
  }
  // no skull: the whole brain is one lump of jelly, its outside trailing its middle
  shapeFree(pos, out) {
    const c = [0, 0, 0], n = pos.length / 3; let r = 0;
    for (let i = 0; i < n; i++) { c[0] += pos[3 * i]; c[1] += pos[3 * i + 1]; c[2] += pos[3 * i + 2]; }
    c.forEach((v, k) => { c[k] = v / n; });
    for (let i = 0; i < n; i++) { out[2 * i] = 1; out[2 * i + 1] = 60; const d = Math.hypot(pos[3 * i] - c[0], pos[3 * i + 1] - c[1], pos[3 * i + 2] - c[2]); if (d > r) r = d; }
    this.sizes([{ gate: c, d0: 0, span: r, c, live: true }], true);
  }
  sizes(L, free) {
    if (free !== this.free || L.length !== this.b.length) this.b = L.map(() => null);
    this.free = free;
    L.forEach((l, i) => {
      const o = this.b[i], u = this.u;
      u.uJG.value[i].set(...l.gate, l.d0); u.uJC.value[i].set(...l.c, l.live ? l.span : 1e6);
      if (!l.live) { this.b[i] = null; u.uJU.value[i].set(0, 0, 0); u.uJV.value[i].set(0, 0, 0); u.uJM.value[i].set(0, 0, 0, 0, 0, 0, 0, 0, 0); return; }
      const f = free ? 2.6 : Math.max(1.75, Math.min(4.6, 2.15 * Math.sqrt(50 / l.span)));
      const nb = { ...l, c: new THREE.Vector3(...l.c), w0: 2 * Math.PI * f };
      if (o) { nb.st = o.st; if (nb.st && o.c.distanceTo(nb.c) > 20) nb.st.jump = true; }
      this.b[i] = nb;
    });
    for (let i = L.length; i < SLOTS; i++) this.u.uJC.value[i].w = 1e6;
    this.wake = true;
  }

  // view: the rotation that takes head coordinates to the viewer's. Returns whether anything is still moving.
  step(view, dt) {
    const go = this.on && this.b.some(Boolean); this.u.uJOn.value = go ? 1 : 0;
    if (!go) { this.fresh = true; this.active = false; return false; }
    if (this.fresh) { this.R.copy(view); this.fresh = false; this.wake = true; for (const b of this.b) if (b) b.st = null; }
    const still = this.R.angleTo(view) < 1e-4;
    if (still && !this.active && !this.wake) return false;
    this.wake = false;
    const N = Math.max(1, Math.ceil(Math.min(dt, 0.12) * 240)), h = Math.min(dt, 0.12) / N, B = this.b, Q0 = this.R.clone();
    // the head turns to where the view is, but no faster than a neck could take
    const ang = Q0.angleTo(view), part = Math.min(1, MAXSPIN * h * N / (ang || 1e-9)), Q1 = Q0.clone().slerp(view, part);
    const dq = Q1.clone().multiply(Q0.clone().invert()); if (dq.w < 0) { dq.x *= -1; dq.y *= -1; dq.z *= -1; dq.w *= -1; }
    const om = new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar(2 / (h * N));      // rad/s, in the room
    const Q = new THREE.Quaternion(), P = new THREE.Vector3(), a = v3(), t = v3(), rel = v3(), eq = v3(), down = v3(); let most = 0;
    for (const b of B) if (b && !b.st) {
      const A = b.c.clone().multiplyScalar(HEFT).applyQuaternion(Q0), D = this._sag(b, Q0, v3());
      b.st = { x: A.clone().add(D), vx: v3(), y: A.clone().add(D.clone().multiplyScalar(0.12)), vy: v3(), A, S: new Float64Array(6), vS: new Float64Array(6), k: v3(), vk: v3(), U: v3() };
    } else if (b && b.st.jump) { const A = b.c.clone().multiplyScalar(HEFT).applyQuaternion(Q0); t.copy(A).sub(b.st.A); b.st.x.add(t); b.st.y.add(t); b.st.A.copy(A); b.st.jump = false; }
    for (let s = 1; s <= N; s++) {
      Q.copy(Q0).slerp(Q1, s / N);
      for (const b of B) if (b) { P.copy(b.c).multiplyScalar(HEFT).applyQuaternion(Q); const o = b.st; o.vA = (o.vA || v3()).copy(P).sub(o.A).multiplyScalar(1 / h); o.A.copy(P); o.off = (o.off || v3()).copy(o.x).sub(P); }
      for (let i = 0; i < B.length; i++) {
        const b = B[i]; if (!b) continue; const o = b.st, w = b.w0, lim = 0.34 * b.span, L = o.off.length();
        this._sag(b, Q, down);
        // swing; it stiffens as the neck runs out of slack
        a.copy(o.off).multiplyScalar(-w * w * (1 + (L / lim) ** 2)).addScaledVector(down, w * w); rel.copy(o.vx).sub(o.vA); a.addScaledVector(rel, -2 * 0.12 * w);
        // bulges that lie against each other drag each other along
        for (let j = 0; j < B.length; j++) if (j !== i && B[j] && b.c.distanceTo(B[j].c) < 0.6 * (b.span + B[j].span)) a.addScaledVector(t.copy(o.off).sub(B[j].st.off), -0.9 * w * w);
        o.vx.addScaledVector(a, h); o.x.addScaledVector(o.vx, h);
        most = Math.max(most, rel.length());
        // the end of the leash
        t.copy(o.x).sub(o.A); const far = t.length(), max = 0.62 * b.span;
        if (far > max) { t.divideScalar(far); o.x.copy(o.A).addScaledVector(t, max); const out = rel.copy(o.vx).sub(o.vA).dot(t); if (out > 0) o.vx.addScaledVector(t, -out); }
        // whip
        const w2 = 2.7 * w; a.copy(o.y).sub(o.A).addScaledVector(down, -0.12).multiplyScalar(-w2 * w2); rel.copy(o.vy).sub(o.vA); a.addScaledVector(rel, -2 * 0.13 * w2); most = Math.max(most, rel.length()); o.vy.addScaledVector(a, h); o.y.addScaledVector(o.vy, h); t.copy(o.y).sub(o.A); if (t.length() > 0.15 * b.span) o.y.copy(o.A).add(t.setLength(0.15 * b.span));
        // twist: spin is handed on late
        const w3 = (this.free ? 1.05 : 1.7) * w; a.copy(o.k).multiplyScalar(-w3 * w3); rel.copy(o.vk).sub(om); a.addScaledVector(rel, -2 * 0.12 * w3); o.vk.addScaledVector(a, h); o.k.addScaledVector(rel, h); if (o.k.length() > 0.4) o.k.setLength(0.4);
        most = Math.max(most, rel.length() * b.span);
        // jelly: pulled long along the swing, thin across it (xx yy zz xy yz zx, traceless, in head coordinates)
        t.copy(o.off).sub(down).applyQuaternion(P0.copy(Q).invert()); const l = t.length() + 1e-6, e = 0.55 / b.span, w4 = 1.9 * w, T = [t.x * t.x, t.y * t.y, t.z * t.z, t.x * t.y, t.y * t.z, t.z * t.x];
        for (let c = 0; c < 6; c++) { const want = e * (T[c] / l - (c < 3 ? l / 3 : 0)); o.vS[c] += h * (-w4 * w4 * (o.S[c] - want) - 2 * 0.1 * w4 * o.vS[c]); o.S[c] += h * o.vS[c]; most = Math.max(most, Math.abs(o.vS[c]) * b.span); }
      }
    }
    this.R.copy(Q1); P0.copy(Q1).invert();
    B.forEach((b, i) => {
      if (!b) return; const o = b.st, g = this.strength, u = this.u, S = o.S, k = t.copy(o.k).applyQuaternion(P0).multiplyScalar(this.free ? 1 : 0.6);
      u.uJU.value[i].copy(o.x).sub(o.A).applyQuaternion(P0).multiplyScalar(this.free ? 0 : g);
      u.uJV.value[i].copy(o.y).sub(o.A).applyQuaternion(P0).multiplyScalar(this.free ? 0 : 2.2 * g);
      u.uJM.value[i].set(S[0], S[3] - k.z, S[5] + k.y, S[3] + k.z, S[1], S[4] - k.x, S[5] - k.y, S[4] + k.x, S[2]).multiplyScalar(g);
    });
    // asleep once nothing has moved faster than 1.5 mm/s for a third of a second (longer than any swing
    // hangs at its turning point)
    this.quiet = still && most < 1.5 ? (this.quiet || 0) + dt : 0; this.active = this.quiet < 0.33;
    return true;
  }
  // how far the bulge hangs from where the upright head left it, in the room
  _sag(b, Q, out) { if (this.free) return out.set(0, 0, 0); return out.set(0, 0, 1).applyQuaternion(Q).add(DOWN).multiplyScalar(Math.min(14, 0.22 * b.span)); }

  // the same displacement for something riding on bulge i (the eyeballs), on the CPU
  carry(i, p, room, out) {
    const b = this.b[i]; out.set(0, 0, 0); if (!b || !this.u.uJOn.value) return out;
    const G = this.u.uJG.value[i], C = this.u.uJC.value[i], d = Math.hypot(p[0] - G.x, p[1] - G.y, p[2] - G.z), s = Math.max(0, Math.min(1, (d - G.w) / C.w)), w = s * s * (3 - 2 * s);
    out.set(p[0] - C.x, p[1] - C.y, p[2] - C.z).applyMatrix3(this.u.uJM.value[i]).add(this.u.uJU.value[i]).multiplyScalar(w).addScaledVector(this.u.uJV.value[i], s * Math.sin(4.4 * s));
    const L = out.length(); if (L > 1e-4) out.multiplyScalar(room * Math.tanh(L / room) / L);
    return out;
  }
}
const DOWN = new THREE.Vector3(0, -1, 0), P0 = new THREE.Quaternion();
