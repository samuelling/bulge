import { Viewer } from './viewer.js';
import { packBundle, unpackBundle } from './core/pack.js';
import { DEFAULTS } from './core/pipeline.js';
import { FaceRig } from './face.js';
import { Lab, under } from './lab.js';
import { APP, save, buzz, awake, settings, ready, fetched, memo } from './app.js';

const $ = (id) => document.getElementById(id);
const P = new URLSearchParams(location.search);
const DEMO = { bundle: 'demo/mrhead.bulge', torn: 'demo/mrhead.faceless.bulge', free: 'demo/mrhead.free.bulge', t1: 'demo/mrhead.nii.gz', name: 'mrhead.nii.gz', label: 'Demo: MRHead', sub: '3D Slicer’s full-head sample · tap for details', credit: 'MRHead · 3D Slicer sample data · Slicer License' };

const viewer = new Viewer($('gl'));
window.viewer = viewer;

const S = {
  source: 'demo',        // 'demo' | 'own' | 'file'
  name: DEMO.label, sub: '',
  head: null, frames: [], stats: [], pair: null, freeFrames: [], freeStats: [], meta: {},
  opts: {}, busy: false, workerHasVolume: false, playing: false, t: 0, skull: 'bone',
};

// ---------- readouts, slider, wordmark ----------
const fmtL = (mm3) => (mm3 / 1e6).toFixed(2) + ' L';
function setT(t, fromSlider) {
  S.t = Math.max(0, Math.min(1, t));
  document.documentElement.style.setProperty('--t', S.t.toFixed(4));
  if (!fromSlider) $('t').value = Math.round(S.t * 1000);
  viewer.setT(S.t); if (viewer.tear === undefined) $('tear').value = Math.round(100 * (0.16 + 0.84 * S.t ** 0.8));
  const st = viewer.statAt(S.t);
  if (st) {
    $('rVol').textContent = fmtL(st.volume);
    $('rOut').textContent = st.free ? 'free' : (st.outside * 100).toFixed(st.outside < 0.1 ? 1 : 0) + '%';
    $('rOutLabel').textContent = st.free ? (S.pair ? 'cerebrum only, two halves' : 'no skull in the way') : 'of cortex outside the skull';
    $('rArea').textContent = Math.round(st.area / 100).toLocaleString() + ' cm²';
    const a0 = st.free && S.pair ? S.freeStats[0].area : S.meta && S.meta.area0;
    $('rAreaLabel').textContent = a0 ? 'surface area, ' + Math.round(100 * st.area / a0) + '% of folded' : 'surface area';
  }
}
$('t').addEventListener('input', (e) => { stopPlay(); setT(e.target.value / 1000, true); feel(); });
// in the hand (iPhone): a soft knock for every bit that is squeezed out, harder the more brain is outside, and a click where the area is back to 100%
let felt = 0;
function feel() {
  const k = Math.round(S.t * 40), mark = $('tick').hidden ? NaN : +document.documentElement.style.getPropertyValue('--mark'), was = felt; if (k === was) return; felt = k; const st = viewer.statAt(S.t);
  if ((was / 40 - mark) * (k / 40 - mark) < 0) buzz('rigid', 0.9); else buzz('soft', st && !st.free ? 0.2 + 1.6 * st.outside : 0.25);
}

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
  const dur = 13000;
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
  if (v !== 'off') { viewer.setSequence('skull'); setMark(); setT(S.t); showApart(); lab.surfaceChanged(); return; }
  if (!viewer.has('free') && S.source === 'demo' && !S.busy) {
    if (!freeLoading) {
      freeLoading = (async () => {
        $('whoSub').textContent = 'fetching the no-skull inflation…';
        try {
          const buf = await fetchWithProgress(P.get('free') || DEMO.free, () => {}); if (S.source === 'demo') await addFree(buf);
        } catch (e) { console.error(e); }
        setWho(); freeLoading = null;
      })();
    }
    await freeLoading;
  }
  if (S.skull === 'off' && viewer.has('free')) viewer.setSequence('free');
  setMark(); setT(S.t); showApart(); lab.surfaceChanged();
  window.freeReady = viewer.has('free');
}
// the no-skull run of a demo head comes in a file of its own
async function addFree(buf) { const head = S.head, b = await unpackBundle(buf); if (S.head !== head || viewer.has('free')) return; takePair(b.pair); b.freeFrames.forEach((f, k) => pushFrame(f, b.meta.freeStats[k], 'free')); }
// With no skull the two hemispheres are separate, and can be pulled apart as far as the callosum lets them.
function takePair(pair) { S.pair = pair || null; if (pair) viewer.setPair(pair); }
function showApart() { $('apartRow').hidden = !viewer.pair || !!viewer.puppet && cam.over; }
function setApart(a, fromSlider) { viewer.setApart(a); document.documentElement.style.setProperty('--a', viewer.apart.toFixed(4)); if (!fromSlider) $('apart').value = Math.round(1000 * viewer.apart); }
$('apart').addEventListener('input', (e) => setApart(e.target.value / 1000, true));
// The demo again with its face torn off. Only for the demo: on your own scan it is a workshop dial.
let facing = 'face';
segmented('faceSeg', async (v) => {
  if (v === facing || S.busy) return;
  const t = S.t, was = facing; facing = v; stopPlay();
  $('whoSub').textContent = v === 'torn' ? 'tearing the face off…' : 'putting the face back…';
  try {
    const buf = await fetchWithProgress(v === 'torn' ? DEMO.torn : DEMO.bundle, () => {});
    if (facing !== v || S.source !== 'demo' || S.busy) return;
    await loadBundleBuffer(buf, DEMO.label, v === 'torn' ? 'face torn off · tap for details' : DEMO.sub);
    await setSkull(S.skull); setT(t);
  } catch (e) { console.error(e); facing = was; setWho(); showFace(); }
  window.faced = v;
});
function showFace() { $('faceSeg').hidden = S.source !== 'demo' || !!(window.lab && lab.on); $('faceSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === facing)); }
segmented('viewSeg', (v) => { viewer.zoomTouched = false; viewer.setView(v); });
segmented('shadeSeg', (v) => viewer.setShade(v));

function setWho() { $('whoName').textContent = S.name; $('whoSub').textContent = S.sub; }
function setBusy(b) { S.busy = b; if (b) setMark(); $('dock').classList.toggle('busy', b); awake('scan', b); if (!b) memo.set('bulge.busy', null); if (b) stopPlay(); }

// ---------- showing a subject ----------
function showSubject(head) {
  S.head = head; S.frames = []; S.stats = []; S.pair = null; S.freeFrames = []; S.freeStats = [];
  viewer.setSubject(head); showApart();
}
// mark where the area-preserving part of the run ends and the overinflation begins
function setMark() {
  const st = S.stats, k = st.findIndex(s => s.over), on = k > 0 && viewer.active === 'skull' && !S.busy;
  $('tick').hidden = $('same').hidden = !on; $('endLabel').innerHTML = on ? 'over<i>inflated</i>' : 'inflated';
  if (on) document.documentElement.style.setProperty('--mark', ((k - 1) / (st.length - 1)).toFixed(4));
  fitEnds();
}
// the two words under the slider must not run into each other: "overinflated" gives way first
function fitEnds() {
  const e = $('same').parentNode, meet = () => { const a = $('same').getBoundingClientRect(); return a.width > 0 && a.right > $('endLabel').getBoundingClientRect().left - 8; };
  e.classList.remove('tight', 'tighter'); if (meet()) e.classList.add('tight'); if (meet()) e.classList.add('tighter');
}
function pushFrame(frame, stat, which = 'skull') {
  if (which === 'free') { S.freeFrames.push(frame); S.freeStats.push(stat); } else { S.frames.push(frame); S.stats.push(stat); }
  viewer.addFrame(frame, stat, which);
}

async function loadBundleBuffer(buf, label, sub) {
  const b = await unpackBundle(buf);
  showSubject({ quant: b.meta.quant, centre: b.meta.centre, origin: b.meta.origin, brainTri: b.brainTri, curv: b.curv, skullPos: b.skullPos, skullTri: b.skullTri, exitsAt: b.meta.exitsAt, who: b.who, when: b.when });
  b.frames.forEach((f, k) => pushFrame(f, b.meta.stats[k]));
  takePair(b.pair);
  if (b.freeFrames) b.freeFrames.forEach((f, k) => pushFrame(f, b.meta.freeStats[k], 'free'));
  S.meta = b.meta;
  if (S.skull === 'off' && viewer.has('free')) viewer.setSequence('free');
  S.name = label || b.meta.label || 'Saved bulge'; S.sub = sub ?? (b.meta.credit || '');
  setWho(); aboutStats();
  setT(0); viewer.grow(); setMark(); showApart();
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
    // somebody may have gone straight into the lab, or picked a scan of their own, while this was on its way
    if (S.head || S.busy) { $('loading').hidden = true; window.ready = true; return; }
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
function applyFlags() {
  if (P.get('fx')) { viewer.lockFx = true; viewer.fx = +P.get('fx'); }
  if (P.get('still')) viewer.throb = false;
  if (P.get('jiggle')) { viewer.jiggle.strength = Math.max(0, Math.min(2.5, +P.get('jiggle') || 0)); viewer.jiggle.on = viewer.jiggle.strength > 0; }
}
function applyParams() {
  if (P.get('skull')) { $('skullSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === P.get('skull'))); setSkull(P.get('skull')); }
  if (P.get('view')) viewer.setView(P.get('view'));
  if (P.get('shade')) { viewer.setShade(P.get('shade')); $('shadeSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === viewer.shade)); }
  if (P.get('t')) setT(+P.get('t'));
  if (P.get('apart')) setApart(+P.get('apart'));
  if (P.get('tear')) { viewer.tear = +P.get('tear'); $('tear').value = 100 * viewer.tear; }
  if (P.get('over')) $('camSeg').querySelector('[data-v=over]').click();
  if (P.get('cam')) startCam();
  if (P.get('play') || (!location.search && !viewer.still && !lab.on)) setTimeout(() => { if (S.t === 0 && !S.busy && !lab.on && $('flow').hidden && $('about').hidden) startPlay(); }, 1100);
}

// ---------- your face drives the skull ----------
const cam = new FaceRig($('camVid'), $('cam'), (msg, f) => { $('camMsg').textContent = msg || ''; $('camBarBox').hidden = f === undefined || f >= 1; if (f !== undefined) $('camBar').style.width = (f * 100).toFixed(0) + '%';
  // once it has your face, the picture of you has done its work: where it would be in the way (.slim) it fades, and comes back if you stay out of sight
  clearTimeout(camTimer); const c = $('camBox').classList; if (!msg !== c.contains('settled')) camTimer = setTimeout(() => c.toggle('settled', !msg), msg ? 1200 : 1400); });
let camTimer = 0;
// on a phone or tablet, and in the app, the camera gets a slim row of buttons instead of a box: the skull is the main event
function camLook() { const slim = camWanted && (APP || matchMedia('(max-width: 759px), (hover: none)').matches); $('camBox').classList.toggle('slim', slim); document.body.classList.toggle('camSlim', slim); measure(); }
window.cam = cam; let camWanted = false, camFolded = false, camRefused = false;
$('camMsg').addEventListener('click', () => { if (APP && camRefused) settings(); });
function showOver() { const on = cam.on && cam.over && camWanted; $('cam').hidden = !on; $('camTear').hidden = !cam.over; $('camBox').classList.toggle('wearing', cam.over); showApart(); }
// how much skin is gone follows the inflation until this is touched
$('tear').addEventListener('input', (e) => { viewer.tear = e.target.value / 100; });
async function startCam() {
  // on a phone the lab's panel would sit where your face goes
  if (!camWanted && lab.on && under() && !document.body.classList.contains('labFolded')) { lab.fold(true); camFolded = true; }
  camWanted = true; awake('camera', true); $('camBox').classList.remove('settled'); $('camBox').hidden = $('viewSeg').hidden = false; camLook(); $('btnCam').classList.add('on'); $('btnCam').setAttribute('aria-pressed', 'true');
  try { await cam.start(); if (camWanted && cam.on) { viewer.setPuppet(cam.p); $('viewSeg').hidden = true; showOver(); } } catch (e) { camWanted = false; awake('camera', false); camRefused = e.name === 'NotAllowedError'; $('btnCam').classList.remove('on'); $('btnCam').setAttribute('aria-pressed', 'false'); }
}
function stopCam() { if (camFolded && lab.on) lab.fold(false); camFolded = false; camWanted = false; awake('camera', false); cam.stop(); viewer.setPuppet(null); showOver(); $('camBox').hidden = true; camLook(); $('viewSeg').hidden = false; $('btnCam').classList.remove('on'); $('btnCam').setAttribute('aria-pressed', 'false'); }
$('btnCam').addEventListener('click', () => (camWanted ? stopCam() : startCam()));
$('camStop').addEventListener('click', stopCam);
$('camCentre').addEventListener('click', () => cam.recentre());
segmented('camSeg', (v) => { cam.over = v === 'over'; showOver(); });
// the camera goes off whenever the page is out of sight
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (cam.on) cam.stop(); } else if (camWanted && !cam.on) startCam(); });

// ---------- worker ----------
let worker = null;
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = onWorker;
  worker.onerror = (e) => flowError(e.message || 'The worker crashed, probably out of memory.');
  return worker;
}
function killWorker() { if (worker) { worker.terminate(); worker = null; S.workerHasVolume = false; lab.lost(); } }

let autoBuild = false, liveStarted = false;
function onWorker(e) {
  const m = e.data;
  if (m.type === 'lab') { lab.heard(m); return; }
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
    S.name = S.pendingName; S.sub = S.pendingSource === 'demo' ? 'recomputed on this device from the demo T1' : 'your scan · processed on this device'; setWho();
    liveStarted = true;
    $('s3title').textContent = 'Inflating';
  } else if (m.type === 'pair') {
    takePair(m.pair);
  } else if (m.type === 'frame') {
    pushFrame(m.frame, m.stat, m.seq);
    const maxF = (S.opts.maxFrames || DEFAULTS.maxFrames) + DEFAULTS.overFrames, maxFree = (S.opts.freeFrames || DEFAULTS.freeFrames);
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
    S.meta.stats = S.stats; S.meta.area0 = m.area0; S.meta.volume0 = m.volume0; S.meta.exits = m.exits; S.head.who = m.who; S.head.when = m.when;
    setBusy(false); aboutStats();
    $('flow').hidden = true;
    S.source = S.pendingSource || 'own'; facing = 'face'; showFace();
    if (S.skull === 'off') viewer.setSequence('free');
    setT(0); viewer.grow(); setMark(); showApart(); if (!lab.subjectReady()) startPlay();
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
for (const id of ['who', 'mark']) $(id).addEventListener('click', () => { $('about').hidden = false; });
$('aboutClose').addEventListener('click', () => { $('about').hidden = true; });
for (const id of ['flow', 'shop', 'about']) $(id).addEventListener('click', (e) => { if (e.target === $(id)) $(id).hidden = true; });

async function takeFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  if (file.name.toLowerCase().endsWith('.bulge')) {
    try { await loadBundleBuffer(buf, file.name.replace(/\.bulge$/i, ''), 'opened from a .bulge file'); S.source = 'file'; showFace(); killWorker(); $('flow').hidden = true; startPlay(); }
    catch (e) { flowError(e.message || String(e)); }
    return;
  }
  S.pendingName = file.name.replace(/\.(nii|nii\.gz|mgz|mgh)$/i, ''); S.pendingSource = 'own';
  prepare(buf, file.name);
}
function prepare(buf, name) {
  killWorker();
  setBusy(true); liveStarted = false; memo.set('bulge.busy', name);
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
  ['exits', 'Carve the exits', '1 opens the foramen magnum, both orbits, the nose and the ears from landmarks found in the scan.', 0, 1, 1],
  ['orbitMm', 'Orbit passage', 'mm radius of the way from the cavity into each eye socket.', 3, 10, 0.5],
  ['noseMm', 'Nose passage', 'mm radius of the way down through the nasal cavity.', 3, 10, 0.5],
  ['deface', 'Tear the face off', '1 shears the face from an intact skull, as defacing does to a scan. The eyes go with it.', 0, 1, 1],
  ['earMm', 'Ear passage', 'mm radius of the way out through each ear canal. 0 leaves the ears shut.', 0, 9, 0.5],
  ['backMm', 'Holes at the back', 'mm radius of two holes cut behind the visual cortex, one for each half. No skull has these. 0 leaves the back whole.', 0, 18, 1],
  ['evenShading', 'Even out shading', '1 corrects the coil’s bright and dim zones before anything else reads the scan.', 0, 1, 1],
  ['boneStrict', 'Bone threshold', 'How dark counts as bone: 0 as dark as fluid, 0.5 halfway to gray matter.', 0, 0.5, 0.05],
  ['faceCloseMm', 'Face mending', 'Holes in the facial bones narrower than twice this are filled.', 0, 6, 0.4],
  ['vaultSmoothMm', 'Vault smoothing', 'mm of smoothing on the braincase. The face is left alone.', 0, 8, 0.5],
  ['Cortex'],
  ['surfMm', 'Mesh spacing', 'mm. Finer keeps more sulci and costs more time and memory.', 1, 2, 0.05],
  ['sulcus', 'Sulcus opening', 'Where between CSF (0) and gray matter (1) the surface is cut. Higher opens the sulci.', 0.4, 0.85, 0.01],
  ['areaCap', 'Fold limit', 'Sulci are cut only as deep as keeps the folded area in proportion to the head. Higher keeps deeper folds, which may knot up. 0 is no limit.', 0, 1.6, 0.05],
  ['deepFillMm', 'Solid core', 'Everything deeper than this under the hull is treated as solid (ventricles, deep nuclei).', 12, 35, 1],
  ['Inflation'],
  ['push', 'Pressure', 'mm of outward push per step.', 0.1, 0.5, 0.01],
  ['tension', 'Surface tension', 'How hard the surface smooths itself.', 0.1, 0.8, 0.05],
  ['flow', 'Cortex flow', 'How eagerly crowded cortex slides toward the exits. 0 turns the sliding off, and the bulges stretch instead.', 0, 1, 0.05],
  ['areaTarget', 'Area kept', 'The first part of the run ends at this multiple of the folded area. 1 is area-preserving.', 0.7, 2, 0.05],
  ['over', 'Overinflation', 'Then the bulges swell until the surface reaches this multiple of its folded area. 1 stops at the mark.', 1, 2.4, 0.05],
  ['round', 'Roundness', 'How hard the free bulges pull themselves round while they swell.', 0, 4, 1],
  ['iron', 'Stiffness', 'How hard pleats are ironed out of the free bulges.', 0, 6, 1],
  ['sag', 'Sag', 'mm per step a free bulge sinks under its own weight.', 0, 0.15, 0.005],
  ['margin', 'Bone clearance', 'mm kept between cortex and bone.', 0.5, 1.6, 0.1],
  ['split', 'Split the hemispheres', '1 takes off cerebellum and brainstem and inflates each hemisphere on its own in the “No skull” view. 0 leaves the brain in one piece.', 0, 1, 1],
  ['freeSteps', 'No-skull smoothing', 'Steps of free inflation for the “No skull” view.', 100, 1500, 50],
];
const SEG_KEYS = ['erodeMm', 'csfShellMm', 'boneCloseMm', 'skinMm', 'sealVault', 'hullCloseMm', 'neckCutMm', 'exits', 'orbitMm', 'noseMm', 'magnumMm', 'earMm', 'backMm', 'deface', 'evenShading', 'boneStrict', 'boneEdgeMm', 'faceCloseMm', 'plateMm', 'vaultCloseMm', 'vaultSmoothMm'];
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
    flowError(S.source === 'lab' ? 'The lab’s demo head comes ready-made, without its scan. The workshop needs a T1: pick one, and these settings will be used on it.' : 'The original scan is no longer in memory. Pick the T1 again and the workshop settings will be used.');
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
    const meta = { label: S.name, credit: S.source === 'demo' ? DEMO.credit : S.meta.credit || '', quant: S.head.quant, centre: S.head.centre, origin: S.head.origin, stats: S.stats, freeStats: S.freeStats, area0: S.meta.area0, euler: S.meta.euler, brainMl: S.meta.brainMl, cavityMl: S.meta.cavityMl, exits: S.meta.exits, exitsAt: S.head.exitsAt, opts: S.meta.opts };
    const bytes = await packBundle({ meta, brainTri: S.head.brainTri, curv: S.head.curv, who: S.head.who, when: S.head.when, frames: S.frames, freeFrames: S.freeFrames.length ? S.freeFrames : undefined, pair: S.pair || undefined, skullPos: S.head.skullPos, skullTri: S.head.skullTri });
    await save(bytes, (S.name.replace(/[^\w.-]+/g, '_') || 'brain') + '.bulge');
  } finally { btn.textContent = 'Save this as a .bulge file'; }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') for (const id of ['flow', 'shop', 'about']) $(id).hidden = true;
  if (e.key === ' ' && e.target === document.body) { e.preventDefault(); S.playing ? stopPlay() : startPlay(); }
});

// tell the viewer how much of the screen the top bar and the dock cover
const lab = new Lab({ viewer, S, $, worker: getWorker, fetchWithProgress, loadBundleBuffer, addFree, setT, setApart, stopPlay, showFace, measure: () => measure(),
  pickSkull: (v) => { $('skullSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === v)); return setSkull(v); },
  // leaving the lab while its own demo head is on show brings the first head back
  demoBack: async () => {
    if (S.source !== 'lab') return; const head = S.head; $('whoSub').textContent = 'fetching the first head…';
    try { const buf = await fetchWithProgress(DEMO.bundle, () => {}); if (S.head !== head || lab.on) return setWho(); await loadBundleBuffer(buf, DEMO.label, DEMO.sub); S.source = 'demo'; facing = 'face'; showFace(); setApart(0); viewer.resetView(); await setSkull(S.skull); setT(0.4); } catch (e) { console.error(e); setWho(); }
  } });
window.lab = lab;
function measure() { fitEnds(); const p = lab.space(), row = document.body.classList.contains('camSlim') && innerWidth < 600 ? $('camBox').offsetHeight + 4 : 0; viewer.setInsets(document.querySelector('.top').offsetHeight + row, $('dock').offsetHeight * 0.82 + p.bottom, p.right, p.left); }
{ const o = new ResizeObserver(measure); o.observe($('dock')); o.observe($('camBox')); }
window.addEventListener('resize', () => { camLook(); });
measure();

// the MEGAzine mark takes its bow after 30 seconds of use: seconds in which it was on the screen, with the page in view and a head to look
// at. If somebody is pointing at it just then, or has a finger on the page, it waits for them
{
  const mark = $('mega'); let used = 0, held = false;
  window.addEventListener('pointerdown', () => { held = true; }, true); for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, () => { held = false; }, true);
  const clock = setInterval(() => {
    if (document.hidden || !window.ready || !mark.getClientRects().length || ++used < 30 || held || mark.matches(':hover, :focus-visible')) return;
    clearInterval(clock); mark.classList.add('gone');
  }, 1000);
}

$('lic').addEventListener('toggle', async () => { const p = $('lic').querySelector('pre'); if ($('lic').open && !p.textContent) p.textContent = await fetch('licenses.txt').then(r => r.text()).catch(() => 'They did not load.'); });

// in the app, scans also arrive from Files, Mail or AirDrop ("Open in Bulge"), and the system may stop the page when a scan needs too much memory
window.bulgeOpen = async (list) => {
  try { const files = await fetched(list); if (lab.on && lab.key === 'own') lab.takeFiles(files); else { if (lab.on) lab.close(); showStep(1); takeFile(files[0]); } } catch (e) { flowError(e.message || String(e)); }
};
if (P.has('crashed') && memo.get('bulge.busy')) { const what = memo.get('bulge.busy'); memo.set('bulge.busy', null); setTimeout(() => flowError(`The system stopped Bulge while it was working on ${what}, most likely because it ran out of memory. Close other apps and try again. A computer has more room: linglab.org/bulge does the same there.`), 600); }

setWho(); applyFlags();
// ?lab goes straight to the fMRI lab, without fetching the first head for nothing (?lab=prf, glm, tutorial, or a step from 1 to 4), and
// ?tutorial=faces, view or own into one chapter of its tutorial
if (P.has('lab') || P.has('tutorial')) { $('loading').hidden = true; window.ready = true; lab.open(P.has('tutorial') ? 'tutorial' : P.get('lab'), P.get('tutorial')); } else loadDemo();
ready();
