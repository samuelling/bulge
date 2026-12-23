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

## The fMRI lab's head

`forrest.*` is **subject 01 of studyforrest**, [OpenNeuro ds000113](https://openneuro.org/datasets/ds000113), in the public
domain (PDDL). If you use it, cite the people who made it:

- Hanke et al. (2014). A high-resolution 7-Tesla fMRI dataset from complex natural stimulation with an audio movie. *Scientific Data* 1, 140003. [doi:10.1038/sdata.2014.3](https://doi.org/10.1038/sdata.2014.3)
- Sengupta et al. (2016). A studyforrest extension, retinotopic mapping and localization of higher visual areas. *Scientific Data* 3, 160093. [doi:10.1038/sdata.2016.93](https://doi.org/10.1038/sdata.2016.93)

| File | What |
| --- | --- |
| `forrest.bulge`, `forrest.free.bulge` | The head, from its T1. The scan came with its face removed, so there are no eyes. Two holes of 15 mm radius are cut at the back (`backMm=15`), one behind each occipital pole, so that the visual cortex can come out |
| `forrest.prf.fmri` | Four retinotopy runs (90 volumes, 2 s): the back of the cortex, 14,634 voxels, with the stimulus and the fitted receptive fields |
| `forrest.glm.fmri` | Four localizer runs (156 volumes, 2 s): the whole cortex, 33,528 voxels, with events, contrasts, and the regions the authors isolated by hand |

The runs were corrected for motion and slice timing and lined up with the T1 by the lab's own code. A `.fmri` file is one
gzip stream: a JSON header, then the signals of the cortex voxels in 8-bit steps of a fifth of each voxel's noise.

To build them, put these in one folder: `T1.nii.gz` (`ses-forrestgump/anat`), and from `ses-localizer/func` the runs as
`retmapcon`, `retmapccw`, `retmapexp`, `retmapclw` and `loc1` to `loc4` (`task-objectcategories`) `.nii.gz`, the events as `loc1.tsv` to
`loc4.tsv`, and one `bold.json` as `side.json`; and in `rois/` the masks from
[visualrois/sub-01/rois](https://datapub.fz-juelich.de/studyforrest/studyforrest/visualrois/sub-01/rois/). Then:

    node tools/precompute.mjs <folder>/T1.nii.gz demo/forrest.bulge surfMm=1.5 backMm=15 "meta.label=studyforrest 01"
    node tools/fmri-demo.mjs <folder> tools/forrest-stimulus.bin demo/forrest.bulge demo/forrest

`tools/forrest-stimulus.bin` is what was on the screen, read off the films that were shown (`tools/fmri-stim.py`).

**The ring runs are swapped.** Read as labelled (`retmapexp` for expanding, `retmapcon` for contracting), distance from the centre of gaze
would grow toward the occipital pole, which is the wrong way round for a human brain, in this person and in subject 04. Taking each for the other puts the
centre at the pole and fits better (mean R² 0.46 against 0.45, and 0.37 against 0.36). The demo takes `retmapcon` as expanding and
`retmapexp` as contracting. The wedge runs are as labelled.
