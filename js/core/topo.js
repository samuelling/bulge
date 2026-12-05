// Topology-preserving region growing (digital topology, 18-connected object / 6+-connected background,
// which is the pair marching cubes realises). Starting from one voxel and only ever adding "simple"
// points, the object stays a topological ball: no handles, no tunnels, no cavities. Bridges between
// sulcal banks are left out instead of being fused, so the surface can later unfold cleanly.

const ADJ6 = new Int32Array(27), ADJ18 = new Int32Array(27);
let N6C = 0, N18C = 0;
for (let p = 0; p < 27; p++) {
  const px = p % 3, py = ((p / 3) | 0) % 3, pz = (p / 9) | 0;
  if (p !== 13) {
    const m = Math.abs(px - 1) + Math.abs(py - 1) + Math.abs(pz - 1);
    if (m === 1) N6C |= 1 << p;
    if (m <= 2) N18C |= 1 << p;
  }
  for (let q = 0; q < 27; q++) {
    if (q === 13 || q === p) continue;
    const dx = Math.abs(px - q % 3), dy = Math.abs(py - ((q / 3) | 0) % 3), dz = Math.abs(pz - ((q / 9) | 0));
    if (dx > 1 || dy > 1 || dz > 1) continue;
    const m = dx + dy + dz;
    if (m === 1) ADJ6[p] |= 1 << q;
    if (m <= 2) ADJ18[p] |= 1 << q;
  }
}

function topoNumber(bits, adj, seed, steps) {
  // geodesic neighbourhood
  let G = bits & seed, frontier = G;
  for (let s = 1; s < steps && frontier; s++) {
    let add = 0, f = frontier;
    while (f) { const b = f & -f; f ^= b; add |= adj[31 - Math.clz32(b)]; }
    add &= bits & ~G;
    G |= add; frontier = add;
  }
  // connected components within G
  let count = 0;
  while (G) {
    count++;
    let front = G & -G; G ^= front;
    while (front) {
      let nxt = 0, f = front;
      while (f) { const b = f & -f; f ^= b; nxt |= adj[31 - Math.clz32(b)]; }
      nxt &= G; G ^= nxt; front = nxt;
    }
    if (count > 1) return count;
  }
  return count;
}

export function isSimple(objBits) {
  // objBits: 27-bit occupancy of the object around the voxel (centre bit ignored)
  const fg = objBits & 0x7ffdfff, bg = ~objBits & 0x7ffdfff;
  return topoNumber(fg, ADJ18, N18C, 2) === 1 && topoNumber(bg, ADJ6, N6C, 3) === 1;
}

// cand: Uint8 mask of voxels allowed in the object; prio: Uint8 priority (grown high-first).
// The grid must have at least one voxel of empty margin on every side.
export function growBall(cand, prio, dims, seed) {
  const [nx, ny, nz] = dims, nxy = nx * ny, n = nx * ny * nz;
  const obj = new Uint8Array(n), inQ = new Uint8Array(n);
  const off = new Int32Array(27);
  for (let p = 0; p < 27; p++) off[p] = (p % 3 - 1) + nx * (((p / 3) | 0) % 3 - 1) + nxy * (((p / 9) | 0) - 1);
  const buckets = []; for (let i = 0; i < 256; i++) buckets.push([]);
  let cur = 0, added = 1;
  obj[seed] = 1;
  const pushNbrs = (v) => {
    for (let p = 0; p < 27; p++) {
      if (p === 13) continue;
      const j = v + off[p];
      if (cand[j] && !obj[j] && !inQ[j]) { inQ[j] = 1; const pr = prio[j]; buckets[pr].push(j); if (pr > cur) cur = pr; }
    }
  };
  pushNbrs(seed);
  for (;;) {
    while (cur >= 0 && buckets[cur].length === 0) cur--;
    if (cur < 0) break;
    const v = buckets[cur].pop();
    inQ[v] = 0;
    if (obj[v]) continue;
    let bits = 0;
    for (let p = 0; p < 27; p++) if (obj[v + off[p]]) bits |= 1 << p;
    if (isSimple(bits)) { obj[v] = 1; added++; pushNbrs(v); }
  }
  return { obj, added };
}
