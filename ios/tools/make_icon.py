"""Draws the app icon (1024 x 1024, no transparency): a skull whose brain has found the eye sockets.
Run: python3 ios/tools/make_icon.py [out.png]"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

S, Q = 1024, 2                                   # size, and how much finer it is drawn
N = S * Q
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) / Q
rng = np.random.default_rng(11)
LIGHT = np.array([-0.42, -0.62, 0.66], np.float32); LIGHT /= np.linalg.norm(LIGHT)
hexa = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255
soft = lambda d, w=1.0: np.clip(0.5 - d / w, 0, 1)[..., None]                 # inside where d < 0, with a smooth edge
def blur(m, r): return gaussian_filter(m.astype(np.float32), r * Q, mode='nearest')
def over(img, col, a): return img * (1 - a) + col * a

# backdrop
r = np.hypot(xx - 512, yy - 430) / 760
img = hexa('#33373e') * (1 - np.clip(r, 0, 1))[..., None] + hexa('#0b0c0e') * np.clip(r, 0, 1)[..., None]

# the skull: a dome run together with a jaw (smooth union of distances)
def ellipse(cx, cy, a, b): q = np.hypot((xx - cx) / a, (yy - cy) / b); return (q - 1) * min(a, b)
def box(cx, cy, w, h, rad): qx = np.abs(xx - cx) - w + rad; qy = np.abs(yy - cy) - h + rad; return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - rad
def melt(a, b, k): h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1); return b * (1 - h) + a * h - k * h * (1 - h)
dome, jaw = ellipse(512, 438, 372, 336), box(512, 770, 196, 150, 74)
bone = melt(dome, jaw, 150)
inside = np.clip(-bone / 210, 0, 1); height = blur(np.sqrt(1 - (1 - inside) ** 2), 20) * 200              # a pillow
gy, gx = np.gradient(height, 1 / Q); n = np.dstack([-gx, -gy, np.ones_like(gx)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
lit = np.clip((n * LIGHT).sum(2), 0, 1)[..., None]
col = hexa('#8d7752') * (1 - lit) + hexa('#fff6df') * lit
shadow = blur(soft(bone)[..., 0], 26); img = over(img, np.zeros(3, np.float32), (np.roll(shadow, 22 * Q, 0) * 0.55)[..., None])
img = over(img, col, soft(bone, 1.2))

# nose, and the gaps between the teeth
nose = np.minimum(ellipse(490, 640, 21, 40), ellipse(534, 640, 21, 40)); img = over(img, hexa('#2a1a17'), soft(nose, 1.6) * 0.95)
for x in (408, 460, 512, 564, 616): img = over(img, hexa('#4b3a28'), soft(box(x, 872 - abs(x - 512) * 0.04, 6, 40, 6), 1.4) * soft(bone + 14, 3) * 0.8)

# folds: noise of one wavelength is a labyrinth, as cortex is. Its zero lines are the furrows, everything between them the round backs of the gyri
def folds(wave):
    f = np.fft.rfft2(rng.standard_normal((N, N)).astype(np.float32)); ky, kx = np.meshgrid(np.fft.fftfreq(N) * N, np.fft.rfftfreq(N) * N, indexing='ij'); k = np.hypot(kx, ky); k0 = S / wave
    g = np.fft.irfft2(f * np.exp(-((k - k0) / (0.16 * k0)) ** 2), s=(N, N)); return (g / g.std()).astype(np.float32)
pattern = folds(150)
def balloon(img, cx, cy, R, sx, sy, sr):
    img = over(img, hexa('#1c0e0f'), soft(ellipse(sx, sy, sr, sr * 0.94), 2))                            # the socket
    d = np.hypot(xx - cx, yy - cy); u = np.clip(d / R, 0, 1); z = np.sqrt(np.clip(1 - u * u, 0, 1))
    cast = blur(soft(d - R)[..., 0], 20); img = over(img, hexa('#1c0e0f'), (np.roll(np.roll(cast, 20 * Q, 0), 7 * Q, 1) * 0.62)[..., None])
    s = np.where(d > 1, np.arcsin(u) / np.maximum(u, 1e-3), 1) * 0.86                                     # wrapped round a ball
    px = np.clip(((cx + (xx - cx) * s) * Q).astype(int), 0, N - 1); py = np.clip(((cy + (yy - cy) * s) * Q).astype(int), 0, N - 1); p = pattern[py, px]
    h = blur(np.sqrt(np.clip(np.abs(p) / 1.15, 0, 1)), 2.6); gy, gx = np.gradient(h, 1 / Q); b = 17 * (0.4 + 0.6 * z)
    ball = np.dstack([(xx - cx) / R, (yy - cy) / R, z + 0.12]); n = ball - np.dstack([gx * b, gy * b, np.zeros_like(gx)]); n /= np.linalg.norm(n, axis=2, keepdims=True); ball /= np.linalg.norm(ball, axis=2, keepdims=True)
    lit = np.clip(0.12 + 0.88 * (n * LIGHT).sum(2), 0, 1); deep = np.clip(1 - h / 0.62, 0, 1) ** 1.3; shine = np.clip((ball * LIGHT).sum(2), 0, 1) ** 9 * np.clip((n * LIGHT).sum(2), 0, 1) ** 7
    c = hexa('#b8405c') * (1 - lit[..., None]) + hexa('#ffb6bf') * lit[..., None]; c = over(c, hexa('#8f2742'), (deep * 0.8)[..., None])
    c = over(c, np.ones(3, np.float32), (shine * 0.62)[..., None]); c = over(c, hexa('#6d1c33'), ((u ** 7) * 0.5)[..., None])
    return over(img, np.clip(c, 0, 1), soft(d - R, 1.4))
img = balloon(img, 322, 520, 176, 356, 508, 118)
img = balloon(img, 706, 500, 208, 668, 506, 124)

out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'Bulge' / 'Assets.xcassets' / 'AppIcon.appiconset' / 'AppIcon.png'
im = Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)).resize((S, S), Image.LANCZOS); im.save(out); print('wrote', out)
