"""Lady Luck's hair (see scripts/lady-luck-hair.mjs, which runs it): python this <dir> <reference picture>

One sculpted volume, not strips: its outline is the reference's own (front, 3/4 and back views on one sheet),
and its colour is those three views projected onto it, so the strands, the waves and the light in them are real.
The waves also stand out of the surface. A second layer of the same hair under the lower half gives the ends
depth, and a dark lining closes it from inside. System python: numpy, scipy, Pillow. The reference stays private (gitignored).
Bind pose, metres: +X her left, +Y up, +Z front. Picture sizes below are on a 2000 px wide sheet.
"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates
from scipy.spatial import cKDTree

work, reference = sys.argv[1:3]
load = lambda name, kind, width: np.fromfile(f'{work}/{name}', dtype=kind).reshape(-1, width)
rng = np.random.default_rng(5)


def smooth(x, a, b):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# --- the reference ------------------------------------------------------------------------------------------
sheet = np.asarray(Image.open(reference).convert('RGB')).astype(np.float32)
K = sheet.shape[1] / 2000
warm = gaussian_filter(sheet[..., 0] - sheet[..., 2], 0.8 * K)
matte = smooth(warm, 9, 27)  # hair is warm, the backdrop is grey
light = sheet @ np.array([0.30, 0.59, 0.11], np.float32)


def look(image, x, y, order=1):
    at = [np.asarray(y) * K, np.asarray(x) * K]
    if image.ndim == 2:
        return map_coordinates(image, at, order=order, mode='nearest')
    return np.stack([map_coordinates(image[..., c], at, order=order, mode='nearest') for c in range(image.shape[-1])], -1)


TOP, END = 184.0, 872.0
ROWS = np.arange(TOP, END + 1)


def outline(x0, x1):
    """Left and right edge of the hair in one view, row by row (flyaways left out)."""
    solid = gaussian_filter(matte, 3 * K)
    out = []
    for y in ROWS:
        row = np.where(solid[int(y * K), int(x0 * K):int(x1 * K)] > 0.72)[0]
        out.append((row[0] / K + x0, row[-1] / K + x0) if len(row) > 12 else (np.nan, np.nan))
    out = np.array(out)
    good = np.where(np.isfinite(out[:, 0]) & (ROWS < 800))[0]
    return [gaussian_filter1d(np.interp(np.arange(len(ROWS)), good, out[good, k]), 16) for k in (0, 1)]


FRONT, QUARTER, BACK = outline(60, 660), outline(700, 1310), outline(1340, 1940)


def curve(points):
    """A smooth line through a few points (a kink in it would kink every strand it lays out)."""
    ys = np.arange(100.0, 960.0)
    line = gaussian_filter1d(np.interp(ys, *np.array(points, float).T), 13)
    return lambda y: np.interp(y, ys, line)


# Where the hair ends toward the face in the picture (its own dark inside starts there).
FRONT_IN = {-1: curve([(184, 361), (274, 360), (290, 300), (320, 268), (360, 254), (400, 246), (450, 236), (500, 224), (550, 226), (600, 238), (650, 248), (700, 254), (800, 262), (872, 262)]),
            1: curve([(184, 363), (274, 364), (290, 424), (320, 456), (360, 482), (400, 504), (440, 524), (480, 508), (520, 500), (560, 498), (600, 500), (650, 488), (700, 478), (800, 476), (872, 476)])}
QUARTER_IN = curve([(184, 985), (230, 950), (280, 925), (300, 972), (330, 1045), (360, 1098), (400, 1142), (430, 1162), (470, 1160), (520, 1150), (560, 1132), (600, 1110), (650, 1092), (700, 1086), (872, 1084)])
row = lambda values, y: np.interp(y, ROWS, values)

# --- the volume ---------------------------------------------------------------------------------------------
SCALE = 0.00053
CROWN = 1.7690
AXIS_Z = -0.058
height = lambda y: CROWN - (y - TOP) * SCALE
half = gaussian_filter1d(((FRONT[1] - FRONT[0]) + (BACK[1] - BACK[0])) / 4, 10)
dome = np.sqrt(np.clip(1 - (1 - np.clip((ROWS - TOP) / 150, 0, 1)) ** 2, 0, 1))
HALF = np.where(ROWS < TOP + 60, np.minimum(half, 186 * dome), half) * SCALE
HALF = gaussian_filter1d(HALF, 3)
HALF[0] = 0.0005

# Her face shows between the front pieces: low soft hairline, the pieces falling forward over the edge of her face.
OPEN = (lambda f: (lambda h: np.interp(-np.asarray(h, float), *np.array([(-a, b) for a, b in f]).T)))(
    [(1.682, 0.0), (1.680, 0.009), (1.674, 0.019), (1.664, 0.029), (1.650, 0.038), (1.632, 0.0465), (1.61, 0.053), (1.58, 0.0565), (1.55, 0.056), (1.52, 0.057), (1.48, 0.060), (1.44, 0.066), (1.40, 0.068)])


def level(v):
    """Rows of the picture for v 0 (crown) .. 1 (ends), closer together over the dome."""
    v = np.asarray(v, float)
    top = 0.15 * (1 - np.cos(np.pi / 2 * np.clip(v / 0.21, 0, 1)))
    return TOP + (END - TOP) * np.where(v < 0.21, top, 0.15 + (v - 0.21) / 0.79 * 0.85)


def volume(u, v, inset=0.0):
    """Point of the surface: u 0 (her left front edge) round the back to 1 (her right front edge), v crown to ends."""
    u, v = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float))
    y = level(v)
    h = height(y)
    side = np.where(u < 0.5, 1.0, -1.0)
    s = 1 - np.abs(u - 0.5) * 2
    a = np.interp(y, ROWS, HALF)
    gap = np.minimum(OPEN(h), a * 0.8)
    # Her front pieces wave too: in over the edge of her cheek and out again.
    gap = gap + 0.0050 * np.sin(2 * np.pi * h / 0.105 + 0.7 + 0.5 * side) * smooth(-h, -1.645, -1.58)
    start = np.arcsin(np.clip(gap / np.maximum(a, 1e-4), 0, 1))
    phi = start + (np.pi - start) * s
    round_ = np.clip(a / 0.099, 0, 1)
    ahead = round_ * np.interp(-h, [-1.70, -1.64, -1.56, -1.50, -1.40], [0.124, 0.123, 0.126, 0.118, 0.112])
    behind = round_ * np.interp(-h, [-1.70, -1.62, -1.54, -1.47, -1.40], [0.136, 0.143, 0.146, 0.152, 0.146])
    a, ahead, behind = (np.maximum(k - inset, 0.0003) for k in (a, ahead, behind))
    z = AXIS_Z + np.where(np.cos(phi) > 0, ahead, behind) * np.cos(phi)
    x = side * a * np.sin(phi)
    # The front edge rolls in to her face instead of standing off it.
    z = z - 0.020 * np.exp(-((s / 0.055) ** 1.5)) * smooth(gap, 0.012, 0.045)
    # Over her shoulders it is a little shorter; front and back hang free.
    ends = smooth(-h, -1.55, -1.42)
    h = h + 0.022 * ends * np.sin(phi) ** 6 + 0.006 * ends * np.sin(phi * 5 + side)
    # A thin parting from the hairline to the crown.
    groove = np.exp(-(x / 0.004) ** 2) * (z > AXIS_Z - 0.02) * (h > 1.69) * 0.0022
    return np.stack([x, h - groove, z], -1), y, phi, side, a, gap


# --- project the three views onto it --------------------------------------------------------------------------
WIDE, TALL, SHELL = 2048, 800, 720
uu, vv = np.meshgrid((np.arange(WIDE) + 0.5) / WIDE, (np.arange(SHELL) + 0.5) / SHELL)
point, y, phi, side, a, gap = volume(uu, vv)
x, z = point[..., 0], point[..., 2]
lerp = lambda p, q, t: p + (q - p) * np.clip(t, 0, 1)
band = np.clip((np.abs(x) - gap) / np.maximum(a - gap, 1e-4), 0, 1)
# (Row by row the picture is laid between the volume's own edges, so nothing of the backdrop gets on it.)
# (Her hairline sits lower on the sheet than the wig's: the front of the picture is let down to meet it.)
yf = np.interp(y, [TOP, 348, 560, END], [TOP, 278, 560, END])
right = side > 0
views = []
facing = 1 - smooth(np.degrees(phi), 44, 66)
own = lerp(FRONT_IN[1](yf) + 5, row(FRONT[1], yf) - 9, band)
other = lerp(FRONT_IN[-1](yf) - 5, row(FRONT[0], yf) + 9, band)
# (Up to the cheek both sides use the side of the picture where the hair is not tucked back.)
tucked = np.where(right, 1 - smooth(yf, 500, 570), 1.0)
views.append((other, yf, facing * tucked))
views.append((own, yf, facing * (1 - tucked)))
turn = np.radians(40)
seen = np.abs(x) * np.cos(turn) - (z - AXIS_Z) * np.sin(turn)
near = gap * np.cos(turn) - np.interp(vv[:, 0], vv[:, 0], z[:, 0] - AXIS_Z)[:, None] * np.sin(turn)
far = seen.max(1, keepdims=True)
views.append((lerp(QUARTER_IN(yf) + 6, row(QUARTER[1], yf) - 9, (seen - near) / np.maximum(far - near, 1e-4)), yf, smooth(np.degrees(phi), 44, 66) * (1 - smooth(np.degrees(phi), 104, 124))))
bx = np.where(right, lerp(np.full_like(y, 1638), row(BACK[0], y) + 9, np.abs(x) / a), lerp(np.full_like(y, 1638), row(BACK[1], y) - 9, np.abs(x) / a))
views.append((bx, y, smooth(np.degrees(phi), 104, 124)))

inside = matte * smooth(light, 26, 46)
even = []
for px, py, weight in views:
    rgb, a_, body = look(sheet, px, py), look(matte, px, py), look(inside, px, py)
    # The studio light goes: every view is brought to one level, the waves and strands stay.
    lum = rgb @ np.array([0.30, 0.59, 0.11])
    base = gaussian_filter(lum * body, (60, 90)) / np.maximum(gaussian_filter(body, (60, 90)), 0.02)
    even.append((lum * (84 / np.maximum(base, 25)) ** 0.75, a_, weight))


def blended(layers, weights, levels=6):
    """Laplacian blend: broad tones melt over a wide seam, strands over a narrow one."""
    total = 0
    layers, weights = [np.asarray(l, float) for l in layers], [np.asarray(w, float) for w in weights]
    # (Round the back the sheet wraps nowhere: its two ends are the two front edges.)
    for k in range(levels):
        sigma = 2.0 ** (k + 1)
        spread = [gaussian_filter(w, sigma * 1.5) for w in weights]
        whole = np.maximum(sum(spread), 1e-4)
        low = [gaussian_filter(l, sigma) for l in layers] if k < levels - 1 else [np.zeros_like(l) for l in layers]
        total = total + sum((l - b) * w for l, b, w in zip(layers, low, spread)) / whole
        layers = low
    return total


lum = np.clip(blended([e[0] for e in even], [e[2] for e in even]), 4, 235)
alpha = sum(e[1] * e[2] for e in even) / np.maximum(sum(e[2] for e in even), 1e-3)


# --- colour: warm honey gold, brown at the roots, pale gold lights ------------------------------------------------
TONES = np.array([(0, 30, 17, 9), (28, 60, 37, 21), (52, 92, 63, 37), (76, 131, 95, 57), (102, 168, 128, 82), (134, 208, 170, 119), (170, 236, 206, 158), (255, 250, 228, 192)], float)


def tint(l, row_):
    """Honey blonde for a brightness of the picture; `row_` its height on the sheet."""
    root = np.exp(-np.clip(row_ - TOP, 0, None) / 62)
    ends = smooth(row_, 520, 800)
    # A soft band of shine round the crown, along the strands that catch it.
    shine = np.exp(-((row_ - 282) / 46) ** 2)
    l = l * (1 - 0.30 * root) * (1 + 0.10 * ends) + shine * np.clip(l - 66, 0, None) * 0.42 + shine * 5
    return np.stack([np.interp(l, TONES[:, 0], TONES[:, c]) for c in (1, 2, 3)], -1)


# (More between light and dark strands than the soft studio light left.)
deep = gaussian_filter(lum, 10)
lum = np.clip(deep + (lum - deep) * 1.0, 3, 240)
atlas = np.zeros((TALL, WIDE, 3))
cover = np.zeros((TALL, WIDE))
atlas[:SHELL] = tint(lum, y)
fringe = smooth(y, 742, 800)
cover[:SHELL] = 1 - fringe * (1 - alpha)
# Uneven ends that thin out strand by strand (the strands lean with the waves they come from).
lean = 26 * np.sin(y / 38 + uu * 2 * np.pi * 9)
at = [np.zeros_like(y).ravel(), ((uu * WIDE + lean) % WIDE).ravel()]
noise = lambda sigma: (lambda v: v / v.std())(gaussian_filter1d(rng.normal(size=WIDE), sigma, mode='wrap'))
length = 812 + 13 * noise(1.6) + 11 * noise(7) + 11 * noise(38)
length = map_coordinates(length[None], at, order=1, mode='grid-wrap').reshape(y.shape)
cover[:SHELL] = np.minimum(cover[:SHELL], smooth(length - y, -9, 15))
cover[SHELL - 3:SHELL] = 0
# The front edge runs out in long strands too, never a cut line.
from_edge = np.minimum(uu, 1 - uu) * WIDE
loose = gaussian_filter(rng.normal(size=(SHELL, WIDE)), (26, 1.8))
cover[:SHELL] *= np.where(gap > 0.002, smooth(from_edge / 26 + loose / loose.std() * 0.16, 0.10, 0.80), 1)

# --- how far the waves stand out -------------------------------------------------------------------------------
relief = gaussian_filter(lum, 7) - gaussian_filter(lum, 46)
relief = np.clip(relief / (relief.std() * 2.2), -1, 1) * (0.0010 + 0.0064 * smooth(y, 400, 590) * (1 - 0.55 * smooth(y, 700, 800)))

CARD_Y, CARD_H = SHELL + 8, TALL - SHELL - 12
left = 4
# The lining: the picture's own dark inside.
wide = 150
yy, cc = np.meshgrid(np.linspace(560, 800, CARD_H), np.linspace(300, 440, wide), indexing='ij')
l = look(light, cc, yy)
l = 24 + (l - gaussian_filter(l, 12)) * 0.5
atlas[CARD_Y:CARD_Y + CARD_H, left:left + wide] = tint(np.clip(l, 6, 50), np.full_like(l, 600))
cover[CARD_Y:CARD_Y + CARD_H, left:left + wide] = 1
lining = (left / WIDE, wide / WIDE)
assert left + wide < WIDE, left

# Colour carries on past every soft edge, so filtering and mipmaps never pull in a rim.
solid = (cover > 0.25).astype(float)[..., None]
for sigma in (2, 6, 18, 50):
    spread = gaussian_filter(solid, (sigma, sigma, 0))
    grown = gaussian_filter(atlas * solid, (sigma, sigma, 0)) / np.maximum(spread, 1e-4)
    fill = (solid < 0.5) & (spread > 0.02)
    atlas = np.where(fill, grown, atlas)
    solid = np.where(fill, 1.0, solid)
Image.fromarray((np.dstack([np.clip(atlas, 0, 255), np.clip(cover, 0, 1) * 255]) + 0.5).astype(np.uint8), 'RGBA').save(f'{work}/hair.png')
# Strand normals from the strands themselves.
l = atlas @ np.array([0.30, 0.59, 0.11])
l = gaussian_filter(l, 0.8) - gaussian_filter(l, 14)
gy, gx = np.gradient(l)
n = np.dstack([-gx * 0.055, gy * 0.02, np.ones_like(l)])
n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8), 'RGB').resize((WIDE // 2, TALL // 2), Image.LANCZOS).save(f'{work}/hair-normal.png')

# --- her head and body: hair lies on them ------------------------------------------------------------------------
skins = {}
hairline = np.array([(OPEN(h), h) for h in np.linspace(1.62, 1.682, 40)])[::-1]
for name in ('body', 'face', 'head'):
    p, t = load(f'{name}-p.f32', np.float32, 3).astype(float), load(f'{name}-t.i32', np.int32, 3)
    if name != 'body':
        # The top edge of her forehead goes in under the hair.
        over = p[:, 1] - np.interp(np.abs(p[:, 0]), hairline[:, 0], hairline[:, 1], right=1.62)
        away = p - np.array([0, 1.62, AXIS_Z])
        far = np.linalg.norm(away, axis=1, keepdims=True)
        p = p - away / far * (0.016 * smooth(over, 0.001, 0.010) * smooth(p[:, 2], -0.03, 0.0) * smooth(p[:, 1], 1.62, 1.64))[:, None]
        p.astype(np.float32).tofile(f'{work}/{name}-out.f32')
    skins[name] = (p, t)
spots, ways = [], []
for p, t in skins.values():
    c = p[t]
    n = np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0])
    size = np.linalg.norm(n, axis=1)
    keep = size > 1e-9
    for mix in ((1 / 3, 1 / 3, 1 / 3), (0.6, 0.2, 0.2), (0.2, 0.6, 0.2), (0.2, 0.2, 0.6)):
        spots.append((c[keep] * np.array(mix)[None, :, None]).sum(1))
        ways.append(n[keep] / size[keep, None])
spots, ways = np.vstack(spots), np.vstack(ways)
tree = cKDTree(spots)


def keep_off(p, margin, grid):
    """Out of her face, neck, shoulders and back, evenly, so the surface bends and never dents."""
    for _ in range(4):
        _, near_ = tree.query(p.reshape(-1, 3), k=6)
        way = ways[near_].mean(1)
        way /= np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-6)
        depth = ((p.reshape(-1, 3) - spots[near_].mean(1)) * way).sum(1)
        flat = p.reshape(-1, 3)
        need = np.where((depth < margin) & (depth > -0.05) & ((flat[:, 1] < 1.60) | ((flat[:, 2] > 0.012) & (flat[:, 1] < 1.683))), margin - depth, 0)
        push = (way * need[:, None]).reshape(*grid, 3)
        soft = np.stack([gaussian_filter(push[..., k], (1.0, 1.0), mode='nearest') for k in range(3)], -1)
        p = p + np.where(np.abs(soft) > np.abs(push), soft, push)
    return p


OUT = dict(p=[], n=[], uv=[], w=[], t=[])
LEAVE = 1.632
AXIS = np.array([0, 1.61, AXIS_Z])


def round_normal(p):
    d = (p - AXIS) * np.array([1.0, 1.0, 0.8])
    d[..., 1] = np.where(d[..., 1] > 0, d[..., 1], d[..., 1] * 0.15)
    return d / np.maximum(np.linalg.norm(d, axis=-1, keepdims=True), 1e-6)


def add(p, n, uv, faces_out=True, close=False):
    rows_, cols_ = p.shape[:2]
    first = sum(len(k) for k in OUT['p'])
    OUT['p'].append(p.reshape(-1, 3))
    OUT['n'].append((n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)).reshape(-1, 3))
    OUT['uv'].append(uv.reshape(-1, 2))
    OUT['w'].append((0.92 * smooth(LEAVE - p[..., 1], 0.0, 0.17)).ravel())
    r, c = np.meshgrid(np.arange(rows_ - 1), np.arange(cols_ - 1), indexing='ij')
    q = (first + r * cols_ + c).ravel()
    one, two = np.stack([q, q + cols_, q + 1], 1), np.stack([q + 1, q + cols_, q + cols_ + 1], 1)
    t = np.vstack([one, two])
    OUT['t'].append(t if faces_out else t[:, [0, 2, 1]])


def shell_at(u, v, out=0.0):
    p, y_, *_ = volume(u, v)
    lift = map_coordinates(relief, [np.clip(v, 0, 1) * SHELL - 0.5, np.clip(u, 0, 1) * WIDE - 0.5], order=1, mode='nearest')
    return p + round_normal(p) * np.asarray(lift + out)[..., None], y_


def surface_normals(p):
    du, dv = np.gradient(p, axis=1), np.gradient(p, axis=0)
    n = np.cross(dv, du)
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)
    return n


NR, NC = 62, 117
u, v = np.meshgrid(np.linspace(0, 1, NC), np.linspace(0, 1, NR))
# Closer together at the front edges, where the outline is looked at.
u = u + 0.012 * np.sin(2 * np.pi * u) * -1
outer, _ = shell_at(u, v)
outer = keep_off(outer, 0.009, outer.shape[:2])
geo = surface_normals(outer)
geo = np.where((geo * round_normal(outer)).sum(-1, keepdims=True) < 0, -geo, geo)
normal = geo * 0.68 + round_normal(outer) * 0.32
add(outer, normal, np.stack([np.clip(u, 0.0004, 0.9996), v * SHELL / TALL * 0.996], -1))

# Lining: inside it, meeting it at the front edges and running short of the ends.
lu, lv = np.meshgrid(np.linspace(0.060, 0.940, 45), np.linspace(0.02, 0.90, 26))
inner, *_ = volume(lu, lv, 0.0)
edge = smooth(np.minimum(lu, 1 - lu), 0.0, 0.06) * smooth(lv, 0.0, 0.2)
inner = inner - round_normal(inner) * (0.0045 + 0.0095 * edge)[..., None]
inner = keep_off(inner, 0.0035, inner.shape[:2])
add(inner, round_normal(inner), np.stack([lining[0] + lining[1] * (0.03 + 0.94 * np.abs((lu * 10) % 2 - 1)), (CARD_Y + 2 + (CARD_H - 4) * lv) / TALL], -1))


# Under the lower half the same hair again, the other way round, a little further in and a little longer: the ends
# lie over each other and the outline is never one cut edge.
bu, bv = np.meshgrid(np.linspace(0.012, 0.988, 70), np.linspace(0.56, 1, 22))
under, *_ = volume(bu, bv)
under = under - round_normal(under) * 0.0115
under[..., 1] -= 0.010 * smooth(bv, 0.6, 1.0)
under = keep_off(under, 0.006, under.shape[:2])
add(under, round_normal(under), np.stack([1 - bu, bv * SHELL / TALL * 0.996], -1))

p, n, uv, w = (np.concatenate(OUT[k]).astype(np.float32) for k in ('p', 'n', 'uv', 'w'))
t = np.vstack(OUT['t']).astype(np.int32)
# Wind every triangle outward (the way its normal looks).
c = p[t]
out = (np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0]) * n[t].mean(1)).sum(1) < 0
t[out] = t[out][:, [0, 2, 1]]
for name, array in (('p', p), ('n', n), ('uv', uv), ('w', w)):
    array.tofile(f'{work}/hair-{name}.f32')
t.tofile(f'{work}/hair-t.i32')
print(f'hair: {len(p)} vertices, {len(t)} triangles, {p[:, 1].min():.3f} to {p[:, 1].max():.3f} high, {p[:, 0].max() * 2:.3f} wide')
