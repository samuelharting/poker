"""Last likeness pass on Lady Luck's face (see scripts/lady-luck-body-shape.mjs): python this <dir>

Shape: one smooth 3D warp measured against the reference sheet (front view, matched at eyes and chin): the jaw
tapers to a smaller, rounder chin, the smile curves up at its corners, the upper lip is finer and the teeth
taller. It is a function of place only and moves the face, the old head's rim and every layer of the mouth
together, so nothing can part or show through.
Colour: her face map was a dusty pink; the reference is a warm, golden peach with coral lips and darker brows.
Hue and saturation move broadly, fine detail stays. (Face map: u = (a + 51.5) / 103, v = (47.5 - b) / 106, degrees.)
Needs numpy, scipy, Pillow.
"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree
from lady_luck_face_tools import curve, low, smooth, to_lab, to_rgb

work = sys.argv[1]


# Heights (metres): nose base 1.566, upper lip 1.5545, teeth 1.5465 to 1.538, lower lip 1.526, chin 1.497.
JAW = [(1.470, 1.0), (1.490, 0.885), (1.505, 0.862), (1.512, 0.880), (1.5225, 0.905), (1.5364, 0.952), (1.562, 1.0)]
LIFT = [(1.468, 0.0), (1.484, 0.0021), (1.497, 0.0030), (1.526, 0.0023), (1.5385, 0.0010), (1.5465, 0.0030), (1.5545, 0.0011), (1.566, 0.0)]


def warp(p):
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    front = smooth(z, -0.045, 0.018)
    inner = 1 - smooth(np.abs(x), 0.067, 0.076)
    out = p.copy()
    out[:, 0] = x * (1 + (curve(y, JAW) - 1) * front * inner)
    corner = 0.0019 * np.exp(-0.5 * ((np.abs(x) - 0.0285) / 0.0095) ** 2 - 0.5 * ((y - 1.5465) / 0.011) ** 2)
    out[:, 1] = y + (curve(y, LIFT) * (1 - smooth(np.abs(x), 0.040, 0.066)) + corner) * front * inner
    return out


def warp_mesh(name):
    p = np.fromfile(f'{work}/{name}-pos.f32', np.float32).reshape(-1, 3).astype(np.float64)
    n = np.fromfile(f'{work}/{name}-nrm.f32', np.float32).reshape(-1, 3).astype(np.float64)
    # Normals follow the warp by its own Jacobian.
    e = 2e-4
    J = np.stack([(warp(p + np.eye(3)[k] * e) - warp(p - np.eye(3)[k] * e)) / (2 * e) for k in range(3)], axis=2)
    m = np.einsum('ijk,ik->ij', np.transpose(np.linalg.inv(J), (0, 2, 1)), n)
    m /= np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)
    q = warp(p)
    q.astype(np.float32).tofile(f'{work}/{name}-pos-out.f32')
    m.astype(np.float32).tofile(f'{work}/{name}-nrm-out.f32')
    print(f'face: {name} moved up to {1000 * np.linalg.norm(q - p, axis=1).max():.1f} mm')


warp_mesh('face')
warp_mesh('oldhead')


# --- a grown woman ---------------------------------------------------------------------------------------------
# (Owner, 2026-12-21: she must read as 25 to 28, nobody may guess under 23.) The same person, a few years on from a
# girl's round face: slimmer cheeks, cheekbones and a jaw to see, a slightly longer face, a calmer smile. Measured on
# the face map, where the edges of her lips are known. The rim stays put, so head, neck and hair fit as before.
def grow_up():
    p = np.fromfile(f'{work}/face-pos-out.f32', np.float32).reshape(-1, 3).astype(np.float64)
    n = np.fromfile(f'{work}/face-nrm-out.f32', np.float32).reshape(-1, 3).astype(np.float64)
    uv = np.fromfile(f'{work}/face-uv.f32', np.float32).reshape(-1, 2).astype(np.float64)
    t = np.fromfile(f'{work}/face-index.i32', np.int32).reshape(-1, 3)
    aa, b = np.abs(uv[:, 0] * 103 - 51.5), 47.5 - uv[:, 1] * 106
    _, same = np.unique(np.round(p, 6), axis=0, return_inverse=True)
    same = same.ravel()
    count = same.max() + 1
    pairs = np.sort(np.vstack([same[t[:, [0, 1]]], same[t[:, [1, 2]]], same[t[:, [2, 0]]]]), axis=1)
    pairs, uses = np.unique(pairs, axis=0, return_counts=True)
    # The teeth and the lining of the mouth are a sheet of their own behind the lips: they stay.
    group = np.arange(count)

    def find(k):
        while group[k] != k:
            group[k] = group[group[k]]
            k = group[k]
        return k
    for one, two in pairs:
        group[find(two)] = find(one)
    owner = np.array([find(k) for k in same])
    skin = owner == np.bincount(owner).argmax()
    x, y, z = p.T
    ax, side = np.abs(x), np.sign(x)
    front = smooth(z, -0.045, 0.018) * skin
    q = p.copy()
    # The smile comes about half way back to rest: less teeth, the corners still up.
    top = np.interp(aa, [0, 2, 4, 6, 8, 10, 12, 13.2, 14.2], [-20.15, -20.30, -20.62, -21.12, -21.70, -22.32, -22.90, -23.30, -23.65])
    low_ = np.interp(aa, [0, 4, 8, 10, 12, 13.2, 14.2], [-24.38, -24.44, -24.58, -24.58, -24.42, -24.12, -23.65])
    r = np.clip(aa / 14.3, 0, 1)
    lip_top, lip_low = -17.7 - 5.7 * r ** 1.9, -28.7 + 5.3 * r ** 2.6
    shut = (top - low_) * 0.00297 * CALMER * (1 - smooth(aa, 13.5, 22))
    middle = (top + low_) / 2
    down = np.where(b > middle, 1 - 0.3 * smooth(b, top, lip_top) - 0.7 * smooth(b, lip_top, -13.8), 0)
    up = np.where(b <= middle, 1 - 0.15 * smooth(-b, -low_, -lip_low) - 0.85 * smooth(-b, -lip_low, 36), 0)
    q[:, 1] += front * shut * (0.72 * up - 0.28 * down)
    mouth = np.exp(-0.5 * ((b + 22.6) / 4.6) ** 2) * front
    q[:, 0] *= 1 - 0.045 * mouth * (1 - smooth(ax, 0.026, 0.050))
    # (Behind them the lining draws back from the skin that moved over it; the teeth you see stay where they are.)
    away = np.maximum(smooth(ax, 0.0180, 0.0255), smooth(np.abs(y - 1.5445), 0.0052, 0.0095)) * ~skin
    q[:, 2] -= 0.0100 * away
    q[:, 0] *= 1 - 0.16 * away
    q[:, 1] += (1.5465 - q[:, 1]) * 0.34 * away
    # A chin with a little more to it (the calmer mouth already lengthens her face).
    chin = smooth(-b, 28, 37) * (1 - smooth(aa, 16, 40)) * front
    q[:, 1] += 0.0003 * chin
    # (Finer from the mouth down: a woman's jaw, not a heavy one.)
    q[:, 0] *= 1 - 0.060 * np.exp(-0.5 * ((y - 1.516) / 0.018) ** 2) * front
    # The smile reaches her cheeks, and her eyes are open and awake.
    q[:, 1] += 0.0007 * np.exp(-0.5 * ((aa - 14.5) / 5.0) ** 2 - 0.5 * ((b + 21.0) / 5.5) ** 2) * front
    for sd in (1, -1):
        dx, dy = x - sd * 0.0305, y - 1.6160
        pull = np.exp(-0.5 * ((dx / 0.0150) ** 2 + (dy / 0.0105) ** 2)) * front
        q[:, 0] += dx * pull * 0.020
        q[:, 1] += dy * pull * 0.060
    q[:, 2] += 0.0012 * chin * (1 - smooth(aa, 4, 13))
    # The round of the cheek goes down and in; the bone above it and the line of the jaw below it come out.
    bump = lambda cx, cy, wx, wy: np.exp(-0.5 * ((ax - cx) / wx) ** 2 - 0.5 * ((y - cy) / wy) ** 2) * front
    cheek, below, bone = bump(0.039, 1.572, 0.012, 0.012), bump(0.050, 1.549, 0.012, 0.016), bump(0.047, 1.5925, 0.010, 0.0075)
    q[:, 2] += -0.0056 * cheek - 0.0016 * below + 0.0026 * bone
    q[:, 0] += side * (-0.0020 * cheek - 0.0062 * below + 0.0012 * bone)
    # The smile folds beside her mouth are eased (not gone: she smiles), the nose tip sits a touch closer.
    at_lips = smooth(aa, 13.5, 17) + smooth(b, -16.4, -14.2) + smooth(-b, 29, 31.5)
    ease = smooth(b, -40, -35) * (1 - smooth(b, -6, -2)) * (1 - smooth(aa, 33, 40)) * np.clip(at_lips, 0, 1)
    under = smooth(aa, 6, 9) * (1 - smooth(aa, 24, 29)) * smooth(b, -9, -5) * (1 - smooth(b, 0.6, 1.9)) * skin
    ease = ease * np.clip(smooth(aa, 9, 12) + smooth(-b, 14, 16.5), 0, 1) * skin
    ease = np.maximum(ease, under)
    weld, hold = np.zeros((count, 3)), np.zeros(count)
    weld[same], hold[same] = q, ease
    links = pairs[pairs[:, 0] != pairs[:, 1]]
    many = np.maximum(np.bincount(links.ravel(), minlength=count), 1)[:, None]
    for _ in range(26):
        total = np.stack([np.bincount(links[:, 0], weld[links[:, 1], k], count) + np.bincount(links[:, 1], weld[links[:, 0], k], count) for k in range(3)], 1)
        weld += (total / many - weld) * (0.5 * hold)[:, None]
    q = np.where(skin[:, None], weld[same], q)
    tip = np.exp(-0.5 * ((y - 1.5775) / 0.0095) ** 2) * (1 - smooth(ax, 0.004, 0.017)) * front
    q[:, 2] -= 0.0034 * tip
    # Rim: the open edge at jaw, neck and temples does not move.
    ends = np.unique(pairs[uses == 1])
    place = np.zeros((count, 3))
    place[same] = p
    ends = ends[(place[ends, 1] < 1.50) | (np.abs(place[ends, 0]) > 0.045) | (place[ends, 1] > 1.66)]
    q = p + (q - p) * smooth(cKDTree(place[ends]).query(p)[0], 0.0, 0.013)[:, None]

    def normals(v):
        c = v[t]
        flat = np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0])
        out = np.zeros((count, 3))
        for k in range(3):
            np.add.at(out, same[t[:, k]], flat)
        out = out[same]
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)
    n = n + normals(q) - normals(p)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    # Under the jaw it does not face the table quite so squarely: the felt drew a green band there.
    turned = n.copy()
    turned[:, 1] = np.maximum(turned[:, 1], -0.34)
    n += (turned - n) * (smooth(-b, 37, 44) * skin)[:, None]
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    q.astype(np.float32).tofile(f'{work}/face-pos-out.f32')
    n.astype(np.float32).tofile(f'{work}/face-nrm-out.f32')
    print(f'face: grown up, moved up to {1000 * np.linalg.norm(q - p, axis=1).max():.1f} mm')


CALMER = 0.53
grow_up()

# --- colour ------------------------------------------------------------------------------------------------
image = np.asarray(Image.open(f'{work}/face_color.webp').convert('RGB')).astype(np.float64)
size = image.shape[0]
a, b = np.meshgrid((np.arange(size) + 0.5) / size * 103 - 51.5, 47.5 - (np.arange(size) + 0.5) / size * 106)
lab = to_lab(image)
aa = np.abs(a)
eye = 1 - smooth(np.sqrt(((aa - 14) / 6.4) ** 2 + ((b - 5.6) / 2.7) ** 2), 0.85, 1.15)
t = np.clip(aa / 14.3, 0, 1)
topOuter, lowOuter = -17.7 - 5.7 * t ** 1.9, -28.7 + 5.3 * t ** 2.6
topInner = np.interp(aa, [0, 2, 4, 6, 8, 10, 12, 13.2, 14.2], [-20.15, -20.30, -20.62, -21.12, -21.70, -22.32, -22.90, -23.30, -23.65])
lowInner = np.interp(aa, [0, 4, 8, 10, 12, 13.2, 14.2], [-24.38, -24.44, -24.58, -24.58, -24.42, -24.12, -23.65])
inMouth = smooth(topOuter - b, -0.5, 0.5) * smooth(b - lowOuter, -0.6, 0.6) * (1 - smooth(aa, 13.8, 15))
opening = smooth(topInner - b, -0.25, 0.15) * smooth(b - lowInner, -0.25, 0.15) * (1 - smooth(aa, 13.8, 14.6))
lips = inMouth * (1 - opening)
band = np.exp(-0.5 * ((b - 12.2) / 2.6) ** 2) * smooth(aa, 3.5, 6) * (1 - smooth(aa, 25, 29))
skin = (1 - eye) * (1 - inMouth)


face = skin * (aa < 40) * (b > -40) * (b < 34)
# (Brow hairs do not count as skin tone.)
clean = face * (1 - band * 0.95)
L0, A0, B0 = (low(lab[..., k], np.maximum(clean, 1e-4 * skin + 1e-7), 34) for k in range(3))
meanA, meanB = (np.average(v, weights=clean) for v in (A0, B0))
print(f'face: skin tone was L {np.average(L0, weights=clean):.0f} a {meanA:.1f} b {meanB:.1f}')
# Broad tone: golden peach, the blush kept (a little higher on the cheek, softer at its edge).
blush = np.exp(-0.5 * ((aa - 23) / 8.5) ** 2 - 0.5 * ((b + 4.5 - (aa - 23) * 0.30) / 5.5) ** 2)
# Cheekbone, the shade under it and along the jaw: a grown face, softly drawn.
bone = np.exp(-0.5 * ((aa - 25) / 7) ** 2 - 0.5 * ((b - 0.5 + (aa - 25) * 0.10) / 2.8) ** 2)
hollow = np.exp(-0.5 * ((b + 13.5 - (aa - 30) * 0.45) / 4.4) ** 2) * smooth(aa, 18, 28)
outer = smooth(aa, 29, 40) * smooth(-b, -6, 4)
jawline = smooth(aa * 0.55 - b, 44, 57) * smooth(-b, 12, 24)
wantA = 14.2 + 0.35 * (A0 - meanA) + 2.8 * blush + 2.2 * np.exp(-0.5 * (a / 4) ** 2 - 0.5 * ((b + 6) / 4) ** 2)
wantB = 22.6 + 0.35 * (B0 - meanB) - 2.4 * blush
# Shading painted into the skin (sockets, sides of the nose, forehead shine) is eased toward even light.
wide = low(L0, np.maximum(clean, 1e-7), 150)
wantL = L0 + (wide - L0) * 0.42 + 4.6 + 2.4 * bone - 2.6 * hollow - 2.0 * jawline - 2.2 * outer
reach = skin * (1 - smooth(aa, 38, 48)) * smooth(b, -48, -38) * (1 - smooth(b, 34, 44))
out = lab.copy()
for k, was, now in ((0, L0, wantL), (1, A0, wantA), (2, B0, wantB)):
    out[..., k] += (now - was) * reach
# Under the jaw her tone runs over into the neck's (a grey band used to lie there, like the edge of a mask).
neck = [np.average(lab[..., k], weights=(aa < 25) * (b < -50.5) * (b > -56) + 1e-9) for k in range(3)]
seam = smooth(-b, 31, 38) * (1 - smooth(aa, 40, 49)) * smooth(size - 1 - np.arange(size)[:, None], 4, 30)
over = smooth(-b, 36, 50)
for k, face_ in enumerate((np.average(wantL, weights=clean), 14.2, 22.6)):
    out[..., k] += (face_ * (1 - over) + neck[k] * over - gaussian_filter(out[..., k], 16)) * seam * 0.85
# (And no grey left anywhere along the jaw: never colder or darker than the neck it meets.)
along_jaw = smooth(-b, 26, 33) * smooth(aa, 27, 35)
for k, much in enumerate((0.7, 1.0, 1.0)):
    out[..., k] += np.clip(neck[k] - gaussian_filter(out[..., k], 9), 0, None) * along_jaw * much
# Under the eyes the painted creases go with the ones in the shape.
crease = np.exp(-0.5 * ((b - 0.4 + 0.0 * aa) / 1.7) ** 2) * smooth(aa, 6, 9) * (1 - smooth(aa, 22, 27)) * (1 - gaussian_filter(eye, 3)) * 0.65
for k in range(3):
    out[..., k] += (low(out[..., k], np.maximum(clean, 1e-7), 30) + (0.8 if k == 0 else 0) - gaussian_filter(out[..., k], 2.0)) * crease
# Lips: coral, a clean soft edge.
lipL, lipA, lipB = (np.average(lab[..., k], weights=lips) for k in range(3))
print(f'face: lips were L {lipL:.0f} a {lipA:.1f} b {lipB:.1f}')
for k, goal, keep in ((0, 48.0, 1.15), (1, 27.5, 0.9), (2, 16.5, 0.9)):
    mean = (lipL, lipA, lipB)[k]
    out[..., k] += ((goal + (lab[..., k] - mean) * keep) - lab[..., k]) * lips
# Teeth: natural white, not grey.
teeth = opening * smooth(lab[..., 0], 55, 72)
out[..., 0] += 0.5 * teeth
out[..., 1] += (0.5 - lab[..., 1]) * 0.5 * teeth
out[..., 2] += (9 - lab[..., 2]) * 0.4 * teeth
# Brows: the same hairs, darker and fuller.
base = low(out[..., 0], np.maximum(clean, 1e-7), 34)
hair = np.clip((base - gaussian_filter(out[..., 0], 1.2)) / 9, 0, 1.6) * band
out[..., 0] -= 13.0 * np.clip(gaussian_filter(hair, 1.6), 0, 1)
out[..., 1] += (9.5 - out[..., 1]) * 0.35 * np.clip(hair, 0, 1)
# Young skin: the smile folds beside her mouth, the creases under her eyes and at their corners are eased.
def along(points, wide):
    '''How near a line through (|a|, b) points, 1 on it.'''
    best = np.full(a.shape, 1e9)
    for (a0, b0), (a1, b1) in zip(points[:-1], points[1:]):
        k = np.clip(((aa - a0) * (a1 - a0) + (b - b0) * (b1 - b0)) / ((a1 - a0) ** 2 + (b1 - b0) ** 2), 0, 1)
        best = np.minimum(best, np.hypot(aa - a0 - k * (a1 - a0), b - b0 - k * (b1 - b0)))
    return np.exp(-0.5 * (best / wide) ** 2)


fold = along([(9.6, -9.5), (13.0, -14.5), (17.0, -20.5), (17.6, -25.0)], 2.0)
under = along([(7.5, 1.6), (11.0, 0.4), (16.0, 0.0), (21.0, 1.6)], 1.5) * (1 - smooth(b, 1.8, 2.8) * (aa < 20.5))
corner = along([(22.0, 4.6), (26.0, 2.6)], 2.0)
young = np.clip(0.80 * fold + 0.80 * under + 0.75 * corner, 0, 0.85) * (1 - gaussian_filter(np.maximum(inMouth, eye), 3))
for k in range(3):
    calm = low(out[..., k], np.maximum(clean, 1e-7), 30)
    fine = out[..., k] - gaussian_filter(out[..., k], 2.0)
    out[..., k] += (calm + fine * 0.5 + (1.0 if k == 0 else 0) - out[..., k]) * young
Image.fromarray((to_rgb(out) + 0.5).astype(np.uint8)).save(f'{work}/face_color.png')
relief = np.asarray(Image.open(f'{work}/face_normal.webp').convert('RGB')).astype(np.float64)
flat = np.asarray(Image.fromarray((young * 255).astype(np.uint8)).resize(relief.shape[1::-1])).astype(np.float64)[..., None] / 255
Image.fromarray((relief + (np.array([128.0, 128, 255]) - relief) * flat + 0.5).astype(np.uint8)).save(f'{work}/face_normal.png')
print('face: done')
