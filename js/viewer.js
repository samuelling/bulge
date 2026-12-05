// three.js scene: an opaque brain whose vertices are morphed between keyframes, inside a skull.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

const BRAIN_VS = `
attribute float curv; attribute float thin;
varying vec3 vN; varying vec3 vP; varying float vC; varying float vT;
void main() {
  vC = curv; vT = thin;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vP = mv.xyz; vN = normalMatrix * normal;
  gl_Position = projectionMatrix * mv;
}`;
const BRAIN_FS = `
precision highp float;
uniform vec3 uGyr; uniform vec3 uSulc; uniform vec3 uShadow; uniform float uEdge; uniform float uWet;
varying vec3 vN; varying vec3 vP; varying float vC; varying float vT;
void main() {
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(-vP);
  float g = smoothstep(-uEdge, uEdge, vC);
  // where the sheet is stretched thin the pattern fades, like print on a balloon
  float thin = clamp(vT, 0.0, 1.0);
  vec3 base = mix(uSulc, uGyr, mix(g, 0.5 + 0.5 * g, thin * 0.9));
  vec3 L1 = normalize(vec3(0.45, 0.65, 0.62)), L2 = normalize(vec3(-0.7, -0.1, 0.5));
  float key = max(dot(N, L1), 0.0), fill = max(dot(N, L2), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  float lit = 0.20 + 0.62 * key + 0.22 * fill + 0.16 * hemi;
  // shade toward the tissue's own shadow colour instead of toward black
  vec3 col = mix(uShadow, base, clamp(lit, 0.0, 1.0)) * (1.0 + max(lit - 1.0, 0.0));
  float spec = pow(max(dot(N, normalize(L1 + V)), 0.0), 48.0) + 0.5 * pow(max(dot(N, normalize(L2 + V)), 0.0), 30.0);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += vec3(1.0, 0.97, 0.94) * spec * (uWet + 0.3 * thin) + base * rim * 0.14;
  gl_FragColor = vec4(pow(col, vec3(0.92)), 1.0);
}`;
const SKULL_VS = `
varying vec3 vN; varying vec3 vP; varying float vNear;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // how much nearer to the eye than the middle of the head: the cutaway drops the near half
  vNear = mv.z - (viewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).z;
  vP = mv.xyz; vN = normalMatrix * normal;
  gl_Position = projectionMatrix * mv;
}`;
const SKULL_FS = `
precision highp float;
uniform vec3 uBone; uniform vec3 uBoneShadow; uniform float uGlass; uniform float uCut; uniform float uCutDepth;
varying vec3 vN; varying vec3 vP; varying float vNear;
void main() {
  if (uCut > 0.5 && vNear > uCutDepth) discard;
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(-vP);
  float ndv = abs(dot(N, V));
  if (uGlass > 0.5) {
    float f = pow(1.0 - ndv, 2.4);
    float a = 0.035 + 0.5 * f;
    gl_FragColor = vec4(uBone * a, 1.0);
  } else {
    vec3 L1 = normalize(vec3(0.45, 0.65, 0.62)), L2 = normalize(vec3(-0.7, -0.1, 0.5));
    float key = max(dot(N, L1), 0.0), fill = max(dot(N, L2), 0.0);
    float lit = 0.30 + 0.58 * key + 0.22 * fill + 0.14 * (0.5 + 0.5 * N.y);
    if (!gl_FrontFacing) lit *= 0.72;
    // dry bone: cream where the light falls, a warmer tan in the hollows
    vec3 col = mix(uBoneShadow, uBone, clamp(lit, 0.0, 1.0)) * (1.0 + 0.6 * max(lit - 1.0, 0.0));
    col += pow(max(dot(N, normalize(L1 + V)), 0.0), 20.0) * 0.05;
    gl_FragColor = vec4(col, 1.0);
  }
}`;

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
    canvas.addEventListener('wheel', () => { this.zoomTouched = true; }, { passive: true });
    canvas.addEventListener('touchstart', (e) => { if (e.touches.length > 1) this.zoomTouched = true; }, { passive: true });
    this.seq = { skull: { frames: [], stats: [], radii: [] }, free: { frames: [], stats: [], radii: [] } };
    this.active = 'skull'; this.t = 0; this.skullMode = 'glass';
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
    this.active = name;
    if (this.head && this.frames.length) this.setT(this.t);
  }

  setInsets(top, bottom) { this.insetTop = top; this.insetBottom = bottom; this.resize(); }

  resize() {
    const p = this.canvas.parentElement, w = p.clientWidth, h = p.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the subject centred in the space the top bar and the dock leave free
    const top = this.insetTop || 0, bottom = this.insetBottom || 0;
    this.camera.setViewOffset(w, h, 0, (bottom - top) / 2, w, h);
    this.freeH = Math.max(120, h - top - bottom); this.fullH = h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  clear() {
    for (const k of ['brain', 'skull']) if (this[k]) { this.scene.remove(this[k]); this[k].geometry.dispose(); this[k].material.dispose(); this[k] = null; }
    this.seq = { skull: { frames: [], stats: [], radii: [] }, free: { frames: [], stats: [], radii: [] } };
    this.active = 'skull'; this.area0 = null;
  }

  // head: { quant, centre, brainTri, curv, skullPos, skullTri }
  setSubject(head) {
    this.clear();
    this.head = head;
    const q = head.quant, c = head.centre;
    this.nV = head.curv.length;
    this.pos = new Float32Array(this.nV * 3); this.nrm = new Float32Array(this.nV * 3);
    this.thin = new Float32Array(this.nV); this.area = new Float32Array(this.nV); this.area0 = null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('curv', new THREE.BufferAttribute(head.curv, 1));
    g.setAttribute('thin', new THREE.BufferAttribute(this.thin, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(head.brainTri, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2000);
    this.brainMat = new THREE.ShaderMaterial({
      vertexShader: BRAIN_VS, fragmentShader: BRAIN_FS,
      uniforms: { uGyr: { value: new THREE.Color() }, uSulc: { value: new THREE.Color() }, uShadow: { value: new THREE.Color() }, uEdge: { value: 0.12 }, uWet: { value: 0.3 } },
    });
    this.setShade(this.shade || 'natural');
    this.brain = new THREE.Mesh(g, this.brainMat); this.brain.frustumCulled = false;
    this.scene.add(this.brain);

    const sp = new Float32Array(head.skullPos.length);
    let r2 = 0;
    for (let i = 0; i < sp.length; i++) sp[i] = (head.skullPos[i] + 32768) * q.step + q.lo[i % 3] - c[i % 3];
    for (let i = 0; i < sp.length; i += 3) r2 = Math.max(r2, sp[i] * sp[i] + sp[i + 1] * sp[i + 1] + sp[i + 2] * sp[i + 2]);
    this.skullR = Math.sqrt(r2);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    sg.setIndex(new THREE.BufferAttribute(head.skullTri, 1));
    sg.computeVertexNormals();
    this.skullMat = new THREE.ShaderMaterial({
      vertexShader: SKULL_VS, fragmentShader: SKULL_FS, side: THREE.DoubleSide,
      uniforms: { uBone: { value: new THREE.Color(0xefe7d6) }, uBoneShadow: { value: new THREE.Color(0x6f5f47) }, uGlass: { value: 1 }, uCut: { value: 0 }, uCutDepth: { value: this.skullR * 0.32 } },
    });
    this.skull = new THREE.Mesh(sg, this.skullMat); this.skull.renderOrder = 2;
    this.scene.add(this.skull);
    this.setSkullMode(this.skullMode);
    if (!this.userMoved) this.resetView();
    this.dirty = true;
  }

  resetView() {
    this.userMoved = false; this.zoomTouched = false;
    this.dir.set(-0.62, 0.76, 0.06).normalize();
    this.controls.target.set(0, 0, -6);
    this._place(this._wantDist(), true);
  }

  _wantDist() {
    const r = Math.max(this.skullR || 120, this._radiusAt(this.t) * 0.92);
    const vf0 = this.camera.fov * Math.PI / 180, hf = 2 * Math.atan(Math.tan(vf0 / 2) * this.camera.aspect);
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
    let r2 = 0;
    for (let i = 0; i < frame.length; i += 21) {
      const x = (frame[i] + 32768) * q.step + q.lo[0] - c[0], y = (frame[i + 1] + 32768) * q.step + q.lo[1] - c[1], z = (frame[i + 2] + 32768) * q.step + q.lo[2] - c[2];
      const d = x * x + y * y + z * z; if (d > r2) r2 = d;
    }
    sq.radii.push(Math.sqrt(r2));
  }
  _radiusAt(t) {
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
    this._shade();
    const g = this.brain.geometry;
    g.attributes.position.needsUpdate = true; g.attributes.normal.needsUpdate = true; g.attributes.thin.needsUpdate = true;
    this.dirty = true;
  }

  // vertex normals, and how far each vertex's patch of sheet has been stretched since frame 0
  _shade() {
    const p = this.pos, n = this.nrm, tri = this.head.brainTri, ar = this.area;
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
    if (!this.area0) {
      if (this.t === 0) { this.area0 = Float32Array.from(ar); for (let i = 0; i < ar.length; i++) if (!(this.area0[i] > 1e-6)) this.area0[i] = 1e-6; }
      else { const keep = this.t; this.setT(0); this.setT(keep); return; }
    }
    const a0 = this.area0, th = this.thin;
    for (let i = 0; i < th.length; i++) { const s = ar[i] / a0[i]; th[i] = s <= 2 ? 0 : s >= 9 ? 1 : (s - 2) / 7; }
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
  // 'natural': living cortex, pink-grey on the gyral crowns and a deeper, redder tone down the sulci,
  // wet. 'map': the grey two-tone curvature map used on inflated surfaces in papers.
  setShade(mode) {
    this.shade = mode === 'map' ? 'map' : 'natural';
    if (!this.brainMat) return;
    const u = this.brainMat.uniforms;
    if (this.shade === 'map') { u.uGyr.value.set(0xd9d4cf); u.uSulc.value.set(0x67625f); u.uShadow.value.set(0x121212); u.uWet.value = 0.2; }
    else { u.uGyr.value.set(0xe8c9bf); u.uSulc.value.set(0xb7867f); u.uShadow.value.set(0x4b2b27); u.uWet.value = 0.34; }
    this.dirty = true;
  }
  setView(name) {
    const v = { front: [0, 1, 0.12], back: [0, -1, 0.12], left: [-1, 0, 0.08], right: [1, 0, 0.08], top: [0, 0.001, 1], below: [0.0, 0.5, -0.86], three: [-0.62, 0.76, 0.06] }[name];
    if (!v) return;
    this.dir.set(v[0], v[1], v[2]).normalize(); this.userMoved = false;
    this._place(this._wantDist(), true);
    this.dirty = true;
  }

  _tick() {
    // ease the camera distance toward what frames the current bulge, unless the user has zoomed
    if (this.head && !this.zoomTouched) {
      const want = this._wantDist(), cur = this.camera.position.distanceTo(this.controls.target);
      if (Math.abs(want - cur) > 0.5) { this._place(cur + (want - cur) * 0.12, false); this.dirty = true; }
    }
    if (this.controls.update() || this.dirty) { this.renderer.render(this.scene, this.camera); this.dirty = false; }
  }
}
