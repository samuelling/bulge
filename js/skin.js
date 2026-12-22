// "On my head": your own live skin, torn open over the skull.
//
// The tracker's 468 points are laid on the picture as a sheet with depth. The picture itself is never redrawn:
// where the skin is whole the sheet only hides what lies under it, so your real pixels show. Where it is torn
// the skull shows through, clipped to the hole, and the bulges, being solid, push out through it, cover what is
// in front of them and cast their shadows on what is left of your face.
import * as THREE from 'three';
import { POINTS, TRIS } from '../vendor/face/canonical.js';
import { COMMON, SKIN_TEAR } from './shaders.js';

const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const N = POINTS.length / 3;

const VS = `
attribute vec3 canon; attribute float edge; uniform vec3 uKey; uniform float uLift;
varying vec3 vN; varying vec3 vP; varying vec3 vW; varying vec3 vC; varying float vE;
void main() {
  vC = canon; vE = edge; vec4 mv = vec4(position, 1.0); vP = mv.xyz; vN = normal;
  // where to look for shadow: a little off the skin, or the skull just under it would darken it all over
  vW = (inverse(viewMatrix) * vec4(position + uKey * 11.0, 1.0)).xyz;
  gl_Position = projectionMatrix * mv;
}`;
const MASK_FS = COMMON + SKIN_TEAR + `
varying vec3 vC; varying float vE;
void main() { gl_FragColor = vec4(clamp(tear(vC, vE) / 4.0 + 0.5, 0.0, 1.0), 0.0, 0.0, 1.0); }`;
const HIDE_FS = COMMON + SKIN_TEAR + `
varying vec3 vC; varying float vE;
void main() { if (tear(vC, vE) > 0.0) discard; gl_FragColor = vec4(0.0); }`;
const PROXY_VS = `varying vec3 vN; varying vec3 vP; varying vec3 vW; void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normal; vW = position; vP = mv.xyz; gl_Position = projectionMatrix * mv; }`;
const PROXY_FS = COMMON + `void main() { if (hole() > 0.0) discard; gl_FragColor = vec4(0.0); }`;
// what is under the skin where there is no bone: muscle, a good way back so that everything else lies on it
const MEAT_VS = VS.replace('position + uKey * 11.0', 'position - vec3(0.0, 0.0, 16.0)').replace('gl_Position = projectionMatrix * mv;', 'gl_Position = projectionMatrix * mv; vec4 d = projectionMatrix * vec4(mv.xy, mv.z - 46.0, 1.0); gl_Position.z = d.z / d.w * gl_Position.w;');
const MEAT_FS = COMMON + SKIN_TEAR + `
varying vec3 vC; varying float vE;
void main() {
  float h = tear(vC, vE); if (h < -0.25) discard; vec3 N = normalize(vN), V = normalize(-vP);
  // fibres run round the eyes and the mouth and slant down the cheeks, as the muscles there do
  vec2 q = vec2(abs(vC.x), vC.y), e = q - vec2(3.15, 2.55), m = q - vec2(0.0, -4.3); float we = exp(-dot(e, e) / 9.0), wm = exp(-dot(m, m) / 9.0);
  vec2 dir = normalize(vec2(0.55, 0.85) * 0.25 + we * vec2(-e.y, e.x) / (length(e) + 0.2) + wm * vec2(-m.y, m.x) / (length(m) + 0.2)); vec2 f = vec2(dot(q, vec2(-dir.y, dir.x)), dot(q, dir));
  float fib = n3(vec3(f.x * 0.34, f.y * 0.022, 0.4)), big = n3(vC / 16.0);
  vec3 c = mix(vec3(0.075, 0.006, 0.007), vec3(0.36, 0.050, 0.040), smoothstep(0.30, 0.72, 0.65 * fib + 0.35 * big)); c = mix(c, vec3(0.50, 0.30, 0.22), 0.45 * smoothstep(0.68, 0.80, fib));
  float deep = smoothstep(0.0, 1.6, h), ndl = dot(N, uKey), sh = shadow(0.0); c *= (0.24 + 0.95 * max(ndl, 0.0) * mix(0.15, 1.0, sh)) * mix(0.42, 0.90, exp(-deep * 1.2)) * mix(0.18, 1.0, ao());
  c += room(reflect(-V, normalize(N + 0.35 * vec3(fib - 0.5, 0.0, 0.0))), 0.16) * 0.022 * mix(0.2, 1.0, sh);
  // between the lips: nothing but dark
  c = mix(c, vec3(0.010, 0.001, 0.001), smoothstep(0.42, 0.26, abs(vC.y + 4.27)) * smoothstep(2.9, 2.3, abs(vC.x)));
  gl_FragColor = vec4(finish(c * uTone), 1.0);
}`;
const EDGE_FS = COMMON + SKIN_TEAR + `
varying vec3 vC; varying float vE;
vec3 relief(vec3 N, float h) { vec3 a = dFdx(vP), b = dFdy(vP), r1 = cross(b, N), r2 = cross(N, a); float d = dot(a, r1); return normalize(abs(d) * N - sign(d) * (dFdx(h) * r1 + dFdy(h) * r2)); }
void over(inout vec4 c, vec3 rgb, float a) { a = clamp(a, 0.0, 1.0); c = vec4(rgb * a + c.rgb * (1.0 - a), a + c.a * (1.0 - a)); }
// blood that has run: narrow trails, each its own length, with a bead at the end
float trails(vec3 c, float g) {
  float a = 0.0;
  for (int i = 0; i < 2; i++) {
    float w = i == 0 ? 0.80 : 0.47, x = c.x + 0.10 * sin(c.y * 1.3 + float(i) * 2.0) + 0.5 * (n3(vec3(c.y / 26.0, 0.2, 0.3 * float(i))) - 0.5), k = floor(x / w), r = fract(sin(k * 91.7 + float(i) * 17.3) * 4375.85), r2 = fract(r * 57.31);
    if (r > (i == 0 ? 0.30 : 0.20)) continue; float len = 0.4 + 4.2 * r2 * r2, u = (x / w - k - 0.5) * w, end = g / len, wide = (0.060 + 0.085 * fract(r * 311.7)) * (1.0 - 0.50 * end) + 0.055 * smoothstep(0.25, 0.0, abs(g - len + 0.14));
    a = max(a, (1.0 - smoothstep(wide * 0.75, wide, abs(u))) * step(g, len) * (0.72 + 0.28 * end));
  }
  return a;
}
void main() {
  float h = tear(vC, vE), g = -h, lipsIn = smoothstep(0.42, 0.29, abs(vC.y + 4.27)) * smoothstep(2.7, 2.2, abs(vC.x)), keep = smoothstep(0.0, 1.1, vE) * (1.0 - lipsIn); vec3 N = normalize(vN), V = normalize(-vP); if (dot(N, V) < 0.0) discard;
  float fine = n3(vC / 5.0), mid = n3(vC / 14.0 + 0.4), grit = n3(vC / 1.9), ndl = dot(N, uKey), sh = shadow(ndl);
  vec4 c = vec4(0.0);
  if (h > 0.0) {
    // just inside: the skin's own shadow on what is under it, and shreds of it hanging over
    // (none by the lips: they would stretch across the mouth when it opens)
    over(c, vec3(0.020, 0.001, 0.001), 0.90 * (1.0 - smoothstep(0.0, 0.75, h)));
    vec3 z = vec3(0.80 * vC.x - 0.60 * vC.y, 0.60 * vC.x + 0.80 * vC.y, vC.z) + 1.3 * (vec3(mid, fine, n3(vC / 7.0 + 0.3)) - 0.5); float th = 0.62 * n3(z * 0.20 + 0.2) + 0.38 * n3(z.yzx * 0.47) - 0.10 * h, mouth = smoothstep(1.5, 0.9, abs(vC.y + 4.27)) * smoothstep(3.6, 2.8, abs(vC.x)), shred = smoothstep(0.585, 0.625, th) * (1.0 - smoothstep(0.35, 1.0, h)) * (1.0 - mouth); vec3 Ns = relief(N, 1.8 * smoothstep(0.57, 0.70, th));
    over(c, finish((mix(vec3(0.22, 0.020, 0.018), vec3(0.46, 0.17, 0.11), grit) * (0.18 + 1.1 * max(dot(Ns, uKey), 0.0) * sh) + room(reflect(-V, Ns), 0.12) * 0.03) * uTone), shred);
  } else {
    // what the bulges shade
    over(c, vec3(0.030, 0.008, 0.008), 0.60 * (1.0 - sh) * keep);
    // bruised, then angry red, toward the edge
    float near = g + 1.7 * (mid - 0.5);
    over(c, vec3(0.17, 0.040, 0.095), 0.36 * smoothstep(2.6, 0.5, near) * keep); over(c, vec3(0.36, 0.025, 0.025), 0.62 * smoothstep(1.15, 0.0, near + 0.5 * (fine - 0.5)) * (0.55 + 0.7 * fine) * keep);
    // cracks spreading out from the hole
    vec3 q = vC / 21.0 + 0.07 * vec3(n3(vC / 11.0), n3(vC / 11.0 + 0.37), 0.0); float k = abs(n3(q) - 0.5), w = fwidth(n3(q)) + 1e-4, by = smoothstep(2.2, 0.1, g) * smoothstep(0.0, 0.4, uTear);
    over(c, vec3(0.32, 0.040, 0.036), 0.55 * (1.0 - smoothstep(0.008, 0.040 + w, k)) * by * keep); over(c, vec3(0.05, 0.002, 0.002), 0.92 * (1.0 - smoothstep(0.0, 0.008 + w, k)) * by * keep);
    // wet blood: smeared at the edge, and trails
    float smear = smoothstep(0.55, 0.0, g + 1.1 * (mid - 0.5) + 0.5 * (fine - 0.5)), below = smoothstep(3.6, 1.2, vC.y), run = trails(vC, g) * below, wetb = clamp(max(0.80 * smear, 0.90 * run), 0.0, 1.0) * keep;
    vec3 Nb = relief(N, 0.35 * fine + 0.55 * wetb);
    vec3 blood = mix(vec3(0.175, 0.007, 0.007), vec3(0.060, 0.002, 0.003), wetb * wetb) * (0.40 + 1.2 * max(dot(Nb, uKey), 0.0) * sh) + room(reflect(-V, Nb), 0.09) * 0.045 * mix(0.25, 1.0, sh);
    over(c, finish(blood * uTone), wetb);
    // the cut edge has thickness: skin rolled up at the lip, pale fat under it, red where it was torn off
    float wide = clamp(0.34 + 0.42 * (mid - 0.45) + 0.20 * (fine - 0.5), 0.12, 0.55), e = clamp(g / wide, 0.0, 1.0), on = (1.0 - smoothstep(0.80, 1.0, g / wide)) * smoothstep(0.10, 0.45, vE);
    vec3 Ne = relief(N, 3.4 * wide * sin(min(1.0, e * 1.15) * 3.14159) + 0.55 * fine + 0.25 * grit);
    vec3 flesh = mix(vec3(0.155, 0.007, 0.009), vec3(0.42, 0.060, 0.045), smoothstep(0.05, 0.40, e + 0.35 * (fine - 0.5))); flesh = mix(flesh, vec3(0.60, 0.34, 0.20), smoothstep(0.38, 0.62, e + 0.4 * (grit - 0.5)) * 0.75); flesh = mix(flesh, vec3(0.40, 0.095, 0.075), smoothstep(0.70, 0.95, e));
    float nl = dot(Ne, uKey), F = 0.05 + 0.55 * pow(1.0 - max(dot(Ne, V), 0.0), 5.0);
    vec3 lit = flesh * (clamp((nl + 0.30) / 1.30, 0.0, 1.0) * mix(0.25, 1.0, sh) * 1.45 + 0.14) + room(reflect(-V, Ne), 0.09) * F * 0.8 * mix(0.3, 1.0, sh);
    over(c, finish(lit * uTone), on);
  }
  gl_FragColor = c * (1.0 - lipsIn);     // whatever lies between the lips would be drawn out like gum as they part
}`;

export class Skin {
  constructor(u) {
    const g = this.g = new THREE.BufferGeometry(), c = Float32Array.from(POINTS, v => v / 1000); this.canon = c;
    // how far each point is from the rim of the sheet, cm: the tear never gets that far
    const edge = new Float32Array(N); for (let i = 0; i < N; i++) { let d = 1e9; for (let k = 0; k < OVAL.length; k++) { const a = OVAL[k] * 3, b = OVAL[(k + 1) % OVAL.length] * 3; let ab = 0, ap = 0; for (let j = 0; j < 3; j++) { ab += (c[b + j] - c[a + j]) ** 2; ap += (c[3 * i + j] - c[a + j]) * (c[b + j] - c[a + j]); } const s = Math.max(0, Math.min(1, ap / ab)); d = Math.min(d, Math.hypot(...[0, 1, 2].map(j => c[3 * i + j] - c[a + j] - s * (c[b + j] - c[a + j])))); } edge[i] = d; }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('canon', new THREE.BufferAttribute(c, 3)); g.setAttribute('edge', new THREE.BufferAttribute(edge, 1));
    // the picture is a mirror, so the triangles are wound the other way
    const t = Uint16Array.from(TRIS); for (let i = 0; i < t.length; i += 3) { const a = t[i]; t[i] = t[i + 1]; t[i + 1] = a; } g.setIndex(new THREE.BufferAttribute(t, 1));
    const uni = this.u = { ...u, uTear: { value: 0.5 }, uLift: { value: 0 } }, mat = (vs, fs, o) => new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: uni, ...o });
    this.hide = new THREE.Mesh(g, mat(VS, HIDE_FS, { colorWrite: false, side: THREE.DoubleSide })); this.hide.renderOrder = -1;
    this.meat = new THREE.Mesh(g, mat(MEAT_VS, MEAT_FS, {})); this.meat.renderOrder = -3;
    this.edge = new THREE.Mesh(g, mat(VS, EDGE_FS, { transparent: true, depthWrite: false, premultipliedAlpha: true })); this.edge.renderOrder = 6;
    // the rest of the head and the neck, roughly, so that what comes out of the ears stays behind them
    const pm = mat(PROXY_VS, PROXY_FS, { colorWrite: false }); this.head = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 24), pm); this.neck = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.6, 22, 24), pm);
    this.group = new THREE.Group(); this.group.matrixAutoUpdate = false; this.ball = new THREE.Group(); this.ball.matrixAutoUpdate = false; this.ball.add(this.head, this.neck);
    this.head.scale.set(7.3, 9.6, 9.0); this.head.position.set(0, 2.9, -3.7); this.neck.position.set(0, -15, -6.5);
    this.head.renderOrder = this.neck.renderOrder = -1;
    this.group.add(this.meat, this.hide, this.ball, this.edge); for (const m of [this.meat, this.hide, this.edge, this.head, this.neck]) m.frustumCulled = false;
    this.group.visible = false;
    this.maskScene = new THREE.Scene(); const mm = new THREE.Mesh(g, mat(VS, MASK_FS, { side: THREE.DoubleSide, blending: THREE.NoBlending })); mm.frustumCulled = false; this.maskScene.add(mm);
  }
  // lm: the tracker's points on the (unmirrored) picture, 0..1; pose: canonical cm -> mirrored camera cm; k: world units per cm
  lay(lm, w, h, pose, k) {
    const p = this.g.attributes.position.array, n = this.g.attributes.normal.array, F = h / 2 / Math.tan(63 * Math.PI / 360), e = pose.elements, c = this.canon;
    for (let i = 0; i < N; i++) {
      // depth from the average face in this pose (its mirror image: x flipped), place from the picture itself
      const x = -c[3 * i], y = c[3 * i + 1], z = c[3 * i + 2], d = Math.max(5, -(e[2] * x + e[6] * y + e[10] * z + e[14]));
      p[3 * i] = -(lm[i].x - 0.5) * w / F * d * k; p[3 * i + 1] = (0.5 - lm[i].y) * h / F * d * k; p[3 * i + 2] = -d * k;
    }
    n.fill(0); const t = this.g.index.array;
    for (let i = 0; i < t.length; i += 3) { const a = 3 * t[i], b = 3 * t[i + 1], q = 3 * t[i + 2], ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[q] - p[a], vy = p[q + 1] - p[a + 1], vz = p[q + 2] - p[a + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; for (const o of [a, b, q]) { n[o] += x; n[o + 1] += y; n[o + 2] += z; } }
    for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
    this.g.attributes.position.needsUpdate = this.g.attributes.normal.needsUpdate = true;
    this.ball.matrix.makeScale(k, k, k).multiply(pose); this.ball.matrixWorldNeedsUpdate = true;
  }
}
