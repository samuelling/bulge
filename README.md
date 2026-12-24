# Bulge

Inflate a brain without taking it out of its skull first.

**https://linglab.org/bulge/**

Inflated cortical surfaces in fMRI figures are always made from a skull-stripped brain.
Bulge skips the stripping: the cortex is inflated while the skull, rendered from the same T1,
stays rigid. It unfolds against the bone, and what does not fit leaves through the skull's
openings: both eye sockets, the nose, the ears, the foramen magnum. The slider runs from folded,
through inflated at the brain's own area (marked), to overinflated, where the bulges swell and
stretch like balloons and push the eyeballs out ahead of them.

Choose **No skull** and the same cortex inflates with nothing in its way, FreeSurfer-style.

**fMRI lab** paints functional scans on all of these surfaces: motion correction, alignment, GLM and contrasts,
population receptive fields, seed correlation, all in the tab. See [below](#the-fmri-lab).

The demo runs on an open, named scan (see [`demo/`](demo/README.md)). **Use your T1** runs the
whole pipeline on any whole-head T1 (`.nii`, `.nii.gz`, FreeSurfer `.mgz`) inside the browser
tab; the scan is never uploaded.

## How it works

Everything is plain JavaScript in `js/core/`, and the same code runs in a browser worker and in node.

1. **Read and reorient** (`nifti.js`, `volume.js`). NIfTI-1/2 or MGH, any orientation or voxel
   size, resampled to a 1 mm right-anterior-superior grid.
2. **Shading** (`bias.js`). Receive coils leave the middle of the head up to two or three times
   brighter than the crown. A smooth polynomial field is fitted by alternating between "which
   voxels are white, which are grey" and "what smooth field explains how far each strays from
   its class", and divided out before anything else reads an intensity.
3. **Head, brain, cavity, skull** (`segment.js`). Intensity and morphology only: no atlas, no
   network. The brain is the largest piece of tissue-intensity voxels that survives an erosion.
   The cranial cavity is the brain's hull plus a thin CSF shell. The skull is everything dark
   inside the head that hangs together with the braincase (a T1 cannot tell bone from air, so
   sinuses come out solid), plus a guaranteed shell all round the cavity. The braincase is
   smoothed, thin plates of the face are followed and mended, and nose cartilage is removed.
4. **Exits** (`segment.js`). A 1 mm T1 does not resolve the canals between the cranial cavity
   and the face, so they are carved from landmarks found in the scan: the eyeballs (found as
   a matched pair by a ball-shaped filter) locate the orbits, and a passage is opened from each orbital apex into the cavity; a passage runs from the cribriform plate
   down through the nasal cavity and out the front; another leaves through the roof of each ear
   canal; the foramen magnum is widened to its real
   size and the spine and airway below it are removed.
   If the eyes cannot be found, the sockets go where they sit on other heads, scaled to the
   braincase. If there is no face there at all (a defaced scan) the eyeballs are left out and the
   whole torn front bleeds. The workshop can also tear the face off an intact scan, and cut two holes at the back,
   one behind each occipital pole ("Holes at the back"), which no skull has. The lab's demo head has them, so that its
   visual cortex can come out.
5. **Cortex** (`surface.js`, `topo.js`, `mc.js`). The grey-matter/CSF boundary, grown from one
   voxel by adding only topologically simple points, so the surface has the topology of a
   sphere (Euler characteristic 2) and can unfold without tearing. Marching cubes, then a
   little Taubin smoothing. Sulci are cut only as deep as keeps the folded area in proportion to
   the cavity: a sharp scan otherwise yields more surface than can be worked out through six holes. The surface stops just below the foramen magnum.
6. **Inflation inside the skull** (`inflate.js`, `inflate`). Each step:
   - a push: toward the brain's hull for cortex still down in a sulcus (so facing banks rise
     together instead of through each other), straight at the bone for cortex close to it (so
     the lining cannot creep and crumple), along the normal otherwise;
   - surface tension;
   - a slide along the surface. A Poisson problem on the mesh gives the potential whose
     gradient carries cortex from where it is crowded (against the bone) to where it is thin
     (the bulges), so material flows out through the exits instead of the bulges stretching;
   - a collision test against a signed distance field of the bone.

   Each exit's bulge is tracked and steered toward a fair share of the area, bulges press on
   each other where they meet, and the eyeballs are rigid balls that the orbit bulges push out.
   Holes at the back lie across the stream of cortex that runs down to the foramen magnum, and would be ridden over
   and left again. Their bulges are fed evenly from all round the rim instead, so what sat behind the hole stays at the tip.

   The bulges are only allowed to grow while the surface as a whole is smaller than its folded
   area, so this part ends (the mark on the slider) with the surface back at 100% of that area.
   Area is measured ironed flat: fold-overs count once, and cortex still inside the skull counts
   for the wall it covers, never for more than 1.1 times the inside of the braincase.
7. **Overinflation** (same function). Past the mark the area goal climbs to about one and a half
   times the folded area. The free bulges take nearly all of it, rounding off as they swell.
8. **Inflation with no skull** (`hemi.js`, `inflatePair`). Here the two hemispheres are separate, as anyone who
   uses inflated brains expects. Again no atlas and no network:
   - the sheet between them starts as the plane the head is most symmetric about, and bends to follow the dark
     of the fissure;
   - an arch is fitted to the callosum on that sheet, which gives the brain its own coordinate frame;
   - cerebellum and brainstem come off along a minimum cut between tissue that is surely theirs and tissue that is
     surely cerebrum, where cutting fluid is cheap and white matter dear;
   - each side is grown into a sphere-topology surface of its own, solid where the two were joined, and veins
     (grey voxels too far from any white matter to be cortex) are dropped;
   - each is smoothed and rescaled about its own middle after every step so that its area never changes, and the
     two are kept just clear of each other. Stubs of vessel that would come out as spikes are let down into the surface.

   Set "Split the hemispheres" to 0 in the workshop for the whole brain in one piece.
9. **Viewer** (`viewer.js`, `shaders.js`, `vessels.js`, three.js). Keyframes are interpolated on the slider. The light/dark
   pattern is the folded surface's curvature (gyri light, sulci dark). "Tissue" draws wet, living
   cortex under an operating lamp, with a shadow map and screen-space contact shadows, arteries
   and veins grown as shortest-path trees over the folded surface, bloodshot eyeballs on their
   optic nerves, a pulse, and blood round the exits. "Map" is the grey two-tone map on clean bone.

10. **Pulling the hemispheres apart** (`cords.js`). The second slider parts them along the fissure and swings them open
   toward whoever is looking. The callosum is drawn out between them: a hundred-odd fibres laid over its own outline on
   the scan, each tied to one vertex on either medial wall, with the anterior, posterior and hippocampal commissures
   below it. Every fibre is an elastic rope that thins, clumps with its neighbours, sags and twangs. The small
   commissures are placed from the callosum's frame (and the brightest spot close by), not segmented.
11. **Jiggle** (`jiggle.js`). Turning the view turns the head in the room, and each bulge is filled
    with tissue that has weight: a lattice of 11 to 16 mm cells (10 nodes a side) solved as a soft
    solid in the head's frame at 400 steps a second. Springs along edges and diagonals resist shear and stiffen with
    stretch, a pressure in every cell keeps its volume, internal friction kills short ripples, and
    density and stiffness vary in 20 mm lumps. Nodes near the gate are held; the rest feel the
    turning head's inertial forces (1.25 times life size) and gravity down the screen, slap against
    bone (a distance map of the skull) and press on and stick to neighbouring bulges. The lattice's
    displacement goes to the GPU as a 3D texture and every pass bends the surface with a cubic
    B-spline of it. The local change of area drives the skin: crowded skin wrinkles and darkens,
    pulled skin pales. The folds pressing out through taut skin are a noise pattern, not the
    subject's own gyri. Display only; asleep a few seconds after the last turn; off when the
    system asks for reduced motion.

12. **Webcam** (`face.js`, `jaw.js`). MediaPipe's face landmarker gives head pose, blink, gaze, brow
    and jaw readings at camera rate; a one-euro filter steadies them. The pose is mirrored and applied by
    moving the camera round the head, so the lamp, "down" and the tissue's inertia come out as if the head
    had moved, and the head's own acceleration shoves the tissue too. The first half second sets
    "straight ahead". The lower jaw is separated once per head: the chin is certainly jaw, everything above
    the mouth or behind the ears certainly is not, and in between the skull mesh is parted by a minimum
    cut that is cheap along the mouth crease (about 0.1 s). It hinges 10 mm in front of the ear canal.
    "On my head" (`skin.js`) leaves the live face in the picture. The tracker's 468 points become a sheet with
    depth, laid exactly on the frame they came from. A noisy distance field over the average face says where that
    sheet is torn: eyes first, then nose and mouth, wider as the slider goes up. Whole skin only writes depth, so the
    real pixels show; the skull and what is still inside it are clipped to the hole, muscle fills the gaps,
    and the bulges are drawn in depth in front of the face and cast shadows on it. The skull is brought to the
    person's own mouth height and lip gap, and its lighting to the brightness of their face.
    The camera stops with the button and whenever the page is hidden; no frame leaves the tab.

## The fMRI lab

Four steps (data, line up, model, results), everything at once in the workshop, or a tutorial that walks you through. The
arithmetic is in `js/fmri/`, runs in the same worker as the inflation and in node, and uses no libraries. The panel is
`js/lab.js` with `js/lab/`.

**Tutorial** (`js/lab/tour.js`). Three chapters: find the face area (GLM), map a visual field (pRF), use your own scans. Each
step says one thing, puts a ring round one real control and waits for you to use it, or does it for you. The lab underneath
stays live, so nothing in it is staged, and the map is held back until the step that makes it. The steps are plain data at the
top of the file: change a sentence there and that is the whole job.

**Data.** NIfTI runs, BIDS event tables (`onset`, `duration`, `trial_type`; csv and FSL's three columns work too), JSON
sidecars for the TR and slice times, and for receptive fields either stimulus apertures (`.npy` or NIfTI, one frame per
volume) or a recipe for wedges, rings and bars. BIDS names find each other. Runs are lined up with the T1 that was
inflated, so that has to be loaded in the same visit; a saved `.bulge` holds surfaces but no scan.

### Event files

A plain text table, one file per run and one row per event, named after its run:
`sub-01_task-faces_run-1_events.tsv` goes with `sub-01_task-faces_run-1_bold.nii.gz`.

```
onset	duration	trial_type
11.995	16	faces
35.988	16	scenes
59.996	16	bodies
```

| Column | | What it holds |
| --- | --- | --- |
| `onset` | needed | When it started, in seconds from the first volume in the file. If volumes were dropped from the start, count from the first one kept. |
| `duration` | | How long it lasted, in seconds. 0, or no such column, makes it a brief event, and its percent change is given as if it had lasted a second. |
| `trial_type` | | The condition, spelled the same way in every run. `condition`, `name`, `stim_type`, `event_type` and `type` are read too. |
| `modulation` | | Scales the event up or down, for parametric designs. `weight` and `amplitude` are read too. |

Tabs, commas, semicolons or spaces between the columns all work; other columns are ignored, and so are rows without an onset or
with `n/a` for a name. Rest does not get a row. A file without a header is read as FSL's three columns (onset, duration, weight),
one file per condition, with the condition taken from the last part of the file name. Files whose names do not match a run can be
paired by hand. The lab says what it read from each file, and speaks up when the times look like milliseconds, when events
start after the run has ended, and when nearly every event is a condition of its own.

### How it works

**Line up** (`align.js`, `prep.js`). Every volume is registered to the first run's mean (six parameters, cubic
resampling once at the end, slice times if the sidecar has them). That mean is registered to the T1 by normalised
mutual information and then by its grey/white boundary (BBR). The page shows the result as a picture (`check.js`):
the T1's white-matter outline on the mean functional image.

**Onto the cortex** (`surfmap.js`). A vertex reads the signal at three depths, 0.6 to 2.2 mm below the grey/fluid surface.
Only voxels some vertex reads are analysed. Both surfaces, in the skull and without, are sampled from their folded shape.

**GLM** (`design.js`, `glm.js`, `stats.js`). Oversampled boxcars convolved with SPM's or Glover's response, optionally with
time and dispersion derivatives, or a free value per delay (FIR); cosine drifts; 6, 12 or 24 motion regressors; spike regressors
by framewise displacement; AR(1) prewhitening per voxel. Runs are combined as fixed effects. t and F contrasts, thresholds by p, false discovery rate or
Bonferroni over the cortex.

**Receptive fields** (`prf.js`). One round Gaussian per voxel, after Dumoulin and Wandell (2008), with an optional exponent for
compressive summation. The experiment is folded into small matrices first, so trying a receptive field costs next to nothing:
2,000 on a grid, then Levenberg-Marquardt, about a millisecond a voxel. Maps of polar angle, eccentricity, size, variance
explained and visual field sign, which flips at each border between early areas.

**Seed correlation.** Point anywhere and see the cortex that correlates with it, live.

**The film.** Any run played back on the cortex. A stimulus that goes round is averaged over its rounds.

Maps leave as NIfTI (functional grid), CSV (vertices, or one spot's time course) and PNG.

### How it was checked

- Against nilearn 0.14.1 on 46,212 voxels and three response models: the same t to four decimals.
- p-values against SciPy, into the far tail.
- Known head motions put into a scan come back to within 0.1 mm. The alignment reaches the same place to 0.03 mm from a start 30 mm and
  12 degrees off.
- Receptive fields made up and buried in noise come back with a median error of 0.2 degrees.
- Against the demo dataset's own published results, made with other software from the same runs: each of the eleven regions the
  authors isolated by hand (face, place, body, object and early visual areas) sits between the 98th and 99.9th percentile of the matching contrast here, and
  receptive field angles differ from their angle maps by a median of 8 degrees over 876 voxels.
- The whole path from raw T1, runs and event files, in the browser, puts the face areas in the same place as the prepared demo.

### What it is not

- One person at a time. No standard space, no atlas, no group analysis.
- No distortion correction: near the sinuses and ears the functional images are bent and dim, and stay so.
- Smoothing is done among cortex voxels in the volume, so it can leak across a narrow sulcus.
- Hiding small clusters tidies the picture. It is not cluster-level inference.
- Receptive fields have no surround and no noise ceiling, and those centred beyond the edge of the screen are guesses.
- Seed correlation has motion, drift and (if asked) the task and the global signal regressed out, and nothing for heartbeat or breathing.

## What the brain is not

- Not a FreeSurfer-grade surface. It is a threshold surface with a topology fix, at the grey-matter/CSF boundary and
  not at the white matter. In the skull, both hemispheres, cerebellum and brainstem are one piece. With no skull the
  hemispheres are separate, but where they were joined (callosum, thalamus, top of the midbrain) the medial wall is a
  cut along the midline, not a measured surface.
- Area-preserving in total, not everywhere, and only up to the mark. Inside the skull the total
  area dips while the sulci close (there is nowhere for it to go until cortex has left) and is
  back near 100% at the mark. Locally it varies: on the demo the middle half of the cortex ends
  up at 0.86 to 1.32 times its own area, and the extreme tenth at under 0.35 or over 2.4 times.
  It is also sheared where it funnelled through an exit, which is why the bulges look gathered.
  Past the mark the bulges are stretched on purpose.
- Not a real skull. "Bone" is dark T1 signal, and the exits are carved, not found.
- Not a real anything else. The callosum's outline and position come from the scan; its fibres are drawn, not tracked. The torn skin, the muscle, the vessels, the folds under the taut skin, the eyeballs' looks,
  the optic nerves, the pulse and the blood are invented. Only the eyes' positions come from the scan.
- Brain extraction is morphological and can fail on scans with poor contrast.
  Step 2 of the guided flow shows the outline, and the workshop has the dials.

## The iPhone and iPad app

[`ios/`](ios/) wraps this page for the App Store as **Bulge: Very Special MRI Viewer** (display name Bulge). There is
one copy of everything: the build copies `index.html`, `css/`, `js/`, `vendor/`, `demo/` and `licenses.txt` into the
app, where a small server on the device's own loopback address hands them to a full-screen web view. That way the
camera, the worker and WebAssembly behave as they do on the web, with no connection at all.

[`js/app.js`](js/app.js) is the only place where the page knows about the app. In the app it asks iOS for what a web
view cannot do: choose and save files, open a scan sent from Files, Mail or AirDrop, keep the screen lit while there
is work, and give the slider a feel. If iOS stops the page because a scan needed too much memory, the app starts it
again and says so.

- Build: open `ios/Bulge.xcodeproj` and run the `Bulge` scheme (iOS 17 or later).
- Check: pushing to the branch `ios` builds it and walks it through every mode on simulated iPhones and an iPad, one
  picture per step (`.github/workflows/ios.yml`, `ios/tools/tour.mjs`, `ios/tools/walk.py`).
- TestFlight: the workflow *TestFlight (another repo)* in `samuelling/screech`, with repo `bulge`, project
  `ios/Bulge.xcodeproj`, scheme `Bulge`. It builds what is on `main`.
- Store listing: [`ios/listing.md`](ios/listing.md). Privacy and support: [`privacy.html`](privacy.html).

## Running it

It is a static site: serve the folder (`python3 -m http.server`) and open it.

    node tools/precompute.mjs <t1> <out.bulge> [key=value ...]   # build bundles offline
    node tools/check.mjs <t1>                                     # quick end-to-end check
    node tools/fmri-demo.mjs ...                                  # the lab's demo data, see demo/README.md
    node tools/stamp.mjs                                          # after changing js/, css/ or vendor/, before publishing

The last one gives every script an address that changes with its contents, so that nobody gets half of an update.

Any dial from the workshop can be passed as `key=value`. A `.bulge` file can be opened from
the same picker as a T1, and saved from the About panel.

URL parameters: `t` (0 to 1), `skull` (`glass`, `bone`, `cut`, `off`), `view` (`three`,
`front`, `back`, `left`, `below`), `shade` (`natural`, `map`), `play=1`, `jiggle` (0 to 2.5, 1 is normal), `cam=1` (start
the webcam), `over=1` (start it "on my head"), `tear`
(0 to 1, how much skin is gone; it follows the slider otherwise), `lab` (`prf`, `glm`, `tutorial`, or a step from 1 to 4: straight
to the fMRI lab), `tutorial` (`faces`, `view` or `own`: straight into one chapter).

Vendored under `vendor/`: three.js (MIT), and in `vendor/face/` MediaPipe tasks-vision 1.5.0 with its
face landmarker model (Apache-2.0). The MEGAzine mark in the corner of the start page is the one FlowScape
has, and fades after 30 seconds of use; its eight letters are built into `css/style.css`, cut from Bowlby One SC (© 2011 Vernon Adams) and Spline Sans (© 2021 The
Spline Sans Project Authors), both under the SIL Open Font License 1.1 (https://openfontlicense.org). The full terms
of everything that travels with Bulge, the demo scans included, are in [`licenses.txt`](licenses.txt); the About panel shows them.
