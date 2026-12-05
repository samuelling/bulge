// Marching cubes with welded vertices. Inside = field > iso. Output is in voxel coordinates.
import { edgeTable, triTable } from './mc-tables.js';

// corner offsets (Bourke numbering) and the two corners of each of the 12 edges
const CX = [0, 1, 1, 0, 0, 1, 1, 0], CY = [0, 0, 1, 1, 0, 0, 1, 1], CZ = [0, 0, 0, 0, 1, 1, 1, 1];
const EA = [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3], EB = [1, 2, 3, 0, 5, 6, 7, 4, 4, 5, 6, 7];

export function marchingCubes(field, dims, iso) {
  const [nx, ny, nz] = dims, nxy = nx * ny;
  let pos = new Float32Array(1 << 16), np = 0;
  let tri = new Uint32Array(1 << 17), nt = 0;
  // vertex ids on the edges touching the current slab
  let x0 = new Int32Array(nxy).fill(-1), y0 = new Int32Array(nxy).fill(-1);
  let x1 = new Int32Array(nxy).fill(-1), y1 = new Int32Array(nxy).fill(-1);
  const zz = new Int32Array(nxy).fill(-1);
  const val = new Float64Array(8), ev = new Int32Array(12);

  const vert = (ax, ay, az, bx, by, bz, va, vb) => {
    if (np + 3 > pos.length) { const t = new Float32Array(pos.length * 2); t.set(pos); pos = t; }
    let t = (iso - va) / (vb - va);
    if (!(t >= 0 && t <= 1)) t = 0.5;
    pos[np] = ax + (bx - ax) * t; pos[np + 1] = ay + (by - ay) * t; pos[np + 2] = az + (bz - az) * t;
    np += 3;
    return np / 3 - 1;
  };

  for (let z = 0; z < nz - 1; z++) {
    x1.fill(-1); y1.fill(-1); zz.fill(-1);
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const q = x + nx * y, i = q + nxy * z;
        let ci = 0;
        for (let c = 0; c < 8; c++) {
          const v = field[i + CX[c] + nx * CY[c] + nxy * CZ[c]];
          val[c] = v;
          if (!(v > iso)) ci |= 1 << c;
        }
        const bits = edgeTable[ci];
        if (bits === 0) continue;
        for (let e = 0; e < 12; e++) {
          if (!(bits & (1 << e))) continue;
          const a = EA[e], b = EB[e];
          // which cache holds this edge
          let arr, k;
          const ax = x + CX[a], ay = y + CY[a], az = z + CZ[a], bx = x + CX[b], by = y + CY[b], bz = z + CZ[b];
          const mx = Math.min(ax, bx), my = Math.min(ay, by);
          k = mx + nx * my;
          if (az !== bz) arr = zz; else if (ax !== bx) arr = az === z ? x0 : x1; else arr = az === z ? y0 : y1;
          let id = arr[k];
          if (id < 0) { id = vert(ax, ay, az, bx, by, bz, val[a], val[b]); arr[k] = id; }
          ev[e] = id;
        }
        const o = ci * 16;
        for (let t = 0; triTable[o + t] !== -1; t += 3) {
          if (nt + 3 > tri.length) { const tt = new Uint32Array(tri.length * 2); tt.set(tri); tri = tt; }
          const a = ev[triTable[o + t]], b = ev[triTable[o + t + 1]], c = ev[triTable[o + t + 2]];
          if (a === b || b === c || a === c) continue;
          tri[nt] = a; tri[nt + 1] = b; tri[nt + 2] = c; nt += 3;
        }
      }
    }
    const tx = x0; x0 = x1; x1 = tx; const ty = y0; y0 = y1; y1 = ty;
  }
  return { pos: pos.slice(0, np), tri: tri.slice(0, nt) };
}
