// Sorting out a handful of dropped files: which are scans, which say what happened during which scan.
export const kindOf = (name) => { const n = name.toLowerCase(); return /\.nii(\.gz)?$/.test(n) ? 'nii' : /\.npy$/.test(n) ? 'npy' : /\.json$/.test(n) ? 'json' : /\.(tsv|csv|txt|1d)$/.test(n) ? 'text' : 'other'; };
export const stem = (name) => name.replace(/\.(nii\.gz|nii|npy|json|tsv|csv|txt|1d)$/i, '');
// sub-01_task-faces_run-2_bold -> { sub: '01', task: 'faces', run: '2' }
export const parts = (name) => { const o = {}; for (const m of stem(name).matchAll(/(?:^|_)(sub|ses|task|acq|dir|run)-([^_]+)/g)) o[m[1]] = m[1] === 'run' ? String(+m[2] || m[2]) : m[2]; return o; };
// what tells the runs apart: sub-01_task-faces_run-1_bold and sub-01_task-faces_run-2_bold become run-1 and run-2
export function shortNames(names) {
  const cut = names.map(n => stem(n).replace(/_(bold|epi|func)$/i, '').split('_')); if (cut.length < 2) return cut.map(c => c.filter(p => !/^(sub|ses)-/.test(p)).join(' ') || c.join('_')); let a = 0; while (cut.every(c => c.length > a + 1 && c[a] === cut[0][a])) a++; let b = 0; while (cut.every(c => c.length - b > a + 1 && c[c.length - 1 - b] === cut[0][cut[0].length - 1 - b])) b++;
  const out = cut.map(c => c.slice(a, c.length - b).join(' ').replace(/\btask-/, '')); return new Set(out).size === names.length ? out : names.map(stem);
}
// how well a side file fits a run: -1 when they disagree about anything both of them say
export function fits(side, run) { const a = parts(side), b = parts(run); let s = 0; for (const k in a) { if (b[k] === undefined) return -1; if (a[k] !== b[k]) return -1; s++; } if (s) return s; const x = stem(side).toLowerCase().replace(/[_-]?(events|onsets|stim|apertures?)$/, ''), y = stem(run).toLowerCase().replace(/[_-]?(bold|func|epi)$/, ''); return x && (y === x || y.startsWith(x) || x.startsWith(y)) ? 0.5 : 0; }

// BIDS-style tables with a header (onset, duration, trial_type), or bare onset / duration / weight columns
export function readEvents(text, name) {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#')); if (!rows.length) throw new Error(name + ' is empty.'); const top = rows[0], sep = top.includes('\t') ? '\t' : top.includes(';') ? ';' : top.includes(',') ? ',' : /\s+/, cut = (l) => l.split(sep).map(v => v.trim().replace(/^"|"$/g, '')), head = cut(top).map(v => v.toLowerCase());
  // (where spreadsheets write 0,5 for a half, they put semicolons between the columns)
  const num = (v) => (v === undefined || v === '' || v === 'n/a' ? NaN : +(sep === ',' ? v : v.replace(',', '.')));
  if (head.every(v => num(v) === num(v))) { const label = stem(name).replace(/^.*[_/]/, ''); return rows.map(cut).map(c => ({ onset: num(c[0]), duration: num(c[1]) || 0, weight: c[2] === undefined ? 1 : num(c[2]), name: label })).filter(e => e.onset === e.onset); }
  const on = head.indexOf('onset'), du = head.indexOf('duration'), ty = ['trial_type', 'condition', 'name', 'stim_type', 'event_type', 'type'].map(k => head.indexOf(k)).find(i => i >= 0) ?? -1, we = ['modulation', 'weight', 'amplitude'].map(k => head.indexOf(k)).find(i => i >= 0) ?? -1; if (on < 0) throw new Error(`${name} has no “onset” column, so I cannot tell when anything happened.`);
  return rows.slice(1).map(cut).map(c => ({ onset: num(c[on]), duration: du < 0 ? 0 : num(c[du]) || 0, name: ty < 0 ? 'event' : c[ty], ...(we >= 0 && num(c[we]) === num(c[we]) ? { weight: num(c[we]) } : {}) })).filter(e => e.onset === e.onset && e.name && e.name !== 'n/a');
}

// what a run's events add up to, and the slips that are easy to make. secs: how long the run lasts
const clock = (s) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`, many = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
export function aboutEvents(ev, secs) {
  if (!ev.length) return { text: '', warn: '' }; const names = new Set(ev.map(e => e.name)).size, end = Math.max(...ev.map(e => e.onset + e.duration)), last = Math.max(...ev.map(e => e.onset)), late = secs ? ev.filter(e => e.onset >= secs).length : 0; let warn = '';
  if (late && last > 20 * secs && last / 1000 <= secs) warn = `The last event starts at ${Math.round(last).toLocaleString('en-US')} s, but the run lasts ${Math.round(secs)} s. Are the times in milliseconds? They are read as seconds.`;
  else if (late) warn = `${late === ev.length ? 'All the events start' : late === 1 ? '1 event starts' : late + ' events start'} after the run has ended (${clock(secs)}) and ${late === 1 ? 'counts' : 'count'} for nothing. Is this the right file, with times in seconds?`;
  else if (names > 6 && names > 0.7 * ev.length) warn = `${many(names, 'name')} for ${many(ev.length, 'event')}: nearly every event is a condition of its own, so there is little to compare. Give events of one kind the same name.`;
  return { text: `${many(ev.length, 'event')}, ${many(names, 'condition')}${secs && !late ? `, the last ends at ${clock(end)} of ${clock(secs)}` : ''}`, warn };
}

export function readNpy(buf, name) {
  const u = new Uint8Array(buf), dv = new DataView(buf); if (u[0] !== 0x93 || String.fromCharCode(...u.slice(1, 6)) !== 'NUMPY') throw new Error(name + ' is not a NumPy .npy file.'); const v1 = u[6] === 1, len = v1 ? dv.getUint16(8, true) : dv.getUint32(8, true), o = v1 ? 10 : 12, h = new TextDecoder().decode(u.slice(o, o + len)), type = /'descr':\s*'([^']+)'/.exec(h)?.[1] || '', fortran = /'fortran_order':\s*True/.test(h), shape = (/'shape':\s*\(([^)]*)\)/.exec(h)?.[1] || '').split(',').map(s => parseInt(s, 10)).filter(v => v === v), n = shape.reduce((a, b) => a * b, 1);
  const T = { b1: Uint8Array, u1: Uint8Array, i1: Int8Array, u2: Uint16Array, i2: Int16Array, u4: Uint32Array, i4: Int32Array, f4: Float32Array, f8: Float64Array }[type.slice(1)]; if (!T || type[0] === '>') throw new Error(`${name} holds “${type}” numbers, which this page does not read. Save it as uint8 or float32.`); return { data: new T(buf.slice(o + len, o + len + n * T.BYTES_PER_ELEMENT)), shape, fortran };
}
// a film of the screen, one picture per volume, boiled down to its different pictures on a 64-wide grid or smaller. deg: from the middle to the left or right edge
export function readApertures({ data, shape, fortran }, frames, deg, name) {
  const dims = shape.filter(v => v > 1); if (dims.length !== 3) throw new Error(`${name} should be a stack of pictures: height × width × volumes.`); const t = dims.indexOf(frames); if (t < 0) throw new Error(`${name} is ${dims.join(' × ')}, but the run has ${frames} volumes. One picture per volume is needed.`);
  const [a, b] = [0, 1, 2].filter(k => k !== t), H = dims[a], W = dims[b], str = fortran ? [1, dims[0], dims[0] * dims[1]] : [dims[1] * dims[2], dims[2], 1], q = Math.max(1, Math.ceil(Math.max(W, H) / 64)), w = Math.floor(W / q), h = Math.floor(H / q); let top = 0; for (let i = 0; i < data.length; i += 7) top = Math.max(top, Math.abs(data[i])); if (!top) throw new Error(name + ' is blank all the way through.');
  const seen = new Map(), pics = [], order = []; for (let f = 0; f < frames; f++) { const p = new Uint8Array(w * h); let any = 0; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let s = 0; for (let y = 0; y < q; y++) for (let x = 0; x < q; x++) s += Math.abs(data[f * str[t] + (j * q + y) * str[a] + (i * q + x) * str[b]]); p[j * w + i] = Math.round(255 * Math.min(1, s / (q * q * top))); any |= p[j * w + i] > 8; } if (!any) { order.push(-1); continue; } const key = String.fromCharCode(...p); if (!seen.has(key)) { seen.set(key, pics.length); pics.push(p); } order.push(seen.get(key)); }
  const fr = new Uint8Array(pics.length * w * h); pics.forEach((p, k) => fr.set(p, k * w * h)); const u = 2 * deg / w; return { stim: { w, h, x: Array.from({ length: w }, (_, i) => (i + 0.5) * u - deg), y: Array.from({ length: h }, (_, j) => (h / 2 - j - 0.5) * u), frames: fr }, order };
}
export const csv = (rows) => rows.map(r => r.map(v => (typeof v === 'number' ? (Number.isInteger(v) ? v : +v.toFixed(5)) : /[",\n]/.test(v ?? '') ? '"' + String(v).replace(/"/g, '""') + '"' : v ?? '')).join(',')).join('\n') + '\n';
export function download(data, name, type = 'application/octet-stream') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
