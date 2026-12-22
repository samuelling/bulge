# Demo data

`mrhead.nii.gz` is **MRHead**, the de-identified full-head MR sample distributed with
[3D Slicer](https://www.slicer.org/) (Sample Data module, `MRHead.nrrd` in
[SlicerTestingData](https://github.com/Slicer/SlicerTestingData)), used under the
[Slicer License](https://github.com/Slicer/Slicer/blob/main/License.txt). It was converted from
NRRD to NIfTI with its geometry unchanged; the voxels are untouched.

`mrhead.bulge` (skull, cortex, and the inflation inside the skull) and `mrhead.free.bulge`
(the inflation with no skull) are derived from it by the first line below, and
`mrhead.faceless.bulge` (the same head with its face torn off) by the second:

    node tools/precompute.mjs demo/mrhead.nii.gz demo/mrhead.bulge surfMm=1.5 \
      "meta.label=Demo: MRHead" "meta.credit=MRHead · 3D Slicer sample data · Slicer License"
    node tools/precompute.mjs demo/mrhead.nii.gz demo/mrhead.faceless.bulge surfMm=1.5 deface=1 \
      "meta.label=Demo: MRHead" "meta.credit=MRHead · 3D Slicer sample data · Slicer License"
