import { Viewer } from './viewer.js';
import { packBundle, unpackBundle } from './core/pack.js';
import { DEFAULTS } from './core/pipeline.js';

const $ = (id) => document.getElementById(id);
const P = new URLSearchParams(location.search);
const DEMO = { bundle: 'demo/mrhead.bulge', free: 'demo/mrhead.free.bulge', t1: 'demo/mrhead.nii.gz', name: 'mrhead.nii.gz', label: 'Demo: MRHead', sub: '3D Slicer’s full-head sample · tap for details', credit: 'MRHead · 3D Slicer sample data · Slicer License' };

const viewer = new Viewer($('gl'));
window.viewer = viewer;

const S = {
  source: 'demo',        // 'demo' | 'own' | 'file'
  name: DEMO.label, sub: '',
  head: null, frames: [], stats: [], freeFrames: [], freeStats: [], meta: {},
  opts: {}, busy: false, workerHasVolume: false, playing: false, t: 0, skull: 'glass',
};

// ---------- readouts, slider, wordmark ----------
const fmtL = (mm3) => (mm3 / 1e6).toFixed(2) + ' L';
function setT(t, fromSlider) {
  S.t = Math.max(0, Math.min(1, t));
  document.documentElement.style.setProperty('--t', S.t.toFixed(4));
  if (!fromSlider) $('t').value = Math.round(S.t * 1000);
  viewer.setT(S.t);
  const st = viewer.statAt(S.t);
  if (st) {
    $('rVol').textContent = fmtL(st.volume);
    $('rOut').textContent = st.free ? 'free' : (st.outside * 100).toFixed(st.outside < 0.1 ? 1 : 0) + '%';
    $('rOutLabel').textContent = st.free ? 'no skull in the way' : 'of cortex outside the skull';
    $('rArea').textContent = Math.round(st.area / 100).toLocaleString() + ' cm²';
    const a0 = S.meta && S.meta.area0;
    $('rAreaLabel').textContent = a0 ? 'surface area, ' + Math.round(100 * st.area / a0) + '% of folded' : 'surface area';
  }
}
$('t').addEventListener('input', (e) => { stopPlay(); setT(e.target.value / 1000, true); });

let playRaf = 0;
function stopPlay() {
  S.playing = false; cancelAnimationFrame(playRaf);
  $('playIcon').setAttribute('d', 'M7 4l14 8-14 8z');
  $('play').setAttribute('aria-label', 'Play the inflation');
}
function startPlay() {
  if (S.busy || !S.frames.length) return;
  if (S.t >= 0.999) setT(0);
  S.playing = true;
  $('playIcon').setAttribute('d', 'M6 4h4v16H6zM14 4h4v16h-4z');
  $('play').setAttribute('aria-label', 'Pause');
  let last = performance.now();
  const dur = 11000;
  const step = (now) => {
    if (!S.playing) return;
    const dt = Math.min(100, now - last); last = now;
    setT(S.t + dt / dur);
    if (S.t >= 1) { stopPlay(); return; }
    playRaf = requestAnimationFrame(step);
  };
  playRaf = requestAnimationFrame(step);
}
$('play').addEventListener('click', () => (S.playing ? stopPlay() : startPlay()));

function segmented(id, fn) {
  const el = $(id);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (id !== 'viewSeg') el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    fn(b.dataset.v);
  });
}
segmented('skullSeg', (v) => setSkull(v));

// "No skull" is not the same run with the skull hidden: it is the brain inflating with nothing in its way.
let freeLoading = null;
async function setSkull(v) {
  S.skull = v;
  viewer.setSkullMode(v);
  if (v !== 'off') { viewer.setSequence('skull'); setT(S.t); return; }
  if (!viewer.has('free') && S.source === 'demo' && !S.busy) {
    if (!freeLoading) {
      freeLoading = (async () => {
        $('whoSub').textContent = 'fetching the no-skull inflation…';
        try {
          const b = await unpackBundle(await fetchWithProgress(P.get('free') || DEMO.free, () => {}));
          if (S.source === 'demo' && !viewer.has('free')) b.freeFrames.forEach((f, k) => pushFrame(f, b.meta.freeStats[k], 'free'));
        } catch (e) { console.error(e); }
        setWho(); freeLoading = null;
      })();
    }
    await freeLoading;
  }
  if (S.skull === 'off' && viewer.has('free')) viewer.setSequence('free');
  setT(S.t);
  window.freeReady = viewer.has('free');
}
segmented('viewSeg', (v) => { viewer.zoomTouched = false; viewer.setView(v); });
segmented('shadeSeg', (v) => viewer.setShade(v));

function setWho() { $('whoName').textContent = S.name; $('whoSub').textContent = S.sub; }
function setBusy(b) { S.busy = b; $('dock').classList.toggle('busy', b); if (b) stopPlay(); }

// ---------- showing a subject ----------
function showSubject(head) {
  S.head = head; S.frames = []; S.stats = []; S.freeFrames = []; S.freeStats = [];
  viewer.setSubject(head);
}
function pushFrame(frame, stat, which = 'skull') {
  if (which === 'free') { S.freeFrames.push(frame); S.freeStats.push(stat); } else { S.frames.push(frame); S.stats.push(stat); }
  viewer.addFrame(frame, stat, which);
}

async function loadBundleBuffer(buf, label, sub) {
  const b = await unpackBundle(buf);
  showSubject({ quant: b.meta.quant, centre: b.meta.centre, brainTri: b.brainTri, curv: b.curv, skullPos: b.skullPos, skullTri: b.skullTri });
  b.frames.forEach((f, k) => pushFrame(f, b.meta.stats[k]));
  if (b.freeFrames) b.freeFrames.forEach((f, k) => pushFrame(f, b.meta.freeStats[k], 'free'));
  S.meta = b.meta;
  if (S.skull === 'off' && viewer.has('free')) viewer.setSequence('free');
  S.name = label || b.meta.label || 'Saved bulge'; S.sub = sub ?? (b.meta.credit || '');
  setWho(); aboutStats();
  setT(0);
}

async function fetchWithProgress(url, onP) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Could not fetch ' + url + ' (' + r.status + ')');
  const total = +r.headers.get('content-length') || 0;
  if (!r.body || !total) return await r.arrayBuffer();
  const reader = r.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onP(got / total); }
  const out = new Uint8Array(got); let o = 0; for (const c of chunks) { out.set(c, o); o += c.length; }
  return out.buffer;
}

async function loadDemo() {
  $('loading').hidden = false;
  try {
    const buf = await fetchWithProgress(P.get('bundle') || DEMO.bundle, (p) => { $('loadBar').style.width = (p * 100).toFixed(0) + '%'; });
    $('loadMsg').textContent = 'Unpacking';
    await loadBundleBuffer(buf, DEMO.label, DEMO.sub);
    S.source = 'demo'; S.workerHasVolume = false;
    $('loading').hidden = true;
    applyParams();
    window.ready = true;
  } catch (e) {
    console.error(e);
    $('loadMsg').textContent = 'The demo did not load. You can still use your own T1.';
    window.failed = String(e);
  }
}
function applyParams() {
  if (P.get('skull')) { $('skullSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === P.get('skull'))); setSkull(P.get('skull')); }
  if (P.get('view')) viewer.setView(P.get('view'));
  if (P.get('shade')) { viewer.setShade(P.get('shade')); $('shadeSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === viewer.shade)); }
  if (P.get('t')) setT(+P.get('t'));
  if (P.get('play')) startPlay();
}

// ---------- worker ----------
let worker = null;
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = onWorker;
  worker.onerror = (e) => flowError(e.message || 'The worker crashed, probably out of memory.');
  return worker;
}
function killWorker() { if (worker) { worker.terminate(); worker = null; S.workerHasVolume = false; } }

let autoBuild = false, liveStarted = false;
function onWorker(e) {
  const m = e.data;
  if (m.type === 'progress') {
    $('flowBar').style.width = Math.round(m.p * 100) + '%'; $('flowMsg').textContent = m.msg;
  } else if (m.type === 'prepared') {
    S.workerHasVolume = true;
    S.prepared = m;
    if (autoBuild) { autoBuild = false; startBuild(); return; }
    showStep(2);
    const box = $('slices'); box.innerHTML = '';
    for (const im of m.images) {
      const c = document.createElement('canvas'); c.width = im.w; c.height = im.h;
      c.getContext('2d').putImageData(new ImageData(im.data, im.w, im.h), 0, 0);
      box.appendChild(c);
    }
    const v = m.info.voxel.map(x => (+x).toFixed(2)).join(' × ');
    $('s2stats').textContent = `${m.info.format}, ${m.info.dims.join(' × ')} voxels at ${v} mm. Brain ${Math.round(m.stats.brainMl)} mL, cranial cavity ${Math.round(m.stats.cavityMl)} mL. Exits: ${m.exits.length ? m.exits.join(', ') : 'none carved'}.` + (m.info.oriented ? '' : ' No orientation in the header, so axes are assumed to be right, anterior, superior.');
    const notes = [...m.notes];
    if (m.stats.brainMl < 800 || m.stats.brainMl > 1900) notes.push('That brain volume is outside the usual range. Is this a whole-head T1 with the skull still on?');
    $('s2notes').hidden = !notes.length; $('s2notes').textContent = notes.join(' ');
  } else if (m.type === 'head') {
    showSubject(m.head);
    S.meta = { euler: m.head.euler, brainMl: m.head.brainMl, cavityMl: m.head.cavityMl, opts: { ...S.opts } };
    viewer.setSequence('skull');
    S.name = S.pendingName; S.sub = S.pendingSource === 'demo' ? 'recomputed in this tab from the demo T1' : 'your scan · processed on this device'; setWho();
    liveStarted = true;
    $('s3title').textContent = 'Inflating';
  } else if (m.type === 'frame') {
    pushFrame(m.frame, m.stat, m.seq);
    const maxF = (S.opts.maxFrames || DEFAULTS.maxFrames), maxFree = (S.opts.freeFrames || DEFAULTS.freeFrames);
    if (m.seq === 'free') {
      $('s3title').textContent = 'And once more with no skull';
      $('flowBar').style.width = Math.round(92 + 8 * Math.min(1, S.freeFrames.length / maxFree)) + '%';
      $('flowMsg').textContent = 'Inflating freely, for the “No skull” view';
    } else {
      // live: always show the newest frame
      setT(1);
      $('flowBar').style.width = Math.round(70 + 22 * Math.min(1, S.frames.length / maxF)) + '%';
      $('flowMsg').textContent = `Inflating: ${(m.stat.outside * 100).toFixed(0)}% of cortex outside the skull`;
    }
  } else if (m.type === 'done') {
    S.meta.stats = S.stats; S.meta.area0 = m.area0; S.meta.volume0 = m.volume0; S.meta.exits = m.exits;
    setBusy(false); aboutStats();
    $('flow').hidden = true;
    S.source = S.pendingSource || 'own';
    if (S.skull === 'off') viewer.setSequence('free');
    setT(0); startPlay();
    window.done = true;
  } else if (m.type === 'error') {
    flowError(m.message);
  }
}

// ---------- guided flow ----------
function showStep(n) {
  $('flow').hidden = false;
  for (const [i, id] of [[1, 'step1'], [2, 'step2'], [3, 'step3']]) $(id).hidden = i !== n;
  $('stepErr').hidden = true;
  [...$('steps').children].forEach((li, i) => { li.classList.toggle('on', i === n - 1); li.classList.toggle('done', i < n - 1); });
}
function flowError(msg) {
  setBusy(false); killWorker();
  $('flow').hidden = false;
  for (const id of ['step1', 'step2', 'step3']) $(id).hidden = true;
  $('stepErr').hidden = false; $('errMsg').textContent = msg;
}
$('btnOwn').addEventListener('click', () => { showStep(1); });
$('flowClose').addEventListener('click', () => { $('flow').hidden = true; });
$('hideFlow').addEventListener('click', () => { $('flow').hidden = true; });
$('errBack').addEventListener('click', () => showStep(1));
$('who').addEventListener('click', () => { $('about').hidden = false; });
$('aboutClose').addEventListener('click', () => { $('about').hidden = true; });
for (const id of ['flow', 'shop', 'about']) $(id).addEventListener('click', (e) => { if (e.target === $(id)) $(id).hidden = true; });

async function takeFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  if (file.name.toLowerCase().endsWith('.bulge')) {
    try { await loadBundleBuffer(buf, file.name.replace(/\.bulge$/i, ''), 'opened from a .bulge file'); S.source = 'file'; killWorker(); $('flow').hidden = true; startPlay(); }
    catch (e) { flowError(e.message || String(e)); }
    return;
  }
  S.pendingName = file.name.replace(/\.(nii|nii\.gz|mgz|mgh)$/i, ''); S.pendingSource = 'own';
  prepare(buf, file.name);
}
function prepare(buf, name) {
  killWorker();
  setBusy(true); liveStarted = false;
  $('s3title').textContent = 'Reading your scan'; $('flowBar').style.width = '0%'; $('flowMsg').textContent = 'Starting';
  showStep(3);
  getWorker().postMessage({ cmd: 'prepare', buffer: buf, name, opts: S.opts }, [buf]);
}
function startBuild() {
  setBusy(true); liveStarted = false; window.done = false;
  $('s3title').textContent = 'Building surfaces'; showStep(3);
  getWorker().postMessage({ cmd: 'build', opts: S.opts });
}
$('file').addEventListener('change', (e) => { takeFile(e.target.files[0]); e.target.value = ''; });
const drop = $('drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => takeFile(e.dataTransfer.files[0]));
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) { showStep(1); takeFile(e.dataTransfer.files[0]); } });
$('goInflate').addEventListener('click', startBuild);
$('toWorkshop').addEventListener('click', () => { $('flow').hidden = true; openShop(); });

// ---------- workshop ----------
const DIALS = [
  ['Finding brain and skull'],
  ['erodeMm', 'Brain detach', 'mm of erosion that pries the brain loose from scalp and eyes. Raise it if the outline swallows non-brain.', 2, 6, 0.5],
  ['csfShellMm', 'CSF gap', 'mm of fluid left between the brain’s hull and the inner skull.', 1, 5, 0.5],
  ['boneCloseMm', 'Bone sealing', 'Gaps in bone narrower than twice this are closed. Lower it for a leakier skull.', 0, 4, 0.2],
  ['skinMm', 'Skin depth', 'Nothing closer than this to the skin counts as bone.', 1, 6, 0.5],
  ['sealVault', 'Seal the braincase', '2: a shell all round, so the carved exits are the only ways out. 1: top and sides only, the skull base leaks where the scan says. 0: trust the scan everywhere.', 0, 2, 1],
  ['exits', 'Carve the exits', '1 opens the foramen magnum, both orbits and the nose from landmarks found in the scan.', 0, 1, 1],
  ['orbitMm', 'Orbit passage', 'mm radius of the way from the cavity into each eye socket.', 3, 10, 0.5],
  ['noseMm', 'Nose passage', 'mm radius of the way down through the nasal cavity.', 3, 10, 0.5],
  ['Cortex'],
  ['surfMm', 'Mesh spacing', 'mm. Finer keeps more sulci and costs more time and memory.', 1, 2, 0.05],
  ['sulcus', 'Sulcus opening', 'Where between CSF (0) and grey matter (1) the surface is cut. Higher opens the sulci.', 0.4, 0.85, 0.01],
  ['deepFillMm', 'Solid core', 'Everything deeper than this under the hull is treated as solid (ventricles, deep nuclei).', 12, 35, 1],
  ['Inflation'],
  ['push', 'Pressure', 'mm of outward push per step.', 0.1, 0.5, 0.01],
  ['tension', 'Surface tension', 'How hard the surface smooths itself.', 0.1, 0.8, 0.05],
  ['flow', 'Cortex flow', 'How eagerly crowded cortex slides toward the exits. 0 turns the sliding off, and the bulges stretch instead.', 0, 1, 0.05],
  ['areaTarget', 'Area kept', 'The surface stops growing at this multiple of its folded area. 1 is area-preserving.', 0.7, 2, 0.05],
  ['margin', 'Bone clearance', 'mm kept between cortex and bone.', 0.5, 1.6, 0.1],
  ['freeSteps', 'No-skull smoothing', 'Steps of free inflation for the “No skull” view.', 100, 1500, 50],
];
const SEG_KEYS = ['erodeMm', 'csfShellMm', 'boneCloseMm', 'skinMm', 'sealVault', 'hullCloseMm', 'neckCutMm', 'exits', 'orbitMm', 'noseMm', 'magnumMm'];
let shopVals = {};
function buildShop() {
  const box = $('dials'); box.innerHTML = '';
  for (const d of DIALS) {
    if (d.length === 1) { const h = document.createElement('h3'); h.textContent = d[0]; box.appendChild(h); continue; }
    const [key, label, hint, min, max, step] = d;
    const def = +DEFAULTS[key];
    const cur = key in S.opts ? +S.opts[key] : def;
    shopVals[key] = cur;
    const el = document.createElement('div'); el.className = 'dial';
    el.innerHTML = `<label><span>${label}</span><output>${cur}</output></label><input type="range" min="${min}" max="${max}" step="${step}" value="${cur}" aria-label="${label}"><small>${hint}</small>`;
    const inp = el.querySelector('input'), out = el.querySelector('output');
    inp.addEventListener('input', () => { shopVals[key] = +inp.value; out.textContent = inp.value; });
    box.appendChild(el);
  }
}
function openShop() { buildShop(); $('about').hidden = true; $('shop').hidden = false; }
$('openShop').addEventListener('click', openShop);
$('shopClose').addEventListener('click', () => { $('shop').hidden = true; });
$('shopReset').addEventListener('click', () => { S.opts = {}; buildShop(); });
$('shopRun').addEventListener('click', async () => {
  const next = {};
  for (const k in shopVals) if (shopVals[k] !== +DEFAULTS[k]) next[k] = shopVals[k];
  const segChanged = SEG_KEYS.some(k => (next[k] ?? DEFAULTS[k]) !== (S.opts[k] ?? DEFAULTS[k]));
  S.opts = next;
  $('shop').hidden = true;
  if (S.workerHasVolume && worker) {
    if (segChanged) {
      setBusy(true); autoBuild = true;
      $('s3title').textContent = 'Finding brain and skull again'; $('flowBar').style.width = '0%'; showStep(3);
      worker.postMessage({ cmd: 'resegment', opts: S.opts });
    } else startBuild();
  } else if (S.source === 'demo') {
    // recompute the demo from its T1, in this tab
    setBusy(true); $('s3title').textContent = 'Fetching the demo T1'; $('flowBar').style.width = '0%'; $('flowMsg').textContent = 'a few MB'; showStep(3);
    try {
      const buf = await fetchWithProgress(DEMO.t1, (p) => { $('flowBar').style.width = (p * 100).toFixed(0) + '%'; });
      S.pendingName = DEMO.label; S.pendingSource = 'demo';
      autoBuild = true; prepare(buf, DEMO.name);
    } catch (e) { flowError(e.message || String(e)); }
  } else {
    flowError('The original scan is no longer in memory. Pick the T1 again and the workshop settings will be used.');
  }
});

// ---------- about / save ----------
function aboutStats() {
  const m = S.meta || {}; const bits = [];
  if (S.head) bits.push(`${(S.head.curv.length / 1000).toFixed(0)}k cortex vertices, ${S.frames.length} keyframes`);
  if (m.euler !== undefined) bits.push(`Euler characteristic ${m.euler}`);
  if (m.brainMl) bits.push(`brain ${Math.round(m.brainMl)} mL in a ${Math.round(m.cavityMl)} mL cavity`);
  if (m.exits && m.exits.length) bits.push('exits: ' + m.exits.join(', '));
  $('aboutStats').textContent = bits.length ? 'Showing now: ' + bits.join(' · ') + '.' : '';
}
$('saveBulge').addEventListener('click', async () => {
  if (!S.head || !S.frames.length || S.busy) return;
  const btn = $('saveBulge'); btn.textContent = 'Packing…';
  try {
    if (S.skull !== 'off' && S.source === 'demo' && !viewer.has('free')) { const keep = S.skull; await setSkull('off'); await setSkull(keep); }
    const meta = { label: S.name, credit: S.source === 'demo' ? DEMO.credit : '', quant: S.head.quant, centre: S.head.centre, stats: S.stats, freeStats: S.freeStats, area0: S.meta.area0, euler: S.meta.euler, brainMl: S.meta.brainMl, cavityMl: S.meta.cavityMl, exits: S.meta.exits, opts: S.meta.opts };
    const bytes = await packBundle({ meta, brainTri: S.head.brainTri, curv: S.head.curv, frames: S.frames, freeFrames: S.freeFrames.length ? S.freeFrames : undefined, skullPos: S.head.skullPos, skullTri: S.head.skullTri });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = (S.name.replace(/[^\w.-]+/g, '_') || 'brain') + '.bulge';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } finally { btn.textContent = 'Save this as a .bulge file'; }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') for (const id of ['flow', 'shop', 'about']) $(id).hidden = true;
  if (e.key === ' ' && e.target === document.body) { e.preventDefault(); S.playing ? stopPlay() : startPlay(); }
});

// tell the viewer how much of the screen the top bar and the dock cover
function measure() { viewer.setInsets(document.querySelector('.top').offsetHeight, $('dock').offsetHeight * 0.82); }
new ResizeObserver(measure).observe($('dock'));
window.addEventListener('resize', measure);
measure();

setWho();
loadDemo();
