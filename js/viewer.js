// three.js scene: a brain whose vertices are morphed between keyframes, inside a skull, with the vessels
// and eyeballs that go along for the ride.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

import { growVessels, layVessels } from './vessels.js';
import * as SH from './shaders.js';
import { Jiggle } from './jiggle.js';
import { findJaw, landmarks } from './jaw.js';
import { Skin } from './skin.js';
import { Cords } from './cords.js';

const KEY = new THREE.Vector3(-0.44, 0.66, 0.61).normalize();       // the lamp, in view space
const EXIT_R = { 'left orbit': 17, 'right orbit': 17, nose: 12, 'foramen magnum': 17, 'left ear': 10, 'right ear': 10, 'left back': 17, 'right back': 17, face: 34 };

// tileable smooth noise in a box: 8 lattice cells across 64 texels
const noise = new Float32Array(64 * 64 * 64);
function n3(x, y, z) {
  x = (x - Math.floor(x)) * 64 - 0.5; y = (y - Math.floor(y)) * 64 - 0.5; z = (z - Math.floor(z)) * 64 - 0.5;
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(z), u = x - a, v = y - b, w = z - c, at = (i, j, k) => noise[(i & 63) + 64 * ((j & 63) + 64 * (k & 63))];
  const p = (at(a, b, c) * (1 - u) + at(a + 1, b, c) * u) * (1 - v) + (at(a, b + 1, c) * (1 - u) + at(a + 1, b + 1, c) * u) * v, q = (at(a, b, c + 1) * (1 - u) + at(a + 1, b, c + 1) * u) * (1 - v) + (at(a, b + 1, c + 1) * (1 - u) + at(a + 1, b + 1, c + 1) * u) * v;
  return p + (q - p) * w;
}
// how high the folds packed inside a bulge stand under this bit of skin, 0..1 (fold() in shaders.js)
function foldAt(x, y, z) {
  x /= 128; y /= 128; z /= 128; const a = 1.4, k = 0.13;
  const t = Math.min(1, Math.abs(n3(x * 2.5 + k * n3(x * a, y * a, z * a), y * 2.5 + k * n3(x * a + 0.37, y * a + 0.37, z * a + 0.37), z * 2.5 + k * n3(x * a + 0.71, y * a + 0.71, z * a + 0.71)) - 0.5) / 0.13);
  return t * t * (3 - 2 * t);
}
function noiseTexture() {
  const N = 64, L = 8, lat = new Float32Array(L * L * L); let sd = 1234567;
  for (let i = 0; i < lat.length; i++) { sd = (Math.imul(sd, 1103515245) + 12345) & 0x7fffffff; lat[i] = (sd >> 8 & 0xffff) / 65535; }
  const at = (x, y, z) => lat[(x & 7) + 8 * ((y & 7) + 8 * (z & 7))], f = (t) => t * t * t * (t * (6 * t - 15) + 10), d = new Uint16Array(N * N * N);
  for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
    const X = x / N * L, Y = y / N * L, Z = z / N * L, a = X | 0, b = Y | 0, c = Z | 0, u = f(X - a), v = f(Y - b), w = f(Z - c);
    const m = (p, q, t) => p + (q - p) * t;
    const n = m(m(m(at(a, b, c), at(a + 1, b, c), u), m(at(a, b + 1, c), at(a + 1, b + 1, c), u), v), m(m(at(a, b, c + 1), at(a + 1, b, c + 1), u), m(at(a, b + 1, c + 1), at(a + 1, b + 1, c + 1), u), v), w);
    d[i] = THREE.DataUtils.toHalfFloat(noise[i] = Math.max(0, Math.min(1, 0.5 + (n - 0.5) * 1.15)));
  }
  const t = new THREE.Data3DTexture(d, N, N, N);
  t.format = THREE.RedFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

// A sheet is one surface and all that goes with it. There is one for the brain in its skull, and, on a file that has
// them, another for the two hemispheres with no skull. The viewer works on whichever is showing.
const SHEET = ['nV', 'tri', 'curv', 'pos', 'nrm', 'thin', 'area', 'area0', 'rest', 'hasRest', 'jig', 'lobe', 'ves', 'vessels'];

const VIEWS = { front: [0, 1, 0.12], back: [0, -1, 0.12], left: [-1, 0, 0.08], right: [1, 0, 0.08], top: [0, 0.001, 1], below: [0.0, 0.5, -0.86], three: [-0.62, 0.76, 0.06] };
export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 5, 5000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false; this.controls.rotateSpeed = 0.9;
    this.controls.minDistance = 120; this.controls.maxDistance = 2500;
    this.controls.addEventListener('start', () => { this.userMoved = true; });
    this.userZoom = 1; this.autoDist = 600; this.dir = new THREE.Vector3(-0.62, 0.76, 0.06).normalize();
    canvas.addEventListener('wheel', (e) => { this.zoomTouched = true; if (this.puppet) this._zoom = Math.max(0.5, Math.min(2.5, this._zoom * Math.exp(-0.0015 * e.deltaY))); }, { passive: true });
    canvas.addEventListener('touchstart', (e) => { if (e.touches.length > 1) this.zoomTouched = true; }, { passive: true });
    this.seq = { skull: { frames: [], stats: [], radii: [], mid: [], half: [] }, free: { frames: [], stats: [], radii: [], mid: [], half: [] } };
    this.active = 'skull'; this.t = 0; this.skullMode = 'bone'; this.shade = 'natural'; this.apart = 0; this.sheets = {}; this.sh = null;
    this.still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.jiggle = new Jiggle(); if (this.still) this.jiggle.on = false;
    this._passes();
    this.dirty = true;
    const loop = () => { this._raf = requestAnimationFrame(loop); this._tick(); };
    loop();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  // the two inflations of the same cortex: 'skull' (inside the skull) and 'free' (nothing in the way)
  get frames() { return this.seq[this.active].frames; }
  get stats() { return this.seq[this.active].stats; }
  get radii() { return this.seq[this.active].radii; }
  has(name) { return this.seq[name].frames.length > 0; }
  setSequence(name) {
    if (this.active === name || !this.seq[name]) return;
    this.active = name; this._sheet();
    if (this.head && this.frames.length) { this.setT(this.t); if (this.active === 'free') this.grow(); }
  }

  // bring up the surface that goes with the active run
  _sheet() {
    if (!this.brain) return; const sh = this.sheets[this.active] || this.sheets.skull; if (this.sh === sh) return;
    if (this.vessels) this.vessels.visible = false; this.sh = sh; this.brain.geometry = sh.geo; if (this.vessels) this.vessels.visible = this.shade !== 'map' && !this.noVessels; this.jigFor = null;
  }
  _newSheet(tri, curv, side, wall) {
    const n = curv.length, h = { nV: n, tri, curv, side, pos: new Float32Array(n * 3), nrm: new Float32Array(n * 3), thin: new Float32Array(n), area: new Float32Array(n), area0: null, rest: new Float32Array(n * 3), hasRest: false, jig: new Float32Array(n * 2), lobe: null, ves: null, vessels: null };
    const g = h.geo = new THREE.BufferGeometry(), put = (k, a, m, live) => { const b = new THREE.BufferAttribute(a, m); if (live) b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, b); };
    put('position', h.pos, 3, true); put('normal', h.nrm, 3, true); put('curv', curv, 1); put('thin', h.thin, 1, true); put('rest', h.rest, 3); put('jig', h.jig, 2, true); h.paint = new Uint8Array(n * 4); g.setAttribute('paint', new THREE.BufferAttribute(h.paint, 4, true).setUsage(THREE.DynamicDrawUsage)); if (side) put('side', side, 1); if (wall) put('wall', wall, 1);
    g.setIndex(new THREE.BufferAttribute(tri, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2000); return h;
  }
  // the two hemispheres, before their keyframes: { nL, tri, curv, wall, links }
  setPair(pair) {
    const n = pair.curv.length, side = new Float32Array(n).fill(2); side.fill(1, 0, pair.nL); const wall = new Float32Array(n); for (let i = 0; i < n; i++) wall[i] = pair.wall[i];
    this.sheets.free = this._newSheet(pair.tri, pair.curv, side, wall); this.sheets.free.nL = pair.nL; this.cords = new Cords(pair.links, this.u); this.scene.add(this.cords.mesh); this._ext = null;
    if (this.active === 'free') this._sheet();
  }
  get pair() { return this.active === 'free' && !!this.cords; }

  // ---------- maps on the cortex, and pointing at it ----------
  // { skull: Uint8Array(4 per vertex, colour and strength), pair: the same for the hemispheres }, or null for none
  setPaint(maps) {
    for (const [k, h] of [['skull', this.sheets.skull], ['pair', this.sheets.free]]) { if (!h) continue; if (maps && maps[k]) h.paint.set(maps[k]); else h.paint.fill(0); h.geo.attributes.paint.needsUpdate = true; }
    if (this.noVessels !== !!maps) { this.noVessels = !!maps; this.setShade(this.shade); } this.dirty = true;
  }
  get surface() { return this.sh && this.sh.side ? 'pair' : 'skull'; }
  // where a vertex is right now: soft tissue hangs and swings, and a hemisphere can be swung aside
  _where(i, out, still) {
    const p = this.pos, o = 3 * i, J = this.jiggle; out.set(p[o], p[o + 1], p[o + 2]);
    if (!still && J.u.uJOn.value && this.jig[2 * i] > 0.5) out.add(J.carry(Math.round(this.jig[2 * i]) - 1, [p[o], p[o + 1], p[o + 2]], Math.max(0.01, this.jig[2 * i + 1]), this._wv || (this._wv = new THREE.Vector3())));
    if (this.sh.side) out.applyMatrix4(J.u.uHemi.value[this.sh.side[i] - 1]); return out;
  }
  // the vertex under a point on the screen, or -1. quick: do not ask whether bone is in the way
  pick(cx, cy, quick) {
    if (!this.brain) return -1; const r = this.canvas.getBoundingClientRect(), C = this.camera; C.updateMatrixWorld();
    const base = new THREE.Matrix4().multiplyMatrices(C.projectionMatrix, C.matrixWorldInverse), p = this.pos, n = this.nrm, side = this.sh.side, eye = C.position, H = this.jiggle.u.uHemi.value, Ms = side ? H.map(h => base.clone().multiply(h).elements) : [base.elements], Es = side ? H.map(h => eye.clone().applyMatrix4(h.clone().invert())) : [eye];
    // on the mesh at rest: the front-most vertex within `px` pixels
    const near = (X, Y, px) => {
      const rx = px / r.width * 2, ry = px / r.height * 2; let best = -1, bd = 1e9;
      for (let i = 0, o = 0; i < this.nV; i++, o += 3) {
        const k = side ? side[i] - 1 : 0, m = Ms[k], x = p[o], y = p[o + 1], z = p[o + 2], w = m[3] * x + m[7] * y + m[11] * z + m[15], a = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w - X) / rx, b = ((m[1] * x + m[5] * y + m[9] * z + m[13]) / w - Y) / ry, d2 = a * a + b * b; if (d2 > 1) continue;
        const E = Es[k]; if (n[o] * (E.x - x) + n[o + 1] * (E.y - y) + n[o + 2] * (E.z - z) <= 0) continue; const d = w + 7 * d2 * (px / 9) ** 2; if (d < bd) { bd = d; best = i; }
      } return best;
    };
    const X = (cx - r.left) / r.width * 2 - 1, Y = 1 - (cy - r.top) / r.height * 2, at = new THREE.Vector3(), rest = new THREE.Vector3(); let best = near(X, Y, 9);
    // the tissue has moved from where the mesh has it: look where the spot under the pointer would be at rest
    if (this.jiggle.u.uJOn.value) {
      let i = best < 0 ? near(X, Y, 70) : best, dx = 0, dy = 0; for (let q = 0; q < 4 && i >= 0; q++) { this._where(i, at).project(C); this._where(i, rest, true).project(C); const u = at.x - rest.x, v = at.y - rest.y; if (q && Math.hypot((u - dx) * r.width, (v - dy) * r.height) < 1.5) break; dx = u; dy = v; const j = near(X - dx, Y - dy, 9); if (j < 0) { best = q ? best : -1; break; } best = i = j; }
      if (best >= 0) { this._where(best, at).project(C); if (Math.hypot((at.x - X) * r.width, (at.y - Y) * r.height) / 2 > 22) best = -1; }
    }
    // nothing counts that is behind bone
    if (best >= 0 && !quick && this.skull.visible && this.skullMode !== 'glass') { const v = this._where(best, new THREE.Vector3()), ray = new THREE.Raycaster(eye.clone(), v.clone().sub(eye).normalize(), 1, v.distanceTo(eye) - 2.5), cut = this.skullMode === 'cut' ? this.skullMat.uniforms.uCutDepth.value : 1e9, back = new THREE.Vector3(0, 0, 1).applyQuaternion(C.quaternion); if (ray.intersectObject(this.skull).some(h => h.point.dot(back) < cut)) return -1; }
    return best;
  }
  setMarker(i) { if (!this.mark) { this.mark = new THREE.Group(); const ball = new THREE.Mesh(new THREE.SphereGeometry(1.7, 20, 14), new THREE.MeshBasicMaterial({ color: 0xffffff })), rim = new THREE.Mesh(new THREE.SphereGeometry(2.5, 20, 14), new THREE.MeshBasicMaterial({ color: 0x0b0c0e, side: THREE.BackSide })); this.mark.add(ball, rim); this.scene.add(this.mark); } this.markAt = i; this.markOn = i >= 0 ? this.surface : null; this._mark(); this.dirty = true; }
  _mark() { if (!this.mark) return; const on = this.markOn && this.markOn === this.surface && this.markAt < this.nV; this.mark.visible = !!on; if (on) { const v = this._where(this.markAt, this.mark.position), n = new THREE.Vector3(this.nrm[3 * this.markAt], this.nrm[3 * this.markAt + 1], this.nrm[3 * this.markAt + 2]); if (this.sh.side) n.transformDirection(this.jiggle.u.uHemi.value[this.sh.side[this.markAt] - 1]); v.addScaledVector(n, 1.2); } }
  // turn until that vertex faces you
  face(i) { if (!this.brain || i < 0) return; const n = new THREE.Vector3(this.nrm[3 * i], this.nrm[3 * i + 1], this.nrm[3 * i + 2]), v = this._where(i, new THREE.Vector3()).sub(this.controls.target).normalize(); if (this.sh.side) n.transformDirection(this.jiggle.u.uHemi.value[this.sh.side[i] - 1]); this.userMoved = false; this._turnTo = n.multiplyScalar(0.75).addScaledVector(v, 0.45).normalize(); if (Math.abs(this._turnTo.z) > 0.96) this._turnTo.y += 0.25; this._turnTo.normalize(); this.dirty = true; }

  // ---------- pulling the hemispheres apart ----------
  // a: 0 together, 1 as far as they go. They part along the fissure, then swing open like a book toward whoever is looking.
  setApart(a) {
    a = Math.max(0, Math.min(1, a)); if (!this.apart && a > 0) this._opens = this._hinge ? this._hinge.clone() : null; this.apart = a; this._part(); this._mark(); this.dirty = true;
  }
  _part() {
    const J = this.jiggle, H = J.u.uHemi.value, a = this.pair && !(this.puppet && this.puppet.over) ? this.apart : 0; J.apart = a;
    if (this.cords) this.cords.mesh.visible = this.pair; if (!this.pair) { this._ext = null; if (this._parted) { H[0].identity(); H[1].identity(); this._parted = 0; } return; }
    if (!this._opens) { const d = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize(); d.x = 0; if (d.length() < 0.35) d.set(0, 1, 0); this._opens = d.normalize(); if (a > 0 && !this.userMoved && !this.puppet) this._turnTo = this._opens.clone().add(new THREE.Vector3(0, 0, 0.10)).normalize(); }
    const p = this.pos, nL = this.sh.nL, n = this.nV, L = this.cords.links, c = new THREE.Vector3(), v = new THREE.Vector3(); let m = 0;
    for (let f = 0; f < L.a.length; f += 3) for (const i of [L.a[f], L.b[f]]) { c.x += p[3 * i]; c.y += p[3 * i + 1]; c.z += p[3 * i + 2]; m++; } c.divideScalar(m);
    const s = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }, turn = 0.70 * s((a - 0.06) / 0.94), gap = 26 * a, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; let r2 = 0;
    for (let e = 0; e < 2; e++) {
      const sg = e ? 1 : -1, ax = new THREE.Vector3(1, 0, 0).cross(this._opens), q = new THREE.Quaternion().setFromAxisAngle(ax, -sg * turn), i0 = e ? nL : 0, i1 = e ? n : nL, M = new THREE.Matrix4().makeRotationFromQuaternion(q), E = M.elements;
      // how far the turned half reaches over the middle, more than it did before it was turned
      let was = -1e9, is = -1e9; for (let i = i0; i < i1; i += 7) { const x = p[3 * i] - c.x, y = p[3 * i + 1] - c.y, z = p[3 * i + 2] - c.z; was = Math.max(was, -sg * x); is = Math.max(is, -sg * (E[0] * x + E[4] * y + E[8] * z)); }
      const t = new THREE.Vector3(sg * (Math.max(0, is - was) + gap / 2), 0, 0).add(c).sub(c.clone().applyQuaternion(q)); M.setPosition(t);
      const B = J.body[e]; if (B.q.angleTo(q) > 1e-5 || B.t.distanceToSquared(t) > 1e-6) { if (!B.q0) { B.q0 = B.q.clone(); B.t0 = B.t.clone(); } B.q.copy(q); B.t.copy(t); J.parted = true; }
      H[e].copy(M);
      for (let i = i0; i < i1; i += 23) { v.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]).applyMatrix4(M); r2 = Math.max(r2, v.lengthSq()); for (let k = 0; k < 3; k++) { const x = v.getComponent(k); if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; } }
    }
    this._parted = a; this._ext = { mid: lo.map((x, k) => (x + hi[k]) / 2), box: lo.map((x, k) => (hi[k] - x) / 2), r: Math.sqrt(r2) };
    this.cords.walls(p, nL, H); this._cordEnds(); this.cords.stir = true;
  }
  _cordEnds() {
    const p = this.pos, m = this.nrm, J = this.jiggle, H = J.u.uHemi.value, v = new THREE.Vector3(), D = new THREE.Vector3(), on = J.u.uJOn.value && J.part;
    this.cords.hold((e, i, out, nrm) => {
      v.set(p[3 * i], p[3 * i + 1], p[3 * i + 2]); if (on) v.add(J.carry(e, [v.x, v.y, v.z], 1e3, D)); v.applyMatrix4(H[e]); out[0] = v.x; out[1] = v.y; out[2] = v.z;
      // the wall faces the other half; what the mesh says at one vertex is too bumpy to trust alone
      v.set((e ? -1 : 1) + 0.35 * m[3 * i], 0.35 * m[3 * i + 1], 0.35 * m[3 * i + 2]).transformDirection(H[e]); nrm[0] = v.x; nrm[1] = v.y; nrm[2] = v.z;
    });
  }

  // everything drawn before the picture itself: a shadow map from the lamp, and a depth image from the
  // viewer that contact darkness is worked out from
  _passes() {
    const N = 1536;
    const rt = (w, h, depth) => { const r = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: !!depth }); if (depth) { r.depthTexture = new THREE.DepthTexture(w, h); r.depthTexture.type = THREE.UnsignedIntType; r.depthTexture.minFilter = r.depthTexture.magFilter = THREE.NearestFilter; } return r; };
    this.rtShadow = rt(N, N, true); this.rtDepth = rt(4, 4, true); this.rtAO = rt(4, 4); this.rtBlur = rt(4, 4); this.rtBlur.texture.minFilter = this.rtBlur.texture.magFilter = THREE.LinearFilter; this.rtHole = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.lamp = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1000);
    this.u = {
      tAO: { value: this.rtBlur.texture }, tShadow: { value: this.rtShadow.depthTexture }, tNoise: { value: noiseTexture() }, uShadowM: { value: new THREE.Matrix4() },
      uRes: { value: new THREE.Vector2(1, 1) }, uKey: { value: KEY }, uFx: { value: 1 }, uGore: { value: 1 }, uPulse: { value: 0 }, uJaw: { value: new THREE.Matrix4() }, uFit: { value: new THREE.Vector2() },
      tHole: { value: null }, uOver: { value: 0 }, uTone: { value: new THREE.Vector3(1, 1, 1) }, uBack: { value: 0 }, uHide: { value: 0 }, ...this.jiggle.u,
    };
    this.u.tHole.value = this.rtHole.texture;
    this.depthMat = new THREE.ShaderMaterial({ vertexShader: SH.DEPTH_VS, fragmentShader: SH.DEPTH_FS, side: THREE.DoubleSide, uniforms: { ...this.jiggle.u, uJaw: this.u.uJaw, uFit: { value: new THREE.Vector2() }, uCut: { value: 0 }, uCutAt: { value: 0 } } });
    this.shadowMat = new THREE.ShaderMaterial({ vertexShader: SH.SHADOW_VS, fragmentShader: SH.SHADOW_FS, side: THREE.DoubleSide, uniforms: { ...this.jiggle.u, uJaw: this.u.uJaw, uFit: { value: new THREE.Vector2() }, uCut: { value: 0 }, uPlane: { value: new THREE.Vector4() } } });
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const quad = (fs, uniforms) => { const s = new THREE.Scene(), m = new THREE.Mesh(tri, new THREE.ShaderMaterial({ vertexShader: SH.QUAD_VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false })); m.frustumCulled = false; s.add(m); return { s, u: uniforms }; };
    this.qAO = quad(SH.AO_FS, { tDepth: { value: this.rtDepth.depthTexture }, uInv: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uPx: { value: new THREE.Vector2() } });
    this.qBlur = quad(SH.BLUR_FS, { tAOraw: { value: this.rtAO.texture }, tDepth: { value: this.rtDepth.depthTexture }, uPx: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2(5, 5000) } });
    this.flatCam = new THREE.Camera(); this.fx = 2; this.slow = 0;
  }
  _size() {
    const c = this.renderer.domElement, w = c.width, h = c.height, k = Math.min(0.5, 900 / Math.max(w, h));
    const a = Math.max(2, Math.round(w * k)), b = Math.max(2, Math.round(h * k));
    this.u.uRes.value.set(w, h);
    const hw = Math.max(2, Math.round(w * 0.6)), hh = Math.max(2, Math.round(h * 0.6)); if (this.skin && (this.rtHole.width !== hw || this.rtHole.height !== hh)) this.rtHole.setSize(hw, hh);
    if (this.rtDepth.width !== a || this.rtDepth.height !== b) { for (const r of [this.rtDepth, this.rtAO, this.rtBlur]) r.setSize(a, b); }
    this.qAO.u.uPx.value.set(1 / a, 1 / b); this.qBlur.u.uPx.value.set(1 / a, 1 / b);
  }
  _render(full) {
    const R = this.renderer, cam = this.camera;
    if (!this.brain) { R.render(this.scene, cam); return; }
    this.u.uFx.value = this.fx > 0 ? 1 : 0;
    const skin = this.skin && this.skin.group.visible;
    if (skin) {
      // which pixels are inside the tear
      this._size(); cam.updateMatrixWorld(); this.skin.group.matrix.copy(cam.matrixWorld); this.skin.group.matrixWorldNeedsUpdate = true;
      R.setRenderTarget(this.rtHole); R.render(this.skin.maskScene, cam); R.setRenderTarget(null); this.skin.group.visible = false;
    }
    if (full && this.fx > 0) {
      this._size(); cam.updateMatrixWorld();
      const solid = this.skull.visible && this.skullMode !== 'glass', vis = this.skull.visible, cut = this.skullMode === 'cut' ? 1 : 0;
      this.skull.visible = solid; const ves = this.vessels && this.vessels.visible; if (this.vessels) this.vessels.visible = false;
      const e = cam.matrixWorld.elements, back = new THREE.Vector3(e[8], e[9], e[10]);
      // shadow map
      const r = Math.max(this.skullR || 100, this._radiusAt(this.t)) * 1.06, L = this.lamp, dir = KEY.clone().transformDirection(cam.matrixWorld);
      L.left = L.bottom = -r; L.right = L.top = r; L.near = 1; L.far = 4 * r; L.position.copy(dir).multiplyScalar(2 * r); L.up.set(e[4], e[5], e[6]); L.lookAt(0, 0, 0); L.updateProjectionMatrix(); L.updateMatrixWorld();
      this.u.uShadowM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(L.projectionMatrix).multiply(L.matrixWorldInverse);
      const cd = this.skullMat.uniforms.uCutDepth.value;
      this.shadowMat.uniforms.uPlane.value.set(back.x, back.y, back.z, cd); this.shadowMat.uniforms.uCut.value = 0;
      this.depthMat.uniforms.uCut.value = 0; this.depthMat.uniforms.uCutAt.value = cd - back.dot(cam.position);
      // the cut only applies to the skull, so skull and flesh go in separately
      const flesh = [this.brain, ...(this.eyes || [])].filter(m => m.visible), show = (on) => flesh.forEach(m => { m.visible = on; });
      const both = (mat, target, c) => {
        this.scene.overrideMaterial = mat; R.setRenderTarget(target); R.autoClear = true; this.skull.visible = false; mat.uniforms.uCut.value = 0; mat.uniforms.uFit.value.set(0, 0); R.render(this.scene, c);
        if (solid) { R.autoClear = false; show(false); this.skull.visible = true; mat.uniforms.uCut.value = cut; mat.uniforms.uFit.value.copy(this.u.uFit.value); R.render(this.scene, c); show(true); R.autoClear = true; }
      };
      both(this.shadowMat, this.rtShadow, L); both(this.depthMat, this.rtDepth, cam);
      this.scene.overrideMaterial = null; this.skull.visible = vis; if (this.vessels) this.vessels.visible = ves;
      this.qAO.u.uInv.value.copy(cam.projectionMatrixInverse); this.qAO.u.uProj.value.copy(cam.projectionMatrix);
      R.setRenderTarget(this.rtAO); R.render(this.qAO.s, this.flatCam);
      R.setRenderTarget(this.rtBlur); R.render(this.qBlur.s, this.flatCam);
      R.setRenderTarget(null);
    }
    if (skin) this.skin.group.visible = true;
    R.render(this.scene, cam);
  }

  setInsets(top, bottom, right = 0, left = 0) { this.insetTop = top; this.insetBottom = bottom; this.insetRight = right; this.insetLeft = left; this.resize(); }

  resize() {
    const p = this.canvas.parentElement, w = p.clientWidth, h = p.clientHeight;
    if (!w || !h) return;
    // (resizing the canvas wipes it, so not when only the room around the head has changed)
    const px = this.renderer.getPixelRatio(), size = [w, h, px].join(); if (size !== this._drawnAt) { this._drawnAt = size; this.renderer.setSize(w, h, false); }
    this.camera.aspect = w / h;
    // keep the subject centred in the space the top bar and the dock leave free
    const top = this.insetTop || 0, bottom = this.insetBottom || 0;
    const over = this.puppet && this.puppet.over, right = over ? 0 : this.insetRight || 0, left = over ? 0 : this.insetLeft || 0;
    this.camera.setViewOffset(w, h, (right - left) / 2, over ? 0 : (bottom - top) / 2, w, h);
    this.freeH = Math.max(120, h - top - bottom); this.fullH = h; this.freeW = Math.max(160, w - right - left) / w;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  clear() {
    for (const h of new Set(Object.values(this.sheets || {}))) { h.geo.dispose(); if (h.vessels) { this.scene.remove(h.vessels); h.vessels.geometry.dispose(); h.vessels.material.dispose(); } }
    for (const k of ['brain', 'skull']) if (this[k]) { this.scene.remove(this[k]); this[k].geometry.dispose(); this[k].material.dispose(); this[k] = null; }
    if (this.cords) { this.scene.remove(this.cords.mesh); this.cords.dispose(); this.cords = null; }
    this.sheets = {}; this.sh = null; this._ext = null; for (const m of this.jiggle.u.uHemi.value) m.identity(); for (const b of this.jiggle.body) { b.q.identity(); b.t.set(0, 0, 0); b.q0 = null; }
    for (const e of this.eyes || []) { this.scene.remove(e); e.geometry.dispose(); e.material.dispose(); }
    this.eyes = []; this.marks = null; this.jawAt = null; this.u.uJaw.value.identity(); this.exitsC = null;
    this.seq = { skull: { frames: [], stats: [], radii: [], mid: [], half: [] }, free: { frames: [], stats: [], radii: [], mid: [], half: [] } };
    this.active = 'skull';
  }

  // head: { quant, centre, brainTri, curv, skullPos, skullTri }
  setSubject(head) {
    this.clear();
    this.head = head;
    const q = head.quant, c = head.centre;
    this.sh = this.sheets.skull = this._newSheet(head.brainTri, head.curv);
    this.brainMat = new THREE.ShaderMaterial({
      vertexShader: SH.BRAIN_VS, fragmentShader: SH.BRAIN_FS, side: THREE.DoubleSide,
      uniforms: { ...this.u, uGyr: { value: new THREE.Color() }, uSulc: { value: new THREE.Color() }, uEdge: { value: 0.12 } },
    });
    this.setShade(this.shade || 'natural');
    this.brain = new THREE.Mesh(this.sh.geo, this.brainMat); this.brain.frustumCulled = false;
    this.scene.add(this.brain);

    const sp = new Float32Array(head.skullPos.length);
    let r2 = 0;
    for (let i = 0; i < sp.length; i++) sp[i] = (head.skullPos[i] + 32768) * q.step + q.lo[i % 3] - c[i % 3];
    for (let i = 0; i < sp.length; i += 3) r2 = Math.max(r2, sp[i] * sp[i] + sp[i + 1] * sp[i + 1] + sp[i + 2] * sp[i + 2]);
    this.skullR = Math.sqrt(r2); this.jiggle.reset(); this.jigFor = null; this.jiggle.setSkull(sp);
    this.box = { lo: [1e9, 1e9, 1e9], hi: [-1e9, -1e9, -1e9] };
    for (let i = 0; i < sp.length; i += 3) for (let k = 0; k < 3; k++) { const v = sp[i + k]; if (v < this.box.lo[k]) this.box.lo[k] = v; if (v > this.box.hi[k]) this.box.hi[k] = v; }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setIndex(new THREE.BufferAttribute(head.skullTri, 1));
    sg.computeVertexNormals();
    this.skullMat = new THREE.ShaderMaterial({
      vertexShader: SH.SKULL_VS, fragmentShader: SH.SKULL_FS, side: THREE.DoubleSide,
      uniforms: { ...this.u, uBone: { value: new THREE.Color(0xe6d8bd) }, uGlass: { value: 1 }, uCut: { value: 0 }, uCutDepth: { value: this.skullR * 0.32 }, uBlood: { value: 0 }, uExit: { value: Array.from({ length: 10 }, () => new THREE.Vector4()) }, uExits: { value: 0 } },
    });
    (head.exitsAt || []).slice(0, 10).forEach((x, i) => { this.skullMat.uniforms.uExit.value[i].set(x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], EXIT_R[x.name] || 12); this.skullMat.uniforms.uExits.value = i + 1; });
    this.skull = new THREE.Mesh(sg, this.skullMat); this.skull.renderOrder = 2;
    this.scene.add(this.skull);
    this.setSkullMode(this.skullMode);
    if (!this.userMoved) this.resetView();
    this.dirty = true;
  }

  // call once the keyframes are in: the vessels need to know which cortex ends up on show
  grow() {
    if (!this.brain || this.ves || !this.frames.length) return;
    // with no skull and no hemispheres of its own, the run shares the vessels of the brain in its skull
    const keepA = this.active, keepT = this.t, own = this.sheets.free && keepA === 'free'; if (!own) { if (!this.seq.skull.frames.length) return; this.active = 'skull'; this._sheet(); }
    this.setT(1);
    const st = this.thin.slice(), end = this.pos.slice(), c = this.head.centre, last = this.stats[this.stats.length - 1];
    const eyes = (last.eyes || []).map((e, i) => { const x = (this.head.exitsAt || []).find(q => q.name === (i ? 'right orbit' : 'left orbit')); return { at: e.p.map((v, k) => v - c[k]), neck: (x ? x.at : this.stats[0].eyes[i].p).map((v, k) => v - c[k] - (k === 1 ? 6 : 0)) }; });
    this.setT(0);
    const v = this.ves = growVessels(this.pos.slice(), this.tri, this.curv, st, end, eyes);
    const g = new THREE.BufferGeometry();
    for (const [k, a, n] of [['position', v.pos, 3], ['normal', v.nrm, 3], ['thin', v.thin, 1]]) g.setAttribute(k, new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage));
    v.jig = new Float32Array(v.kind.length * 2); g.setAttribute('jig', new THREE.BufferAttribute(v.jig, 2).setUsage(THREE.DynamicDrawUsage));
    if (this.sh.side) { const sd = new Float32Array(v.kind.length); for (let i = 0; i < v.m; i++) sd.fill(this.sh.side[v.src[6 * i + 2]], 4 * i, 4 * i + 4); g.setAttribute('side', new THREE.BufferAttribute(sd, 1)); }
    g.setAttribute('kind', new THREE.BufferAttribute(v.kind, 1)); g.setAttribute('across', new THREE.BufferAttribute(v.ca, 1)); g.setIndex(new THREE.BufferAttribute(v.idx, 1));
    this.vessels = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: SH.VESSEL_VS, fragmentShader: SH.VESSEL_FS, uniforms: this.u, side: THREE.DoubleSide }));
    this.vessels.frustumCulled = false; this.scene.add(this.vessels);
    this.active = keepA; this._sheet(); this.setShade(this.shade); this.setT(keepT);
  }

  _placeEyes() {
    const st = this.stats, K = st.length;
    if (!this.eyes.length && K && st[0].eyes && this.active === 'skull') st[0].eyes.forEach((e, i) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(e.r, 56, 40), new THREE.ShaderMaterial({ vertexShader: SH.EYE_VS, fragmentShader: SH.EYE_FS, uniforms: { ...this.u, uSide: { value: i }, uRed: { value: 0 } } }));
      m.frustumCulled = false; this.eyes.push(m); this.scene.add(m);
    });
    const on = this.active === 'skull' && K && !!st[0].eyes;
    this.eyes.forEach((m, i) => {
      m.visible = on; if (!on) return;
      const f = this.t * (K - 1), a = Math.floor(f), b = Math.min(K - 1, a + 1), w = f - a, A = st[a].eyes[i], B = st[b].eyes[i], c = this.head.centre;
      m.position.set(...[0, 1, 2].map(k => A.p[k] + (B.p[k] - A.p[k]) * w - c[k]));
      const g = new THREE.Vector3(...[0, 1, 2].map(k => A.g[k] + (B.g[k] - A.g[k]) * w)).normalize();
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), g); m.material.uniforms.uRed.value = Math.min(1, this.t * 1.6);
      const far = Math.hypot(...[0, 1, 2].map(k => m.position.getComponent(k) + c[k] - st[0].eyes[i].p[k]));
      m.userData = { p: m.position.toArray(), g: g.toArray(), r: A.r, loose: Math.max(0, Math.min(1, (far - 6) / 14)) };
    });
  }

  resetView() {
    this.userMoved = false; this.zoomTouched = false;
    this.dir.set(-0.62, 0.76, 0.06).normalize();
    this.controls.target.set(...(this._lerp('mid', this.t) || [0, 0, -6]));
    this._place(this._wantDist(), true);
  }

  _wantDist() {
    if (this._ext) {
      // wide and flat when pulled apart: what matters is its width across the screen and its height up it
      const [x, y, z] = this._ext.box, tv = Math.tan(this.camera.fov * Math.PI / 360), th = tv * this.camera.aspect * (this.freeW || 1);
      // (seen from above or below, its height up the screen is the brain's whole length)
      const long = (0.8 + 0.27 * this.dir.z * this.dir.z) * y;
      return 1.13 * Math.max(Math.max(x, y) / th, Math.max(z, long) / (tv * (this.freeH || 1) / (this.fullH || 1))) + 0.62 * Math.min(x, y);
    }
    const r = (this._lerp('half', this.t) || this.skullR || 120) * 0.80;
    const vf0 = this.camera.fov * Math.PI / 180, hf = 2 * Math.atan(Math.tan(vf0 / 2) * this.camera.aspect * (this.freeW || 1));
    const vf = 2 * Math.atan(Math.tan(vf0 / 2) * (this.freeH || 1) / (this.fullH || 1));
    return r / Math.sin(Math.min(vf, hf) / 2) * 0.9;
  }
  _place(dist, snap) {
    const t = this.controls.target, d = new THREE.Vector3().subVectors(this.camera.position, t);
    if (snap || d.lengthSq() < 1) d.copy(this.dir); else d.normalize();
    this.camera.position.copy(t).addScaledVector(d, dist);
    this.controls.update();
  }

  addFrame(frame, stat, which = 'skull') {
    const sq = this.seq[which];
    sq.frames.push(frame); sq.stats.push(stat);
    const q = this.head.quant, c = this.head.centre;
    let r2 = 0; const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < frame.length; i += 21) {
      const x = (frame[i] + 32768) * q.step + q.lo[0] - c[0], y = (frame[i + 1] + 32768) * q.step + q.lo[1] - c[1], z = (frame[i + 2] + 32768) * q.step + q.lo[2] - c[2];
      const d = x * x + y * y + z * z; if (d > r2) r2 = d;
      if (x < lo[0]) lo[0] = x; if (y < lo[1]) lo[1] = y; if (z < lo[2]) lo[2] = z; if (x > hi[0]) hi[0] = x; if (y > hi[1]) hi[1] = y; if (z > hi[2]) hi[2] = z;
    }
    if (which === 'skull') for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], this.box.lo[k]); hi[k] = Math.max(hi[k], this.box.hi[k]);
      for (const e of stat.eyes || []) { lo[k] = Math.min(lo[k], e.p[k] - c[k] - 1.3 * e.r); hi[k] = Math.max(hi[k], e.p[k] - c[k] + 1.3 * e.r); }   // the eyes swing out furthest, and wobble
    }
    sq.radii.push(Math.sqrt(r2)); sq.mid.push([0, 1, 2].map(k => (lo[k] + hi[k]) / 2)); sq.half.push(Math.hypot(...[0, 1, 2].map(k => (hi[k] - lo[k]) / 2)));
  }
  _lerp(name, t) {
    if (this._ext && this._ext[name] !== undefined) return this._ext[name];
    const a = this.seq[this.active][name], K = a.length; if (!K) return null;
    const f = t * (K - 1), i = Math.floor(f), j = Math.min(K - 1, i + 1), w = f - i, A = a[i], B = a[j];
    return typeof A === 'number' ? A + (B - A) * w : A.map((v, k) => v + (B[k] - v) * w);
  }
  _radiusAt(t) {
    if (this._ext) return this._ext.r;
    if (!this.radii || !this.radii.length) return 0;
    const f = t * (this.radii.length - 1), a = Math.floor(f), b = Math.min(this.radii.length - 1, a + 1);
    return this.radii[a] + (this.radii[b] - this.radii[a]) * (f - a);
  }

  // t in [0,1] across the keyframes currently loaded
  setT(t) {
    this.t = Math.max(0, Math.min(1, t));
    const K = this.frames.length; if (!K) return;
    const f = this.t * (K - 1), a = Math.min(K - 1, Math.floor(f)), b = Math.min(K - 1, a + 1), w = f - a;
    const A = this.frames[a], B = this.frames[b], q = this.head.quant, c = this.head.centre, p = this.pos;
    const s = q.step, o0 = 32768 * s + q.lo[0] - c[0], o1 = 32768 * s + q.lo[1] - c[1], o2 = 32768 * s + q.lo[2] - c[2];
    for (let i = 0; i < p.length; i += 3) {
      p[i] = (A[i] + (B[i] - A[i]) * w) * s + o0;
      p[i + 1] = (A[i + 1] + (B[i + 1] - A[i + 1]) * w) * s + o1;
      p[i + 2] = (A[i + 2] + (B[i + 2] - A[i + 2]) * w) * s + o2;
    }
    this._shade(); this._shapeJiggle(f);
    if (!this.hasRest && this.t === 0) { this.rest.set(p); this.hasRest = true; this.brain.geometry.attributes.rest.needsUpdate = true; }
    this._placeEyes(); this._part();
    if (this.ves) this.vessels.geometry.setDrawRange(0, this.active === 'skull' || this.sh.side ? Infinity : this.ves.own);
    if (this.ves && this.vessels.visible) { layVessels(this.ves, p, this.nrm, this.thin, this.eyes.map(m => m.userData)); this._vesselJiggle(); const v = this.vessels.geometry.attributes; v.position.needsUpdate = v.normal.needsUpdate = v.thin.needsUpdate = true; }
    if (this.skullMat) this.skullMat.uniforms.uBlood.value = Math.min(1, 0.12 + 1.15 * Math.sqrt(this.t));
    this._mark(); const g = this.brain.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true; g.attributes.thin.needsUpdate = true;
    this.dirty = true;
  }

  // tell the jiggle where the cortex is at keyframe f
  _shapeJiggle(f) {
    const h = this.head, J = this.jiggle, free = this.active === 'free'; if (!this.jig) return;
    if (!free && !this.exitsC && h.exitsAt) this.exitsC = h.exitsAt.filter(e => e.gate).map(e => ({ name: e.name, gate: e.gate.map((v, k) => v - h.centre[k]), at: e.at.map((v, k) => v - h.centre[k]) }));
    const can = free ? this.frames.length > 1 && (!!h.who || !!this.sh.side) : h.who && this.exitsC;
    if (!can) { if (J.ready) J.reset(); this.jigFor = null; this.jig.fill(0); }
    else {
      if (this.jigFor !== this.active) { const K = this.frames.length, at = (k) => { const F = this.frames[k], q = h.quant, p = new Float32Array(F.length); for (let i = 0; i < p.length; i++) p[i] = (F[i] + 32768) * q.step + q.lo[i % 3] - h.centre[i % 3]; return p; }; J.prepare(free ? [at(0), at(K - 1)] : [at(K - 1)], this.tri, free ? null : h.who, h.when, this.exitsC, free ? this.sh.side : null); this.jigFor = this.active; }
      J.shape(this.pos, f, this.jig);
    }
    this.brain.geometry.attributes.jig.needsUpdate = true;
  }
  _vesselJiggle() {
    const v = this.ves, a = v.jig, j = this.jig;
    for (let i = 0; i < v.m; i++) { const s = v.src[i * 6 + 2] * 2; for (let q = 0; q < 4; q++) { a[8 * i + 2 * q] = j[s]; a[8 * i + 2 * q + 1] = j[s + 1]; } }
    this.vessels.geometry.attributes.jig.needsUpdate = true;
  }
  // the eyeballs ride on their bulges, and loll; with a face to follow they look where it looks
  _rideEyes() {
    const D = new THREE.Vector3(), g = new THREE.Vector3(), w = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), s = this.puppet && this.pp;
    this.eyes.forEach((m, i) => {
      const d = m.userData; if (!m.visible || !d.p) return;
      const b = this.exitsC ? this.exitsC.findIndex(e => e.name === (i ? 'right orbit' : 'left orbit')) : -1; D.set(0, 0, 0);
      if (b >= 0) this.jiggle.carry(b, d.p, Math.max(0.01, this.jiggle.room(...d.p)), D).multiplyScalar(d.loose);
      g.set(...d.g).addScaledVector(D, 0.035).normalize();
      if (s) {
        const up = s.up + 1.05 * s.shut[i]; w.set(Math.sin(s.side) * Math.cos(up), Math.cos(s.side) * Math.cos(up), Math.sin(up)).applyQuaternion(this.unlevel);
        g.lerp(w, 0.93 * s.on).normalize(); D.addScaledVector(g, 4.5 * s.pop * s.on);
      }
      m.position.set(d.p[0] + D.x, d.p[1] + D.y, d.p[2] + D.z); m.quaternion.setFromUnitVectors(Y, g);
    });
  }

  // ---------- following a face ----------
  // p: what face.js reads off the webcam, or null to let go. Turning the head is done by moving the camera round
  // it, so that lamp, "down" and the tissue's inertia all come out as if the head had moved.
  setPuppet(p) {
    const had = this.puppet; this.puppet = p; this.controls.enabled = !p;
    if (p && !had) { this.pp = null; this._pt = 0; this._zoom = 1; this._findJaw(); }
    if (had && !p) { this.u.uJaw.value.identity(); this.camera.fov = 32; this._over = false; this._offHead(); this.resize(); this.userMoved = false; this.zoomTouched = false; this.setView('front'); if (this.head) this._placeEyes(); this.jiggle.wake = true; }
  }
  _offHead() { if (this.skin) this.skin.group.visible = false; const u = this.u; u.uOver.value = u.uBack.value = u.uHide.value = 0; u.uFit.value.set(0, 0); u.uTone.value.set(1, 1, 1); this.canvas.style.opacity = ''; if (this.skull) this.skull.renderOrder = 2; this._fit = null; }
  // put the skull inside the person in the picture: their skin over it, torn as far as the brain has come out
  _onHead(p, s, k) {
    const u = this.u, J = this.jawAt, M = this.marks; if (!p.lm) return;
    if (!this.skin) { this.skin = new Skin(this.u); this.scene.add(this.skin.group); }
    const S = this.skin, cm = 10 * M.iod / 63; S.lay(p.lm, p.size[0], p.size[1], p.pose, cm); S.group.visible = true; this.skull.renderOrder = -2;
    const P = S.g.attributes.position, at = (i) => new THREE.Vector3().fromBufferAttribute(P, i), eye = at(33).add(at(133)).add(at(362)).add(at(263)).multiplyScalar(0.25);
    // their mouth, their skull's mouth: the lower face is stretched until they meet, and the jaw opens as far as the lips do
    const gap = Math.max(0, at(13).distanceTo(at(14)) - 0.35 * cm); s.lips = Math.min(1.15, gap / (85 * M.size) / 0.47);
    if (J && J.mouth) { const want = (eye.distanceTo(at(13)) + 0.2 * cm) / (-J.mouth * M.size) - 1, f = Math.max(-0.12, Math.min(0.22, want)); this._fit = this._fit == null ? f : this._fit + (f - this._fit) * k(0.4); u.uFit.value.set(this._fit, M.eye[2] - 6); }
    const T = this.tear ?? 0.16 + 0.84 * this.t ** 0.8; this._tear = this._tear == null ? T : this._tear + (T - this._tear) * k(0.2); S.u.uTear.value = this._tear;
    u.uOver.value = this.active === 'free' ? 2 : 1; u.uBack.value = 7; u.uHide.value = this.exitsC && this.active !== 'free' ? this.exitsC.findIndex(e => e.name === 'foramen magnum') + 1 : 0;
    if (p.tone) u.uTone.value.set(...p.tone);
  }
  _findJaw() {
    if (!this.head || this.jawAt || !this.stats.length) return;
    const c = this.head.centre, eyes = (this.seq.skull.stats[0].eyes || []).map(e => e.p.map((v, k) => v - c[k])), ex = (this.head.exitsAt || []).map(e => ({ name: e.name, at: e.at.map((v, k) => v - c[k]) }));
    const M = this.marks = landmarks(ex, eyes.length === 2 ? eyes : null) || { eye: [0, 86, -30], ear: [0, 8, -53], iod: 63, size: 1, tip: 0, guess: true };
    M.tip = Math.max(-0.35, Math.min(0.35, M.tip));
    this.jawAt = M.guess ? { none: true } : findJaw(this.skull.geometry.attributes.position.array, this.head.skullTri, M);
    if (this.jawAt.jaw) this.skull.geometry.setAttribute('jaw', new THREE.BufferAttribute(this.jawAt.jaw, 1));
    // scan axes -> level head -> the tracker's axes (x to the subject's left, y up, z out of the face)
    const L = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -M.tip), B = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)));
    this.unlevel = L.clone().invert(); this.toFace = B.multiply(L);
    // where the tracker's origin sits in this head: 26 mm below and 28 mm behind the middle of the eyes
    this.origin = new THREE.Vector3(...M.eye).sub(new THREE.Vector3(0, 26, 28).multiplyScalar(M.iod / 63).applyQuaternion(this.toFace.clone().invert()));
  }
  _follow(dt) {
    const p = this.puppet, C = this.camera, V3 = THREE.Vector3; this._findJaw(); if (!this.toFace) return null;
    if (!this.pp) this.pp = { q: new THREE.Quaternion(), at: new V3(), jaw: 0, slide: 0, side: 0, up: 0, shut: [0, 0], pop: 0, on: 0, last: null, v: new V3(), fresh: true };
    const s = this.pp, k = (tau) => 1 - Math.exp(-dt / tau), a = k(p.over ? 0.022 : 0.04), ease = (n, to, tau) => { s[n] += (to - s[n]) * k(tau); };
    // nobody there: hold still a moment, then turn back to face the front
    const seen = p.seen, gone = !seen && performance.now() - p.seenAt > 700;
    if (seen) { if (s.fresh) { s.q.copy(p.q); s.at.copy(p.at); s.fresh = false; } else { s.q.slerp(p.q, a); s.at.lerp(p.at, a); } }
    else if (gone && !p.over) { s.q.slerp(new THREE.Quaternion(), k(0.5)); s.at.lerp(new V3(), k(0.5)); }
    ease('jaw', seen ? p.jaw : 0, 0.03); ease('slide', seen ? p.slide : 0, 0.05); ease('side', seen ? p.side : 0, 0.035); ease('up', seen ? p.up : 0, 0.035); ease('pop', seen ? p.pop : 0, 0.07); ease('on', gone ? 0 : 1, 0.25);
    for (let i = 0; i < 2; i++) s.shut[i] += ((seen ? p.shut[i] : 0) - s.shut[i]) * k(0.03);
    const V = s.q.clone().multiply(this.toFace), cam = V.clone().invert(), at = new V3(); this._sim = V;
    if (p.over) {
      // on the picture: the tracker assumes a camera 63 degrees high, and the picture is cropped to fill the screen
      const w = this.canvas.clientWidth, h = this.canvas.clientHeight, f = Math.max(w / p.over[0], h / p.over[1]), fov = 2 * Math.atan(Math.tan(63 * Math.PI / 360) * h / (p.over[1] * f)) * 180 / Math.PI;
      if (!this._over || Math.abs(C.fov - fov) > 1e-3) { this._over = true; C.fov = fov; this.resize(); }
      this.canvas.style.opacity = gone || (!seen && s.fresh) ? 0 : 1;
      if (p.show) { p.show(); p.show = null; }
      if (p.near) { cam.copy(p.near.q).multiply(this.toFace).invert(); at.copy(p.near.at); this._onHead(p, s, k); } else at.copy(s.at);
      at.multiplyScalar(this.marks.iod / 63);
    } else {
      if (this._over) { this._over = false; C.fov = 32; this._offHead(); this.resize(); }
      const mid = new V3(...(this._lerp('mid', this.t) || [0, 0, 0])), want = 1.16 * this._wantDist() / this._zoom; if (!this._mid) { this._mid = mid.clone(); this._dist = want; }
      this._mid.lerp(mid, k(0.13)); this._dist += (want - this._dist) * k(0.13);
      const lim = 0.17 * this._dist, soft = (v, m) => m * Math.tanh(v / m);
      at.copy(this.origin).sub(this._mid).applyQuaternion(this.toFace).add(new V3(soft(s.at.x, lim), soft(s.at.y, 0.7 * lim), soft(s.at.z, 1.3 * lim) - this._dist));
    }
    C.quaternion.copy(cam); C.position.copy(this.origin).sub(at.applyQuaternion(cam)); C.updateMatrixWorld();
    // the jaw turns on its joint and slides forward as it opens
    const J = this.jawAt; if (J && J.hinge) { const o = p.over && s.lips !== undefined ? (s.lipsNow = (s.lipsNow || 0) + ((seen ? s.lips : 0) - (s.lipsNow || 0)) * k(0.02)) : s.jaw, h = J.hinge, r = new THREE.Matrix4().makeRotationX(-0.47 * o), z = new THREE.Matrix4().makeRotationZ(0.11 * s.slide); this.u.uJaw.value.makeTranslation(0, h.y + 5 * o, h.z - 3 * o).multiply(z).multiply(r).multiply(new THREE.Matrix4().makeTranslation(0, -h.y, -h.z)); }
    // how the middle of the head has sped up, for the tissue (depth is the shakiest reading, so it counts half)
    const now = new V3().copy(this.origin).negate().applyQuaternion(V).add(s.at), shove = new V3();
    if (s.last && seen) { const v = now.clone().sub(s.last).divideScalar(dt); v.z *= 0.5; shove.copy(v).sub(s.v); s.v.copy(v); } else s.v.set(0, 0, 0);
    s.last = now; return shove;
  }

  // vertex normals, and how far each vertex's patch of sheet has been stretched since frame 0
  _normals() {
    const p = this.pos, n = this.nrm, tri = this.tri, ar = this.area;
    n.fill(0); ar.fill(0);
    for (let t = 0; t < tri.length; t += 3) {
      const ia = tri[t], ib = tri[t + 1], ic = tri[t + 2], a = ia * 3, b = ib * 3, c = ic * 3;
      const ax = p[a], ay = p[a + 1], az = p[a + 2];
      const ux = p[b] - ax, uy = p[b + 1] - ay, uz = p[b + 2] - az, vx = p[c] - ax, vy = p[c + 1] - ay, vz = p[c + 2] - az;
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      n[a] += x; n[a + 1] += y; n[a + 2] += z; n[b] += x; n[b + 1] += y; n[b + 2] += z; n[c] += x; n[c + 1] += y; n[c + 2] += z;
      const m = Math.sqrt(x * x + y * y + z * z);
      ar[ia] += m; ar[ib] += m; ar[ic] += m;
    }
    for (let i = 0; i < n.length; i += 3) {
      const l = Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1;
      n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
    }
  }
  _shade() {
    this._normals(); const ar = this.area;
    if (!this.area0) {
      if (this.t === 0) { this.area0 = Float32Array.from(ar); for (let i = 0; i < ar.length; i++) if (!(this.area0[i] > 1e-6)) this.area0[i] = 1e-6; }
      else { const keep = this.t; this.setT(0); this.setT(keep); return; }
    }
    const a0 = this.area0, th = this.thin;
    for (let i = 0; i < th.length; i++) { const s = ar[i] / a0[i]; th[i] = s <= 2 ? 0 : s >= 9 ? 1 : (s - 2) / 7; }
    // the folds inside push the stretched skin into low lobes
    if (!this.hasRest || this.shade === 'map') return;
    if (!this.lobe) { const r = this.rest; this.lobe = new Float32Array(th.length); for (let i = 0; i < th.length; i++) this.lobe[i] = 2.4 * (Math.sqrt(foldAt(r[3 * i], r[3 * i + 1], r[3 * i + 2])) - 0.75); }
    const p = this.pos, n = this.nrm; let any = false;
    for (let i = 0; i < th.length; i++) { if (!th[i]) continue; const w = Math.min(1, th[i] / 0.42), l = w * w * (3 - 2 * w) * this.lobe[i], o = 3 * i; p[o] += l * n[o]; p[o + 1] += l * n[o + 1]; p[o + 2] += l * n[o + 2]; any = true; }
    if (any) this._normals();
  }

  statAt(t) {
    const K = this.stats.length; if (!K) return null;
    const f = Math.max(0, Math.min(1, t)) * (K - 1), a = Math.floor(f), b = Math.min(K - 1, a + 1), w = f - a;
    const A = this.stats[a], B = this.stats[b];
    // area is reported on the envelope (fold-overs ironed flat) when the run recorded it
    const aA = A.envelope ?? A.area, aB = B.envelope ?? B.area;
    return { area: aA + (aB - aA) * w, volume: A.volume + (B.volume - A.volume) * w, outside: A.outside + (B.outside - A.outside) * w, free: this.active === 'free' };
  }

  setSkullMode(mode) {
    this.skullMode = mode;
    if (!this.skull) return;
    const m = this.skullMat;
    this.skull.visible = mode !== 'off';
    const glass = mode === 'glass';
    m.uniforms.uGlass.value = glass ? 1 : 0;
    m.uniforms.uCut.value = mode === 'cut' ? 1 : 0;
    m.transparent = glass; m.depthWrite = !glass;
    m.blending = glass ? THREE.AdditiveBlending : THREE.NormalBlending;
    m.needsUpdate = true;
    this.dirty = true;
  }
  // 'natural': living cortex with its vessels, wet, blood on the bone. 'map': the clean grey two-tone
  // curvature map used on inflated surfaces in papers, on clean bone.
  setShade(mode) {
    const before = this.shade; this.shade = mode === 'map' ? 'map' : 'natural'; if (this.shade !== before && this.head) this.setT(this.t);
    this.u.uGore.value = this.shade === 'map' ? 0 : 1;
    if (this.vessels) { const on = this.shade !== 'map' && !this.noVessels, was = this.vessels.visible; this.vessels.visible = on; if (on && !was) this.setT(this.t); }
    if (!this.brainMat) return;
    const u = this.brainMat.uniforms;
    if (this.shade === 'map') { u.uGyr.value.set(0xc9c4bf); u.uSulc.value.set(0x5b5653); } else { u.uGyr.value.set(0xd3a094); u.uSulc.value.set(0xab6b62); }
    u.uEdge.value = this.shade === 'map' ? 0.12 : 0.45;
    this.dirty = true;
  }
  // which way the halves open when they are pulled apart: toward a named view, or (null) toward wherever the camera is
  hinge(name) { this._hinge = VIEWS[name] ? new THREE.Vector3(0, VIEWS[name][1], VIEWS[name][2]).normalize() : null; if (this._hinge && this.apart) { this._opens = this._hinge.clone(); this._parted = -1; } }
  // to one of the named views, easing round to it instead of jumping
  turn(name) { const v = VIEWS[name]; if (!v) return; this.userMoved = false; this.zoomTouched = false; this._turnTo = new THREE.Vector3(...v).normalize(); this.dirty = true; }
  setView(name) {
    const v = VIEWS[name];
    if (!v) return;
    this.dir.set(v[0], v[1], v[2]).normalize(); this.userMoved = false; this._turnTo = null;
    const m = this._lerp('mid', this.t); if (m) this.controls.target.set(...m);
    this._place(this._wantDist(), true);
    this.dirty = true;
  }

  // the fibres between the hemispheres
  _stepCords(dt, wob, pup, turned) {
    const C = this.cords, J = this.jiggle, stir = C.stir || wob || turned || C.busy; if (!stir) return false; const live = J.on && J.part; C.stir = false;
    if (wob) this._cordEnds();
    const toHead = (pup && this._sim ? this._sim : this._view().copy(this.camera.quaternion).invert()).clone().invert(), down = new THREE.Vector3(0, -1, 0).applyQuaternion(toHead).toArray();
    if (!live) { C.snap(down); C.busy = false; return true; }
    C.busy = C.step(Math.min(dt, 0.05), null, wob && J.dom ? J.dom.toArray() : [0, 0, 0], down, !wob && !turned); return true;
  }

  _view() { return this._vq || (this._vq = new THREE.Quaternion()); }
  _tick() {
    // ease the camera distance toward what frames the current bulge, unless the user has zoomed
    const at = performance.now(), ease = 1 - Math.exp(-Math.min(1000, at - (this._at || at)) / 130); this._at = at;
    const now = at, dt = Math.max(0.001, Math.min(0.1, (now - (this._jt || now - 16)) / 1000)); this._jt = now;
    let turned = false, shove = null; const pup = this.puppet && this.head && this.stats.length;
    if (pup) { shove = this._follow(dt); turned = true; }
    else {
      if (this.head && !this.zoomTouched) {
        const m = this._lerp('mid', this.t);
        if (m) { const d = new THREE.Vector3(...m).sub(this.controls.target); if (d.lengthSq() > 0.05) { d.multiplyScalar(ease); this.controls.target.add(d); this.camera.position.add(d); this.dirty = true; } }
        const want = this._wantDist(), cur = this.camera.position.distanceTo(this.controls.target);
        if (Math.abs(want - cur) > 0.5) { this._place(cur + (want - cur) * ease, false); this.dirty = true; }
      }
      if (this._turnTo && !this.userMoved) { const d = new THREE.Vector3().subVectors(this.camera.position, this.controls.target), l = d.length(); d.divideScalar(l); const w = d.angleTo(this._turnTo); if (w < 0.01) this._turnTo = null; else { d.lerp(this._turnTo, ease * 0.45).normalize(); this.dir.copy(d); this.camera.position.copy(this.controls.target).addScaledVector(d, l); this.dirty = true; } } else this._turnTo = null;
      turned = this.controls.update();
    }
    const wob = this.head ? this.jiggle.step(pup && this._sim ? this._sim : this._view().copy(this.camera.quaternion).invert(), dt, shove) : false;
    if (wob || pup) this._rideEyes(); if (wob && this.markOn) this._mark();
    if (this.pair && this._parted !== (this.puppet && this.puppet.over ? 0 : this.apart)) this._part();
    let twang = false; if (this.pair) twang = this._stepCords(dt, wob, pup, turned);
    const moved = turned || this.dirty || wob || twang;
    // the stretched parts throb, twice a beat like a pulse; redrawn at 30 a second so a phone can keep up
    let beat = false;
    if (this.head && !this.still && this.shade !== 'map' && this.active === 'skull' && this.t > 0.04 && this.throb !== false && now - (this._last || 0) > 32) {
      const p = (now / 1000 * 1.05) % 1, b = Math.exp(-(((p - 0.12) / 0.07) ** 2)) + 0.55 * Math.exp(-(((p - 0.36) / 0.09) ** 2));
      this._beat = 1.15 * b; beat = true;
    }
    this.u.uPulse.value = (this._beat || 0) + (pup && this.pp && this.shade !== 'map' ? 2.4 * this.pp.pop * this.pp.on : 0);
    if (moved || beat) {
      this._render(moved); this.dirty = false;
      // a device that cannot keep up loses sharpness first, then the shadows
      if (moved && this._moved && !this.lockFx) { const dt = now - this._last; this.slow = dt > 60 && dt < 1000 ? this.slow + 1 : Math.max(0, this.slow - 1); if (this.slow > 24 && this.fx > 0) { this.fx--; this.slow = 0; if (this.fx === 1) { this.renderer.setPixelRatio(1); this.resize(); } this.dirty = true; } }
      this._last = now;
    }
    this._moved = moved;
  }
}

for (const k of SHEET) Object.defineProperty(Viewer.prototype, k, { get() { return this.sh ? this.sh[k] : null; }, set(v) { if (this.sh) this.sh[k] = v; } });
