# Bulge

Inflate a brain without taking it out of its skull first.

**https://linglab.org/bulge/**

Inflated cortical surfaces in fMRI figures are always made from a skull-stripped brain.
Bulge skips the stripping: the cortex is blown up like a balloon while the skull, rendered from
the same T1, stays rigid. The cortex fills the cranial cavity and then leaves through whatever
openings the scan shows. A slider runs from folded to inflated.

The demo runs on an open, named T1 (see [`demo/`](demo/README.md)). **Use your T1** runs the
whole pipeline on any whole-head T1 (`.nii`, `.nii.gz`, FreeSurfer `.mgz`) inside the browser
tab; the scan is never uploaded.

## How it works

Everything is plain JavaScript in `js/core/`, and the same code runs in a browser worker and in node.

1. **Read and reorient** (`nifti.js`, `volume.js`). NIfTI-1/2 or MGH, any orientation or voxel
   size, resampled to a 1 mm right-anterior-superior grid.
2. **Head, brain, cavity, skull** (`segment.js`). Intensity and morphology only: no atlas, no
   network. The brain is the largest piece of tissue-intensity voxels that survives an erosion.
   The cranial cavity is the brain's hull plus a thin CSF shell. The skull is everything dark
   inside the head that hangs together with the braincase. A T1 cannot tell bone from air, so
   sinuses come out solid. The top and sides of the vault get a guaranteed shell; the skull base
   is left to the data, which is where the real foramina are.
3. **Cortex** (`surface.js`, `topo.js`, `mc.js`). The grey-matter/CSF boundary, grown from one
   voxel by adding only topologically simple points, so the surface has the topology of a
   sphere (Euler characteristic 2) and can unfold without tearing. Marching cubes, then a
   little Taubin smoothing.
4. **Inflation** (`inflate.js`). Each step: outward pressure along a locally averaged normal,
   surface tension, then a collision test against a signed distance field of the bone. Once the
   sulci have opened, the cortex lining the bone sets in place and only the parts that found a
   way out keep growing. The run stops at three times the folded volume.
5. **Viewer** (`viewer.js`, three.js). Keyframes are interpolated on the slider. Colour is the
   classic two-tone curvature map, taken from the folded surface; where the surface is
   stretched thin the pattern fades.

## What it is not

- Not a FreeSurfer-grade surface. It is a 1.25 mm threshold surface with a topology fix.
- Not an area-preserving inflation. It is a rubber balloon: where it escapes the skull it
  stretches. Nothing stops separate bulges from passing through each other.
- Not a real skull. "Bone" is dark T1 signal, so the leaks are wherever the scan shows a gap,
  and a scan with a short field of view gets a short skull.
- Brain extraction is morphological and can fail on scans with poor contrast, heavy bias or
  defacing. Step 2 of the guided flow shows the outline so you can see when it has, and the
  workshop has the dials.

## Running it

It is a static site: serve the folder (`python3 -m http.server`) and open it.

    node tools/precompute.mjs <t1> <out.bulge> [key=value ...]   # build a bundle offline
    node tools/check.mjs <t1>                                     # quick end-to-end check

Any dial from the workshop can be passed as `key=value`. A `.bulge` file can be opened from
the same picker as a T1, and saved from the About panel.

URL parameters: `t` (0 to 1), `skull` (`glass`, `bone`, `cut`, `off`), `view` (`three`,
`front`, `left`, `below`), `play=1`.

three.js is vendored under `vendor/` (MIT).
