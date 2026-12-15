# Evelyn (Lady Luck) face, finish step 4: skin life. Rosy cheek apples and a warm blush over the nose on the
# colour map, and a soft sheen (lower roughness) on the forehead, nose bridge, cheekbones, cheek apples and chin
# in the ORM. Chart layout is fixed: u=(a+51.5)/103, v=(47.5-b)/106, degrees from her head centre.
#
#   python scripts/blender/lady-luck-face-skin.py <face_color_eyes.png> <face_orm.png> <out_color.png> <out_orm.png>
#   (order: delight --no-eyes, maps, eyepass, this; then webp as in build-lady-luck.mjs)
#
# Runtime roughness = 0.9 x G (x0.62 more on skin, companionRig.ts). Skin G is about 0.84; the sheen spots go
# down to about 0.70, never below 0.66 (lower renders oily).
import sys
import numpy as np
import cv2

COLOR_IN, ORM_IN, COLOR_OUT, ORM_OUT = sys.argv[1:5]
BLUSH = [0.16, 0.08]   # cheek apples, nose (blend share toward the blush colour)
ROSE = np.array([226, 132, 124], np.float32)   # sRGB
SHEEN = 0.13           # roughness (G) drop at the centre of each sheen spot
G_FLOOR = 0.66


def grid(n):
    xs = (np.arange(n) + 0.5) / n
    a = np.broadcast_to((xs * 103 - 51.5)[None, :], (n, n)).astype(np.float32)
    b = np.broadcast_to((47.5 - xs * 106)[:, None], (n, n)).astype(np.float32)
    return a, b


def gauss(a, b, a0, b0, sa, sb):
    return np.exp(-0.5 * (((a - a0) / sa) ** 2 + ((b - b0) / sb) ** 2)).astype(np.float32)


def sides(a, b, a0, b0, sa, sb):
    return np.maximum(gauss(a, b, a0, b0, sa, sb), gauss(a, b, -a0, b0, sa, sb))


# Colour: blush. The rose is applied with "multiply-ish" blending so shading and pores stay.
img = cv2.imread(COLOR_IN, cv2.IMREAD_UNCHANGED)
bgr = img[:, :, :3].astype(np.float32)
A, B = grid(img.shape[0])
cheek = sides(A, B, 17.5, -8.5, 6.0, 4.5) * BLUSH[0]
nose = (gauss(A, B, 0, -4, 6.5, 4.5) * BLUSH[1])
# keep eyes and lips out of it
keep = 1 - np.clip(sides(A, B, 14, 5.5, 6.5, 2.6) + gauss(A, B, 0, -23, 15, 5), 0, 1)
w = (np.maximum(cheek, nose) * keep)[:, :, None]
lum = bgr.mean(axis=2, keepdims=True) / 255.0
rose = ROSE[::-1][None, None, :] * np.clip(lum * 1.25, 0, 1.15)
bgr = bgr * (1 - w) + rose * w
img[:, :, :3] = np.clip(bgr, 0, 255).astype(img.dtype)
cv2.imwrite(COLOR_OUT, img)

# ORM: sheen spots (G channel is roughness).
orm = cv2.imread(ORM_IN, cv2.IMREAD_UNCHANGED)
A, B = grid(orm.shape[0])
spots = np.maximum.reduce([
    gauss(A, B, 0, 26, 13, 6) * 0.6,        # forehead
    gauss(A, B, 0, -1, 2.6, 7) * 0.9,       # nose bridge
    gauss(A, B, 0, -9.5, 2.4, 1.8),         # nose tip highlight
    sides(A, B, 21, -2.5, 6, 3.5) * 0.9,    # cheekbones
    sides(A, B, 17, -8.5, 5, 4) * 0.7,      # cheek apples
    gauss(A, B, 0, -36, 6, 3) * 0.8,        # chin
])
spots *= 1 - np.clip(sides(A, B, 14, 5.5, 6.5, 2.6) + gauss(A, B, 0, -23, 15, 5), 0, 1)
g = orm[:, :, 1].astype(np.float32) / 255.0
skin = g > 0.78   # only skin texels (lips, teeth and eyes have their own lower roughness)
g2 = np.where(skin, np.maximum(G_FLOOR, g - SHEEN * spots), g)
orm[:, :, 1] = np.clip(g2 * 255 + 0.5, 0, 255).astype(orm.dtype)
cv2.imwrite(ORM_OUT, orm)
print(f'skin: blush max {float(w.max()):.2f}, sheen spots max {float(spots.max()):.2f}, '
      f'G skin mean {float(g[skin].mean()):.3f} -> {float(g2[skin].mean()):.3f}, min {float(g2[skin].min()):.3f}')
