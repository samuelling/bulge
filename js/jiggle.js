// Jiggle: every bulge is stuffed with tissue. Turning the view turns the head in a room whose lamp and
// whose "down" stay put, and what hangs out of the head has weight.
//
// Each bulge is filled with a lattice of cells about a centimetre across, solved as a soft solid in the
// head's own frame, with the forces a turning head exerts on what it carries:
//   springs along edges and diagonals   it resists shearing, and more so the further it is pulled
//   a pressure in every cell            it cannot be squeezed smaller, so flattened flesh spreads sideways
//   friction inside                     short ripples die at once, the big slow swing goes on for a second or two
//   density and stiffness that vary     lobes of brain are not jelly from a mould; heavy parts trail, soft parts follow
//   bone, and the neighbouring bulges   it slaps against them, and sticks a little
// The motion therefore starts at the neck and travels out through the flesh. The lattice goes to the
// graphics card as a small 3D texture that every pass bends the surface, vessels and shadows with.
import * as THREE from 'three';
import { edtSq } from './core/volume.js';

export const SLOTS = 8;
const N = 10, N2 = N * N, N3 = N * N * N;            // lattice nodes per side, per bulge
// HEFT: the tissue answers to turning this many times more than life size; true to scale, an unhurried turn barely stirs it
const HEFT = 1.25, BONE = 2.5, MAXSPIN = 9, H = 1 / 400;
const SHEAR = 560, BULK = 1150, GRAVITY = 2300;      // wave speeds in the tissue, mm/s; how hard a tipped head pulls, mm/s2

export const JIGGLE_GLSL = `
precision highp sampler3D;
uniform sampler3D tField; uniform vec4 uGrid[${SLOTS}]; uniform float uJOn; uniform mat4 uHemi[2];
attribute float side;                // 0: nothing special, 1: on the left hemisphere, 2: on the right (they can be pulled apart)
attribute vec2 jig;                  // which bulge (0: none, else slot + 1), and how much room there is before bone
float jArea = 1.0;                   // how much the skin is stretched (above 1) or crowded (below) here
vec3 jTap(vec3 c, float z0) { c = clamp(c, 0.0, ${N - 1}.0) + 0.5; return texture(tField, vec3(c.xy / ${N}.0, (c.z + z0) / ${N * SLOTS}.0)).xyz; }
// the lattice's displacement at p, as a smooth cubic B-spline in eight looks
vec3 jField(vec3 p, int i) {
  vec3 g = (p - uGrid[i].xyz) / uGrid[i].w, b = floor(g), f = g - b, f2 = f * f, f3 = f2 * f, o = 1.0 - f;
  vec3 w0 = o * o * o / 6.0, w1 = 2.0 / 3.0 - f2 + 0.5 * f3, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3, a = w0 + w1, c = w2 + w3, s = b - 1.0 + w1 / a, t = b + 1.0 + w3 / c;
  float z = float(i) * ${N}.0;
  return c.z * (c.y * (c.x * jTap(t, z) + a.x * jTap(vec3(s.x, t.yz), z)) + a.y * (c.x * jTap(vec3(t.x, s.y, t.z), z) + a.x * jTap(vec3(s.xy, t.z), z)))
       + a.z * (c.y * (c.x * jTap(vec3(t.xy, s.z), z) + a.x * jTap(vec3(s.x, t.y, s.z), z)) + a.y * (c.x * jTap(vec3(t.x, s.yz), z) + a.x * jTap(s, z)));
}
vec3 wobble(vec3 p, inout vec3 n) {
  if (uJOn < 0.5 || jig.x < 0.5) return p;
  int i = int(jig.x + 0.5) - 1;
  vec3 D = jField(p, i); float L = length(D), m = max(jig.y, 0.01), k = L > 1e-4 ? m * tanh(L / m) / L : 1.0, e = 0.45 * uGrid[i].w;
  vec3 t1 = normalize(abs(n.x) < 0.7 ? cross(n, vec3(1.0, 0.0, 0.0)) : cross(n, vec3(0.0, 1.0, 0.0))), t2 = cross(n, t1);
  vec3 a = t1 * e + k * (jField(p + t1 * e, i) - D), b = t2 * e + k * (jField(p + t2 * e, i) - D), c = cross(a, b); float l = length(c);
  jArea = l / (e * e); if (l > 1e-6) n = c / l;
  return p + k * D;
}
vec3 jiggle(vec3 p, inout vec3 n) {
  p = wobble(p, n); if (side < 0.5) return p;
  if (side < 1.5) { n = mat3(uHemi[0]) * n; return (uHemi[0] * vec4(p, 1.0)).xyz; }
  n = mat3(uHemi[1]) * n; return (uHemi[1] * vec4(p, 1.0)).xyz;
}`;

// the thirteen ways a node can have a neighbour, counted once each, and the eight corners of a cell
const DIRS = []; for (let z = 0; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) if (z || y > 0 || (!y && x > 0)) DIRS.push([x, y, z, Math.hypot(x, y, z)]);
const CORNER = []; for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) CORNER.push([x, y, z, x + N * y + N2 * z]);
const hash = (x, y, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
// smooth lumps about 20 mm across, 0..1
function lump(x, y, z) {
  x = x / 20 + 50; y = y / 20 + 50; z = z / 20 + 50; const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z), s = (t) => t * t * (3 - 2 * t), u = s(x - a), v = s(y - b), w = s(z - c); let r = 0;
  for (let k = 0; k < 8; k++) r += hash(a + (k & 1), b + ((k >> 1) & 1), c + (k >> 2)) * (k & 1 ? u : 1 - u) * (k & 2 ? v : 1 - v) * (k & 4 ? w : 1 - w);
  return r;
}

// Specks of skin counted as inside the skull in the middle of a bulge would stay put while it swings. All
// but the one big inside patch join whatever surrounds them.
function adopt(tri, who, when) {
  who = Int8Array.from(who); when = Uint8Array.from(when); const n = who.length, up = new Int32Array(n), size = new Int32Array(n).fill(1); for (let i = 0; i < n; i++) up[i] = i;
  const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) { const a = tri[t + k], b = tri[t + (k + 1) % 3]; if (who[a] < 0 && who[b] < 0) { let x = root(a), y = root(b); if (x !== y) { if (size[x] < size[y]) [x, y] = [y, x]; up[y] = x; size[x] += size[y]; } } }
  let main = -1; for (let i = 0; i < n; i++) if (who[i] < 0 && up[i] === i && (main < 0 || size[i] > size[main])) main = i;
  const votes = new Map(); for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) for (const d of [1, 2]) { const a = tri[t + k], b = tri[t + (k + d) % 3]; if (who[a] < 0 && who[b] >= 0) { const r = root(a); if (r === main) continue; let v = votes.get(r); if (!v) votes.set(r, v = { n: {}, w: 0 }); v.n[who[b]] = (v.n[who[b]] || 0) + 1; v.w = Math.max(v.w, when[b]); } }
  const old = who.slice(); for (let i = 0; i < n; i++) if (old[i] < 0) { const v = votes.get(root(i)); if (v) { who[i] = +Object.keys(v.n).reduce((a, b) => v.n[a] >= v.n[b] ? a : b); when[i] = v.w; } }
  return [who, when];
}

export class Jiggle {
  constructor() {
    this.strength = 1; this.on = true;
    this.tex = new THREE.Data3DTexture(new Uint16Array(4 * N3 * SLOTS), N, N, N * SLOTS);
    this.tex.format = THREE.RGBAFormat; this.tex.type = THREE.HalfFloatType; this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter; this.tex.needsUpdate = true;
    this.u = { tField: { value: this.tex }, uGrid: { value: Array.from({ length: SLOTS }, () => new THREE.Vector4(0, 0, 0, 1)) }, uJOn: { value: 0 }, uHemi: { value: [new THREE.Matrix4(), new THREE.Matrix4()] } };
    this.body = [0, 1].map(() => ({ q: new THREE.Quaternion(), t: new THREE.Vector3(), w: new THREE.Vector3(), v: new THREE.Vector3() })); this.apart = 0; this.parted = false;
    const T = N3 * SLOTS;
    this.D = new Float32Array(3 * T); this.W = new Float32Array(3 * T); this.F = new Float32Array(3 * T);      // displacement, velocity, force; all in the head's frame
    this.X = new Float32Array(3 * T); this.M = new Float32Array(T); this.state = new Uint8Array(T);              // rest place, mass, 0 empty / 1 held / 2 free
    this.bone = new Float32Array(4 * T);                                                                        // way to the nearest bone: direction away from it, distance
    this.het = new Float32Array(T); this.R = new THREE.Quaternion(); this.om = new THREE.Vector3(); this.b = []; this.reset();
  }
  reset() { this.b = []; this.ready = null; this.D.fill(0); this.W.fill(0); this.om.set(0, 0, 0); this.fresh = true; this.active = false; this.built = null; this.dueShape = null; this.u.uJOn.value = 0; for (const b of this.body || []) { b.w.set(0, 0, 0); b.v.set(0, 0, 0); } }

  // the skull as a distance map
  setSkull(p) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < lo[k]) lo[k] = p[i]; if (p[i] > hi[k]) hi[k] = p[i]; }
    const pad = 20, dims = [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k] + 2 * pad) / BONE) + 1), m = new Uint8Array(dims[0] * dims[1] * dims[2]);
    this.g0 = lo.map(v => v - pad); this.gd = dims;
    for (let i = 0; i < p.length; i += 3) m[Math.round((p[i] - this.g0[0]) / BONE) + dims[0] * (Math.round((p[i + 1] - this.g0[1]) / BONE) + dims[1] * Math.round((p[i + 2] - this.g0[2]) / BONE))] = 1;
    this.gdist = edtSq(m, dims); for (let i = 0; i < this.gdist.length; i++) this.gdist[i] = Math.sqrt(this.gdist[i]) * BONE;
  }
  _toBone(x, y, z) {
    const d = this.gd, i = Math.round((x - this.g0[0]) / BONE), j = Math.round((y - this.g0[1]) / BONE), k = Math.round((z - this.g0[2]) / BONE);
    return i < 0 || j < 0 || k < 0 || i >= d[0] || j >= d[1] || k >= d[2] ? 70 : this.gdist[i + d[0] * (j + d[1] * k)];
  }
  room(x, y, z) { return Math.max(0, 0.9 * (this._toBone(x, y, z) - 2.5)); }

  // Lay out one lattice per bulge, big enough for it at its fullest. `ends`: vertex positions to be covered.
  // who null: no skull, the brain is a single lump held by its middle.
  // part: with no skull, which hemisphere each vertex belongs to (1 or 2); each is then a lump of its own.
  prepare(ends, tri, who, when, exits, part) {
    if (who) [who, when] = adopt(tri, who, when);
    this.reset(); this.tri = tri; this.who = who; this.when = when; const free = this.free = !who, E = free ? (part ? 2 : 1) : Math.min(SLOTS, exits.length); this.part = free ? part || null : null;
    const box = Array.from({ length: E }, () => ({ lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9], n: 0 }));
    for (const p of ends) for (let i = 0, n = p.length / 3; i < n; i++) { const e = free ? (part ? part[i] - 1 : 0) : who[i]; if (e < 0 || e >= E) continue; const b = box[e]; b.n++; for (let k = 0; k < 3; k++) { const v = p[3 * i + k]; if (v < b.lo[k]) b.lo[k] = v; if (v > b.hi[k]) b.hi[k] = v; } }
    this.b = box.map((b, e) => {
      if (b.n < 40) return null;
      const c = b.lo.map((v, k) => (v + b.hi[k]) / 2), L = Math.max(11, Math.max(...b.lo.map((v, k) => b.hi[k] - v)) / (N - 3)), o = c.map(v => v - L * (N - 1) / 2), G = free ? c : exits[e].gate;
      const d0 = free ? Math.max(26, L) : Math.max(10, 0.75 * Math.hypot(...[0, 1, 2].map(k => exits[e].at[k] - G[k])));
      for (let i = 0; i < N3; i++) {
        const q = e * N3 + i, x = o[0] + L * (i % N), y = o[1] + L * (((i / N) | 0) % N), z = o[2] + L * ((i / N2) | 0); this.X[3 * q] = x; this.X[3 * q + 1] = y; this.X[3 * q + 2] = z; this.het[q] = lump(x, y, z);
        if (free) { this.bone[4 * q + 3] = 1e3; continue; }
        const s = BONE, d = this._toBone(x, y, z), gx = this._toBone(x + s, y, z) - this._toBone(x - s, y, z), gy = this._toBone(x, y + s, z) - this._toBone(x, y - s, z), gz = this._toBone(x, y, z + s) - this._toBone(x, y, z - s), l = Math.hypot(gx, gy, gz) || 1;
        this.bone.set([gx / l, gy / l, gz / l, d], 4 * q);
      }
      this.u.uGrid.value[e].set(...o, L);
      return { L, o, gate: G, d0, live: false };
    });
    // threads of inside skin that run far out over a bulge belong to it as well
    if (!free) for (let pass = 0; pass < 8; pass++) { let add = 0; const T = this.tri, p = ends[ends.length - 1], w = this.who; for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) for (const d of [1, 2]) { const a = T[t + k], c = T[t + (k + d) % 3], b = this.b[w[c]]; if (w[a] >= 0 || !b) continue; const g = b.gate; if (Math.hypot(p[3 * a] - g[0], p[3 * a + 1] - g[1], p[3 * a + 2] - g[2]) > b.d0 + 22) { w[a] = w[c]; this.when[a] = this.when[c]; add++; } } if (!add) break; }
    this.tris = []; const T = this.tri; for (let t = 0; t < T.length; t += 3) if (free || (who[T[t]] >= 0 && who[T[t]] === who[T[t + 1]] && who[T[t]] === who[T[t + 2]])) this.tris.push(t);
    // skin that joins skin held inside the skull can go only as far as the sheet between them reaches
    this.leash = new Float32Array(this.X.length ? ends[0].length / 3 : 0).fill(1e3);
    if (!free) { const l = this.leash, w = this.who; for (let i = 0; i < l.length; i++) if (w[i] < 0) l[i] = 0; for (let pass = 1; pass <= 12; pass++) for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) for (const d of [1, 2]) { const a = T[t + k], c = T[t + (k + d) % 3]; if (l[a] > pass && l[c] === pass - 1) l[a] = pass; } for (let i = 0; i < l.length; i++) if (l[i] < 1e3) l[i] = l[i] >= 12 ? 1e3 : 2.2 * l[i] + 0.12 * l[i] ** 3; }
    this.ready = true;
  }

  // the cortex at keyframe f; writes the per-vertex data the shader needs
  shape(pos, f, out) {
    const n = pos.length / 3, who = this.who, when = this.when;
    for (let i = 0; i < n; i++) {
      const e = this.free ? (this.part ? this.part[i] - 1 : 0) : who[i];
      if (e < 0 || !this.b[e] || (!this.free && when[i] > f)) { out[2 * i] = 0; continue; }
      out[2 * i] = e + 1; out[2 * i + 1] = this.free ? 1e3 : Math.min(this.leash[i], this.room(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]));
    }
    this.dueShape = { pos, out }; this.wake = true;
  }

  // which cells of each lattice hold tissue, and how they hang together
  _build() {
    const { pos, out } = this.dueShape, T = this.tri, S = this.state, old = S.slice(), cell = new Uint8Array(N3 * SLOTS); this.dueShape = null; this.built = performance.now();
    const mark = (e, x, y, z) => { const b = this.b[e], i = Math.floor((x - b.o[0]) / b.L), j = Math.floor((y - b.o[1]) / b.L), k = Math.floor((z - b.o[2]) / b.L); if (i >= 0 && j >= 0 && k >= 0 && i < N - 1 && j < N - 1 && k < N - 1) { cell[e * N3 + i + N * j + N2 * k] = 1; b.n++; } };
    for (const b of this.b) if (b) b.n = 0;
    for (const t of this.tris) {
      const a = T[t], b = T[t + 1], c = T[t + 2], e = out[2 * a] - 1; if (e < 0 || out[2 * b] !== e + 1 || out[2 * c] !== e + 1) continue;
      const A = 3 * a, B = 3 * b, C = 3 * c; mark(e, pos[A], pos[A + 1], pos[A + 2]);
      mark(e, (pos[A] + pos[B] + pos[C]) / 3, (pos[A + 1] + pos[B + 1] + pos[C + 1]) / 3, (pos[A + 2] + pos[B + 2] + pos[C + 2]) / 3);
      mark(e, (pos[A] + pos[B]) / 2, (pos[A + 1] + pos[B + 1]) / 2, (pos[A + 2] + pos[B + 2]) / 2); mark(e, (pos[C] + pos[B]) / 2, (pos[C + 1] + pos[B + 1]) / 2, (pos[C + 2] + pos[B + 2]) / 2);
    }
    const sp = [], ce = [], halo = [], stack = new Int32Array(N3 * 6); S.fill(0); this.M.fill(0);
    this.b.forEach((b, e) => {
      if (!b) return; b.live = b.n > 160; if (!b.live) return;
      const q0 = e * N3, d0 = b.d0 + 0.4 * b.L, C = cell.subarray(q0, q0 + N3), at = (i) => Math.hypot(this.X[3 * (q0 + i)] + b.L / 2 - b.gate[0], this.X[3 * (q0 + i) + 1] + b.L / 2 - b.gate[1], this.X[3 * (q0 + i) + 2] + b.L / 2 - b.gate[2]);
      // the neck is plugged; then what the outside air cannot reach is full of tissue
      if (!this.free) for (let i = 0; i < N3; i++) if (!C[i] && at(i) < d0) C[i] = 4;
      let h = 0; const inC = (i) => i % N < N - 1 && ((i / N) | 0) % N < N - 1 && ((i / N2) | 0) < N - 1;
      for (let i = 0; i < N3; i++) { const x = i % N, y = ((i / N) | 0) % N, z = (i / N2) | 0; if (inC(i) && !C[i] && (!x || !y || !z || x === N - 2 || y === N - 2 || z === N - 2)) { C[i] = 2; stack[h++] = i; } }
      while (h) { const i = stack[--h]; for (const d of [1, -1, N, -N, N2, -N2]) { const j = i + d; if (j < 0 || j >= N3 || !inC(j) || C[j] || Math.abs(i % N - j % N) > 1) continue; C[j] = 2; stack[h++] = j; } }
      for (let i = 0; i < N3; i++) {
        if (!inC(i) || C[i] === 2 || C[i] === 4) continue; const phi = C[i] === 1 ? 0.5 : 1; ce.push(q0 + i, phi, e);
        for (const c of CORNER) { const q = q0 + i + c[3]; S[q] = 2; this.M[q] += phi / 8; }
      }
      for (let i = 0; i < N3; i++) { const q = q0 + i; if (S[q] && Math.hypot(this.X[3 * q] - b.gate[0], this.X[3 * q + 1] - b.gate[1], this.X[3 * q + 2] - b.gate[2]) < (this.free ? b.d0 : d0)) S[q] = 1; }
      // anything not joined to the neck is held where it is
      const seen = new Uint8Array(N3); h = 0; for (let i = 0; i < N3; i++) if (S[q0 + i] === 1) { seen[i] = 1; stack[h++] = i; }
      while (h) { const i = stack[--h]; for (const d of [1, -1, N, -N, N2, -N2]) { const j = i + d; if (j < 0 || j >= N3 || seen[j] || !S[q0 + j] || Math.abs(i % N - j % N) > 1) continue; seen[j] = 1; stack[h++] = j; } }
      const K = SHEAR * SHEAR / (3 * b.L * b.L);
      for (let i = 0; i < N3; i++) {
        const q = q0 + i; if (!S[q]) continue; if (!seen[i]) S[q] = 1;
        this.M[q] = Math.max(0.12, this.M[q]) * (0.55 + 0.9 * this.het[q]);
        const x = i % N, y = ((i / N) | 0) % N, z = (i / N2) | 0;
        DIRS.forEach((d, k) => { const X = x + d[0], Y = y + d[1], Z = z + d[2]; if (X < 0 || Y < 0 || Z < 0 || X >= N || Y >= N || Z >= N) return; const r = q0 + X + N * Y + N2 * Z; if (S[r]) sp.push(q, r, k, K * Math.min(1, 1.2 * Math.min(this.M[q], this.M[r])) * (0.55 + 0.9 * (1 - this.het[q])), b.L); });
      }
    });
    // empty nodes round the edge copy their neighbours, so the surface has something to lean on
    for (let ring = 0; ring < 2; ring++) { const add = []; this.b.forEach((b, e) => { if (!b || !b.live) return; for (let i = 0; i < N3; i++) { const q = e * N3 + i; if (S[q]) continue; const x = i % N, y = ((i / N) | 0) % N, z = (i / N2) | 0, l = []; for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const X = x + d[0], Y = y + d[1], Z = z + d[2]; if (X < 0 || Y < 0 || Z < 0 || X >= N || Y >= N || Z >= N) continue; const r = e * N3 + X + N * Y + N2 * Z; if (S[r]) l.push(r); } if (l.length) add.push([q, l]); } }); for (const a of add) { S[a[0]] = 3; halo.push(a); } }
    this.sI = Int32Array.from({ length: sp.length / 5 }, (_, i) => sp[5 * i]); this.sJ = Int32Array.from(this.sI, (_, i) => sp[5 * i + 1]); this.sD = Uint8Array.from(this.sI, (_, i) => sp[5 * i + 2]); this.sK = Float32Array.from(this.sI, (_, i) => sp[5 * i + 3]); this.sL = Float32Array.from(this.sI, (_, i) => sp[5 * i + 4]);
    // friction, as strong as wanted or as strong as the time step can carry, whichever is less
    this.sB = Float32Array.from(this.sL, L => Math.min(0.024, 0.62 / (34 * SHEAR * SHEAR / (3 * L * L) * H)));
    this.cI = Int32Array.from({ length: ce.length / 3 }, (_, i) => ce[3 * i]); this.cP = Float32Array.from(this.cI, (_, i) => ce[3 * i + 1]); this.cL = Float32Array.from(this.cI, (_, i) => this.b[ce[3 * i + 2]].L); this.cJ = new Float32Array(this.cI.length).fill(1);
    this.halo = halo; this.nodes = []; for (let q = 0; q < S.length; q++) if (S[q] === 2) this.nodes.push(q); this.nodes = Int32Array.from(this.nodes);
    for (let q = 0; q < S.length; q++) if (S[q] === 1 || !S[q]) for (let k = 0; k < 3; k++) { this.D[3 * q + k] = 0; this.W[3 * q + k] = 0; }
    // where two bulges lie against each other
    this.pairs = []; const B = this.b.map((b, e) => { if (!b || !b.live) return null; const l = []; for (let i = 0; i < N3; i++) if (S[e * N3 + i] === 2) l.push(e * N3 + i); return l; });
    for (let a = 0; a < B.length; a++) for (let c = a + 1; c < B.length; c++) {
      if (!B[a] || !B[c]) continue; const A = this.b[a], C = this.b[c], reach = 0.62 * (A.L + C.L); if ([0, 1, 2].some(k => A.o[k] > C.o[k] + N * C.L + reach || C.o[k] > A.o[k] + N * A.L + reach)) continue;
      for (const i of B[a]) { let bd = reach * reach, bj = -1; for (const j of B[c]) { const x = this.X[3 * i] - this.X[3 * j], y = this.X[3 * i + 1] - this.X[3 * j + 1], z = this.X[3 * i + 2] - this.X[3 * j + 2], d = x * x + y * y + z * z; if (d < bd) { bd = d; bj = j; } }
        if (bj >= 0) { const m = [0, 1, 2].map(k => (A.o[k] + C.o[k] * -1) + (N - 1) / 2 * (A.L - C.L)), l = Math.hypot(...m) || 1; this.pairs.push([i, bj, m[0] / l, m[1] / l, m[2] / l, 0.7 * SHEAR * SHEAR / (A.L * C.L)]); } }
    }
  }

  // view: the rotation that takes head coordinates to the viewer's. shove: how much the head's own speed has
  // changed since last time (mm/s, viewer's axes), if it moves about as well. Returns whether the picture has changed.
  step(view, dt, shove) {
    if (!this.on || !this.ready || !this.b.some(Boolean)) { this.u.uJOn.value = 0; this.fresh = true; this.active = false; return false; }
    if (this.dueShape && (!this.built || performance.now() - this.built > 90)) this._build();
    if (!this.nodes || !this.nodes.length) { this.u.uJOn.value = 0; this.R.copy(view); this.fresh = false; this.active = false; return false; }
    if (this.fresh) { this.R.copy(view); this.om.set(0, 0, 0); this.D.fill(0); this.W.fill(0); this.fresh = false; this.wake = true; this.settle = true; }
    const parted = this.part && this.parted; this.parted = false;
    const still = this.R.angleTo(view) < 1e-4 && !(shove && shove.lengthSq() > 4) && !parted;
    if (still && !this.active && !this.wake) return false;
    this.wake = false; this.u.uJOn.value = 1; dt = Math.min(dt, 0.066);
    // the head turns to where the view is, but no faster than a neck could take
    const ang = this.R.angleTo(view), Q1 = this.R.clone().slerp(view, Math.min(1, MAXSPIN * dt / (ang || 1e-9))), dq = Q1.clone().multiply(this.R.clone().invert()); if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
    this.R.copy(Q1); const toHead = Q1.clone().invert();
    // spin in the head's own axes, eased a little because fingers and mice stutter
    const om = new THREE.Vector3(dq.x, dq.y, dq.z).multiplyScalar(2 * (this.free ? 0.45 : HEFT) / dt).applyQuaternion(toHead).lerp(this.om, still ? 0.4 : 0.35), g = new THREE.Vector3(0, -1, 0).applyQuaternion(toHead); g.z += 1; g.multiplyScalar(this.free ? 0 : GRAVITY);
    const { D, W, X, M, F, nodes, sI, sJ, sD, sK, sL, sB, cI, cP, cL, cJ, bone } = this, dom = this.dom = this.om.clone().sub(om).negate();
    // a change of spin, or of speed, leaves the tissue behind
    const sv = shove ? shove.clone().clampLength(0, 260).applyQuaternion(toHead) : new THREE.Vector3();
    // what each lattice feels, in its own axes. A hemisphere that has been swung aside is turned against the head and sits elsewhere in it
    const feel = this.b.map((b, e) => {
      const f = { o: om.clone(), d: dom.clone(), s: sv.clone(), g: g.clone(), x: 0, y: 0, z: 0, e: new THREE.Vector3() }; if (!this.part || e > 1) return f;
      const B = this.body[e], inv = B.q.clone().invert(), at = B.t.clone().applyQuaternion(inv); f.x = at.x; f.y = at.y; f.z = at.z; for (const v of [f.o, f.d, f.s, f.g]) v.applyQuaternion(inv);
      // and it is left behind by its own swinging
      const w = new THREE.Vector3(), v = new THREE.Vector3(); if (parted && B.q0) { const r = B.q.clone().multiply(B.q0.clone().invert()); if (r.w < 0) r.set(-r.x, -r.y, -r.z, -r.w); w.set(r.x, r.y, r.z).multiplyScalar(2 / dt); v.copy(B.t).sub(B.t0).divideScalar(dt); }
      w.lerp(B.w, 0.4); v.lerp(B.v, 0.4); f.e.copy(w).sub(B.w).clampLength(0, 5).applyQuaternion(inv); f.s.add(v.clone().sub(B.v).clampLength(0, 220).applyQuaternion(inv)); B.w.copy(w); B.v.copy(v); B.q0 = B.q.clone(); B.t0 = B.t.clone(); return f;
    });
    for (let a = 0; a < nodes.length; a++) {
      const i = 3 * nodes[a], f = feel[(nodes[a] / N3) | 0], u = X[i] + D[i], v = X[i + 1] + D[i + 1], w = X[i + 2] + D[i + 2], x = u + f.x, y = v + f.y, z = w + f.z, d = f.d, e = f.e;
      W[i] -= d.y * z - d.z * y + e.y * w - e.z * v + f.s.x; W[i + 1] -= d.z * x - d.x * z + e.z * u - e.x * w + f.s.y; W[i + 2] -= d.x * y - d.y * x + e.x * v - e.y * u + f.s.z;
    }
    this.om.copy(om);
    let steps = Math.max(1, Math.round(dt / H)); if (this.settle) { steps = 0; this.settle = false; }
    this.calm = still ? (this.calm || 0) + dt : 0;                         // left alone, it thickens, and so comes to rest
    const h = dt / Math.max(1, steps), kp = BULK * BULK, drag = 1.5 + 9 * Math.max(0, Math.min(2, this.calm - 1.6)); let most = 0;
    for (let s = 0; s < steps; s++) {
      for (let a = 0; a < nodes.length; a++) { const i = 3 * nodes[a]; F[i] = F[i + 1] = F[i + 2] = 0; }
      for (let a = 0; a < sI.length; a++) {
        const i = 3 * sI[a], j = 3 * sJ[a], d = DIRS[sD[a]], L = sL[a], x = d[0] * L + D[j] - D[i], y = d[1] * L + D[j + 1] - D[i + 1], z = d[2] * L + D[j + 2] - D[i + 2], r0 = d[3] * L, l = Math.sqrt(x * x + y * y + z * z) + 1e-6, e = (l - r0) / r0;
        const vr = ((W[j] - W[i]) * x + (W[j + 1] - W[i + 1]) * y + (W[j + 2] - W[i + 2]) * z) / l, f = sK[a] * ((l - r0) * (1 + 45 * e * e) + sB[a] * vr) / l;
        // plus a plain pull of neighbours toward the same displacement: it leaves the rest shape as the only one
        // the tissue can come to rest in, where springs alone let a corner snap inside out and stay there
        const e2 = 0.3 * sK[a], u = f * x + e2 * (D[j] - D[i]), v = f * y + e2 * (D[j + 1] - D[i + 1]), w = f * z + e2 * (D[j + 2] - D[i + 2]);
        F[i] += u; F[i + 1] += v; F[i + 2] += w; F[j] -= u; F[j + 1] -= v; F[j + 2] -= w;
      }
      for (let a = 0; a < cI.length; a++) {
        const q = cI[a], t = 1 / (4 * cL[a]); let a0 = 1, a1 = 0, a2 = 0, b0 = 0, b1 = 1, b2 = 0, c0 = 0, c1 = 0, c2 = 1;
        for (let c = 0; c < 8; c++) { const i = 3 * (q + CORNER[c][3]), x = D[i] * t, y = D[i + 1] * t, z = D[i + 2] * t; if (c & 1) { a0 += x; b0 += y; c0 += z; } else { a0 -= x; b0 -= y; c0 -= z; } if (c & 2) { a1 += x; b1 += y; c1 += z; } else { a1 -= x; b1 -= y; c1 -= z; } if (c & 4) { a2 += x; b2 += y; c2 += z; } else { a2 -= x; b2 -= y; c2 -= z; } }
        const m00 = b1 * c2 - b2 * c1, m01 = b2 * c0 - b0 * c2, m02 = b0 * c1 - b1 * c0, m10 = a2 * c1 - a1 * c2, m11 = a0 * c2 - a2 * c0, m12 = a1 * c0 - a0 * c1, m20 = a1 * b2 - a2 * b1, m21 = a2 * b0 - a0 * b2, m22 = a0 * b1 - a1 * b0;
        const J = a0 * m00 + a1 * m01 + a2 * m02, P = -kp * cP[a] * t * Math.max(-0.6, Math.min(0.6, J - 1 + 0.003 * (J - cJ[a]) / h)); cJ[a] = J;
        for (let c = 0; c < 8; c++) { const i = 3 * (q + CORNER[c][3]), u = c & 1 ? P : -P, v = c & 2 ? P : -P, w = c & 4 ? P : -P; F[i] += u * m00 + v * m01 + w * m02; F[i + 1] += u * m10 + v * m11 + w * m12; F[i + 2] += u * m20 + v * m21 + w * m22; }
      }
      if (!(this.part && this.apart > 0.01)) for (const p of this.pairs) {
        const i = 3 * p[0], j = 3 * p[1], gap = (D[i] - D[j]) * p[2] + (D[i + 1] - D[j + 1]) * p[3] + (D[i + 2] - D[j + 2]) * p[4], m = Math.min(M[p[0]], M[p[1]]), f = -p[5] * m * (gap < 0 ? gap : 0.12 * gap), c = -7 * m;
        const x = f * p[2] + c * (W[i] - W[j]), y = f * p[3] + c * (W[i + 1] - W[j + 1]), z = f * p[4] + c * (W[i + 2] - W[j + 2]); F[i] += x; F[i + 1] += y; F[i + 2] += z; F[j] -= x; F[j + 1] -= y; F[j + 2] -= z;
      }
      most = 0;
      for (let a = 0; a < nodes.length; a++) {
        const q = nodes[a], i = 3 * q, k = h / M[q], ff = feel[(q / N3) | 0], ox = ff.o.x, oy = ff.o.y, oz = ff.o.z, x = X[i] + D[i] + ff.x, y = X[i + 1] + D[i + 1] + ff.y, z = X[i + 2] + D[i + 2] + ff.z; let u = W[i], v = W[i + 1], w = W[i + 2];
        const od = ox * x + oy * y + oz * z, oo = ox * ox + oy * oy + oz * oz;
        const fx = ff.g.x + oo * x - od * ox - 2 * (oy * w - oz * v), fy = ff.g.y + oo * y - od * oy - 2 * (oz * u - ox * w), fz = ff.g.z + oo * z - od * oz - 2 * (ox * v - oy * u);
        u += F[i] * k + h * fx; v += F[i + 1] * k + h * fy; w += F[i + 2] * k + h * fz;
        // bone: it stops dead against it, keeps a third of its slide, and is pushed out if it got in
        const B = 4 * q, nx = bone[B], ny = bone[B + 1], nz = bone[B + 2], pen = -(D[i] * nx + D[i + 1] * ny + D[i + 2] * nz) - Math.max(0, 0.85 * bone[B + 3] - 3);
        if (pen > 0) { const vn = u * nx + v * ny + w * nz, c = (vn < 0 ? -vn : 0) + h * 9000 * pen, s2 = Math.exp(-9 * h); u = (u + c * nx) * s2; v = (v + c * ny) * s2; w = (w + c * nz) * s2; }
        const dr = Math.exp(-drag * h); u *= dr; v *= dr; w *= dr;
        const sp2 = u * u + v * v + w * w; if (sp2 > most) most = sp2; if (sp2 > 4e6) { const c = 2000 / Math.sqrt(sp2); u *= c; v *= c; w *= c; }
        W[i] = u; W[i + 1] = v; W[i + 2] = w; D[i] += h * u; D[i + 1] += h * v; D[i + 2] += h * w;
      }
    }
    for (const [q, l] of this.halo) for (let k = 0; k < 3; k++) { let d = 0, w = 0; for (const r of l) { d += D[3 * r + k]; w += W[3 * r + k]; } D[3 * q + k] = d / l.length; W[3 * q + k] = w / l.length; }
    this._upload();
    // asleep once nothing has moved faster than 2 mm/s for a third of a second; later on the fidgeting of flesh
    // squeezed against bone does not count
    this.quiet = still && (most < 4 || (this.calm > 3 && most < 100) || this.calm > 6) ? (this.quiet || 0) + dt : 0; this.active = this.quiet < 0.33 || !!this.dueShape;
    return true;
  }
  _upload() {
    const half = THREE.DataUtils.toHalfFloat, d = this.tex.image.data, D = this.D, S = this.state, g = this.strength;
    this.peak = this.b.map(() => 0);
    for (let q = 0, n = this.b.length * N3; q < n; q++) { if (!S[q]) { if (d[4 * q] | d[4 * q + 1] | d[4 * q + 2]) d[4 * q] = d[4 * q + 1] = d[4 * q + 2] = 0; continue; } const x = D[3 * q], y = D[3 * q + 1], z = D[3 * q + 2], e = (q / N3) | 0, l = x * x + y * y + z * z; if (l > this.peak[e]) this.peak[e] = l; d[4 * q] = half(g * x); d[4 * q + 1] = half(g * y); d[4 * q + 2] = half(g * z); }
    this.peak = this.peak.map(Math.sqrt); this.tex.needsUpdate = true;
  }

  // the same displacement for something riding on bulge e (the eyeballs), on the CPU
  carry(e, p, room, out) {
    const b = this.b[e]; out.set(0, 0, 0); if (!b || !b.live || !this.u.uJOn.value) return out;
    const g = p.map((v, k) => (v - b.o[k]) / b.L), i = g.map(Math.floor), f = g.map((v, k) => v - i[k]), W = f.map(t => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6]), cl = (v) => Math.max(0, Math.min(N - 1, v));
    for (let z = 0; z < 4; z++) for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const q = 3 * (e * N3 + cl(i[0] + x - 1) + N * cl(i[1] + y - 1) + N2 * cl(i[2] + z - 1)), w = W[0][x] * W[1][y] * W[2][z]; out.x += w * this.D[q]; out.y += w * this.D[q + 1]; out.z += w * this.D[q + 2]; }
    out.multiplyScalar(this.strength); const L = out.length(); if (L > 1e-4) out.multiplyScalar(room * Math.tanh(L / room) / L);
    return out;
  }
}
