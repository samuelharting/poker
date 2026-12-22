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

work = sys.argv[1]


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(x, keys):
    """Smooth monotone-ish curve through (x, value) keys (cubic Hermite, flat at both ends)."""
    kx, ky = np.array(keys, dtype=float).T
    slope = np.zeros(len(kx))
    d = np.diff(ky) / np.diff(kx)
    slope[1:-1] = np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / np.where(d[:-1] + d[1:] == 0, 1, d[:-1] + d[1:]), 0)
    i = np.clip(np.searchsorted(kx, x) - 1, 0, len(kx) - 2)
    h = kx[i + 1] - kx[i]
    t = np.clip((x - kx[i]) / h, 0, 1)
    return (ky[i] * (2 * t ** 3 - 3 * t ** 2 + 1) + slope[i] * h * (t ** 3 - 2 * t ** 2 + t)
            + ky[i + 1] * (-2 * t ** 3 + 3 * t ** 2) + slope[i + 1] * h * (t ** 3 - t ** 2))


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

# --- colour ------------------------------------------------------------------------------------------------
M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
WHITE = np.array([0.95047, 1.0, 1.08883])


def to_lab(rgb):
    c = rgb / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    t = (c @ M.T) / WHITE
    f = np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def to_rgb(lab):
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], -1)
    t = np.where(f ** 3 > 0.008856, f ** 3, (f - 16 / 116) / 7.787) * WHITE
    c = np.clip(t @ np.linalg.inv(M).T, 0, None)
    return np.clip(np.where(c > 0.0031308, 1.055 * np.power(c, 1 / 2.4) - 0.055, c * 12.92), 0, 1) * 255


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


def low(values, mask, sigma):
    return gaussian_filter(values * mask, sigma) / np.maximum(gaussian_filter(mask, sigma), 1e-3)


face = skin * (aa < 40) * (b > -40) * (b < 34)
# (Brow hairs do not count as skin tone.)
clean = face * (1 - band * 0.95)
L0, A0, B0 = (low(lab[..., k], np.maximum(clean, 1e-4 * skin + 1e-7), 34) for k in range(3))
meanA, meanB = (np.average(v, weights=clean) for v in (A0, B0))
print(f'face: skin tone was L {np.average(L0, weights=clean):.0f} a {meanA:.1f} b {meanB:.1f}')
# Broad tone: golden peach, the blush kept (a little higher on the cheek, softer at its edge).
blush = np.exp(-0.5 * ((aa - 19) / 8.5) ** 2 - 0.5 * ((b + 6) / 7) ** 2)
wantA = 14.2 + 0.35 * (A0 - meanA) + 6.8 * blush + 2.2 * np.exp(-0.5 * (a / 4) ** 2 - 0.5 * ((b + 6) / 4) ** 2)
wantB = 22.6 + 0.35 * (B0 - meanB) - 2.4 * blush
# Shading painted into the skin (sockets, sides of the nose, forehead shine) is eased toward even light.
wide = low(L0, np.maximum(clean, 1e-7), 150)
wantL = L0 + (wide - L0) * 0.42 + 4.6
reach = skin * (1 - smooth(aa, 38, 48)) * smooth(b, -48, -38) * (1 - smooth(b, 34, 44))
out = lab.copy()
for k, was, now in ((0, L0, wantL), (1, A0, wantA), (2, B0, wantB)):
    out[..., k] += (now - was) * reach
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
out[..., 0] -= 8.5 * np.clip(gaussian_filter(hair, 1.6), 0, 1)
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
