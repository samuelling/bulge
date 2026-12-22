// Your face on the webcam -> the pose, jaw and gaze of the skull. Everything runs in this tab: the picture goes
// from the camera to the tracker (Google's MediaPipe face landmarker) and nowhere else.
//
// It works like a mirror: turn to your right and the skull, facing you, turns to its left. The tracker's axes
// are x to the right of the picture, y up, z toward the camera; mirroring flips x.
import * as THREE from 'three';

const HERE = new URL('../vendor/face/', import.meta.url).href;
const SIZES = { 'vision_wasm_internal.wasm': 13793926, 'face_landmarker.task': 3758596 };
const step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// the one-euro filter: steady when you hold still, quick when you move
class Euro {
  constructor(cut, beta) { this.cut = cut; this.beta = beta; this.x = null; }
  go(v, dt) {
    if (!this.x) { this.x = v.slice(); this.d = v.map(() => 0); return this.x.slice(); }
    const a = (fc) => { const r = 2 * Math.PI * fc * dt; return r / (r + 1); }, ad = a(1.5);
    this.d = v.map((q, i) => this.d[i] + ad * ((q - this.x[i]) / dt - this.d[i]));
    const k = a(this.cut + this.beta * Math.hypot(...this.d)); this.x = v.map((q, i) => this.x[i] + k * (q - this.x[i])); return this.x.slice();
  }
}

export class FaceRig {
  // say(message, fraction): what to tell the person; null message: all is well
  constructor(video, back, say) { this.video = video; this.back = back; this.say = say; this.on = false; this.over = false; this.p = { seen: false, seenAt: 0, q: new THREE.Quaternion(), at: new THREE.Vector3(), jaw: 0, slide: 0, side: 0, up: 0, shut: [0, 0], pop: 0, over: null }; this._reset(); }
  _reset() { this.rot = new Euro(1.6, 12); this.pos = new Euro(1.1, 0.03); this.look = new Euro(2.2, 3); this.home = null; this.sum = null; this.lastT = 0; }
  recentre() { this.home = null; this.sum = null; }

  async start() {
    if (this.on) return; this.on = true; const run = this.run = (this.run || 0) + 1, here = () => this.on && this.run === run;
    this.say('Waiting for the camera');
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('no camera here'), { name: 'NotFoundError' });
      const [, stream] = await Promise.all([this._load(), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } })]);
      if (!here()) { stream.getTracks().forEach(t => t.stop()); return; }
      this.stream = stream; this.video.srcObject = stream; await this.video.play(); this._reset();
      this.say('Looking for your face');
      const loop = () => { if (!here()) return; requestAnimationFrame(loop); this._look(); }; loop();
    } catch (e) {
      if (!here()) return; console.warn(e); this.stop();
      this.say({ NotAllowedError: 'The browser said no to the camera. Allow it for this site, then try again.', NotFoundError: 'No camera found.', NotReadableError: 'Another app is using the camera.' }[e.name] || 'The face tracker did not start: ' + (e.message || e)); throw e;
    }
  }
  stop() {
    this.on = false; if (this.stream) this.stream.getTracks().forEach(t => t.stop()); this.stream = null; this.video.srcObject = null; this.p.seen = false;
  }

  // 18 MB, once; the browser keeps it afterwards
  _load() {
    return this.loading || (this.loading = (async () => {
      const got = {}, all = Object.values(SIZES).reduce((a, b) => a + b), tell = () => { if (!this.on) return; const f = Math.min(1, Object.values(got).reduce((a, b) => a + b, 0) / all); this.say(f < 1 ? 'Fetching the face tracker, 18 MB' : 'Waking the face tracker', f); };
      const get = async (name) => { const r = await fetch(HERE + name); if (!r.ok) throw new Error('could not fetch ' + name); const out = new Uint8Array(SIZES[name]), rd = r.body.getReader(); let n = 0; for (;;) { const { done, value } = await rd.read(); if (done) break; out.set(value, n); n += value.length; got[name] = n; tell(); } return out; };
      const [lib, wasm, model] = await Promise.all([import(HERE + 'vision_bundle.mjs'), get('vision_wasm_internal.wasm'), get('face_landmarker.task')]);
      const files = { wasmLoaderPath: HERE + 'vision_wasm_internal.js', wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })) };
      const make = (delegate) => lib.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
      this._remake = () => make('CPU');
      try { this.net = await make('GPU'); } catch (e) { console.warn('GPU tracker failed, using the CPU', e); this.net = await make('CPU'); }
    })().catch(e => { this.loading = null; throw e; }));
  }

  _look() {
    const v = this.video; if (!this.net || v.readyState < 2 || v.currentTime === this.lastT) return;
    // on a slow machine leave as much time for drawing as the tracker took
    const now = performance.now(); if (now - (this.done || 0) < 0.8 * (this.cost || 0)) return; this.lastT = v.currentTime; let r;
    try { r = this.net.detectForVideo(v, now); }
    catch (e) { if (this.retried) throw e; this.retried = true; console.warn('tracker stumbled, using the CPU', e); this.net = null; this._remake().then(n => { this.net = n; }); return; }
    this.done = performance.now(); this.cost = this.done - now; this.take(r, now, v.videoWidth, v.videoHeight);
    if (this.over) this._paint(r);
  }

  // one reading of the face
  take(r, now, w, h) {
    const p = this.p, m = r.facialTransformationMatrixes && r.facialTransformationMatrixes[0]; p.over = this.over ? [w, h] : null;
    if (!m) { if (p.seen) this.say('I’ve lost your face'); p.seen = false; return; }
    if (!p.seen) this.say(null); const dt = Math.max(0.004, Math.min(0.2, (now - p.seenAt) / 1000));
    if (now - p.seenAt > 500) { this.rot.x = this.pos.x = this.look.x = null; }
    const d = m.data, M = new THREE.Matrix4().fromArray(d), q = new THREE.Quaternion(), t = new THREE.Vector3(), s = new THREE.Vector3(); M.decompose(t, q, s);
    // in the mirror: x flips, and with it the sense of turning about y and z
    let a = [q.x, -q.y, -q.z, q.w]; if (this.rot.x && a.reduce((u, v, i) => u + v * this.rot.x[i], 0) < 0) a = a.map(v => -v);
    a = this.rot.go(a, dt); const Q = new THREE.Quaternion(...a).normalize(), at = new THREE.Vector3(...this.pos.go([-10 * t.x, 10 * t.y, 10 * t.z], dt));
    if (!this.home) {
      // the first half second is taken as "looking at the screen", wherever the camera happens to stand
      const S = this.sum || (this.sum = { n: 0, f: new THREE.Vector3(), at: new THREE.Vector3() }); S.n++; S.f.add(new THREE.Vector3(0, 0, 1).applyQuaternion(Q)); S.at.add(at);
      const f = S.f, yaw = Math.atan2(f.x, f.z), pitch = Math.atan2(-f.y, Math.hypot(f.x, f.z)), c = (v) => Math.max(-0.6, Math.min(0.6, v));
      this.now = { q: new THREE.Quaternion().setFromEuler(new THREE.Euler(c(pitch), c(yaw), 0, 'YXZ')).invert(), at: S.at.clone().divideScalar(S.n) }; if (S.n >= 14) this.home = this.now;
    }
    if (this.over) { p.q.copy(Q); p.at.copy(at); } else { p.q.copy(this.now.q).multiply(Q); p.at.copy(at).sub(this.now.at); }
    const B = {}; for (const c of (r.faceBlendshapes[0] || { categories: [] }).categories) B[c.categoryName] = c.score; const b = (n) => B[n] || 0;
    p.jaw = Math.min(1, Math.max(0, (b('jawOpen') - 0.03) / 0.7)) ** 0.85; p.slide = b('jawRight') - b('jawLeft');
    // both eyes together; your right is the skull's left
    const right = (b('eyeLookOutRight') - b('eyeLookInRight') + b('eyeLookInLeft') - b('eyeLookOutLeft')) / 2, up = (b('eyeLookUpRight') + b('eyeLookUpLeft') - b('eyeLookDownRight') - b('eyeLookDownLeft')) / 2, g = this.look.go([right, up], dt);
    // (relative to where they pointed at the start: the readings have a bias that differs from face to face)
    if (this.sum && !this.sum.done) { this.sum.g = (this.sum.g || [0, 0]).map((v, i) => v + g[i]); this.now.g = this.sum.g.map(v => v / this.sum.n); if (this.home) this.sum.done = true; } const g0 = this.now.g || [0, 0];
    p.side = -0.72 * (g[0] - g0[0]); p.up = 0.55 * (g[1] - g0[1]);
    const low = 0.35 * Math.max(0, -g[1]); p.shut[0] = step(0.42 + low, 0.72 + low, b('eyeBlinkRight')); p.shut[1] = step(0.42 + low, 0.72 + low, b('eyeBlinkLeft'));
    p.pop = step(0.3, 0.85, Math.max(b('browInnerUp'), (b('browOuterUpLeft') + b('browOuterUpRight')) / 2, 1.6 * (b('eyeWideLeft') + b('eyeWideRight')) / 2));
    p.seen = true; p.seenAt = now;
  }

  // The picture behind the skull, from the very frame the pose came from, with your own head painted out: the
  // background just left and right of it is smeared across the hole.
  _paint(r) {
    const c = this.back, v = this.video, w = v.videoWidth, h = v.videoHeight; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const x = c.getContext('2d'); x.setTransform(-1, 0, 0, 1, w, 0); x.drawImage(v, 0, 0, w, h);
    const m = r.facialTransformationMatrixes && r.facialTransformationMatrixes[0]; if (!m) return;
    // the head as a ball of 20 by 27 cm around a point behind the eyes, put on the picture
    const F = h / 2 / Math.tan(63 * Math.PI / 360), M = new THREE.Matrix4().fromArray(m.data), P = new THREE.Vector3(0, 1.2, -3.2).applyMatrix4(M), U = new THREE.Vector3(0, 11, -3.2).applyMatrix4(M), z = Math.max(8, -P.z);
    const cx = w / 2 + F * P.x / z, cy = h / 2 - F * P.y / z, W = 10.8 * F / z, H = 14 * F / z, tilt = Math.atan2(U.x - P.x, U.y - P.y), n = 48, k = 8;
    const t = this.t1 || (this.t1 = document.createElement('canvas')), t2 = this.t2 || (this.t2 = document.createElement('canvas')); if (t.width !== n) { t.width = t.height = n; t2.width = t2.height = 192; }
    const g = t.getContext('2d'), g2 = t2.getContext('2d'), side = (px) => Math.max(0, Math.min(w - k, px)), top = Math.max(0, cy - H), tall = Math.max(4, Math.min(h, cy + H) - top);
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, n, n); g.drawImage(v, side(cx + W * 1.02), top, k, tall, 0, 0, n, n);
    const fade = g.createLinearGradient(0, 0, n, 0); fade.addColorStop(0.15, 'rgba(0,0,0,0)'); fade.addColorStop(0.85, 'rgba(0,0,0,1)'); g.globalCompositeOperation = 'destination-in'; g.fillStyle = fade; g.fillRect(0, 0, n, n);
    g.globalCompositeOperation = 'destination-over'; g.drawImage(v, side(cx - W * 1.02 - k), top, k, tall, 0, 0, n, n);
    // cut to the shape of the head, soft at the edge, a little darker behind the skull
    g2.setTransform(1, 0, 0, 1, 0, 0); g2.globalCompositeOperation = 'copy'; g2.drawImage(t, 0, 0, 192, 192); g2.globalCompositeOperation = 'source-over'; g2.translate(96, 96); g2.rotate(tilt);
    const dark = g2.createRadialGradient(0, 0, 0, 0, 0, 96); dark.addColorStop(0, 'rgba(0,0,0,.55)'); dark.addColorStop(0.9, 'rgba(0,0,0,0)'); g2.fillStyle = dark; g2.fillRect(-140, -140, 280, 280);
    const cut = g2.createRadialGradient(0, 0, 0, 0, 0, 96); cut.addColorStop(0.84, 'rgba(0,0,0,1)'); cut.addColorStop(1, 'rgba(0,0,0,0)'); g2.globalCompositeOperation = 'destination-in'; g2.fillStyle = cut; g2.fillRect(-140, -140, 280, 280);
    x.drawImage(t2, cx - W, cy - H, 2 * W, 2 * H);
  }
}
