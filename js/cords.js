// What holds the two hemispheres together when they are pulled apart: the callosum, as a bundle of a hundred-odd
// fibres laid out over its own outline on the scan, and the small commissures. Every fibre is fixed to one vertex
// on either medial wall and is an elastic rope in between: it thins as it stretches, hangs a little, and trails
// and twangs when its ends are moved or the head is turned.
import * as THREE from 'three';
import * as SH from './shaders.js';

const K = 9, SEG = 22, SIDES = 7;                              // moving points per fibre, rings and sides of its tube
const T = Array.from({ length: K }, (_, i) => { const t = (i + 1) / (K + 1); return 0.35 * t + 0.65 * (0.5 - 0.5 * Math.cos(Math.PI * t)); });     // closer together near the ends, where they bend
const CELL = 3, W = 96;                                       // the medial walls as height maps, mm per cell
const hash = (i) => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

export class Cords {
  constructor(links, uniforms) {
    const n = this.n = links.kind.length; this.links = links; this.asleep = false; this.fresh = true;
    this.X = new Float32Array(3 * n * K); this.V = new Float32Array(3 * n * K); this.P = new Float32Array(3 * n * K); this.P0 = new Float32Array(3 * n * K);
    this.end = new Float32Array(12 * n);                         // two ends and the way the wall faces at each
    this.rnd = Float32Array.from({ length: n }, (_, i) => hash(i)); this.rnd2 = Float32Array.from({ length: n }, (_, i) => hash(i + 991));
    // pulled, the fibres gather into ropes, some thick and some a single thread
    this.rope = new Int32Array(n); const heads = []; for (let i = 0; i < n; i++) if (links.kind[i]) { this.rope[i] = 40 + links.kind[i]; } else if (hash(i + 77) < 0.13) heads.push(i);
    if (links.y) for (let i = 0; i < n; i++) if (!links.kind[i]) { let b = 0, bd = 1e9; heads.forEach((h, k) => { const d = ((links.y[i] - links.y[h]) ** 2 + (links.z[i] - links.z[h]) ** 2) * (0.6 + 0.9 * hash(h + 5)); if (d < bd) { bd = d; b = k; } }); this.rope[i] = b; }
    const nv = n * (SEG + 1) * SIDES, idx = new Uint32Array(n * SEG * SIDES * 6), kind = new Float32Array(nv), along = new Float32Array(nv * 3);
    let q = 0;
    for (let f = 0, v = 0; f < n; f++) for (let s = 0; s <= SEG; s++) for (let a = 0; a < SIDES; a++, v++) {
      kind[v] = links.kind[f]; along[3 * v] = s / SEG; along[3 * v + 1] = a / SIDES; along[3 * v + 2] = this.rnd[f];
      if (s < SEG) { const b = v - a + (a + 1) % SIDES; idx[q++] = v; idx[q++] = b; idx[q++] = v + SIDES; idx[q++] = b; idx[q++] = b + SIDES; idx[q++] = v + SIDES; }
    }
    const g = new THREE.BufferGeometry(); this.pos = new Float32Array(3 * nv); this.nrm = new Float32Array(3 * nv);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('kind', new THREE.BufferAttribute(kind, 1)); g.setAttribute('along', new THREE.BufferAttribute(along, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.u = { ...uniforms, uPull: { value: 0 } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: SH.CORD_VS, fragmentShader: SH.CORD_FS, uniforms: this.u, side: THREE.DoubleSide })); this.mesh.frustumCulled = false; this.mesh.visible = false;
    this.pts = new Float32Array(3 * (SEG + 1));
  }

  // where the ends are now: at(side, vertex, out3, normal3)
  hold(at) {
    const { a, b } = this.links, E = this.end, p = [0, 0, 0], m = [0, 0, 0];
    for (let f = 0; f < this.n; f++) { at(0, a[f], p, m); E.set(p, 12 * f); E.set(m, 12 * f + 3); at(1, b[f], p, m); E.set(p, 12 * f + 6); E.set(m, 12 * f + 9); }
  }

  // The two inner faces, each in its own hemisphere's axes: how far toward the middle it reaches at every (y, z).
  // move: the hemispheres' matrices
  walls(pos, nL, move) {
    this.map = this.map || [new Float32Array(W * W), new Float32Array(W * W)]; this.move = move; this.back = move.map(m => m.clone().invert());
    for (let e = 0; e < 2; e++) {
      const m = this.map[e].fill(-1e3), sg = e ? -1 : 1, i1 = e ? pos.length : 3 * nL;
      for (let i = e ? 3 * nL : 0; i < i1; i += 3) { const y = Math.round(pos[i + 1] / CELL) + W / 2, z = Math.round(pos[i + 2] / CELL) + W / 2; if (y < 0 || z < 0 || y >= W || z >= W) continue; const k = y + W * z, x = sg * pos[i]; if (x > m[k]) m[k] = x; }
    }
  }
  // Lift fibre f clear of both walls. What any one point needs is shared with its neighbours, so the fibre bends and does not kink.
  _clear(f, len) {
    const P = this.P, need = this.need || (this.need = new Float32Array(K));
    for (let e = 0; e < 2; e++) {
      const B = this.back[e].elements, M = this.move[e].elements, m = this.map[e], sg = e ? -1 : 1; let any = false;
      for (let i = 0; i < K; i++) {
        const t = e ? 1 - T[i] : T[i], h = 3 * (f * K + i), x0 = P[h], y0 = P[h + 1], z0 = P[h + 2], y = (B[1] * x0 + B[5] * y0 + B[9] * z0 + B[13]) / CELL + W / 2, z = (B[2] * x0 + B[6] * y0 + B[10] * z0 + B[14]) / CELL + W / 2, a = Math.floor(y), b = Math.floor(z), u = y - a, v = z - b; need[i] = 0;
        if (t > 0.72 || a < 0 || b < 0 || a >= W - 1 || b >= W - 1) continue; const k = a + W * b, g = (m[k] * (1 - u) + m[k + 1] * u) * (1 - v) + (m[k + W] * (1 - u) + m[k + W + 1] * u) * v; if (g < -500) continue;
        const n = g + Math.min(2, 0.08 * len) * Math.min(1, 8 * t) - sg * (B[0] * x0 + B[4] * y0 + B[8] * z0 + B[12]); if (n > 0) { need[i] = Math.min(n, 0.3 * len); any = true; }
      }
      if (!any) continue;
      for (let i = 0; i < K; i++) { let d = 0; for (let j = 0; j < K; j++) d = Math.max(d, need[j] * Math.exp(-((T[i] - T[j]) ** 2) / 0.03)); if (d <= 0) continue; d *= sg; const h = 3 * (f * K + i); P[h] += M[0] * d; P[h + 1] += M[1] * d; P[h + 2] += M[2] * d; }
    }
  }

  // the line each fibre would settle on. It leaves the wall straight, and the bundle draws in as it is pulled, as anything elastic does.
  _aim(down) {
    const { E = this.end, P, n, rope } = this, kind = this.links.kind, whole = [0, 0, 0, 0], ropes = new Float32Array(4 * 48);
    // the middle of every rope, and of the callosum as a whole
    for (let f = 0; f < n; f++) { const o = 12 * f, r = 4 * rope[f]; for (let q = 0; q < 3; q++) { const m = (E[o + q] + E[o + 6 + q]) / 2; ropes[r + q] += m; if (!kind[f]) whole[q] += m; } ropes[r + 3]++; if (!kind[f]) whole[3]++; }
    for (let q = 0; q < 3; q++) whole[q] /= whole[3] || 1; for (let r = 0; r < ropes.length; r += 4) for (let q = 0; q < 3; q++) ropes[r + q] /= ropes[r + 3] || 1;
    let pull = 0;
    for (let f = 0; f < n; f++) {
      const o = 12 * f, r = 4 * rope[f], len = Math.hypot(E[o + 6] - E[o], E[o + 7] - E[o + 1], E[o + 8] - E[o + 2]), lead = Math.min(16, 0.28 * len), sag = len * (0.010 + 0.07 * hash(rope[f] + 3) ** 3 + 0.02 * this.rnd2[f] ** 2) * Math.min(1, len / 60), far = Math.min(1, len / 85), draw = kind[f] ? 0 : 0.34 * far * far, twine = (0.55 + 0.33 * this.rnd[f]) * far; pull += len / n;
      for (let i = 0; i < K; i++) {
        const t = T[i], u = 1 - t, b0 = u * u * u, b1 = 3 * u * u * t, b2 = 3 * u * t * t, b3 = t * t * t, bow = 4 * t * u, h = 3 * (f * K + i), w = twine * Math.min(1, 1.25 * bow) ** 1.6;
        for (let q = 0; q < 3; q++) {
          const v = b0 * E[o + q] + b1 * (E[o + q] + lead * E[o + 3 + q]) + b2 * (E[o + 6 + q] + lead * E[o + 9 + q]) + b3 * E[o + 6 + q], m = (E[o + q] + E[o + 6 + q]) / 2;
          P[h + q] = v + (ropes[r + q] - m) * w + (kind[f] ? 0 : (whole[q] - ropes[r + q]) * draw * bow) + down[q] * sag * bow;
        }
      }
      if (this.map && len > 12) this._clear(f, len);
    }
    this.pull = pull; this.u.uPull.value = pull;
  }

  // om, dom: the head's spin and how it has just changed, in its own axes (rad/s); down: which way things fall
  step(dt, om, dom, down, still) {
    const { X, V, P, P0, n } = this; P0.set(P); this._aim(down);
    if (this.fresh) { X.set(P); V.fill(0); P0.set(P); this.fresh = false; }
    const steps = Math.max(1, Math.round(dt / 0.004)), h = dt / steps; let most = 0;
    for (let f = 0; f < n; f++) {
      const o = 12 * f, E = this.end, len = Math.hypot(E[o + 6] - E[o], E[o + 7] - E[o + 1], E[o + 8] - E[o + 2]), W = 2 * Math.PI * (3 + 9 / (1 + len / 45)) * (0.8 + 0.4 * this.rnd[f]), kp = W * W, c = 0.24 * W, cc = 0.5 * kp, lim = 0.35 * len + 1;
      for (let i = 0; i < K; i++) { const a = 3 * (f * K + i), x = X[a], y = X[a + 1], z = X[a + 2]; V[a] -= dom[1] * z - dom[2] * y; V[a + 1] -= dom[2] * x - dom[0] * z; V[a + 2] -= dom[0] * y - dom[1] * x; }
      for (let s = 0; s < steps; s++) for (let i = 0; i < K; i++) {
        const a = 3 * (f * K + i), l = i ? a - 3 : -1, r = i < K - 1 ? a + 3 : -1, w = (s + 1) / steps;
        for (let q = 0; q < 3; q++) {
          const goal = P0[a + q] + (P[a + q] - P0[a + q]) * w, d = X[a + q] - goal, dl = l < 0 ? 0 : X[l + q] - P0[l + q] - (P[l + q] - P0[l + q]) * w, dr = r < 0 ? 0 : X[r + q] - P0[r + q] - (P[r + q] - P0[r + q]) * w, gv = dt > 0 ? (P[a + q] - P0[a + q]) / dt : 0;
          V[a + q] += h * (-kp * 0.35 * d + cc * (dl + dr - 2 * d) - c * (V[a + q] - 0.25 * gv));
        }
        for (let q = 0; q < 3; q++) { X[a + q] += h * V[a + q]; const goal = P0[a + q] + (P[a + q] - P0[a + q]) * w, d = X[a + q] - goal; if (d > lim || d < -lim) { X[a + q] = goal + Math.sign(d) * lim; V[a + q] *= 0.5; } }
      }
      for (let i = 0; i < 3 * K; i++) { const a = 3 * f * K + i, e = V[a] * V[a] + 30 * (X[a] - P[a]) ** 2; if (e > most) most = e; }
    }
    const busy = !still || most > 6; if (!busy) { X.set(P); V.fill(0); }
    this._lay(); return busy;
  }
  snap(down) { this._aim(down); this.X.set(this.P); this.V.fill(0); this.P0.set(this.P); this.fresh = false; this._lay(); }

  // tubes along the ropes: a cubic through the points, thinner in the middle the further it is drawn out
  _lay() {
    const { X, end: E, links, pos, nrm, pts } = this; let v = 0;
    const thin = 0.60 * Math.min(1, this.pull / 110) ** 0.7, open = Math.min(1, this.pull / 14);
    for (let f = 0; f < this.n; f++) {
      const o = 12 * f, base = 3 * f * K, r0 = links.r[f] * (0.86 + 0.42 * this.rnd2[f]);
      const at = (i, q) => i < 0 ? E[o + q] - 2.2 * E[o + 3 + q] : i === 0 ? E[o + q] : i <= K ? X[base + 3 * (i - 1) + q] : i === K + 1 ? E[o + 6 + q] : E[o + 6 + q] - 2.2 * E[o + 9 + q];
      for (let s = 0; s <= SEG; s++) {
        const g = -0.6 + (K + 2.2) * s / SEG, i = Math.min(K, Math.max(0, Math.floor(g))), t = g - i;
        for (let q = 0; q < 3; q++) {
          if (g < 0) { pts[3 * s + q] = at(0, q) + (at(-1, q) - at(0, q)) * -g; continue; } if (g > K + 1) { pts[3 * s + q] = at(K + 1, q) + (at(K + 2, q) - at(K + 1, q)) * (g - K - 1); continue; }
          const a = at(i - 1, q), b = at(i, q), c = at(i + 1, q), d = at(i + 2, q); pts[3 * s + q] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        }
      }
      let ux = 0, uy = 0.31, uz = 0.95;
      for (let s = 0; s <= SEG; s++) {
        const p = 3 * Math.max(0, s - 1), n = 3 * Math.min(SEG, s + 1), c = 3 * s; let tx = pts[n] - pts[p], ty = pts[n + 1] - pts[p + 1], tz = pts[n + 2] - pts[p + 2]; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
        const d = ux * tx + uy * ty + uz * tz; ux -= d * tx; uy -= d * ty; uz -= d * tz; const m = Math.hypot(ux, uy, uz) || 1; ux /= m; uy /= m; uz /= m; const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
        const t = s / SEG, bow = Math.pow(4 * t * (1 - t), 0.45), flare = open * 0.75 * (Math.exp(-t * 16) + Math.exp(-(1 - t) * 16)), r = r0 * (1 - thin * bow + flare) * (1 + 0.10 * Math.sin(t * 21 + 40 * this.rnd[f]) * open);
        for (let a = 0; a < SIDES; a++, v += 3) { const A = a / SIDES * 2 * Math.PI, ca = Math.cos(A), sa = Math.sin(A), nx = ux * ca + wx * sa, ny = uy * ca + wy * sa, nz = uz * ca + wz * sa; nrm[v] = nx; nrm[v + 1] = ny; nrm[v + 2] = nz; pos[v] = pts[c] + r * nx; pos[v + 1] = pts[c + 1] + r * ny; pos[v + 2] = pts[c + 2] + r * nz; }
      }
    }
    const A = this.mesh.geometry.attributes; A.position.needsUpdate = A.normal.needsUpdate = true;
  }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
