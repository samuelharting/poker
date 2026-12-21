"""Strand texture for Lady Luck's hair (see scripts/lady-luck-hair.mjs): python this <out.png>

1024 x 1024, colour and alpha, drawn strand by strand (nothing downloaded; the palette was sampled from the
owner's hair reference). Columns, root at the top, tips at the bottom:
  0..255     the cap: opaque, close straight strands, dark root to honey
  256..1023  six locks of 128 px: solid in the middle, single strands at the edges, wispy uneven tips;
             the last two are the dark ones for the inside
Needs numpy, scipy, Pillow.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter

SIZE, SS = 1024, 3
rng = np.random.default_rng(20261221)
ROOT, DEEP, HONEY, LIGHT, PALE = (np.array(c, float) for c in ((58, 43, 34), (87, 66, 51), (124, 98, 74), (163, 135, 106), (199, 175, 146)))
INSIDE = np.array((58, 38, 27), float)


def shade(t, lean, dark):
    """Colour at t (0 root .. 1 tip) of a strand that leans dark (-1) or light (+1)."""
    base = HONEY + (LIGHT - HONEY) * np.clip(lean, 0, 1) + (DEEP - HONEY) * np.clip(-lean, 0, 1)
    root = np.clip(1 - t / 0.24, 0, 1) ** 1.2
    c = base + (ROOT - base) * root * 0.88
    c = c + (PALE - c) * 0.16 * np.clip((t - 0.55) / 0.45, 0, 1)
    return c + (INSIDE - c) * dark


def lock(width, count, dark, wisps, opaque=False):
    w, h = width * SS, SIZE * SS // 2 * 2
    color = np.zeros((h, w, 3), np.float32)
    alpha = np.zeros((h, w), np.float32)
    ts = np.linspace(0, 1, 40)
    if not opaque:
        # Hair behind the hair: a darker, solid heart that runs out well before the tips.
        gx, gy = (np.arange(w) + 0.5) / w - 0.5, (np.arange(h) + 0.5) / h
        ragged = 0.25 + 0.05 * gaussian_filter(rng.normal(size=w), 7 * SS)[None] * 12
        heart = np.clip((ragged * np.clip(1.25 - gy / 0.72, 0, 1)[:, None] ** 0.6 - np.abs(gx)[None]) * w / 3, 0, 1)
        tone = np.stack([np.interp(gy, ts, [shade(t, -0.7, dark)[c] for t in ts]) for c in range(3)], -1)
        color[:] = tone[:, None, :]
        alpha[:] = heart
    order = rng.permutation(count)
    for n, k in enumerate(order):
        across = (k + rng.uniform(-0.5, 0.5)) / count
        edge = abs(across - 0.5) * 2
        lean = rng.normal(-0.2 + 0.6 * (n / count), 0.36)
        if rng.random() < 0.10:
            lean = 1.25
        length = 1.0 if opaque else np.clip(rng.normal(0.93 - 0.17 * edge ** 2, 0.05 + 0.05 * wisps), 0.6, 1.0)
        start = 0 if opaque else rng.uniform(0, 0.035) + 0.05 * edge ** 3
        # Strands gather toward the middle at the root and the tip, and wander a little on the way.
        spread = 0.94 if opaque else 0.62 + 0.3 * np.sin(np.pi * np.clip(ts * 0.9 + 0.12, 0, 1))
        wander = 0.018 * np.sin(ts * rng.uniform(4, 9) + rng.uniform(0, 6)) + 0.03 * ts ** 2 * rng.normal()
        if opaque:
            wander *= 0.3
        x = (0.5 + (across - 0.5) * spread + wander) * w
        y = (start + (length - start) * ts) * h
        thick = rng.uniform(1.2, 3.1) * SS * (1.3 if opaque else 1) * (0.7 + 0.5 * (1 - edge))
        layer = Image.new('L', (w, h), 0)
        draw = ImageDraw.Draw(layer)
        for i in range(len(ts) - 1):
            taper = 1 if opaque else max(0.14, 1 - np.clip((ts[i] - 0.58) / 0.42, 0, 1) ** 1.4)
            draw.line([(x[i], y[i]), (x[i + 1], y[i + 1])], fill=255, width=max(1, int(thick * taper)))
        m = np.asarray(layer, np.float32) / 255
        rows = np.clip((np.arange(h) / h - start) / max(1e-3, length - start), 0, 1)
        tone = np.stack([np.interp(rows, ts, [shade(t, lean, dark)[c] for t in ts]) for c in range(3)], -1)
        color = color * (1 - m[..., None]) + tone[:, None, :] * m[..., None]
        alpha = np.maximum(alpha, m)
    step = h // SIZE
    c = (color * alpha[..., None]).reshape(SIZE, step, width, SS, 3).mean((1, 3))
    a = alpha.reshape(SIZE, step, width, SS).mean((1, 3))
    return c / np.maximum(a, 1e-3)[..., None], a


color = np.zeros((SIZE, SIZE, 3), np.float32)
alpha = np.zeros((SIZE, SIZE), np.float32)
c, a = lock(256, 420, 0.0, 0, opaque=True)
base = gaussian_filter(c, (18, 6, 0)) * 0.86
color[:, :256] = c * a[..., None] + base * (1 - a[..., None])
alpha[:, :256] = 1
for n, (count, dark, wisps) in enumerate(((120, 0, .6), (100, 0, 1), (130, 0, .4), (84, 0, 1.3), (100, .38, .6), (92, .55, 1))):
    c, a = lock(128, count, dark, wisps)
    x = 256 + n * 128
    # (Out to the edge the colour is the lock's own, so filtering and mipmaps never pull in a dark rim.)
    fill = gaussian_filter(c * a[..., None], (10, 8, 0)) / np.maximum(gaussian_filter(a, (10, 8)), 1e-3)[..., None]
    far = np.average(c.reshape(-1, 3), axis=0, weights=a.ravel())
    fill = np.where(gaussian_filter(a, (10, 8))[..., None] > 0.01, fill, far)
    color[:, x:x + 128] = c * a[..., None] + fill * (1 - a[..., None])
    # Soft top so a lock melts into what it lies on; clear gutters between locks.
    rise = np.clip(np.arange(SIZE) / 46, 0, 1)[:, None]
    gutter = np.clip(np.minimum(np.arange(128), 127 - np.arange(128)) / 4 - 0.25, 0, 1)[None]
    alpha[:, x:x + 128] = np.clip(a * 1.12, 0, 1) * rise * gutter
# Broad light and dark ribbons, so it never reads as one flat colour.
ribbon = gaussian_filter(rng.normal(size=(SIZE, SIZE)), (150, 7))
color *= (1 + 0.075 * ribbon / ribbon.std())[..., None]
out = np.dstack([np.clip(color, 0, 255), np.clip(alpha, 0, 1) * 255])
Image.fromarray((out + 0.5).astype(np.uint8), 'RGBA').save(sys.argv[1])
print('hair: texture done')
