"""Lady Luck's first face, touched up (see scripts/lady-luck-old-look.mjs): python this <dir>

The face she had before the likeness pass, kept as itself: her broader, softer face, her wide smile with full
lips, hazel green eyes and rosy skin. Cleaned up: even skin with no grey patches, no creases under the eyes or
beside the mouth, clear eyes with real lashes, neat brows, a smoother jaw. An adult woman in her mid twenties.
It uses the same mesh and texture layout as the new face, and meets the head on exactly the same rim.
(Face map: u = (a + 51.5) / 103, v = (47.5 - b) / 106, degrees.) Needs numpy, scipy, Pillow.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree
from lady_luck_face_tools import curve, low, smooth, to_lab, to_rgb

work = sys.argv[1]
rng = np.random.default_rng(25)
load = lambda name, kind, width: np.fromfile(f'{work}/{name}', dtype=kind).reshape(-1, width)

# --- shape ---------------------------------------------------------------------------------------------------
old, fitted = load('old-pos.f32', np.float32, 3).astype(float), load('fit-pos.f32', np.float32, 3).astype(float)
normals, index = load('old-nrm.f32', np.float32, 3).astype(float), load('index.i32', np.int32, 3)
JAW = [(1.470, 1.0), (1.490, 0.950), (1.505, 0.935), (1.5225, 0.950), (1.540, 0.975), (1.562, 1.0)]


def touch(p):
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    front = smooth(z, -0.045, 0.018)
    inner = 1 - smooth(np.abs(x), 0.067, 0.076)
    out = p.copy()
    # A smoother taper to the chin than she had, still broader than the new face.
    out[:, 0] = x * (1 + (curve(y, JAW) - 1) * front * inner)
    # The corners of her smile turn up; the mouth comes in a touch at its ends.
    ax = np.abs(x)
    mouth = np.exp(-0.5 * ((y - 1.5445) / 0.0135) ** 2) * front
    out[:, 0] *= 1 - 0.055 * mouth * (1 - smooth(ax, 0.030, 0.052))
    out[:, 1] += 0.0022 * np.exp(-0.5 * ((ax - 0.028) / 0.010) ** 2) * mouth
    # Slightly larger eyes, a slightly finer nose.
    for sd in (1, -1):
        dx, dy = x - sd * 0.0305, y - 1.6165
        pull = 0.085 * np.exp(-0.5 * ((dx / 0.0135) ** 2 + (dy / 0.0095) ** 2)) * front
        out[:, 0] += dx * pull
        out[:, 1] += dy * pull * 1.25
    nose = np.exp(-0.5 * ((y - 1.576) / 0.011) ** 2) * (1 - smooth(ax, 0.014, 0.027)) * front
    out[:, 0] -= x * 0.085 * nose
    return out


moved = touch(old)
# The rim: exactly where the new face has it, so hair, neck and head fit both.
sides = np.sort(np.vstack([index[:, [0, 1]], index[:, [1, 2]], index[:, [2, 0]]]), axis=1)
_, same = np.unique(np.round(old, 6), axis=0, return_inverse=True)
same = same.ravel()
joined = np.sort(same[sides], axis=1)
_, first, count = np.unique(joined, axis=0, return_index=True, return_counts=True)
edge = np.unique(sides[first[count == 1]])
edge = edge[(old[edge, 1] < 1.50) | (np.abs(old[edge, 0]) > 0.045) | (old[edge, 1] > 1.66)]
away, _ = cKDTree(old[edge]).query(old)
free = smooth(away, 0.0, 0.013)[:, None]
final = fitted + (moved - fitted) * free
e = 2e-4
J = np.stack([(touch(old + np.eye(3)[k] * e) - touch(old - np.eye(3)[k] * e)) / (2 * e) for k in range(3)], axis=2)
turned = np.einsum('ijk,ik->ij', np.transpose(np.linalg.inv(J), (0, 2, 1)), normals)
turned /= np.maximum(np.linalg.norm(turned, axis=1, keepdims=True), 1e-9)
kept = load('fit-nrm.f32', np.float32, 3).astype(float)
turned = kept + (turned - kept) * free
turned /= np.maximum(np.linalg.norm(turned, axis=1, keepdims=True), 1e-9)
final.astype(np.float32).tofile(f'{work}/pos-out.f32')
turned.astype(np.float32).tofile(f'{work}/nrm-out.f32')
print(f'old face: moved up to {1000 * np.linalg.norm(moved - old, axis=1).max():.1f} mm, rim of {len(edge)} points')

# --- colour ----------------------------------------------------------------------------------------------------
image = np.asarray(Image.open(f'{work}/face_color.webp').convert('RGB')).astype(np.float64)
size = image.shape[0]
a, b = np.meshgrid((np.arange(size) + 0.5) / size * 103 - 51.5, 47.5 - (np.arange(size) + 0.5) / size * 106)
aa = np.abs(a)
lab = to_lab(image)
px = lambda deg: (deg + 51.5) / 103 * size
py = lambda deg: (47.5 - deg) / 106 * size
eye = 1 - smooth(np.sqrt(((aa - 14) / 6.6) ** 2 + ((b - 5.9) / 3.0) ** 2), 0.85, 1.12)
t = np.clip(aa / 14.3, 0, 1)
topOuter, lowOuter = -17.7 - 5.7 * t ** 1.9, -28.7 + 5.3 * t ** 2.6
topInner = np.interp(aa, [0, 2, 4, 6, 8, 10, 12, 13.2, 14.2], [-20.15, -20.30, -20.62, -21.12, -21.70, -22.32, -22.90, -23.30, -23.65])
lowInner = np.interp(aa, [0, 4, 8, 10, 12, 13.2, 14.2], [-24.38, -24.44, -24.58, -24.58, -24.42, -24.12, -23.65])
inMouth = smooth(topOuter - b, -0.5, 0.5) * smooth(b - lowOuter, -0.6, 0.6) * (1 - smooth(aa, 13.8, 15))
opening = smooth(topInner - b, -0.25, 0.15) * smooth(b - lowInner, -0.25, 0.15) * (1 - smooth(aa, 13.8, 14.6))
lips = inMouth * (1 - opening)
brow = np.exp(-0.5 * ((b - 12.4) / 2.5) ** 2) * smooth(aa, 3.5, 6) * (1 - smooth(aa, 25, 29))
skin = (1 - eye) * (1 - inMouth)
face = skin * (aa < 40) * (b > -40) * (b < 32)
clean = np.maximum(face * (1 - brow * 0.95), 1e-7)
out = lab.copy()

# Skin: one clean rosy peach. Broad tone is set, not inherited (that is where the grey patches were); fine
# texture stays, a little quieter. Blush high on the cheeks and a breath of it on the nose and chin.
blush = np.exp(-0.5 * ((aa - 19.5) / 8.0) ** 2 - 0.5 * ((b + 7.5) / 7.0) ** 2)
broad = [low(lab[..., k], clean, 26) for k in range(3)]
shape_ = low(lab[..., 0], clean, 60) - np.average(broad[0], weights=clean)
want = [69.0 + 0.16 * shape_ - 1.0 * blush + 1.6 * np.exp(-0.5 * (a / 5) ** 2 - 0.5 * ((b - 1) / 9) ** 2),
        14.8 + 6.0 * blush + 2.4 * np.exp(-0.5 * (a / 4) ** 2 - 0.5 * ((b + 7) / 4) ** 2) + 1.4 * np.exp(-0.5 * (a / 7) ** 2 - 0.5 * ((b + 33) / 4) ** 2),
        19.4 - 2.2 * blush]
reach = skin * (1 - smooth(aa, 37, 48)) * smooth(b, -47, -36) * (1 - smooth(b, 31, 42))
for k in range(3):
    fine = lab[..., k] - broad[k]
    # (Shadow drawn round the nose and lids belongs to her; it only gets lighter.)
    keep = 0.62 if k == 0 else 0.45
    out[..., k] += (want[k] + fine * np.where(brow > 0.3, 1.0, keep) - lab[..., k]) * reach


def along(points, wide):
    best = np.full(a.shape, 1e9)
    for (a0, b0), (a1, b1) in zip(points[:-1], points[1:]):
        k = np.clip(((aa - a0) * (a1 - a0) + (b - b0) * (b1 - b0)) / ((a1 - a0) ** 2 + (b1 - b0) ** 2), 0, 1)
        best = np.minimum(best, np.hypot(aa - a0 - k * (a1 - a0), b - b0 - k * (b1 - b0)))
    return np.exp(-0.5 * (best / wide) ** 2)


# Lines eased: beside the mouth, under the eyes and at their corners.
lines = np.maximum.reduce([along([(9.6, -9.5), (13.0, -14.5), (17.0, -20.5), (17.8, -26.0)], 2.3),
                           along([(7.0, 1.5), (11.0, 0.2), (16.0, -0.2), (21.5, 1.6)], 1.9),
                           along([(22.0, 4.8), (27.0, 2.4)], 2.4)])
young = np.clip(lines * 0.95, 0, 0.92) * (1 - gaussian_filter(np.maximum(inMouth, eye), 3))
for k in range(3):
    grain = out[..., k] - gaussian_filter(out[..., k], 2.0)
    out[..., k] += (want[k] + grain * 0.5 + (0.8 if k == 0 else 0) - out[..., k]) * young

# Lips: full, soft rose, an even surface with a soft light on the lower one, a clean edge.
mean = [np.average(lab[..., k], weights=lips) for k in range(3)]
even = [low(lab[..., k], lips + 1e-6, 5) for k in range(3)]
shine = 5.5 * np.exp(-0.5 * (a / 5.5) ** 2 - 0.5 * ((b + 26.2) / 0.9) ** 2)
for k, goal in enumerate((51.5, 27.0, 13.5)):
    value = goal + (even[k] - mean[k]) * 0.75 + (lab[..., k] - even[k]) * 0.35 + (shine if k == 0 else 0)
    out[..., k] += (value - out[..., k]) * lips
# The dark ends of the opening are softened: they drew her mouth too wide.
ends = opening * smooth(aa, 11.2, 13.4)
for k, goal in enumerate((40.0, 26.0, 12.0)):
    out[..., k] += (goal - out[..., k]) * ends * 0.75
teeth = opening * smooth(lab[..., 0], 55, 72)
for k, (goal, much) in enumerate(((None, 0), (0.5, 0.6), (6.5, 0.5))):
    if goal is not None:
        out[..., k] += (goal - lab[..., k]) * much * teeth
out[..., 0] += 1.5 * teeth

# Eyes: clear whites, a brighter hazel green iris with a darker ring.
for sd in (-1, 1):
    ex, ey = sd * 12.72 if sd > 0 else -13.62, 6.05
    r = np.hypot(a - ex, (b - ey))
    seen = eye * smooth(lab[..., 0], 8, 18)
    iris = (1 - smooth(r, 1.95, 2.25)) * smooth(r, 0.62, 0.95) * seen
    ring = np.exp(-0.5 * ((r - 2.05) / 0.22) ** 2) * seen * (lab[..., 0] < 70)
    out[..., 0] += (13.0 * iris * (0.45 + 0.55 * smooth(ey + 1.2 - b, 0, 2.4)) - 9.0 * ring)
    out[..., 1] += (-9.0 - out[..., 1]) * 0.45 * iris
    out[..., 2] += (25.0 - out[..., 2]) * 0.45 * iris
    white = eye * smooth(lab[..., 0], 58, 72) * (1 - smooth(np.hypot(lab[..., 1], lab[..., 2]), 9, 17)) * smooth(r, 2.2, 2.6)
    out[..., 0] += 5.0 * white
    out[..., 1] += (0.6 - out[..., 1]) * 0.7 * white
    out[..., 2] += (0.8 - out[..., 2]) * 0.7 * white

# Brows: the same hairs, neater: strays outside the shape go, inside they are soft brown and even.
arch = np.interp(aa, [5.5, 8, 12, 16, 20, 24, 27.5], [10.9, 11.7, 13.1, 14.1, 14.0, 12.5, 10.7])
half = np.interp(aa, [5.5, 8, 12, 16, 20, 24, 27.5], [0.95, 1.35, 1.40, 1.25, 1.0, 0.65, 0.2])
inside = 1 - smooth(np.abs(b - arch) / half, 0.75, 1.35)
inside = inside * smooth(aa, 5.2, 7.2) * (1 - smooth(aa, 25.5, 27.8))
dark = np.clip((want[0] - gaussian_filter(out[..., 0], 0.8)) / 24, 0, 1) * brow
stray = dark * (1 - inside)
for k in range(3):
    out[..., k] += (want[k] - out[..., k]) * np.clip(stray * 1.5, 0, 0.9)
# (Her own brow hairs carry it: the tone under them is evened, the hairs themselves stay sharp.)
fill = inside * 0.80
for k, goal in enumerate((43.0, 10.5, 18.0)):
    own = lab[..., k] - gaussian_filter(lab[..., k], 7)
    out[..., k] += (goal + own * (1.5 if k == 0 else 0.6) - out[..., k]) * fill

rgb = to_rgb(out)

# Lashes: a fine line along the upper lid and separate lashes sweeping up and out; faint short ones below.
BIG = 3
layer = Image.new('L', (size * BIG, size * BIG), 0)
draw = ImageDraw.Draw(layer)
scale = size / 2048
LID = np.array([(1152, 779), (1172, 759), (1198, 743), (1228, 734), (1258, 737), (1287, 750), (1314, 769), (1341, 789)], float) * 1.024
LOW = np.array([(1168, 789), (1200, 796), (1240, 798), (1280, 797), (1318, 793)], float) * 1.024
middle = 965.3 * 1.024
for sd in (1, -1):
    place = lambda p: (np.stack([middle + (p[:, 0] - middle) * sd, p[:, 1]], 1)) * scale * BIG
    f = np.linspace(0, len(LID) - 1, 80)
    line = np.stack([np.interp(f, np.arange(len(LID)), LID[:, k]) for k in (0, 1)], 1)
    line = np.stack([gaussian_filter(line[:, k], 4, mode='nearest') for k in (0, 1)], 1)
    where = place(line)
    for k in range(len(where) - 1):
        q = k / (len(where) - 1)
        draw.line([tuple(where[k]), tuple(where[k + 1])], fill=int(150 + 95 * smooth(q, 0.1, 0.6)), width=max(1, int(BIG * scale * (1.6 + 3.4 * smooth(q, 0.05, 0.75)))))
    for q in np.linspace(0.10, 1.0, 30):
        k = q * (len(line) - 1)
        root = np.array([np.interp(k, np.arange(len(line)), line[:, i]) for i in (0, 1)])
        lean = np.radians(np.interp(q, [0, 0.35, 0.7, 1.0], [100, 86, 58, 32]) + rng.uniform(-6, 6))
        long_ = np.interp(q, [0, 0.4, 0.85, 1.0], [11, 19, 27, 24]) * rng.uniform(0.8, 1.1)
        s_ = np.linspace(0, 1, 9)
        bend = lean + s_ * 0.55
        path = root + np.cumsum(np.stack([np.cos(bend), -np.sin(bend)], 1) * long_ / 9, axis=0)
        w_ = place(path)
        for i in range(8):
            draw.line([tuple(w_[i]), tuple(w_[i + 1])], fill=int(235 * (1 - 0.55 * i / 8)), width=max(1, int(BIG * scale * (2.6 - 1.9 * i / 8))))
    for q in np.linspace(0.25, 1.0, 15):
        k = q * (len(LOW) - 1)
        root = np.array([np.interp(k, np.arange(len(LOW)), LOW[:, i]) for i in (0, 1)])
        lean = np.radians(-np.interp(q, [0, 1], [95, 50]) + rng.uniform(-6, 6))
        path = np.stack([root, root + np.array([np.cos(lean), -np.sin(lean)]) * rng.uniform(6, 9)])
        w_ = place(path)
        draw.line([tuple(w_[0]), tuple(w_[1])], fill=95, width=max(1, int(BIG * scale * 1.2)))
lash = np.asarray(layer.resize((size, size), Image.BOX)).astype(float)[..., None] / 255
rgb = rgb * (1 - lash) + np.array([42.0, 27, 20]) * lash
Image.fromarray((rgb + 0.5).astype(np.uint8)).save(f'{work}/face_color.png')

# Relief: the creases go here too, and the pores are a little quieter.
relief = np.asarray(Image.open(f'{work}/face_normal.webp').convert('RGB')).astype(np.float64)
flat = np.clip(young + 0.30 * reach, 0, 0.95)
flat = np.asarray(Image.fromarray((flat * 255).astype(np.uint8)).resize(relief.shape[1::-1])).astype(np.float64)[..., None] / 255
Image.fromarray((relief + (np.array([128.0, 128, 255]) - relief) * flat + 0.5).astype(np.uint8)).save(f'{work}/face_normal.png')
print('old face: done')
