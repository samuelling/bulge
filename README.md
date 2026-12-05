# Bulge

Inflate a brain without taking it out of its skull first.

**https://linglab.org/bulge/**

Inflated cortical surfaces in fMRI figures are always made from a skull-stripped brain.
Bulge skips the stripping: the cortex is inflated while the skull, rendered from the same T1,
stays rigid. It unfolds against the bone, and what does not fit leaves through the skull's
openings: both eye sockets, the nose, the foramen magnum. A slider runs from folded to inflated.

Choose **No skull** and the same cortex inflates with nothing in its way, FreeSurfer-style.

The demo runs on an open, named scan (see [`demo/`](demo/README.md)). **Use your T1** runs the
whole pipeline on any whole-head T1 (`.nii`, `.nii.gz`, FreeSurfer `.mgz`) inside the browser
tab; the scan is never uploaded.

## How it works

Everything is plain JavaScript in `js/core/`, and the same code runs in a browser worker and in node.

1. **Read and reorient** (`nifti.js`, `volume.js`). NIfTI-1/2 or MGH, any orientation or voxel
   size, resampled to a 1 mm right-anterior-superior grid.
2. **Head, brain, cavity, skull** (`segment.js`). Intensity and morphology only: no atlas, no
   network. The brain is the largest piece of tissue-intensity voxels that survives an erosion.
   The cranial cavity is the brain's hull plus a thin CSF shell. The skull is everything dark
   inside the head that hangs together with the braincase (a T1 cannot tell bone from air, so
   sinuses come out solid), plus a guaranteed shell all round the cavity.
3. **Exits** (`segment.js`). A 1 mm T1 does not resolve the canals between the cranial cavity
   and the face, so they are carved from landmarks found in the scan: the eyeballs (dark balls
   of the right size, off the midline, in front of the brain) locate the orbits, and a passage
   is opened from each orbital apex into the cavity; a passage runs from the cribriform plate
   down through the nasal cavity and out the front; the foramen magnum is widened to its real
   size and the spine and airway below it are removed.
4. **Cortex** (`surface.js`, `topo.js`, `mc.js`). The grey-matter/CSF boundary, grown from one
   voxel by adding only topologically simple points, so the surface has the topology of a
   sphere (Euler characteristic 2) and can unfold without tearing. Marching cubes, then a
   little Taubin smoothing. The surface stops just below the foramen magnum.
5. **Inflation inside the skull** (`inflate.js`, `inflate`). Each step:
   - a push: toward the brain's hull for cortex still down in a sulcus (so facing banks rise
     together instead of through each other), straight at the bone for cortex close to it (so
     the lining cannot creep and crumple), along the normal otherwise;
   - surface tension;
   - a slide along the surface. A Poisson problem on the mesh gives the potential whose
     gradient carries cortex from where it is crowded (against the bone) to where it is thin
     (the bulges), so material flows out through the exits instead of the bulges stretching;
   - a collision test against a signed distance field of the bone.

   The bulges are only allowed to grow while the surface as a whole is smaller than its folded
   area, so the run ends with the surface back at 100% of that area and the cortex spread
   close to evenly over it. Area is measured on the envelope, with fold-overs counted once.
6. **Inflation with no skull** (`inflateFree`). Laplacian smoothing, rescaled about the
   centroid after every step so the total area never changes.
7. **Viewer** (`viewer.js`, three.js). Keyframes are interpolated on the slider. The light/dark
   pattern is the folded surface's curvature (gyri light, sulci dark), drawn either in tissue
   colours (living cortex in a dry-bone skull, the default) or as the grey two-tone map.

## What it is not

- Not a FreeSurfer-grade surface. It is a threshold surface with a topology fix, both
  hemispheres, cerebellum and brainstem in one piece, so the no-skull inflation is one blob
  rather than two hemispheres.
- Area-preserving in total, not everywhere. Inside the skull the total area dips while the
  sulci close (there is nowhere for it to go until cortex has left) and is back to 100% at the
  end; locally the cortex ends up within roughly 10% of its own density on the lining and in
  the bulges, but it is sheared where it funnelled through an exit, which is why the bulges
  look gathered.
- Not a real skull. "Bone" is dark T1 signal, and the exits are carved, not found. Nothing
  comes out of the ears because no open channel runs from the cavity to the ear canal.
- Nothing stops separate bulges from passing through each other.
- Brain extraction is morphological and can fail on scans with poor contrast, heavy bias or
  defacing. If the eyes cannot be found (a defaced scan), the orbits and nose are left alone.
  Step 2 of the guided flow shows the outline, and the workshop has the dials.

## Running it

It is a static site: serve the folder (`python3 -m http.server`) and open it.

    node tools/precompute.mjs <t1> <out.bulge> [key=value ...]   # build bundles offline
    node tools/check.mjs <t1>                                     # quick end-to-end check

Any dial from the workshop can be passed as `key=value`. A `.bulge` file can be opened from
the same picker as a T1, and saved from the About panel.

URL parameters: `t` (0 to 1), `skull` (`glass`, `bone`, `cut`, `off`), `view` (`three`,
`front`, `left`, `below`), `shade` (`natural`, `map`), `play=1`.

three.js is vendored under `vendor/` (MIT).
