// Takes the lower jaw off a skull that came out of the scan in one piece.
//
// A T1 shows teeth and lips as one dark mass, so the jaw is joined to the face at the mouth, and here and
// there at the joint. What is surely jaw (the chin) and what is surely not (all above the mouth, behind the
// ears) is known from the eyes and ears. In between, the skull is parted where the least bone has to be cut:
// a minimum cut through the mesh, made cheaper along the line of the mouth.
const EAR = [0, -78, -23];                           // from an eye to its ear canal, mm, in an average level head

// eyes and ears in the head's own coordinates; null if there is too little to go on
export function landmarks(exits, eyes) {
  const by = (n) => { const e = (exits || []).find(x => x.name === n); return e && e.at; };
  const mid = (a, b) => a && b ? a.map((v, k) => (v + b[k]) / 2) : null;
  const L = (eyes && eyes[0]) || by('left orbit'), R = (eyes && eyes[1]) || by('right orbit'), eye = mid(L, R); if (!eye) return null;
  const ear = mid(by('left ear'), by('right ear')) || EAR.map((v, k) => v + eye[k]);
  const dy = eye[1] - ear[1], dz = eye[2] - ear[2], size = Math.hypot(dy, dz) / Math.hypot(EAR[1], EAR[2]);
  // how far the head is tipped back in the scan
  return { eye, ear, iod: Math.hypot(L[0] - R[0], L[1] - R[1], L[2] - R[2]), size, tip: Math.atan2(dz, dy) - Math.atan2(-EAR[2], -EAR[1]) };
}

export function findJaw(pos, tri, marks) {
  const n = pos.length / 3, { eye, ear, size: s, tip } = marks, co = Math.cos(tip), si = Math.sin(tip);
  // level coordinates from the eyes, at average head size: x to the right, y forward, z up
  const Y = new Float32Array(n), Z = new Float32Array(n), X = new Float32Array(n);
  for (let i = 0; i < n; i++) { const y = pos[3 * i + 1] - eye[1], z = pos[3 * i + 2] - eye[2]; X[i] = (pos[3 * i] - eye[0]) / s; Y[i] = (co * y + si * z) / s; Z[i] = (co * z - si * y) / s; }
  // the chin, then the mouth: the crease nearest to where it should be between eyes and chin
  let chin = 0; const front = []; for (let i = 0; i < n; i++) if (Math.abs(X[i]) < 14 && Y[i] > -32) { front.push(i); }
  const zs = front.map(i => Z[i]).sort((a, b) => a - b); chin = Math.max(-122, Math.min(-78, zs.length ? zs[Math.floor(zs.length * 0.004)] : -100));
  const near = chin * 0.65, prof = new Float32Array(17).fill(-1e3);
  for (const i of front) { const b = Math.round(Z[i] - near) + 8; if (b >= 0 && b < 17 && Y[i] > prof[b]) prof[b] = Y[i]; }
  let mouth = near, best = 1e9; for (let b = 1; b < 16; b++) { if (prof[b] < -100) continue; const v = prof[b - 1] + 2 * prof[b] + prof[b + 1] + 0.12 * (b - 8) ** 2; if (v < best) { best = v; mouth = near + b - 8; } }
  const EY = ((ear[1] - eye[1]) * co + (ear[2] - eye[2]) * si) / s, EZ = ((ear[2] - eye[2]) * co - (ear[1] - eye[1]) * si) / s;
  const line = (y) => mouth + 0.13 * (12 - y);       // the bite rises a little toward the back
  // 1 surely jaw, 2 surely cranium, 0 to be decided
  const lab = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = Math.abs(X[i]), y = Y[i], z = Z[i], d = z - line(y);
    if (z > 10 || y < EY + 4 || (y > -30 && x < 34 && d > 6) || (y > -22 && d > 14) || (x < 30 && y < -46) || (x < 34 && d > 8)) lab[i] = 2;
    else if (y > EY + 24 && d < -8 && (y > -34 || x > 26)) lab[i] = 1;
    else if (x > 36 && x < 60 && y > EY + 18 && y < EY + 44 && d < 6) lab[i] = 1;
  }
  // graph of the undecided part: one node per vertex, S and T for the two sure parts
  const id = new Int32Array(n).fill(-1); let m = 0; for (let i = 0; i < n; i++) if (!lab[i]) id[i] = m++;
  const S = m, T = m + 1, head = new Int32Array(m + 2).fill(-1), to = [], nxt = [], cap = [], seen = new Map();
  const link = (a, b, c) => { const k = a < b ? a * (m + 2) + b : b * (m + 2) + a, e = seen.get(k); if (e !== undefined) { cap[e] += c; cap[e ^ 1] += c; return; } seen.set(k, to.length); to.push(b); cap.push(c); nxt.push(head[a]); head[a] = to.length - 1; to.push(a); cap.push(c); nxt.push(head[b]); head[b] = to.length - 1; };
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) {
    const i = tri[t + k], j = tri[t + (k + 1) % 3], a = lab[i] === 1 ? S : lab[i] === 2 ? T : id[i], b = lab[j] === 1 ? S : lab[j] === 2 ? T : id[j]; if (a === b) continue;
    const y = (Y[i] + Y[j]) / 2, d = Math.abs((Z[i] + Z[j]) / 2 - line(y));
    link(a, b, y > -40 ? 0.12 + Math.min(1, d / 7) : 1);
  }
  // Dinic's algorithm
  const lev = new Int32Array(m + 2), it = new Int32Array(m + 2), q = new Int32Array(m + 2), path = new Int32Array(m + 2); let flow = 0;
  for (let round = 0; round < 400; round++) {
    lev.fill(-1); lev[S] = 0; let h = 0, l = 0; q[l++] = S; while (h < l && lev[T] < 0) { const u = q[h++]; for (let e = head[u]; e >= 0; e = nxt[e]) if (cap[e] > 1e-6 && lev[to[e]] < 0) { lev[to[e]] = lev[u] + 1; q[l++] = to[e]; } }
    if (lev[T] < 0) break; it.set(head);
    for (let u = S, dep = 0; ;) {
      if (u === T) { let f = 1e9, back = 0; for (let k = 0; k < dep; k++) if (cap[path[k]] < f) { f = cap[path[k]]; back = k; } for (let k = 0; k < dep; k++) { cap[path[k]] -= f; cap[path[k] ^ 1] += f; } flow += f; dep = back; u = to[path[back] ^ 1]; continue; }
      let e = it[u]; while (e >= 0 && !(cap[e] > 1e-6 && lev[to[e]] === lev[u] + 1)) e = nxt[e]; it[u] = e;
      if (e >= 0) { path[dep++] = e; u = to[e]; } else { lev[u] = -1; if (!dep) break; u = to[path[--dep] ^ 1]; }
    }
  }
  const mine = new Uint8Array(m + 2); { let h = 0, l = 0; q[l++] = S; mine[S] = 1; while (h < l) { const u = q[h++]; for (let e = head[u]; e >= 0; e = nxt[e]) if (cap[e] > 1e-6 && !mine[to[e]]) { mine[to[e]] = 1; q[l++] = to[e]; } } }
  const jaw = new Float32Array(n); for (let i = 0; i < n; i++) jaw[i] = lab[i] === 1 || (!lab[i] && mine[id[i]]) ? 1 : 0;
  // bits that hang on to neither side go with whichever is closer: ramus splinters with the jaw
  const up = new Int32Array(n); for (let i = 0; i < n; i++) up[i] = i; const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 2; k++) { const a = root(tri[t]), b = root(tri[t + 1 + k]); if (a !== b) up[a] = b; }
  const sure = new Uint8Array(n); for (let i = 0; i < n; i++) if (lab[i]) sure[root(i)] |= lab[i];
  let count = 0; for (let i = 0; i < n; i++) { if (!sure[root(i)]) jaw[i] = Math.abs(X[i]) > 34 && Math.abs(X[i]) < 58 && Y[i] > EY + 6 && Z[i] < 0 ? 1 : 0; count += jaw[i]; }
  // the joint: 10 mm in front of the ear canal and 6 above it
  const hy = EY + 10, hz = EZ + 6, back = (y, z) => [eye[1] + s * (co * y - si * z), eye[2] + s * (co * z + si * y)], hinge = back(hy, hz);
  return { jaw, count, flow, nodes: m, hinge: { y: hinge[0], z: hinge[1] }, mouth, chin };
}
