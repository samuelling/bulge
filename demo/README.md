# Demo data

`chris_t1.nii.gz` is the T1-weighted sample from the
[NiiVue demo images](https://github.com/niivue/niivue-demo-images), acquired by
Chris Rorden at the McCausland Center for Brain Imaging and distributed under
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). It is copied here unchanged.

`chris_t1.bulge` is derived from it (skull and cortex meshes plus the inflation keyframes) by

    node tools/precompute.mjs demo/chris_t1.nii.gz demo/chris_t1.bulge \
      "meta.label=Demo: chris_t1" "meta.credit=chris_t1 · Chris Rorden / NiiVue demo images · CC BY-NC 4.0"

and carries the same licence.
