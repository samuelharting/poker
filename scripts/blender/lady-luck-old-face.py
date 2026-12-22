"""Lady Luck's first face, touched up (see scripts/lady-luck-old-look.mjs): python this <dir>

The face she had before the likeness pass, kept as itself: her broader, softer face, a relaxed smile with full
lips, hazel green eyes and rosy skin. Cleaned up: even skin with no grey patches, no creases under the eyes or
beside the mouth, clear eyes with real lashes, neat brows, a defined jaw. An adult woman of about twenty-five:
no lines, but grown proportions (a full-length chin, cheekbones, brows with weight), never a girl's round face.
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
place = load('uv.f32', np.float32, 2).astype(float)
ang, ele = place[:, 0] * 103 - 51.5, 47.5 - place[:, 1] * 106
JAW = [(1.470, 1.0), (1.490, 0.900), (1.505, 0.842), (1.5225, 0.860), (1.540, 0.900), (1.562, 0.955), (1.590, 0.985), (1.615, 1.0)]
TOP_INNER = lambda aa: np.interp(aa, [0, 2, 4, 6, 8, 10, 12, 13.2, 14.2], [-20.15, -20.30, -20.62, -21.12, -21.70, -22.32, -22.90, -23.30, -23.65])
LOW_INNER = lambda aa: np.interp(aa, [0, 4, 8, 10, 12, 13.2, 14.2], [-24.38, -24.44, -24.58, -24.58, -24.42, -24.12, -23.65])
MM = 0.00297  # metres to a degree of the face map, round the mouth
REST = 0.0011  # how far her lips are apart at rest, in the middle


def sheets(p, t):
    """The teeth and the inside of the mouth are a sheet of their own behind the lips: True for them."""
    _, same = np.unique(np.round(p, 5), axis=0, return_inverse=True)
    same = same.ravel()
    group = np.arange(same.max() + 1)

    def find(k):
        while group[k] != k:
            group[k] = group[group[k]]
            k = group[k]
        return k
    for one, two, three in same[t]:
        k = find(one)
        group[find(two)] = k
        group[find(three)] = k
    owner = np.array([find(k) for k in same])
    return owner != np.bincount(owner).argmax()


behind = sheets(old, index)


def touch(p):
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    ax, aa = np.abs(x), np.abs(ang)
    front = smooth(z, -0.045, 0.018)
    inner = 1 - smooth(ax, 0.067, 0.076)
    out = p.copy()
    # A smoother taper to the chin than she had.
    out[:, 0] = x * (1 + (curve(y, JAW) - 1) * front * inner)
    # A relaxed smile: the jaw comes up, the lips rest almost closed over the teeth. That also takes the length
    # out of her face. (Measured on the face map, where the lips' own edges are known.)
    top, low_ = TOP_INNER(aa), LOW_INNER(aa)
    shut = np.maximum((top - low_) * MM - REST * (1 - smooth(aa, 7, 13)), 0)
    side_ = 1 - smooth(aa, 13.5, 24)
    lipTop, lipLow = -17.7 - 5.7 * np.clip(aa / 14.3, 0, 1) ** 1.9, -28.7 + 5.3 * np.clip(aa / 14.3, 0, 1) ** 2.6
    middle = (top + low_) / 2
    down = np.where(ele > middle, 1 - 0.25 * smooth(ele, top, lipTop) - 0.75 * smooth(ele, lipTop, -13.8), 0)
    up = np.where(ele <= middle, 1 - 0.06 * smooth(-ele, -low_, -lipLow) - 0.62 * smooth(-ele, -lipLow, 36), 0)
    # (Below the lips the whole jaw goes, wider than the mouth.)
    jaw_side = 1 - smooth(aa, 20, 46)
    whole = (TOP_INNER(0) - LOW_INNER(0)) * MM - REST
    lower = np.where(ele > lipLow, shut * side_, shut * side_ * (1 - smooth(-ele, -lipLow, 34)) + whole * jaw_side * smooth(-ele, -lipLow, 34))
    skin_ = ~behind
    out[:, 1] += skin_ * front * (-0.20 * shut * side_ * down + 0.80 * lower * up)
    # Lips at rest are fuller to the front and a little less wide; the corners stay up.
    mouth = np.exp(-0.5 * ((ele + 22.6) / 4.2) ** 2) * front
    out[:, 0] *= 1 - 0.035 * mouth * (1 - smooth(ax, 0.026, 0.050))
    out[:, 1] += 0.0042 * np.exp(-0.5 * ((aa - 13.5) / 4.4) ** 2) * mouth
    out[:, 2] -= skin_ * 0.0010 * mouth * (1 - smooth(aa, 6, 16))
    # (Teeth and mouth lining tuck in behind the closed lips, clear of the chin that came up.)
    out[:, 1] = np.where(behind, 1.5475 + (out[:, 1] - 1.5475) * 0.62, out[:, 1])
    out[:, 2] -= behind * 0.0055
    # Larger, more open eyes.
    for sd in (1, -1):
        dx, dy = x - sd * 0.0305, y - 1.6160
        pull = np.exp(-0.5 * ((dx / 0.0150) ** 2 + (dy / 0.0105) ** 2)) * front
        out[:, 0] += dx * pull * 0.150
        out[:, 1] += dy * pull * 0.255
    # A shorter, softer nose: the tip comes up and in, the wings a little closer.
    nose = np.exp(-0.5 * ((y - 1.5745) / 0.0090) ** 2) * (1 - smooth(ax, 0.013, 0.027)) * front
    out[:, 1] += 0.0030 * nose
    out[:, 2] -= 0.0030 * nose * (1 - smooth(ax, 0.004, 0.016))
    out[:, 0] -= x * 0.150 * nose
    bridge = np.exp(-0.5 * ((y - 1.594) / 0.010) ** 2) * (1 - smooth(ax, 0.004, 0.013)) * front
    out[:, 2] -= 0.0012 * bridge
    # Cheeks: softly full, high up and beside the mouth, nothing sunken.
    apple = np.exp(-0.5 * ((ax - 0.040) / 0.011) ** 2 - 0.5 * ((y - 1.585) / 0.011) ** 2) * front
    beside_ = np.exp(-0.5 * ((ax - 0.038) / 0.011) ** 2 - 0.5 * ((y - 1.556) / 0.014) ** 2) * front
    out[:, 2] += 0.0012 * apple + 0.0016 * beside_ * skin_
    return out


moved = touch(old)
_, same = np.unique(np.round(old, 6), axis=0, return_inverse=True)
same = same.ravel()
# The folds from nose to mouth, beside the mouth and under the eyes are in the shape itself: the skin there is
# drawn smooth, held by what lies round it. (Lips, nose and lids keep their form.)
aa_ = np.abs(ang)
at_lips = smooth(aa_, 13.0, 16.5) + smooth(ele, -16.6, -14.4) + smooth(-ele, 29.0, 31.5)
cheeks = smooth(ele, -41, -36) * (1 - smooth(ele, -4.5, -1.0)) * (1 - smooth(aa_, 34, 41)) * np.clip(at_lips, 0, 1)
cheeks *= np.clip(smooth(aa_, 8.6, 11.5) + smooth(-ele, 13.0, 15.5), 0, 1)
bags = smooth(aa_, 6.0, 9.0) * (1 - smooth(aa_, 24, 29)) * smooth(ele, -9, -5) * (1 - smooth(ele, 0.6, 1.9))
corners = smooth(aa_, 21.0, 23.5) * (1 - smooth(aa_, 31, 36)) * smooth(ele, -3, 1) * (1 - smooth(ele, 9, 12))
calm = np.clip(np.maximum.reduce([cheeks, bags, corners]), 0, 1) * ~behind
count_ = same.max() + 1
weld = np.zeros((count_, 3))
weld[same] = moved
hold = np.zeros(count_)
hold[same] = calm
pairs = np.unique(np.sort(np.vstack([same[index[:, [0, 1]]], same[index[:, [1, 2]]], same[index[:, [2, 0]]]]), axis=1), axis=0)
pairs = pairs[pairs[:, 0] != pairs[:, 1]]
near_ = np.bincount(pairs.ravel(), minlength=count_).astype(float)
for _ in range(75):
    total = np.stack([np.bincount(pairs[:, 0], weld[pairs[:, 1], k], count_) + np.bincount(pairs[:, 1], weld[pairs[:, 0], k], count_) for k in range(3)], 1)
    weld += (total / np.maximum(near_, 1)[:, None] - weld) * (0.55 * hold)[:, None]
moved = np.where(behind[:, None], moved, weld[same])
# Firm cheeks on the smooth shape: the cheekbone high and to the side, soft beside the smile, then in to the jaw.
px_, py_ = np.abs(moved[:, 0]), moved[:, 1]
ahead_ = smooth(moved[:, 2], -0.030, 0.020) * ~behind
round_ = np.exp(-0.5 * ((px_ - 0.046) / 0.0115) ** 2 - 0.5 * ((py_ - 1.587) / 0.0100) ** 2)
soft_side = np.exp(-0.5 * ((px_ - 0.043) / 0.0120) ** 2 - 0.5 * ((py_ - 1.551) / 0.0150) ** 2)
moved[:, 2] += (0.0026 * round_ + 0.0014 * soft_side) * ahead_
moved[:, 0] += np.sign(moved[:, 0]) * (0.0014 * round_ - 0.0006 * soft_side) * ahead_
# The rim: exactly where the new face has it, so hair, neck and head fit both.
sides = np.sort(np.vstack([index[:, [0, 1]], index[:, [1, 2]], index[:, [2, 0]]]), axis=1)
joined = np.sort(same[sides], axis=1)
_, first, count = np.unique(joined, axis=0, return_index=True, return_counts=True)
edge = np.unique(sides[first[count == 1]])
edge = edge[(old[edge, 1] < 1.50) | (np.abs(old[edge, 0]) > 0.045) | (old[edge, 1] > 1.66)]
away, _ = cKDTree(old[edge]).query(old)
free = smooth(away, 0.0, 0.013)[:, None]
final = fitted + (moved - fitted) * free


def face_normals(p, t, same_):
    n = np.zeros((same_.max() + 1, 3))
    c = p[t]
    flat = np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0])
    for k in range(3):
        np.add.at(n, same_[t[:, k]], flat)
    n = n[same_]
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


# How the surface turned, on top of the normals she came with; where the folds went, the smooth shape's own.
shape_now = face_normals(final, index, same)
turned = normals + shape_now - face_normals(old, index, same)
turned += (shape_now - turned) * (1 - (1 - calm) ** 3)[:, None]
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
lab0 = lab.copy()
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
blush = np.exp(-0.5 * ((aa - 23.0) / 8.0) ** 2 - 0.5 * ((b + 6.0 - (aa - 23) * 0.30) / 5.2) ** 2)
broad = [low(lab[..., k], clean, 26) for k in range(3)]
shape_ = low(lab[..., 0], clean, 60) - np.average(broad[0], weights=clean)
# (Shape, drawn softly: light on the cheekbone, shade under it and along the jaw, beside the nose; none on its ridge.)
bone = np.exp(-0.5 * ((aa - 24) / 7) ** 2 - 0.5 * ((b - 0.5 + (aa - 24) * 0.12) / 3.0) ** 2)
under_bone = np.exp(-0.5 * ((b + 13.0 - (aa - 30) * 0.45) / 4.2) ** 2) * smooth(aa, 19, 29)
jawline = smooth(aa * 0.55 - b, 44, 58) * smooth(-b, 12, 24)
beside = np.exp(-0.5 * ((aa - 6.6) / 1.7) ** 2) * smooth(b, -9, -4) * (1 - smooth(b, 6, 12))
ridge = np.exp(-0.5 * (a / 3.0) ** 2) * smooth(b, -13, -8) * (1 - smooth(b, 4, 10))
temple = smooth(aa, 25, 36) * smooth(b, 6, 14)
want = [64.5 + 0.16 * shape_ - 2.0 * blush + 3.2 * bone - 7.0 * under_bone - 6.5 * jawline - 3.0 * beside - 1.0 * ridge - 4.0 * temple,
        15.2 + 1.6 * under_bone + 1.2 * jawline + 0.8 * temple + 7.5 * blush + 2.4 * np.exp(-0.5 * (a / 4) ** 2 - 0.5 * ((b + 7) / 4) ** 2) + 1.4 * np.exp(-0.5 * (a / 7) ** 2 - 0.5 * ((b + 33) / 4) ** 2),
        23.0 - 2.0 * blush + 1.0 * under_bone]
# (Up past the hairline as well: the hair once painted on her forehead goes.)
reach = skin * (1 - smooth(aa, 42, 50)) * smooth(b, -47, -36) * (1 - smooth(b, 41, 47))
painted = np.clip(smooth(b, 23, 29) + smooth(aa, 31, 36) * smooth(b, 4, 12), 0, 1)
for k in range(3):
    fine = lab[..., k] - broad[k]
    # (Shadow drawn round the nose and lids belongs to her; it only gets lighter.)
    keep = np.where((aa < 9) & (b < 2), 0.55, 0.30) if k == 0 else 0.30
    keep = keep + (0.75 - keep) * np.exp(-0.5 * (np.maximum(np.hypot((aa - 14) / 8.5, (b - 6.5) / 4.0) - 1, 0) / 0.12) ** 2)
    out[..., k] += (want[k] + fine * np.where(brow > 0.3, 1.0, keep) * (1 - painted) - lab[..., k]) * reach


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
shine = 6.0 * np.exp(-0.5 * (a / 5.5) ** 2 - 0.5 * ((b + 26.2) / 0.9) ** 2)
for k, goal in enumerate((49.0, 27.5, 14.0)):
    value = goal + (even[k] - mean[k]) * 0.75 + (lab[..., k] - even[k]) * 0.35 + (shine if k == 0 else 0)
    # (The colour runs out softly at the corners and at the edge: lips, not a painted shape.)
    out[..., k] += (value - out[..., k]) * np.clip(gaussian_filter(lips, 3.5 * size / 2048) * 1.05, 0, 1) * (1 - 0.75 * smooth(aa, 11.6, 14.2))
# The dark ends of the opening are softened: they drew her mouth too wide.
ends = opening * smooth(aa, 11.2, 13.4)
for k, goal in enumerate((40.0, 26.0, 12.0)):
    out[..., k] += (goal - out[..., k]) * ends * 0.75
teeth = opening * smooth(lab[..., 0], 55, 72)
for k, (goal, much) in enumerate(((None, 0), (0.5, 0.6), (6.5, 0.5))):
    if goal is not None:
        out[..., k] += (goal - lab[..., k]) * much * teeth
# (What shows between resting lips lies in their shadow.)
out[..., 0] += (30 - out[..., 0]) * opening * 0.9
out[..., 1] += (22 - out[..., 1]) * opening * 0.8
out[..., 2] += (12 - out[..., 2]) * opening * 0.8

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

# Lids: a soft warm shadow over the lash line, up to the crease.
lid = np.exp(-0.5 * ((b - 8.3 - 0.9 * np.cos((aa - 14) / 6.5)) / 1.25) ** 2) * smooth(aa, 7.0, 10.0) * (1 - smooth(aa, 19.5, 23.5)) * (1 - smooth(aa, 0, 6.5) * 0)
for k, much in enumerate((-6.5, 1.6, 0.8)):
    out[..., k] += much * lid

# Brows: hers are painted out; new ones are drawn hair by hair below.
arch = np.interp(aa, [5.5, 8, 12, 16, 20, 24, 27.5], [10.9, 11.7, 13.1, 14.1, 14.0, 12.5, 10.7])
gone = np.exp(-0.5 * (np.maximum(np.abs(b - arch) - 1.5, 0) / 0.8) ** 2) * smooth(aa, 3.0, 4.8) * (1 - smooth(aa, 28.5, 31))
for k in range(3):
    out[..., k] += (want[k] - out[..., k]) * gone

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
        draw.line([tuple(where[k]), tuple(where[k + 1])], fill=int(150 + 95 * smooth(q, 0.1, 0.6)), width=max(1, int(BIG * scale * (3.4 + 4.8 * smooth(q, 0.05, 0.75)))))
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
# Brows: slim, arched, ash blonde to light brown.
brows = Image.new('L', layer.size, 0)
pen = ImageDraw.Draw(brows)
BROW_A = np.array([6.3, 9, 12.5, 16, 19.5, 23, 26.6])
BROW_B = np.array([11.25, 12.05, 13.15, 14.20, 14.85, 14.45, 13.00])
BROW_H = np.array([0.80, 1.16, 1.18, 1.05, 0.84, 0.56, 0.18])
for sd in (1, -1):
    for _ in range(520):
        q = rng.uniform(0, 1) ** 0.92
        at_ = BROW_A[0] + (BROW_A[-1] - BROW_A[0]) * q
        mid, half_ = np.interp(at_, BROW_A, BROW_B), np.interp(at_, BROW_A, BROW_H)
        off = rng.uniform(-1, 1)
        slope = np.arctan2(np.interp(at_ + 0.6, BROW_A, BROW_B) - np.interp(at_ - 0.6, BROW_A, BROW_B), 1.2)
        lean = slope + np.radians(np.interp(q, [0, 0.18, 0.55, 1], [62, 34, 12, 2]) * (1 if off < 0.2 else -0.35))
        long_ = np.interp(q, [0, 0.3, 1], [1.5, 2.3, 1.9]) * rng.uniform(0.75, 1.15)
        points = [(at_ + long_ * f * np.cos(lean), mid + off * half_ + long_ * f * np.sin(lean) * 0.8) for f in np.linspace(0, 1, 5)]
        points = [(px(sd * u) * BIG, py(v) * BIG) for u, v in points]
        for f in range(4):
            pen.line([points[f], points[f + 1]], fill=int(rng.uniform(150, 240) * (1 - 0.18 * f) * np.interp(q, [0, 0.12, 0.85, 1], [0.45, 1, 1, 0.7])), width=max(1, int(BIG * scale * (2.3 - 0.4 * f))))
strokes = np.asarray(brows.resize((size, size), Image.BOX)).astype(float) / 255
bed = gaussian_filter(strokes, 5 * scale) * 0.72
strokes = np.clip(np.maximum(strokes, bed), 0, 0.92)[..., None]
rgb = rgb * (1 - strokes) + np.array([84.0, 59, 40]) * strokes

lash = np.asarray(layer.resize((size, size), Image.BOX)).astype(float)[..., None] / 255
rgb = rgb * (1 - lash) + np.array([30.0, 18, 13]) * lash
# Catch lights: one clear, one faint across from it.
for ex in (12.72, -13.62):
    for du, dv, size_, much in ((0.55, 0.85, 0.40, 0.95), (-0.65, -0.75, 0.26, 0.35)):
        spot = np.clip(1.4 - np.hypot(a - ex - du, b - 6.05 - dv) / size_, 0, 1)[..., None] * much
        rgb = rgb * (1 - spot) + 252.0 * spot
Image.fromarray((np.clip(rgb, 0, 255) + 0.5).astype(np.uint8)).save(f'{work}/face_color.png')

# Relief: the creases go here too, and the pores are a little quieter.
relief = np.asarray(Image.open(f'{work}/face_normal.webp').convert('RGB')).astype(np.float64)
flat = np.clip(young + 0.62 * reach, 0, 1)
flat = np.asarray(Image.fromarray((flat * 255).astype(np.uint8)).resize(relief.shape[1::-1])).astype(np.float64)[..., None] / 255
Image.fromarray((relief + (np.array([128.0, 128, 255]) - relief) * flat + 0.5).astype(np.uint8)).save(f'{work}/face_normal.png')
# Sheen: even and soft (the map she shares with the new face shines on nose, forehead and chin). Eyes are wet,
# lips a little less so, the cheekbones catch a breath of light.
gloss = 0.88 - 0.07 * bone * skin - 0.36 * eye - 0.34 * lips - 0.2 * opening
gloss = np.dstack([np.full_like(gloss, 255), np.clip(gloss, 0, 1) * 255, np.zeros_like(gloss)])
Image.fromarray((gloss + 0.5).astype(np.uint8)).resize((256, 256), Image.BOX).save(f'{work}/face_orm.png')

# --- her back: the name goes, the skin stays -----------------------------------------------------------------------
skin_map = np.asarray(Image.open(f'{work}/body_color.webp').convert('RGB')).astype(np.float64)
X0, Y0, X1, Y1 = 816, 32, 1184, 192
patch = skin_map[Y0:Y1, X0:X1]
light_ = patch.mean(-1)
ink = gaussian_filter((light_ < np.median(light_) - 9).astype(float), 1.0) > 0.08
ink = gaussian_filter(ink.astype(float), 2.2) > 0.12
bare = (~ink).astype(float)[..., None]
fill = gaussian_filter(patch * bare, (14, 14, 0)) / np.maximum(gaussian_filter(bare, (14, 14, 0)), 1e-3)
# (Its grain comes from the clean skin just below.)
other = skin_map[Y0 + 170:Y1 + 170, X0:X1]
grain = other - gaussian_filter(other, (6, 6, 0))
soft_ = gaussian_filter(ink.astype(float), 1.5)[..., None]
skin_map[Y0:Y1, X0:X1] = patch + (fill + grain - patch) * np.clip(soft_ * 1.6, 0, 1)
Image.fromarray(np.clip(skin_map + 0.5, 0, 255).astype(np.uint8)).save(f'{work}/body_bare.png')
print('old face: done')
