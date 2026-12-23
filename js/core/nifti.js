// Read a T1 volume from NIfTI-1/2 (.nii, .nii.gz) or FreeSurfer (.mgz, .mgh).
// Returns { dims:[nx,ny,nz], data:TypedArray (first frame), affine:Float64Array(16) row-major voxel->RAS mm,
//           slope, inter, voxel:[dx,dy,dz], format }.

async function gunzip(buf) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([buf]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

function isGzip(buf) {
  const u = new Uint8Array(buf, 0, 2);
  return u[0] === 0x1f && u[1] === 0x8b;
}

export async function readVolume(arrayBuffer, name = '') {
  let buf = arrayBuffer;
  if (isGzip(buf)) buf = await gunzip(buf);
  const lower = name.toLowerCase();
  const dv = new DataView(buf);
  // NIfTI magic check first, MGH as fallback.
  const sLE = dv.getInt32(0, true), sBE = dv.getInt32(0, false);
  if (sLE === 348 || sBE === 348 || sLE === 540 || sBE === 540) return parseNifti(buf);
  if (lower.endsWith('.mgz') || lower.endsWith('.mgh') || sBE === 1) return parseMgh(buf);
  throw new Error('Not a NIfTI (.nii / .nii.gz) or FreeSurfer (.mgz) volume.');
}

// A run of volumes: as above, with every frame in `data`, how many there are (`frames`), and the time between them (`tr`, s; 0 if the file does not say).
export async function readSeries(arrayBuffer, name = '') {
  let buf = arrayBuffer; if (isGzip(buf)) buf = await gunzip(buf);
  const dv = new DataView(buf), a = dv.getInt32(0, true), b = dv.getInt32(0, false);
  if (![a, b].some(v => v === 348 || v === 540)) throw new Error((name || 'This file') + ' is not a NIfTI file (.nii or .nii.gz).');
  return parseNifti(buf, true);
}

const NIFTI_TYPES = {
  2: [Uint8Array, 1, 'getUint8'], 4: [Int16Array, 2, 'getInt16'], 8: [Int32Array, 4, 'getInt32'],
  16: [Float32Array, 4, 'getFloat32'], 64: [Float64Array, 8, 'getFloat64'], 256: [Int8Array, 1, 'getInt8'],
  512: [Uint16Array, 2, 'getUint16'], 768: [Uint32Array, 4, 'getUint32'],
};

function readTyped(buf, offset, count, Ctor, bytes, getter, little) {
  const hostLittle = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (offset + count * bytes > buf.byteLength) throw new Error('Volume file is truncated.');
  if (bytes === 1 || little === hostLittle) {
    if (offset % bytes === 0) return new Ctor(buf, offset, count);
    return new Ctor(buf.slice(offset, offset + count * bytes));
  }
  const dv = new DataView(buf), out = new Ctor(count);
  for (let i = 0; i < count; i++) out[i] = dv[getter](offset + i * bytes, little);
  return out;
}

function parseNifti(buf, all = false) {
  const dv = new DataView(buf);
  let little = true, v2 = false;
  const s = dv.getInt32(0, true);
  if (s === 348) little = true; else if (s === 540) { little = true; v2 = true; }
  else { little = false; v2 = dv.getInt32(0, false) === 540; }
  let units = 0, dim, datatype, pixdim, voxOffset, slope, inter, qcode, scode, qb, qc, qd, qx, qy, qz, srow;
  if (!v2) {
    dim = []; for (let i = 0; i < 8; i++) dim.push(dv.getInt16(40 + 2 * i, little));
    datatype = dv.getInt16(70, little);
    pixdim = []; for (let i = 0; i < 8; i++) pixdim.push(dv.getFloat32(76 + 4 * i, little));
    voxOffset = dv.getFloat32(108, little); units = dv.getUint8(123);
    slope = dv.getFloat32(112, little); inter = dv.getFloat32(116, little);
    qcode = dv.getInt16(252, little); scode = dv.getInt16(254, little);
    qb = dv.getFloat32(256, little); qc = dv.getFloat32(260, little); qd = dv.getFloat32(264, little);
    qx = dv.getFloat32(268, little); qy = dv.getFloat32(272, little); qz = dv.getFloat32(276, little);
    srow = []; for (let i = 0; i < 12; i++) srow.push(dv.getFloat32(280 + 4 * i, little));
  } else {
    dim = []; for (let i = 0; i < 8; i++) dim.push(Number(dv.getBigInt64(16 + 8 * i, little)));
    datatype = dv.getInt16(12, little);
    pixdim = []; for (let i = 0; i < 8; i++) pixdim.push(dv.getFloat64(104 + 8 * i, little));
    voxOffset = Number(dv.getBigInt64(168, little)); units = dv.getInt32(500, little);
    slope = dv.getFloat64(176, little); inter = dv.getFloat64(184, little);
    qcode = dv.getInt32(344, little); scode = dv.getInt32(348, little);
    qb = dv.getFloat64(352, little); qc = dv.getFloat64(360, little); qd = dv.getFloat64(368, little);
    qx = dv.getFloat64(376, little); qy = dv.getFloat64(384, little); qz = dv.getFloat64(392, little);
    srow = []; for (let i = 0; i < 12; i++) srow.push(dv.getFloat64(400 + 8 * i, little));
  }
  const nx = dim[1], ny = Math.max(1, dim[2]), nz = Math.max(1, dim[3]);
  if (!(nx > 1 && ny > 1 && nz > 1)) throw new Error('This file is not a 3D volume.');
  const t = NIFTI_TYPES[datatype];
  if (!t) throw new Error('Unsupported NIfTI datatype ' + datatype + ' (RGB/complex volumes are not T1s).');
  const off = Math.max(v2 ? 544 : 352, Math.round(voxOffset));
  const frames = all ? Math.max(1, dim[0] > 3 ? dim[4] : 1) : 1, data = readTyped(buf, off, nx * ny * nz * frames, t[0], t[1], t[2], little);
  const tu = units & 56, trRaw = Math.abs(pixdim[4]) || 0, tr = tu === 16 ? trRaw / 1000 : tu === 24 ? trRaw / 1e6 : trRaw > 60 ? trRaw / 1000 : trRaw;
  const dx = Math.abs(pixdim[1]) || 1, dy = Math.abs(pixdim[2]) || 1, dz = Math.abs(pixdim[3]) || 1;
  const A = new Float64Array(16); A[15] = 1;
  if (scode > 0 && srow.some((v, i) => i % 4 !== 3 && v !== 0)) {
    for (let i = 0; i < 12; i++) A[i] = srow[i];
  } else if (qcode > 0) {
    const b = qb, c = qc, d = qd;
    const a = Math.sqrt(Math.max(0, 1 - (b * b + c * c + d * d)));
    const qfac = pixdim[0] < 0 ? -1 : 1;
    const R = [
      a * a + b * b - c * c - d * d, 2 * (b * c - a * d), 2 * (b * d + a * c),
      2 * (b * c + a * d), a * a + c * c - b * b - d * d, 2 * (c * d - a * b),
      2 * (b * d - a * c), 2 * (c * d + a * b), a * a + d * d - b * b - c * c,
    ];
    const sc = [dx, dy, dz * qfac];
    for (let r = 0; r < 3; r++) { for (let k = 0; k < 3; k++) A[r * 4 + k] = R[r * 3 + k] * sc[k]; }
    A[3] = qx; A[7] = qy; A[11] = qz;
  } else {
    // No orientation info: assume the on-disk axes are already R, A, S.
    A[0] = dx; A[5] = dy; A[10] = dz;
    A[3] = -dx * nx / 2; A[7] = -dy * ny / 2; A[11] = -dz * nz / 2;
  }
  return {
    dims: [nx, ny, nz], data, affine: A, frames, tr,
    slope: (slope && isFinite(slope)) ? slope : 1, inter: isFinite(inter) ? inter : 0,
    voxel: [dx, dy, dz], format: v2 ? 'NIfTI-2' : 'NIfTI-1', oriented: scode > 0 || qcode > 0,
  };
}

function parseMgh(buf) {
  const dv = new DataView(buf);
  const nx = dv.getInt32(4), ny = dv.getInt32(8), nz = dv.getInt32(12);
  const type = dv.getInt32(20);
  const good = dv.getInt16(28);
  if (!(nx > 1 && ny > 1 && nz > 1)) throw new Error('This file is not a 3D volume.');
  let d = [1, 1, 1], M = [-1, 0, 0, 0, 0, 1, 0, -1, 0], c = [0, 0, 0];
  if (good > 0) {
    d = [dv.getFloat32(30), dv.getFloat32(34), dv.getFloat32(38)];
    const m = []; for (let i = 0; i < 9; i++) m.push(dv.getFloat32(42 + 4 * i));
    // stored column-wise: x_r x_a x_s y_r y_a y_s z_r z_a z_s
    M = [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
    c = [dv.getFloat32(78), dv.getFloat32(82), dv.getFloat32(86)];
  }
  const A = new Float64Array(16); A[15] = 1;
  const n = [nx, ny, nz];
  for (let r = 0; r < 3; r++) {
    let p0 = c[r];
    for (let k = 0; k < 3; k++) { A[r * 4 + k] = M[r * 3 + k] * d[k]; p0 -= A[r * 4 + k] * n[k] / 2; }
    A[r * 4 + 3] = p0;
  }
  const T = { 0: [Uint8Array, 1, 'getUint8'], 1: [Int32Array, 4, 'getInt32'], 3: [Float32Array, 4, 'getFloat32'], 4: [Int16Array, 2, 'getInt16'] }[type];
  if (!T) throw new Error('Unsupported MGH data type ' + type);
  const data = readTyped(buf, 284, nx * ny * nz, T[0], T[1], T[2], false);
  return { dims: [nx, ny, nz], data, affine: A, slope: 1, inter: 0, voxel: d, format: 'MGH', oriented: good > 0 };
}
