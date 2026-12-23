"""Reads the stimulus of the fMRI lab's retinotopy demo off the films that were shown.

  B=https://datapub.fz-juelich.de/studyforrest/studyforrest/phase2/code/stimulus/retinotopic_mapping/videos
  for f in ring_expand wedge_clock; do ffmpeg -t 64 -i $B/$f.mkv -vf fps=8,scale=256:204 frames/$f.%04d.png; done
  python3 tools/fmri-stim.py frames tools/forrest-stimulus.bin

A ring or wedge moves every 2 s and comes round after 16 places, so 64 s hold two rounds. The checkerboard flickers:
a place belongs to the stimulus if it differs from the background a quarter of the time. Out come 32 pictures of
51 rows by 64 columns, a byte each: 16 rings from small to large, then 16 wedges clockwise.
"""
import sys
import cv2
import numpy as np
from scipy import ndimage as nd

frames, out = sys.argv[1:3]
parts = []
for film in ('ring_expand', 'wedge_clock'):
    steps = []
    for k in range(32):
        f = np.stack([cv2.imread(f'{frames}/{film}.{k * 16 + j + 1:04d}.png', 0).astype(float) for j in range(3, 14)])
        grey = np.bincount(f.astype(int).ravel()).argmax()
        m = (np.abs(f - grey) > 6).mean(0) > .25
        m = nd.binary_closing(np.pad(m, 8), iterations=4)[8:-8, 8:-8]
        m = nd.binary_opening(m, iterations=1)
        steps.append(cv2.resize(m.astype(np.float32), (64, 51), interpolation=cv2.INTER_AREA))
    steps = np.array(steps)
    parts.append((steps[:16] + steps[16:]) / 2)
np.round(np.concatenate(parts) * 255).astype(np.uint8).tofile(out)
