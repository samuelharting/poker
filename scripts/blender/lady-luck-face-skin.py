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
BLUSH = [0.24, 0.13]   # cheek apples, nose (blend share toward the blush colour)
ROSE = np.array([224, 134, 120], np.float32)   # sRGB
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


def sstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# Colour: tonal balance + blush. Strictly inside the face (fading to 0 before rim/hairline/neck).
img = cv2.imread(COLOR_IN, cv2.IMREAD_UNCHANGED)
bgr = img[:, :, :3].astype(np.float32)
A, B = grid(img.shape[0])
# keep eyes and lips out of skin tinting, and fade cleanly to 0 before rim / hairline / neck seam
keep = 1 - np.clip(sides(A, B, 14, 5.5, 6.5, 2.6) + gauss(A, B, 0, -23, 15, 5), 0, 1)
face_in = sstep(38, 29, np.abs(A)) * sstep(-42, -34, B) * sstep(36, 29, B)
# Tonal balance: deepen & warm pale forehead, lift & warm dim midface cheeks/nose in BGR
w_fh = (gauss(A, B, 0, 25, 18, 9) * sstep(13, 19, B) * face_in)[:, :, None]
fh_mul = np.array([0.89, 0.91, 0.93], np.float32)[None, None, :]
bgr = bgr * (1.0 + (fh_mul - 1.0) * w_fh)
w_mid = (np.clip(sides(A, B, 17, -6, 10, 7) * 0.8 + gauss(A, B, 0, -6, 7, 7) * 0.9, 0, 1) * keep * face_in)[:, :, None]
mid_mul = np.array([1.06, 1.075, 1.09], np.float32)[None, None, :]
bgr = np.clip(bgr * (1.0 + (mid_mul - 1.0) * w_mid), 0, 255)
# Rosy blush: applied with "multiply-ish" blending so shading and pores stay.
cheek = sides(A, B, 17.5, -8.5, 6.0, 4.5) * BLUSH[0]
nose = (gauss(A, B, 0, -4, 6.5, 4.5) * BLUSH[1])
w = (np.maximum(cheek, nose) * keep)[:, :, None]
lum = bgr.mean(axis=2, keepdims=True) / 255.0
rose = ROSE[::-1][None, None, :] * np.clip(lum * 1.25, 0, 1.15)
bgr = bgr * (1 - w) + rose * w

# Eye finish (after the eye pass): smoother lower lids (no pale bag stripe), softer outer lash wing, subtle
# upper-lid crease, natural iris and small catchlight. Eye landmarks as in lady-luck-face-eyepass.py.
N = img.shape[0]
PD = N / 104.5
def blur(x, deg): return cv2.GaussianBlur(x, (0, 0), max(deg * PD, 0.3))
soft = blur(bgr, 1.2)
for inner, outer, iris_a in ((9.4, 19.3, 13.35), (-9.75, -19.3, -13.86)):
    t = (A - inner) / (outer - inner)
    tc = np.clip(t, 0, 1)
    up = 4.75 + 2.4 * np.clip(np.sin(np.pi * tc), 0, 1) ** 0.8           # upper lid edge
    lo = 4.45 - 0.15 * np.sin(np.pi * tc)                  # lower lid edge
    span = sstep(-0.1, 0.08, t) * (1 - sstep(0.95, 1.12, t))
    # 1. lower lid: disable under-eye bag bleaching (0.0 avoids a pale crescent stripe below the lower lid)
    bag = np.exp(-0.5 * ((B - (lo - 2.0)) / 1.2) ** 2) * span * sstep(lo - 0.2, lo - 0.6, B)
    lift = np.maximum(bgr, soft)
    k = (0.0 * bag)[:, :, None]
    bgr = bgr * (1 - k) + lift * k
    # 2. outer lash wing: very gentle soften so Evelyn's natural lashes stay crisp
    wing = sstep(0.65, 0.85, t) * (1 - sstep(1.0, 1.15, t)) * np.exp(-0.5 * ((B - up - 0.1) / 0.55) ** 2)
    dark = 1 - sstep(0.25, 0.5, bgr.mean(axis=2) / 255.0)
    k = (0.18 * wing * dark)[:, :, None]
    bgr = bgr * (1 - k) + soft * k
    # 3. upper lid crease: very subtle fold line above the lid (avoids dark blotches)
    crease_b = up + 1.45 + 0.25 * np.sin(np.pi * tc)
    crease = np.exp(-0.5 * ((B - crease_b) / 0.32) ** 2) * sstep(0.1, 0.25, t) * (1 - sstep(0.85, 0.97, t))
    bgr = bgr * (1 - 0.06 * crease[:, :, None]) * np.array([1.0, 0.985, 0.97], np.float32)[None, None, :] ** crease[:, :, None]
    # 4. iris gentle brightness and a smaller catchlight
    r = np.hypot(A - iris_a, B - 5.86)
    open_eye = sstep(-0.05, 0.05, up - B) * sstep(-0.05, 0.05, B - lo)
    ring = sstep(0.75, 1.0, r) * (1 - sstep(2.0, 2.25, r)) * open_eye
    bright = bgr.mean(axis=2)
    catch = (bright > 185) * (r < 2.3) * open_eye
    # keep only a small catchlight round the brightest spot
    yy, xx = np.unravel_index(np.argmax(np.where(catch > 0, bright, -1)), bright.shape)
    core = np.exp(-0.5 * (np.hypot(A - A[yy, xx], B - B[yy, xx]) / 0.38) ** 2) if catch.any() else np.zeros_like(r)
    irisblur = blur(bgr, 0.35)
    k = (0.7 * catch * (1 - core))[:, :, None]
    bgr = bgr * (1 - k) + np.minimum(bgr, irisblur) * k
    bgr = bgr * (1 + 0.05 * ring[:, :, None])
# Nose finish: clean stretched dark streaks under the nostrils gently without smearing nose structure.
wide = blur(bgr, 1.6)
under = (np.exp(-0.5 * (A / 6.5) ** 4) * sstep(-13.8, -13.0, B) * (1 - sstep(-10.8, -10.2, B)))
k = (0.30 * under)[:, :, None]
bgr = bgr * (1 - k) + np.maximum(bgr, np.minimum(wide, blur(bgr, 0.6))) * k
wings = sides(A, B, 6.3, -9.5, 2.2, 2.2) * (1 - under)
k = (0.15 * wings)[:, :, None]
bgr = bgr * (1 - k) + wide * k
tip = gauss(A, B, 0, -7.6, 2.0, 1.5)
bgr = bgr * (1 + 0.05 * tip[:, :, None])
# Soften overly etched dark nasolabial smile crease from nose wing to mouth corners (lighten only).
nl_mask = 1 - np.clip(gauss(A, B, 0, -23, 14.8, 4.5) + gauss(A, B, 0, -11.2, 6.8, 2.6), 0, 1)
nl_fold = np.maximum(sides(A, B, 12.5, -15.5, 2.5, 3.0), sides(A, B, 16.2, -21.0, 2.8, 4.0)) * nl_mask * (1 - under)
k_nl = (0.42 * nl_fold)[:, :, None]
bgr = bgr * (1 - k_nl) + np.maximum(bgr, wide) * k_nl
# Nose sides: the bake left them magenta (G/R 0.65 vs 0.72 on the cheek; reads lilac under the cool fill) and
# darker than the bridge, with a painted alar groove. Seen at a grazing angle in 3/4 those squeeze into a thin
# dark line along the nose edge. Warm the hue to the cheek and lift the narrow dark dips (lighten only).
side = (sstep(1.2, 2.4, np.abs(A)) * (1 - sstep(8.5, 10.0, np.abs(A)))
        * sstep(-11.0, -9.8, B) * (1 - sstep(1.5, 3.0, B)) * (1 - under))
Y = bgr.mean(axis=2, keepdims=True)
nose_hue = np.array([0.60, 0.74, 1.0], np.float32) / ((0.60 + 0.74 + 1.0) / 3)   # B, G, R (a touch warm: the fill light is cool)
holes = sstep(95, 125, Y[:, :, 0])   # keep the nostril openings
k = (0.9 * side * holes)[:, :, None]
bgr = bgr * (1 - k) + (Y * nose_hue[None, None, :]) * k
Y = bgr.mean(axis=2)
dip = np.minimum(Y - blur(Y, 1.4), 0)
bgr = bgr - (0.65 * side * holes * dip)[:, :, None]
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
skin = (g > 0.78) & (g < 0.91)   # only skin texels (matte lips >= 0.91, teeth and eyes keep their own roughness)
g2 = np.where(skin, np.maximum(G_FLOOR, g - SHEEN * spots), g)
orm[:, :, 1] = np.clip(g2 * 255 + 0.5, 0, 255).astype(orm.dtype)
cv2.imwrite(ORM_OUT, orm)
print(f'skin: blush max {float(w.max()):.2f}, sheen spots max {float(spots.max()):.2f}, '
      f'G skin mean {float(g[skin].mean()):.3f} -> {float(g2[skin].mean()):.3f}, min {float(g2[skin].min()):.3f}')
