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
   whole torn front bleeds. The workshop can also tear the face off an intact scan.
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

## What it is not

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

## Running it

It is a static site: serve the folder (`python3 -m http.server`) and open it.

    node tools/precompute.mjs <t1> <out.bulge> [key=value ...]   # build bundles offline
    node tools/check.mjs <t1>                                     # quick end-to-end check

Any dial from the workshop can be passed as `key=value`. A `.bulge` file can be opened from
the same picker as a T1, and saved from the About panel.

URL parameters: `t` (0 to 1), `skull` (`glass`, `bone`, `cut`, `off`), `view` (`three`,
`front`, `left`, `below`), `shade` (`natural`, `map`), `play=1`, `jiggle` (0 to 2.5, 1 is normal), `cam=1` (start
the webcam), `over=1` (start it "on my head"), `tear`
(0 to 1, how much skin is gone; it follows the slider otherwise).

Vendored under `vendor/`: three.js (MIT), and in `vendor/face/` MediaPipe tasks-vision 1.5.0 with its
face landmarker model (Apache-2.0).
