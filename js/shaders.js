// All the looks. Lighting is an operating theatre: a lamp with seven bulbs above the viewer's left
// shoulder, a cold strip light behind on the right, and a dim room. Directions are in view space.
export const COMMON = `
precision highp float; precision highp sampler3D;
uniform sampler2D tAO; uniform sampler2D tShadow; uniform sampler3D tNoise; uniform mat4 uShadowM; uniform vec2 uRes; uniform vec3 uKey; uniform float uFx; uniform float uGore;
uniform sampler2D tHole; uniform float uOver; uniform vec3 uTone; uniform highp vec2 uFit;
varying vec3 vN; varying vec3 vP; varying vec3 vW;
// on somebody's head: how far inside the hole in their skin this pixel is, cm (negative: under whole skin)
float hole() { return texture2D(tHole, gl_FragCoord.xy / uRes).r * 4.0 - 2.0; }
const vec3 STRIP = vec3(0.80, 0.22, -0.56);
float n3(vec3 p) { return texture(tNoise, p).r; }
float fbm(vec3 p) { return 0.55 * n3(p) + 0.30 * n3(p * 2.13 + 0.31) + 0.15 * n3(p * 4.37 + 0.72); }
float ao() { return uFx > 0.5 ? texture2D(tAO, gl_FragCoord.xy / uRes).r : 1.0; }
float ign() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
float shadow(float ndl) {
  if (uFx < 0.5) return 1.0;
  vec3 s = (uShadowM * vec4(vW, 1.0)).xyz;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) return 1.0;
  float bias = 0.0028 + 0.006 * (1.0 - clamp(ndl, 0.0, 1.0)), a = ign() * 6.2831853, sum = 0.0;
  for (int i = 0; i < 12; i++) {
    float r = sqrt((float(i) + 0.5) / 12.0) * 0.0095, t = a + float(i) * 2.399963;
    sum += step(s.z - bias, texture2D(tShadow, s.xy + r * vec2(cos(t), sin(t))).r);
  }
  return sum / 12.0;
}
// what a mirror pointing along R would see; soft: how blurred the mirror is
vec3 room(vec3 R, float soft) {
  vec3 u = normalize(cross(vec3(0.0, 1.0, 0.0), uKey)), v = cross(uKey, u);
  float d = dot(R, uKey); vec3 c = vec3(0.0);
  if (d > 0.05) {
    vec2 p = vec2(dot(R, u), dot(R, v)) / d; float s = 0.02 + soft * 0.42, lamp = 0.0, gain = 1.0 / (1.0 + soft * 34.0);
    for (int i = 0; i < 7; i++) { float a = float(i) * 1.0471976; vec2 q = i == 6 ? vec2(0.0) : 0.24 * vec2(cos(a), sin(a)); lamp += smoothstep(0.095 + s, 0.095 - min(s, 0.09), length(p - q)); }
    c += vec3(1.0, 0.96, 0.90) * lamp * 34.0 * gain;
  }
  float e = dot(R, normalize(STRIP));
  if (e > 0.05) { vec3 a = normalize(cross(vec3(0.0, 1.0, 0.0), STRIP)); vec2 p = vec2(dot(R, a), R.y - STRIP.y) / e; float s = 0.05 + soft * 0.4; c += vec3(0.62, 0.76, 1.0) * 5.0 / (1.0 + soft * 8.0) * smoothstep(0.16 + s, 0.16 - s, abs(p.x)) * smoothstep(1.3, 0.7, abs(p.y)); }
  float up = 0.5 + 0.5 * R.y;
  return c + mix(vec3(0.020, 0.014, 0.013), vec3(0.16, 0.17, 0.19), up * up);
}
vec3 finish(vec3 c) { c *= 1.08; c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14); return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); }
`;

import { JIGGLE_GLSL } from './jiggle.js';
// Where the skin is torn, in the average face's own coordinates (cm): above 0 in the hole. It starts at the
// eyes, takes the nose, then the mouth, and always leaves a border at the rim of the face.
export const SKIN_TEAR = `
uniform float uTear;
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float tear(vec3 c, float e) {
  float de = length((vec3(abs(c.x), c.yz) - vec3(3.15, 2.55, 3.2)) * vec3(0.92, 1.12, 0.8)) - 1.75;
  float dn = length((c.xy - vec2(0.0, -1.3)) * vec2(1.0, 0.8)) + 0.7, dm = length(max(abs(c.xy - vec2(0.0, -4.4)) - vec2(1.6, 0.0), 0.0)) + 2.0;
  dn = min(dn, length(max(abs(c.xy - vec2(0.0, -3.1)) - vec2(0.7, 1.3), 0.0)) + 1.9);   // so that no scrap of lip is left standing between nose and mouth
  float big = n3(c / 30.0 + 0.13) - 0.5, mid = n3(c / 11.0 + 0.61) - 0.5, small = n3(c / 3.6) - 0.5;
  float s = smin(smin(de, dn, 0.9), dm, 0.9) + (2.8 * big + 1.5 * mid) * (0.10 + 0.90 * uTear) + 0.20 * small;
  return min(5.4 * uTear - s, e - max(0.62, 0.95 + 1.1 * mid + 1.2 * big + 0.2 * small));
}`;
// the lower jaw swings on its joint: jaw is 1 on it, 0 on the rest. Triangles with a foot on each side
// are dropped when the mouth opens.
const JAW_VS = `
attribute float jaw; uniform mat4 uJaw; uniform highp vec2 uFit; varying float vJ; varying float vGap; varying vec3 vM;
vec3 jawed(vec3 p, inout vec3 n) {
  vJ = jaw; vM = p; vec3 q = (uJaw * vec4(p, 1.0)).xyz; vGap = length(q - p);
  if (jaw > 0.5) n = mat3(uJaw) * n; else q = p;
  // a longer or shorter face than the scan's: everything below the eyes stretches by uFit.x
  q.z -= uFit.x * max(0.0, uFit.y - q.z); return q;
}
`;
const VS_HEAD = `
// the same place on the screen, but as far back in depth as if it lay b mm deeper
vec4 sunk(vec4 q, vec3 p, float b) { vec4 d = projectionMatrix * vec4(p.xy, p.z - b, 1.0); q.z = d.z / d.w * q.w; return q; }
varying vec3 vN; varying vec3 vP; varying vec3 vW;
`;

export const BRAIN_VS = VS_HEAD + JIGGLE_GLSL + `
attribute float curv; attribute float thin; attribute vec3 rest; attribute float wall; varying float vWall; attribute vec4 paint; varying vec4 vPaint;
uniform float uPulse;
varying float vS; varying float vC; varying float vT; varying vec3 vR; varying float vSlot; uniform float uBack; uniform float uHide;
void main() {
  vC = curv; vT = thin; vR = rest; vSlot = jig.x; vWall = wall; vPaint = paint;
  vec3 n = normal, p = jiggle(position + normal * uPulse * thin, n); vS = jArea;
  vW = p; vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vP = mv.xyz; vN = normalMatrix * n;
  gl_Position = projectionMatrix * mv; if (jig.x < 0.5) gl_Position = sunk(gl_Position, mv.xyz, uBack); if (uHide > 0.5 && abs(jig.x - uHide) < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
}`;

export const BRAIN_FS = COMMON + `
uniform vec3 uGyr; uniform vec3 uSulc; uniform float uEdge;
varying float vS; varying float vC; varying float vT; varying vec3 vR; varying float vSlot; varying float vWall; varying vec4 vPaint;
// a map painted on the cortex. It goes on after everything else, so its hue is the one in the key whatever the light
// is doing: shading only dims it, and wet spots shine through as white
vec3 painted(vec3 shown, float light, float shine) { return mix(shown, vPaint.rgb * light + shine, vPaint.a * 0.97); }
// The brain packed inside a bulge, pressing out through the skin: 0 along the furrows between folds, rising to
// 1 on their backs. (foldAt in viewer.js is the same thing, and moves the surface itself.)
float fold(vec3 m) { vec3 q = m * 2.5 + 0.13 * vec3(n3(m * 1.4), n3(m * 1.4 + 0.37), n3(m * 1.4 + 0.71)); return smoothstep(0.0, 0.13, abs(n3(q) - 0.5)); }
// tilt a normal by a relief given in mm
vec3 relief(vec3 N, float h) { vec3 a = dFdx(vP), b = dFdy(vP), r1 = cross(b, N), r2 = cross(N, a); float d = dot(a, r1); return normalize(abs(d) * N - sign(d) * (dFdx(h) * r1 + dFdy(h) * r2)); }
// thin crooked lines: where a warped noise crosses its middle
float web(vec3 p, float w) { vec3 q = p + 0.09 * vec3(n3(p * 1.9), n3(p * 1.9 + 0.37), n3(p * 1.9 + 0.71)); float n = n3(q); float g = fwidth(n) + 1e-4; return 1.0 - smoothstep(0.0, w + 1.3 * g, abs(n - 0.5)); }
void main() {
  // on somebody's head only what has come out stands free; the rest is seen through the hole or not at all
  if (uOver > 0.5 && (vSlot < 0.5 || uOver > 1.5 || vW.z > uFit.y + 34.0) && hole() < 0.0) discard;
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(-vP);
  float thin = clamp(vT, 0.0, 1.0), g = smoothstep(-uEdge, uEdge, vC), occ = ao();
  if (uGore < 0.5) {
    // the clean two-tone map
    vec3 base = mix(uSulc, uGyr, mix(g, 0.5 + 0.5 * g, thin * 0.9));
    base = mix(base, vec3(0.62, 0.57, 0.50), smoothstep(0.25, 0.75, vWall)); base = mix(base, vec3(0.90, 0.86, 0.78), smoothstep(1.3, 1.7, vWall));
    float ndl = dot(N, uKey), k = max(ndl, 0.0) * mix(0.55, 1.0, shadow(ndl));
    vec3 c = base * (0.30 + 0.85 * k + 0.18 * (0.5 + 0.5 * N.y)) * mix(0.45, 1.0, occ);
    c += pow(max(dot(N, normalize(uKey + V)), 0.0), 60.0) * 0.12;
    gl_FragColor = vec4(painted(finish((c) * uTone), (0.62 + 0.42 * k + 0.06 * N.y) * mix(0.68, 1.0, occ), pow(max(dot(N, normalize(uKey + V)), 0.0), 60.0) * 0.15), 1.0); return;
  }
  vec3 m = vR / 128.0;
  float blot = fbm(m * 1.3), fine = fbm(m * 7.0 + 0.2);
  // folded: pink-grey crowns and redder sulci. stretched: blood shows through and the pattern goes faint
  vec3 folded = mix(uSulc, uGyr, g) * (0.88 + 0.24 * fine);
  vec3 taut = mix(vec3(0.235, 0.022, 0.024), vec3(0.50, 0.150, 0.118), clamp(0.30 + 0.35 * g + 1.1 * (blot - 0.5), 0.0, 1.0));
  taut = mix(taut, vec3(0.150, 0.020, 0.050), smoothstep(0.54, 0.72, blot) * 0.75);      // bruising
  taut = mix(taut, vec3(0.56, 0.35, 0.21), smoothstep(0.47, 0.27, blot) * 0.50);       // bloodless, yellowed patches
  float st = smoothstep(0.0, 0.42, thin);
  // what the jiggle is doing to the skin just here: crowded skin wrinkles and goes dark, pulled skin pales and
  // lies tight over the folds underneath
  float crowd = smoothstep(0.98, 0.66, vS) * st, pull = smoothstep(1.03, 1.55, vS) * st;
  float fo = fold(m), furrow = 1.0 - fo, back01 = smoothstep(0.35, 1.0, fo);
  taut = mix(taut * mix(1.0, 0.42, furrow), taut * 0.55 + vec3(0.30, 0.150, 0.115), back01 * mix(0.62, 0.85, pull));
  taut = mix(taut, vec3(0.62, 0.37, 0.29), pull * 0.45 * back01); taut *= mix(1.0, 0.62, crowd);
  vec3 base = mix(folded, taut, st);
  // where the two hemispheres were joined: the cut face of the thalamus, and the white of the callosum
  float cutf = smoothstep(0.25, 0.75, vWall), cc = smoothstep(1.3, 1.7, vWall);
  if (cutf > 0.0) { float grain = fbm(m * vec3(5.0, 11.0, 11.0) + 0.4); base = mix(base, mix(vec3(0.46, 0.21, 0.165), vec3(0.62, 0.36, 0.28), smoothstep(0.3, 0.7, grain)), cutf); base = mix(base, mix(vec3(0.70, 0.52, 0.41), vec3(0.86, 0.74, 0.60), smoothstep(0.35, 0.65, grain)), cc); st *= 1.0 - cutf; }
  // capillaries, in the cortex's own coordinates so they spread as it stretches
  float dens = smoothstep(0.30, 0.62, n3(m * 1.7 + 0.5));
  float cap = web(m * 2.6, 0.010) * 0.75 + (web(m * 5.6 + 0.4, 0.013) * 0.6 + web(m * 11.0 + 0.8, 0.020) * 0.42) * dens;
  base = mix(base, vec3(0.20, 0.006, 0.014), clamp(cap, 0.0, 1.0) * mix(0.20, 0.62, st) * (1.0 - 0.7 * cc));
  // small wet unevenness
  float e = 0.004; vec3 dn = vec3(n3(m * 6.0 + vec3(e, 0.0, 0.0)), n3(m * 6.0 + vec3(0.0, e, 0.0)), n3(m * 6.0 + vec3(0.0, 0.0, e))) - n3(m * 6.0);
  float wr = crowd > 0.01 ? abs(n3(m * vec3(9.0, 9.0, 4.0) + 0.05 * n3(m * 8.0)) - 0.5) * 2.0 : 0.0;
  vec3 Nb = relief(N, st * (0.9 + 0.8 * pull) * sqrt(fo + 0.02) + 2.6 * crowd * wr);
  Nb = normalize(Nb + (mat3(viewMatrix) * dn) * mix(1.5, 0.5, st));
  float ndv = max(dot(Nb, V), 0.0), ndl = dot(Nb, uKey), sh = shadow(dot(N, uKey));
  // light bleeds through tissue: red reaches round the terminator further than green and blue
  vec3 wrap = mix(vec3(0.22, 0.10, 0.08), vec3(0.50, 0.13, 0.09), st);
  vec3 dif = clamp((vec3(ndl) + wrap) / (1.0 + wrap), 0.0, 1.0); dif *= mix(vec3(0.20, 0.05, 0.045), vec3(1.0), sh);
  float strip = max(dot(Nb, normalize(STRIP)), 0.0);
  vec3 lit = base * (dif * vec3(1.62, 1.50, 1.38) + strip * vec3(0.32, 0.42, 0.60) + mix(vec3(0.050, 0.028, 0.028), vec3(0.13, 0.125, 0.135), 0.5 + 0.5 * N.y));
  // a stretched skin glows where light comes in from behind, and saturates toward its edge
  float back = pow(clamp(dot(V, -normalize(normalize(STRIP) + 0.35 * N)), 0.0, 1.0), 2.0) + 0.35 * pow(1.0 - ndv, 2.5);
  lit += st * vec3(0.50, 0.035, 0.02) * back * 0.55;
  lit *= mix(vec3(1.0), mix(vec3(0.66, 0.36, 0.36), vec3(1.0), pow(ndv, 0.8)), st);
  lit *= mix(vec3(0.20, 0.035, 0.035), vec3(1.0), occ);
  // wet film
  vec3 R = reflect(-V, Nb); float F = 0.035 + 0.75 * pow(1.0 - ndv, 5.0), rough = mix(0.16, 0.035, st) + 0.10 * (fine - 0.4) * (1.0 - st);
  vec3 wet = room(R, clamp(rough, 0.01, 1.0)) * F * mix(0.6, 1.45, st) * mix(0.25, 1.0, occ) * mix(0.35, 1.0, sh);
  float glow = (0.60 + 0.46 * dif.g + 0.14 * strip + 0.05 * N.y) * mix(0.60, 1.0, occ) * mix(1.0, 0.80 + 0.26 * fo, st) * (0.94 + 0.12 * fine);
  gl_FragColor = vec4(painted(finish((lit + wet) * uTone), min(glow, 1.06), min(0.45, 0.55 * dot(wet, vec3(0.3333)))), 1.0);
}`;

export const VESSEL_VS = VS_HEAD + JIGGLE_GLSL + `
attribute float kind; attribute float thin; attribute float across;
uniform float uPulse; varying float vK; varying float vT; varying float vA; varying float vSlot; uniform float uBack; uniform float uHide;
void main() {
  vSlot = kind > 1.5 ? 9.0 : jig.x; vK = kind; vT = thin; vA = across;
  vec3 n = normal, p = jiggle(position + normal * uPulse * thin * 1.15, n);
  vW = p; vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vP = mv.xyz; vN = normalMatrix * n; gl_Position = projectionMatrix * mv; if (vSlot < 0.5) gl_Position = sunk(gl_Position, mv.xyz, uBack); if (uHide > 0.5 && abs(jig.x - uHide) < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 0.0);
}`;
export const VESSEL_FS = COMMON + `
varying float vK; varying float vT; varying float vA; varying float vSlot;
void main() {
  // on somebody's head only what has come out stands free; the rest is seen through the hole or not at all
  if (uOver > 0.5 && (vSlot < 0.5 || uOver > 1.5 || vW.z > uFit.y + 34.0) && hole() < 0.0) discard;
  vec3 N = normalize(vN), V = normalize(-vP); if (dot(N, V) < 0.0) N = -N;
  float occ = ao(), ndl = dot(N, uKey), sh = shadow(ndl);
  vec3 base = (vK < 0.5 ? vec3(0.225, 0.008, 0.009) : vK < 1.5 ? vec3(0.085, 0.014, 0.050) : vK < 2.5 ? mix(vec3(0.62, 0.44, 0.31), vec3(0.45, 0.10, 0.07), smoothstep(0.45, 0.65, n3(vW / 14.0))) : vec3(0.30, 0.030, 0.024) * (0.7 + 0.6 * step(0.0, sin(vA * 22.0)))) * (0.8 + 0.4 * n3(vW / 20.0));
  vec3 lit = base * (clamp((ndl + 0.25) / 1.25, 0.0, 1.0) * mix(0.15, 1.0, sh) * 2.2 + 0.22 + 0.3 * max(dot(N, normalize(STRIP)), 0.0));
  lit *= mix(vec3(0.25, 0.08, 0.08), vec3(1.0), occ);
  float F = 0.04 + 0.6 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  lit += room(reflect(-V, N), 0.14) * F * 0.9 * occ * mix(0.3, 1.0, sh);
  gl_FragColor = vec4(finish((lit) * uTone), 1.0);
}`;

export const SKULL_VS = VS_HEAD + JAW_VS + `
varying float vNear; uniform float uBack;
void main() {
  vec3 n = normal, p = jawed(position, n);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  // how much nearer to the eye than the middle of the head: the cutaway drops the near half
  vNear = mv.z - (viewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).z;
  vW = p; vP = mv.xyz; vN = normalMatrix * n;
  gl_Position = sunk(projectionMatrix * mv, mv.xyz, uBack);
}`;
export const SKULL_FS = COMMON + `
uniform vec3 uBone; uniform float uGlass; uniform float uCut; uniform float uCutDepth; uniform float uBlood; uniform vec4 uExit[10]; uniform int uExits;
varying float vNear; varying float vJ; varying float vGap; varying vec3 vM;
void main() {
  if (uCut > 0.5 && vNear > uCutDepth) discard;
  if (uOver > 0.5 && hole() < 0.0) discard;
  // the mouth opens on nothing: triangles with a foot on each jaw go
  if (vJ > 0.02 && vJ < 0.98 && vGap > 0.5) discard;
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(-vP);
  if (uGlass > 0.5) {
    float f = pow(1.0 - abs(dot(N, V)), 2.4);
    gl_FragColor = vec4(uBone * (0.035 + 0.5 * f), 1.0); return;
  }
  vec3 m = vM / 128.0; float occ = ao();
  float grain = fbm(m * 5.0), pore = n3(m * 17.0), stain = fbm(m * 1.1 + 0.6);
  // fine surface relief: pores and a faint fibrous grain
  float e = 0.0035; vec3 dn = vec3(fbm(m * 9.0 + vec3(e, 0.0, 0.0)), fbm(m * 9.0 + vec3(0.0, e, 0.0)), fbm(m * 9.0 + vec3(0.0, 0.0, e))) - fbm(m * 9.0);
  vec3 N0 = N; N = normalize(N - (mat3(viewMatrix) * dn) * 1.3);
  vec3 base = uBone * mix(0.90, 1.06, grain) * mix(vec3(0.92, 0.84, 0.70), vec3(1.0), smoothstep(0.25, 0.75, stain));
  base *= mix(0.93, 1.0, smoothstep(0.18, 0.42, pore));
  float wet = 0.0;
  if (uGore > 0.5) {
    // blood round every way out, running down from it
    float b = 0.0;
    for (int i = 0; i < 10; i++) {
      if (i >= uExits) break;
      vec3 d = vM - uExit[i].xyz; float r = uExit[i].w, l2 = dot(d.xy, d.xy);
      float ring = exp(-dot(d, d) / (2.3 * r * r));
      float run = d.z < 0.0 ? exp(-l2 / (2.6 * r * r)) * exp(d.z / 62.0) : 0.0;
      float streak = smoothstep(0.44, 0.60, n3(vec3(vM.xy / 34.0, vM.z / 320.0)));
      b = max(b, max(ring * 1.15, run * streak * 1.25));
    }
    b *= uBlood; float edge = b + 0.50 * (0.65 * n3(m * 2.3) + 0.35 * n3(m * 5.1 + 0.3) - 0.5);
    wet = smoothstep(0.30, 0.48, edge);
    float wash = smoothstep(0.05, 0.55, edge) * 0.55;
    N = normalize(mix(N, N0, wet));
    base = mix(base, base * vec3(0.66, 0.22, 0.15), wash);
    base = mix(base, mix(vec3(0.120, 0.005, 0.005), vec3(0.036, 0.002, 0.003), smoothstep(0.45, 0.95, edge)) * (0.75 + 0.5 * grain), wet * 0.96);
  }
  if (uGore > 0.5 && uCut < 0.5 && !gl_FrontFacing) { base = mix(vec3(0.20, 0.016, 0.014), vec3(0.42, 0.085, 0.070), fbm(m * 3.0)); wet = 0.8; }   // the raw inside of the mouth
  float ndl = dot(N, uKey), sh = shadow(ndl), ndv = max(dot(N, V), 0.0);
  float key = clamp((ndl + 0.08) / 1.08, 0.0, 1.0) * sh;
  vec3 c = base * (key * vec3(1.18, 1.10, 0.98) + max(dot(N, normalize(STRIP)), 0.0) * vec3(0.30, 0.40, 0.58) + mix(vec3(0.035, 0.028, 0.024), vec3(0.105, 0.108, 0.118), 0.5 + 0.5 * N.y));
  if (!gl_FrontFacing) c *= 0.6;
  c *= mix(vec3(0.13, 0.075, 0.05), vec3(1.0), pow(occ, 1.25));
  float F = 0.035 + 0.5 * pow(1.0 - ndv, 5.0);
  c += room(reflect(-V, N), mix(0.75, 0.09, wet)) * F * mix(0.30, 1.0, wet) * occ * mix(0.4, 1.0, sh);
  gl_FragColor = vec4(finish((c) * uTone), 1.0);
}`;

// eyeball: local +y is the way it looks
export const EYE_VS = VS_HEAD + `
varying vec3 vL; uniform float uSide;
void main() {
  vL = normalize(position);
  // the cornea stands a little proud of the ball
  float bulge = 0.075 * smoothstep(0.86, 1.0, vL.y);
  vec4 w = modelMatrix * vec4(position * (1.0 + bulge), 1.0);
  vW = w.xyz; vec4 mv = viewMatrix * w; vP = mv.xyz; vN = mat3(viewMatrix) * mat3(modelMatrix) * normalize(normal + vec3(vL.x, 0.0, vL.z) * 1.1 * smoothstep(0.84, 0.97, vL.y) * smoothstep(1.0, 0.95, vL.y));
  gl_Position = projectionMatrix * mv;
}`;
export const EYE_FS = COMMON + `
varying vec3 vL; uniform float uSide; uniform float uRed;
void main() {
  vec3 N = normalize(vN), V = normalize(-vP), L = normalize(vL);
  float ang = acos(clamp(L.y, -1.0, 1.0)), th = atan(L.z, L.x), occ = ao();
  vec3 q = L * 0.16 + uSide * 0.37;
  float iris = 0.46, pupil = 0.17;
  // sclera: ivory, yellower and redder toward the back, with vessels running in from behind
  vec3 col = mix(vec3(0.80, 0.755, 0.68), vec3(0.70, 0.43, 0.34), smoothstep(0.7, 1.75, ang));
  vec3 w = q * 2.2 + 0.05 * vec3(n3(q * 5.0), n3(q * 5.0 + 0.3), n3(q * 5.0 + 0.6));
  float rad = n3(vec3(cos(th) * 0.55, sin(th) * 0.55, ang * 0.055) + 0.055 * vec3(n3(q * 7.0), n3(q * 7.0 + 0.4), 0.0) + uSide);
  float v1 = 1.0 - smoothstep(0.0, 0.020 + 0.03 * smoothstep(0.6, 1.8, ang), abs(rad - 0.5)), n2 = n3(w * 2.4); float v2 = 1.0 - smoothstep(0.0, 0.022, abs(n2 - 0.5));
  float red = smoothstep(0.48, 1.05, ang) * mix(0.35, 1.0, uRed);
  col = mix(col, vec3(0.50, 0.022, 0.022), clamp(v1 * 0.9 + v2 * 0.5, 0.0, 1.0) * red);
  // torn muscle and fat behind
  float flesh = smoothstep(1.55, 2.0, ang + 0.7 * (fbm(q * 4.0) - 0.5) + 0.10 * cos(4.0 * th));
  col = mix(col, mix(vec3(0.34, 0.030, 0.026), vec3(0.52, 0.12, 0.08), n3(vec3(th * 0.9, ang * 0.12, uSide))), flesh);
  // iris and pupil
  float fib = n3(vec3(th * 0.75, ang * 0.35, uSide * 0.3)), k = clamp((ang - pupil) / (iris - pupil), 0.0, 1.0);
  vec3 ic = mix(vec3(0.27, 0.135, 0.040), vec3(0.085, 0.120, 0.070), smoothstep(0.15, 0.75, k)) * (0.55 + 1.0 * fib); ic *= 1.0 - 0.75 * smoothstep(0.78, 1.0, k);
  float inIris = 1.0 - smoothstep(iris - 0.025, iris + 0.03, ang);
  col = mix(col, ic, inIris); col *= 1.0 - (1.0 - smoothstep(pupil - 0.02, pupil + 0.015, ang)) * 0.985;
  float ndl = dot(N, uKey), sh = shadow(ndl);
  vec3 wr = vec3(0.30, 0.16, 0.12);
  vec3 c = col * (clamp((vec3(ndl) + wr) / (1.0 + wr), 0.0, 1.0) * mix(vec3(0.16, 0.06, 0.05), vec3(1.0), sh) * 1.15 + max(dot(N, normalize(STRIP)), 0.0) * vec3(0.20, 0.26, 0.38) + 0.08);
  c *= mix(vec3(0.26, 0.07, 0.06), vec3(1.0), occ);
  float F = 0.04 + 0.7 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  c += room(reflect(-V, N), mix(0.045, 0.02, inIris)) * F * mix(0.95, 1.5, inIris) * mix(0.35, 1.0, sh) * mix(0.4, 1.0, occ);
  gl_FragColor = vec4(finish((c) * uTone), 1.0);
}`;

export const DEPTH_VS = JIGGLE_GLSL + JAW_VS + `varying float vNear; void main() { vec3 n = vec3(0.0, 0.0, 1.0); vec4 mv = modelViewMatrix * vec4(jawed(jiggle(position, n), n), 1.0); vNear = mv.z; gl_Position = projectionMatrix * mv; }`;
export const DEPTH_FS = `precision highp float; uniform float uCut; uniform float uCutAt; varying float vNear; varying float vJ; varying float vGap; void main() { if ((uCut > 0.5 && vNear > uCutAt) || (vJ > 0.02 && vJ < 0.98 && vGap > 0.5)) discard; gl_FragColor = vec4(1.0); }`;
// the shadow pass has its own camera, so the cutaway is tested against the viewer's plane in world space
export const SHADOW_VS = JIGGLE_GLSL + JAW_VS + `varying vec3 vW; void main() { vec3 n = vec3(0.0, 0.0, 1.0); vec4 w = modelMatrix * vec4(jawed(jiggle(position, n), n), 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
export const SHADOW_FS = `precision highp float; uniform float uCut; uniform vec4 uPlane; varying vec3 vW; varying float vJ; varying float vGap; void main() { if ((uCut > 0.5 && dot(uPlane.xyz, vW) > uPlane.w) || (vJ > 0.02 && vJ < 0.98 && vGap > 0.5)) discard; gl_FragColor = vec4(1.0); }`;

export const QUAD_VS = `varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
export const AO_FS = `
precision highp float; uniform sampler2D tDepth; uniform mat4 uInv; uniform mat4 uProj; uniform vec2 uPx; varying vec2 vUv;
vec3 at(vec2 u) { float d = texture2D(tDepth, u).r; vec4 p = uInv * vec4(vec3(u, d) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
void main() {
  float d0 = texture2D(tDepth, vUv).r; if (d0 >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 P = at(vUv);
  vec3 l = P - at(vUv - vec2(uPx.x, 0.0)), r = at(vUv + vec2(uPx.x, 0.0)) - P, b = P - at(vUv - vec2(0.0, uPx.y)), t = at(vUv + vec2(0.0, uPx.y)) - P;
  vec3 N = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t));
  float a0 = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), o = 0.0;
  for (int i = 0; i < 18; i++) {
    float f = (float(i) + 0.5) / 18.0, rad = 1.2 + 24.0 * f * f, a = a0 + float(i) * 2.399963;
    vec2 s = vUv + vec2(cos(a) * uProj[0][0], sin(a) * uProj[1][1]) * rad / (-P.z) * 0.5;
    vec3 v = at(s) - P; float q = dot(v, v), l1 = sqrt(q) + 1e-3;
    o += max(0.0, dot(v, N) / l1 - 0.10) * (1.0 - smoothstep(rad * 1.3, rad * 3.2, l1));
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - o / 18.0 * 2.3, 0.0, 1.0)), 1.0);
}`;
export const BLUR_FS = `
precision highp float; uniform sampler2D tAOraw; uniform sampler2D tDepth; uniform vec2 uPx; uniform vec2 uNF; varying vec2 vUv;
float lin(float d) { return uNF.x * uNF.y / (uNF.y - d * (uNF.y - uNF.x)); }
void main() {
  float z = lin(texture2D(tDepth, vUv).r), s = 0.0, w = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) { vec2 u = vUv + vec2(float(x), float(y)) * uPx; float k = exp(-abs(lin(texture2D(tDepth, u).r) - z) * 0.35); s += k * texture2D(tAOraw, u).r; w += k; }
  gl_FragColor = vec4(vec3(s / max(w, 1e-4)), 1.0);
}`;

// callosum and commissures: white matter, pearly and streaked along its length, seen against the light where it is drawn thin
export const CORD_VS = VS_HEAD + `
attribute float kind; attribute vec3 along; varying float vK; varying vec3 vA;
void main() { vK = kind; vA = along; vW = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = mv.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * mv; }`;
export const CORD_FS = COMMON + `
varying float vK; varying vec3 vA; uniform float uPull;
void main() {
  if (uOver > 0.5 && hole() < 0.0) discard;
  vec3 N = normalize(vN), V = normalize(-vP); if (dot(N, V) < 0.0) N = -N;
  float occ = ao(), ndl = dot(N, uKey), sh = shadow(ndl), mid = 4.0 * vA.x * (1.0 - vA.x), ndv = max(dot(N, V), 0.0);
  if (uGore < 0.5) { vec3 b = vec3(0.90, 0.86, 0.78) * (0.90 + 0.18 * vA.z), c = b * (0.30 + 0.85 * max(ndl, 0.0) * mix(0.55, 1.0, sh) + 0.18 * (0.5 + 0.5 * N.y)) * mix(0.45, 1.0, occ); gl_FragColor = vec4(finish(c * uTone), 1.0); return; }
  float streak = n3(vec3(vA.x * 0.35 + vA.z * 3.1, vA.y * 0.55 + vA.z, vA.z * 7.3)), blood = smoothstep(0.55, 0.75, n3(vec3(vA.x * 0.5 + vA.z, vA.z * 5.0, 0.3)));
  vec3 base = mix(vec3(0.66, 0.44, 0.37), vec3(0.88, 0.78, 0.70), smoothstep(0.28, 0.66, streak)) * (0.80 + 0.32 * vA.z);
  base = mix(base, vec3(0.36, 0.035, 0.035), blood * mix(0.62, 0.30, mid)); base = mix(base, vec3(0.60, 0.27, 0.23), (1.0 - smoothstep(0.0, 0.45, mid)) * 0.55);
  vec3 wrap = vec3(0.42, 0.26, 0.20), dif = clamp((vec3(ndl) + wrap) / (1.0 + wrap), 0.0, 1.0) * mix(vec3(0.24, 0.12, 0.10), vec3(1.0), sh);
  vec3 lit = base * (dif * vec3(1.42, 1.32, 1.20) + max(dot(N, normalize(STRIP)), 0.0) * vec3(0.34, 0.42, 0.56) + mix(vec3(0.05, 0.034, 0.03), vec3(0.13, 0.125, 0.13), 0.5 + 0.5 * N.y));
  // light through a strand drawn thin
  lit += vec3(0.55, 0.20, 0.11) * smoothstep(20.0, 110.0, uPull) * mid * (0.10 + 0.35 * pow(1.0 - ndv, 1.6)) * mix(0.5, 1.0, sh);
  lit *= mix(vec3(0.28, 0.12, 0.10), vec3(1.0), occ);
  float F = 0.045 + 0.6 * pow(1.0 - ndv, 5.0); lit += room(reflect(-V, N), 0.10 + 0.12 * streak) * F * 0.95 * occ * mix(0.35, 1.0, sh);
  gl_FragColor = vec4(finish(lit * uTone), 1.0);
}`;
