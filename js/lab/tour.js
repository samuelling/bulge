// The tutorial: somebody walking you through the lab. Each step sets the scene, says one thing, points at one control, and
// waits until you have used it, or does it for you if you ask. The lab underneath stays live, so all of it is the real thing.
import { GLM_DEFAULTS, PRF_DEFAULTS } from '../fmri/defaults.js';
import { num } from './charts.js';
import { download } from './files.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const seen = (e) => !!e && e.getClientRects().length > 0;
const find = (sel) => (sel ? [...document.querySelectorAll(sel)].find(seen) : null);
const press = (sel) => { const e = find(sel); if (!e || e.disabled) return false; e.click(); return true; };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const many = (n) => n.toLocaleString('en-US');
const touch = () => !matchMedia('(hover: hover)').matches;

// ---------- event files ----------
// the events of the demo's first localizer run, as the example to look at and to take home
const RUN1 = [[11.995, 'faces'], [35.988, 'scenes'], [59.996, 'bodies'], [83.989, 'houses'], [107.997, 'objects'], [131.989, 'scrambled'], [155.998, 'scrambled'], [179.99, 'bodies'], [203.999, 'objects'], [227.991, 'faces'], [252, 'houses'], [275.992, 'scenes']];
export const saveExample = () => download('onset\tduration\ttrial_type\n' + RUN1.map(([t, n]) => `${t}\t16\t${n}`).join('\n') + '\n', 'sub-01_task-faces_run-1_events.tsv', 'text/tab-separated-values');
const table = (n) => `<table class="evt"><thead><tr><th>onset</th><th>duration</th><th>trial_type</th></tr></thead><tbody>${RUN1.slice(0, n).map(([t, k]) => `<tr><td>${t}</td><td>16</td><td>${k}</td></tr>`).join('')}<tr class="more"><td colspan="3">${RUN1.length - n} more rows</td></tr></tbody></table>`;
const RULES = '<ul><li><b>onset</b>: when it started, in seconds from the first volume in the file. If you dropped the first few volumes, count from the first one you kept.</li><li><b>duration</b>: how long it lasted, in seconds. 0 for something brief.</li><li><b>trial_type</b>: the condition, spelled the same way in every run.</li></ul><p>Rest doesn’t get a row. Tabs, commas or spaces between the columns all work, and extra columns are ignored.</p>';
const EXAMPLE = '<button type="button" class="mini" data-do="evExample">Save this example</button>';
// the same explanation, for the place where people hand in their own files
export const eventHelp = (open) => `<details class="evHelp"${open ? ' open' : ''}><summary>What goes in an event file?</summary><p>A plain text table, one file per run, one row per event:</p>${table(3)}${RULES}<p>A <code>modulation</code> column scales each event up or down, for parametric designs. FSL’s three-column files work too: one file per condition, named after it.</p><p>${EXAMPLE}</p></details>`;

// ---------- what is said ----------
// at: the lab step that has to be open (from: that it starts from). pose: how the head is held. veil: true hides the map, 'ask' hides it until you have done
// your bit. look: what a phone has room to show besides the words (panel, brain, spot or none), and then once you
// are done. only: nothing but the words, on any screen. foot: whether the lab's own button for moving on is there. then: what to
// look at once you are done.
const FACES = [
  { at: 1, pose: 'folded', veil: true, loads: true, look: ['panel', 'brain'], title: 'What happened in the scanner', text: 'Someone lay in a scanner and watched blocks of pictures: faces, houses, bodies, objects, scenes, scrambled pictures. Every 2 seconds the scanner took one blurry 3D picture of blood oxygen all over the brain. A run is a film of 156 of those, and there are four runs.',
    ask: 'Press <b>Localizer</b> to load them.', point: '[data-do="pick:glm"]', done: (L) => L.key === 'glm' && !!L.D, after: 'All four runs are in. The brain on show is the same person’s, with the skull off.' },
  { at: 2, pose: 'folded', veil: true, look: ['panel'], title: 'Hold still, please', point: '#mShift', text: 'fMRI compares each spot in the brain with itself over time. If the head moves, that spot is suddenly a different piece of brain, like a security camera that got bumped. So every picture is first shifted and turned back into place. These curves show how far each one had to go: here, less than half a millimeter.' },
  { at: 2, pose: 'folded', veil: true, look: ['panel'], title: 'Blurry on top of sharp', point: '#mCheck', text: 'The functional pictures are blurry, so they’re laid over a sharp scan of the same head, the T1, like a weather map over a street map. The line is the edge of the white matter, as the sharp scan has it. Check the middle first: the bright, butterfly-shaped pools of fluid should sit inside their outline. They do.' },
  { at: 3, pose: 'folded', veil: true, look: ['only'], title: 'The event file', text: () => `<p>Now the computer has to know what was on the screen, and when. That’s all an event file is: one row per block, with its start, its length and its name. This is the top of the one for run 1:</p>${table(4)}<p>${EXAMPLE}</p>` },
  { at: 3, pose: 'folded', veil: true, look: ['panel'], title: 'A guess for every kind of picture', point: '#dm', text: 'The event file turns into this. Time runs down, and each column with a color is a guess: a spot that cared only about faces would follow the faces column. Blood is slow, so every block shows up late and smeared out, like thunder after lightning.' },
  { at: 3, pose: 'folded', veil: true, foot: true, look: ['none'], title: 'Fit it', text: (L) => `The fit works like a sound engineer with one fader per column. For each of ${many(L.D?.nv || 33528)} voxels, it finds the settings whose mix comes closest to what the scanner recorded there.`,
    ask: (L) => `Press <b>Fit ${L.D?.runs.length || 4} runs</b>.`, point: '.labFoot .primary', enter: (L, T) => { T.mem.was = L.R.glm; }, done: (L, T) => !!L.R.glm && L.R.glm !== T.mem.was && !!L.R.con, after: 'Done. Every voxel now has a setting for every kind of picture. Time to look at them.' },
  { at: 4, pose: 'open', veil: 'ask', look: ['panel', 'brain'], title: 'Where does anything happen?', text: 'The easy question first: where does looking at a picture, any picture, make a difference? The brain has been blown up a little and pulled apart, so that nothing can hide in a fold. You’re looking at it from below.',
    ask: 'Press <b>Anything</b>.', point: (L) => preset(L, 'Anything'), enter: (L, T) => { T.mem.was = L.R.con; }, done: (L, T) => L.conName() === 'Anything' && L.R.con !== T.mem.was, after: 'Mostly the back of the brain, which is where vision lives. True, but it says nothing about faces.' },
  { at: 4, pose: 'open', look: ['panel', 'brain'], title: 'Weigh the cat', text: 'To weigh a cat, you step on the scale holding it, step on again without it, and subtract. A contrast is the same trick: faces minus houses, objects and scenes.',
    ask: 'Press <b>Faces</b>.', point: (L) => preset(L, 'Faces'), enter: (L, T) => { T.mem.was = L.R.con; }, done: (L, T) => L.conName() === 'Faces' && L.R.con !== T.mem.was, after: 'What’s left responds more to faces than to the rest. Blue is the other way round: it prefers houses, objects and scenes.' },
  { at: 4, pose: 'open', look: ['panel'], title: 'How sure is sure?', text: (L) => `That was ${many(L.R.con?.nv || 33528)} tests at once. It’s like handing out that many lottery tickets: some win by luck. At p&nbsp;&lt;&nbsp;.001 you’d expect about ${Math.round((L.R.con?.nv || 33528) / 1000)} lucky voxels.`,
    ask: (L, T) => (T.mem.low ? 'Now press <b>Bonferroni</b>.' : 'Press <b>p&nbsp;&lt;&nbsp;.001</b>.'), point: (L, T) => (T.mem.low ? '[data-do="thr:bonf"]' : '[data-do="thr:p001"]'), done: (L, T) => { if (L.auto === 'p001') T.mem.low = true; return T.mem.low && L.auto === 'bonf'; }, show: (L, T) => { if (!T.mem.low) press('[data-do="thr:p001"]'); setTimeout(() => press('[data-do="thr:bonf"]'), T.mem.low ? 0 : 1100); }, after: 'Bonferroni raises the bar until even one lucky voxel, anywhere, is unlikely. Only the strongest patches clear it.' },
  { at: 4, pose: 'open', spot: true, look: ['panel', 'spot'], title: 'Ask one spot', text: 'Every color on this brain stands for a measured signal. The table under <b>Peaks</b> lists the strongest patches, strongest first.',
    ask: 'Press the first row, <b>right FFA</b>.', point: '#peaks tbody tr', done: (L) => L.spot?.p?.beta?.length > 0, after: (L) => aboutSpot(L) },
  { at: 4, pose: 'open', spot: true, look: ['brain'], title: 'Now put the skull back', text: 'The same map works on a brain that’s still in its head.',
    ask: 'Press <b>Bone</b>.', point: '#skullSeg [data-v="bone"]', done: (L) => L.viewer.skullMode === 'bone' && L.viewer.surface === 'skull', after: 'The face area has been squeezed out through the back of the skull, which no textbook will show you. Drag the slider to push it in and out.<br><br>And that’s a whole fMRI analysis: hold the head still, line it up, predict, fit, subtract, set the bar.' },
];
const VIEW = [
  { at: 1, pose: 'shut', veil: true, loads: true, look: ['panel', 'brain'], title: 'Radar and ripples', text: 'This time the person stared at a dot in the middle of the screen. Around it, a wedge swept round like a radar beam, and rings spread and shrank like ripples.',
    ask: 'Press <b>Retinotopy</b> to load the runs.', point: '[data-do="pick:prf"]', done: (L) => L.key === 'prf' && !!L.D, after: 'Two runs of rings, two of wedges. You’re behind the head, because the back of the brain is where vision lives.' },
  { at: 3, pose: 'shut', veil: true, look: ['panel'], title: 'The stadium wave', point: '#stimPic', text: 'This is what was on the screen. Every bit of visual cortex answers to its own patch of it. Which patch? Think of a stadium wave: if you know when it started and how fast it goes round, you can tell where people sit from the moment they stand up.' },
  { at: 3, pose: 'out', foot: true, veil: 'busy', look: ['none', 'brain'], title: 'One circle per voxel', text: 'The fit gives every voxel a soft circle on the screen: its population receptive field, or pRF. It tries 2,000 places and sizes, keeps the one whose predicted signal matches best, and fine-tunes it from there.',
    ask: (L) => `Press <b>Fit ${many(L.D?.nv || 14634)} voxels</b> and watch the map fill in.`, point: '.labFoot .primary', skip: 'Use the ready-made fit', enter: (L, T) => { T.mem.was = L.R.prf; }, done: (L, T) => T.mem.skip || (!!L.R.prf && L.R.prf !== T.mem.was && !L.R.partial), show: (L, T) => { T.mem.skip = true; }, after: (L, T) => (T.mem.skip ? 'This map was fitted earlier, by the same code.' : 'That was a real fit, done in this tab. No server helped.') },
  { at: 4, pose: 'out', look: ['brain'], title: 'Which way it looks', point: '#labKey', enter: (L) => { L.st.view.map = 'angle'; }, text: 'The color says in which direction from the dot each spot looks: match it to the wheel. The left half of the brain sees the right half of the world, and the right half sees the left.' },
  { at: 4, pose: 'out', look: ['panel', 'brain'], title: 'How far out it looks', text: 'The very middle of your view, the part you’re reading this with, gets far more cortex than its share. It’s like a city map on which your own street takes up half the page.',
    ask: 'Press <b>Eccentricity</b>.', point: '[data-do="set:view.map=ecc"]', done: (L) => L.st.view.map === 'ecc', after: 'Dark is the middle of the view, yellow the edge. The middle sits at the very back of the brain, and the edges lie further forward.' },
  { at: 4, pose: 'out', spot: true, look: ['brain', 'spot'], title: 'One spot’s view', text: 'Every colored spot has a circle of its own, and a signal that it was read from.',
    ask: () => `${touch() ? 'Tap' : 'Click'} any <b>colored spot</b> on the brain.`, done: (L) => !!L.spot?.p?.p, show: (L) => { const m = L.R.prf.r2[L.viewer.surface]; let b = 0, top = 0; for (let i = 0; i < m.length; i++) if (m[i] > top) { top = m[i]; b = i; } L.at(b, true); }, after: (L) => aboutField(L) },
  { at: 4, pose: 'out', look: ['panel'], title: 'Ask it backwards', text: 'So far: pick some cortex, see where it looks. Now the other way: pick a place in the view, see which cortex is looking there.',
    ask: () => `${touch() ? 'Drag a finger over' : 'Move over'} the round field under <b>Point at the visual field</b>.`, point: '#aim', enter: (L, T) => { T.mem.was = L.aims; }, done: (L, T) => L.aims !== T.mem.was, show: (L) => { L.aims = (L.aims || 0) + 1; L.aim = { x: -4, y: 2, r: 0.05 * L.R.prf.far }; L.show(); setTimeout(() => { L.aim = null; L.show(); }, 2600); }, after: 'The cortex that lights up is the cortex that sees that place. Try the left side, then the right: it jumps from one half of the brain to the other.' },
  { at: 4, pose: 'out', film: true, look: ['panel', 'brain'], title: 'Watch it happen', text: 'Everything so far came out of one thing: a signal that rises and falls on time. Here it is.',
    ask: 'Press <b>Play the scan on the cortex</b>.', point: '[data-do="film"]', enter: (L) => { L.st.view.film = 0; }, done: (L) => !!L.film && !L.film.waiting, after: 'As the ring spreads on the screen, a wave of activity runs across the cortex, about 5 seconds late. The whole map was read from waves like this one.' },
];
const OWN = [
  { from: 1, look: ['only'], title: 'Three kinds of files', text: '<ul><li><b>A T1</b>: the sharp scan of the head, as .nii, .nii.gz or .mgz.</li><li><b>Functional runs</b> of the same person, as .nii or .nii.gz.</li><li><b>An event file for each run</b>: a small table of what happened when.</li></ul><p>To map receptive fields, bring the stimulus instead of events. Nothing gets uploaded: the files are read in this tab and stay there.</p>' },
  { from: 1, look: ['only'], title: 'What goes in an event file', text: () => `<p>Plain text, one row per event:</p>${table(3)}${RULES}<p>${EXAMPLE}</p>` },
  { from: 1, look: ['only'], title: 'Names that find each other', text: '<p>If your files have BIDS names, each event file finds its own run:</p><pre>sub-01_task-faces_run-1_<b>bold.nii.gz</b>\nsub-01_task-faces_run-1_<b>events.tsv</b></pre><p>With other names, you pick the pairs from a menu. A .json file next to the run supplies the TR and the slice times. Without one, the TR comes from the run’s own header, so check it.</p>' },
  { from: 1, look: ['panel'], title: 'The T1 goes first', free: true, text: 'Results get painted on your own cortex, so the lab has to build that first. It finds the brain, shows you the cut, and inflates it. That takes a minute or two.',
    ask: (L) => (L.key === 'own' ? 'Press <b>Load your T1</b>.' : 'Press <b>Your own runs</b>, then <b>Load your T1</b>.'), point: (L) => (L.key === 'own' ? '.labBody [data-do="t1"]' : '[data-do="pick:own"]'), done: (L) => L.S.source === 'own' && !!L.S.workerHasVolume, after: 'That’s your head, with the cortex still folded up inside. The scan stays in memory for as long as this tab is open.' },
  { from: 1, foot: (L) => L.key === 'own', look: ['panel'], title: 'Then the runs and their events', free: true, text: () => (touch() ? 'Choose' : 'Drop') + (touch() ? ' them all at once.' : ' them in together.') + ' Each run then shows its TR, the event file it was given, and how many events and conditions were found in it. If something’s off, it shows here and not three steps later.',
    ask: (L) => (L.S.source === 'own' && L.S.workerHasVolume ? (touch() ? 'Choose your runs and event files.' : 'Drop in your runs and event files.') : 'The place for them opens up once your T1 is in.'), point: '.labBody .drop', done: (L) => L.key === 'own' && !!(L.own?.runs.length || L.D), then: '.labBody .runs', after: (L) => (L.own?.runs.length ? 'Check each run’s TR and events, then press <b>Line them up</b>.' : 'They’re in, and lined up.') },
  { foot: (L) => L.key === 'own', look: ['panel'], title: 'Line up, fit, compare', text: '<p><b>Line them up</b> corrects the head motion and fits the runs to your T1. Check that the bright ventricles sit inside their outline.</p><p>Then press <b>Fit</b>, and the names in your event files turn into buttons: a plus for what you want to see, a minus for what you want to take away. The face area chapter goes through all of this on the demo.</p>' },
];
export const CHAPTERS = {
  faces: { name: 'Find the face area', what: 'A general linear model from start to finish: which cortex cares about faces?', tag: 'GLM', set: 'glm', steps: FACES },
  view: { name: 'Map a visual field', what: 'Receptive fields: which bit of cortex watches which bit of the screen?', tag: 'pRF', set: 'prf', steps: VIEW },
  own: { name: 'Use your own scans', what: 'Which files you need, what goes in an event file, and where to put them.', tag: 'Files', set: null, steps: OWN },
};
const preset = (L, name) => { const i = L.presets().findIndex(p => p.name === name); return `[data-do="preset:${i}"]`; };
function aboutSpot(L) {
  const p = L.spot?.p; if (!p?.beta?.length) return 'Press a row of the table, or click any colored spot, to see its signal.';
  const b = p.beta.slice().sort((x, y) => y.b - x.b), r = L.D.regions, q = r ? r.at[L.spot.surface][L.spot.v] : 0, name = q ? r.names[q - 1] : '', faces = b[0].name === 'faces', pc = (v) => num(v, 1) + '%';
  return `${/FFA/.test(name) ? 'This is the <b>fusiform face area</b>. ' : name ? `This is the <b>${esc(name)}</b>. ` : ''}${b[0].b < 0.05 ? 'No kind of picture raises its signal by much.' : `${cap(esc(b[0].name))} raise its signal by ${pc(b[0].b)}, ${b[1].b > 0.75 * b[0].b ? `with ${esc(b[1].name)} close behind at ${pc(b[1].b)}` : `and nothing else does so by more than ${pc(b[1].b)}`}.`} ${faces ? 'The white outline is where the people who made the dataset put it by hand, with other software.' : 'For the face area, try the first row of the table.'}`;
}
function aboutField(L) {
  const p = L.spot?.p; if (!p?.p) return 'Click another colored spot to see its circle.';
  const ok = p.r2 >= 0.1, e = Math.hypot(p.p.x, p.p.y); if (!ok) return 'No circle explains this spot very well. Try one well inside the colored part.';
  return `Its circle sits ${e < 0.35 ? 'right on the dot' : `${num(e, 1)}° from the dot`}. In the plot, gray is what was measured and pink is what that circle predicts. It accounts for ${Math.round(100 * p.r2)}% of the ups and downs.`;
}

// ---------- how it runs ----------
export class Tour {
  constructor(lab) { this.L = lab; this.ch = null; this.n = 0; this.ok = false; this.mem = {}; this.job = 0; this.posed = null; try { this.past = JSON.parse(localStorage.getItem('bulge.tutorial') || '{}'); } catch (e) { this.past = {}; } }
  get on() { return this.L.mode === 'tour' && !!this.ch; }
  get step() { return CHAPTERS[this.ch].steps[this.n]; }
  get at() { return this.step.at || null; }
  // whether the map is to be kept back for now
  get veil() { if (!this.on) return false; const v = this.step.veil; return v === true || (v === 'ask' && !this.ok) || (v === 'busy' && !this.ok && !this.L.R.partial); }
  get away() { const s = this.step, L = this.L; return this.ready && !!s.at && !L.busyMsg && !(s.ask && this.ok) && (L.step !== s.at || (!s.loads && L.key !== CHAPTERS[this.ch].set)); }
  note(k) { this.past = { ...this.past, seen: 1, ...(k ? { [k]: 1 } : {}) }; try { localStorage.setItem('bulge.tutorial', JSON.stringify(this.past)); } catch (e) { /* private window */ } }

  menu() {
    return `<h2>Tutorial</h2><p>Real scans, the real controls, one step at a time. Pick one:</p><div class="cards">${Object.entries(CHAPTERS).map(([k, c]) => `<button type="button" class="pickCard" data-do="tour:${k}"><b>${c.name}${this.past[k] ? '<i class="did" title="Done before">✓</i>' : ''}</b><span>${c.what}</span><em>${c.tag} · ${c.steps.length} steps${c.set ? ' · about 3 minutes' : ''}</em></button>`).join('')}</div><p class="fine">You can leave at any step and carry on by yourself: everything stays where it is.</p>`;
  }
  // an offer on arrival, gone as soon as somebody finds their own way
  hello() { return this.past.seen || this.quiet || this.L.key === 'own' ? '' : '<div class="hello"><p><b>First time here?</b> The tutorial walks you through a real analysis in about three minutes.</p><button type="button" class="mini" data-do="mode:tour">Show me</button><button type="button" class="ico s" data-do="tour:hush" aria-label="No thanks">×</button></div>'; }

  async start(ch, n = 0) {
    const L = this.L; this.ch = ch; this.n = n; this.ready = false; this.ok = false; this.posed = null; this.note(); L.mode = 'tour'; clearInterval(this.timer); this.timer = setInterval(() => this.tick(), 120); L.render(); this.render();
    const my = ++this.job; while (L.busyMsg && my === this.job) await new Promise(r => setTimeout(r, 120)); if (my !== this.job || !this.on) return;
    // everything as it came out of the box, so that what is said is also what happens
    L.stopFilm(true); L.dropSpot(); if (CHAPTERS[ch].set) { L.ask = null; Object.assign(L.st.view, { map: 'angle', r2: 0.12, half: false, near: 0, farther: 0, fade: false, byHand: false, test: 't', show: 'stat', min: 0, neg: true, rois: true, run: 0, dm: 0 }); L.st.glm = { ...GLM_DEFAULTS }; L.st.prf = { ...PRF_DEFAULTS }; } await this.enter(n);
  }
  async enter(n) {
    const L = this.L, C = CHAPTERS[this.ch], my = ++this.job; this.n = n; const s = this.step; this.ready = false; this.ok = false; this.acted = false; this.wish = 0; this.mem = {}; this.said = '';
    if (!s.spot) L.dropSpot(); if (!s.film) L.stopFilm(true); L.aim = null; if (s.at || (s.from && !(L.key === 'own' && L.D))) L.step = s.at || s.from; this.render();
    // (came here sideways, or picked something else in between)
    if (C.set && !s.loads && L.key !== C.set) { await L.demo(C.set); if (my !== this.job || !this.on) return; if (s.at) L.step = s.at; }
    if (C.set && L.key === C.set) { L.ask = null; if (C.set === 'glm' ? L.R.con : L.R.prf) L.what = C.set; await this.pose(s.pose); if (my !== this.job || !this.on) return; }
    if (s.enter) s.enter(L, this); this.ready = true; if (!s.ask) this.ok = true; else if (s.done(L, this)) this.ok = true;
    L.show(); L.render(); if (L.body) L.body.scrollTop = 0; this.render(); this.aimAt(); setTimeout(() => { if (my === this.job && this.on) this.aimAt(); }, 500);   // (once the drawings have their size)
  }
  // how the head is held. Only when it changes, so that turning it yourself is not undone at every step
  async pose(p) {
    const L = this.L, V = L.viewer; if (!p || p === this.posed || L.S.source !== 'lab') return; this.posed = p; L.stopPlay(); L.swells = (L.swells || 0) + 1;
    if (p === 'folded') { await L.pickSkull('off'); L.setApart(0); L.setT(0); V.turn('three'); } else if (p === 'shut') { await L.pickSkull('bone'); L.setT(0); V.turn('back'); }
    else if (p === 'open') { await L.pickSkull('off'); V.hinge('back'); V.turn('below'); this.ease(2600, () => L.S.t, 0.82, v => L.setT(v)); this.ease(2600, () => V.apart || 0, 0.5, v => L.setApart(v)); } else if (p === 'out') { await L.pickSkull('bone'); V.turn('back'); this.ease(3200, () => L.S.t, 0.68, v => L.setT(v)); }
  }
  // (gives way at once when somebody takes the slider)
  ease(ms, get, b, set) { const a = get(), p = this.posed; if (this.L.viewer.still || Math.abs(a - b) < 0.01) return set(b); const t0 = performance.now(); let last = a; const go = (now) => { if (this.posed !== p || Math.abs(get() - last) > 0.004) return; const f = Math.min(1, (now - t0) / ms), w = f * f * (3 - 2 * f); set(a + (b - a) * w); last = get(); if (f < 1) requestAnimationFrame(go); }; requestAnimationFrame(go); }
  tick() {
    const L = this.L; if (!L.on || !this.on) return this.quit(); if (!this.ready) return; const s = this.step;
    if (s.ask && !this.ok && !L.busyMsg && s.done(L, this)) { this.ok = this.acted = true; if (s.loads) { this.posed = null; this.pose(s.pose); } if (s.at && L.step !== s.at && !s.foot) L.step = s.at; L.show(); L.render(); this.render(); this.aimAt(); return; }
    // (asked to do it, and the thing to press may not be there yet)
    if (this.wish && !this.ok && !L.busyMsg) { this.wish = press(this.say(s.point)) ? 0 : this.wish - 1; if (!this.on) return; }
    const now = this.words(); if (now !== this.said) { this.render(); if (!this.away) this.aimAt(); } else this.mark();
  }
  // the panel has been redrawn: keep up with it
  sync() { if (this.on && this.ready && this.words() !== this.said) this.render(); else this.mark(); }
  say(v) { return typeof v === 'function' ? v(this.L, this) : v; }
  // what the card says right now, to notice when it has to be redrawn
  words() { const s = this.step; return [this.ch, this.n, this.ready, this.ok, this.away, !!this.L.busyMsg, this.L.err, s.ask && this.ready ? this.say(this.ok ? s.after : s.ask) : ''].join('|'); }
  render() {
    const L = this.L, box = L.el.querySelector('.coach'); if (!box) return; const on = this.on, B = document.body.classList; B.toggle('tourOn', on); for (const k of ['panel', 'brain', 'spot', 'none', 'only']) B.remove('look-' + k); box.hidden = !on; if (!on) { box.innerHTML = ''; this.mark(); return; }
    const C = CHAPTERS[this.ch], s = this.step, N = C.steps.length, end = this.n === N - 1, task = !!s.ask && !this.ok, away = this.away, had = box.contains(document.activeElement); this.said = this.words();
    B.add('look-' + (L.err || away ? 'panel' : task || !s.look[1] ? s.look[0] : s.look[1])); box.classList.toggle('acted', this.acted); const b = (d, l, c = '') => `<button type="button" class="${c}" data-do="tour:${d}">${l}</button>`, body = this.say(s.text);
    let act = ''; if (L.err) act = `<p class="coachAsk">${esc(L.err)}</p>`; else if (away) act = '<p class="coachAsk">This step is about another page of the lab.</p>'; else if (task && L.busyMsg) act = '<p class="coachAsk wait">One moment…</p>'; else if (task && this.ready) act = `<p class="coachAsk">${this.say(s.ask)}</p>`; else if (s.ask && this.ok) act = `<p class="coachDone">${this.say(s.after)}</p>`;
    const go = away ? b('here', 'Take me back', 'go') : task && !s.free ? (this.ready && !L.busyMsg ? b('show', s.skip || 'Do it for me') : '') : end ? b('end', 'Finish', 'go') : b('next', 'Next', 'go'), more = end && !task && !away ? `<p class="coachMore">Next up:</p><div class="coachNext">${Object.entries(CHAPTERS).filter(([k]) => k !== this.ch).map(([k, c]) => b(k, c.name)).join('')}</div>` : '';
    box.innerHTML = `<div class="coachTop"><span>${C.name}</span><i>${this.n + 1} of ${N}</i><button type="button" class="ico s" data-do="tour:end" aria-label="Leave the tutorial">×</button></div><h2>${s.title}</h2><div class="coachText">${/^</.test(body) ? body : `<p>${body}</p>`}</div>${act}${more}<div class="coachFoot">${this.n ? b('back', 'Back') : ''}<span></span>${go}</div>`;
    if (end && this.ok) this.note(this.ch); if (had) (box.querySelector('.go') || box.querySelector('[data-do="tour:show"]') || box).focus({ preventScroll: true }); this.mark();
  }
  // the ring round the thing to press. The panel is redrawn often, so this is looked up afresh every time
  mark() { const s = this.on ? this.step : null, e = s && this.ready && !this.away && !this.L.busyMsg ? find(this.say(s.ask && this.ok ? s.then : s.point)) : null, t = e && (e.closest('.drop') || e); if (this.ring && this.ring !== t) this.ring.classList.remove('tourPoint', 'press'); if (t) { t.classList.add('tourPoint'); t.classList.toggle('press', !!s.ask && !this.ok); } this.ring = t; return t; }
  // bring it into view inside the panel
  aimAt() { const t = this.mark(), b = this.L.body; if (!t || !b || !b.contains(t)) return; const r = t.getBoundingClientRect(), q = b.getBoundingClientRect(); if (r.top >= q.top + 4 && r.bottom <= q.bottom - 4) return; b.scrollTo({ top: Math.max(0, b.scrollTop + r.top - q.top - Math.max(8, (q.height - r.height) / 2)), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  click(v) {
    const L = this.L; if (v === 'hush') { this.note(); return L.render(); } if (CHAPTERS[v]) return this.start(v); if (v === 'end') { this.quit(); return L.render(); } if (!this.ch) return;
    if (v === 'next') return this.n < CHAPTERS[this.ch].steps.length - 1 && this.enter(this.n + 1); if (v === 'back' && this.n) { this.posed = null; return this.enter(this.n - 1); } if (v === 'here') { this.posed = null; return this.enter(this.n); }
    if (v === 'show') { const s = this.step; if (s.show) s.show(L, this); else this.wish = 25; return this.tick(); }
  }
  // leave everything as it is, and step aside
  quit() { clearInterval(this.timer); this.job++; const was = this.ch; this.ch = null; this.posed = null; this.L.viewer.hinge(null); if (this.L.mode === 'tour') this.L.mode = 'steps'; this.render(); if (was && this.L.on) { this.L.show(); } }
}
