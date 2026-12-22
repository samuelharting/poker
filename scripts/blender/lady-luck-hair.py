"""Lady Luck's hair (see scripts/lady-luck-hair.mjs, which runs it): python this <dir> <reference picture> [new|old]

One sculpted volume, not strips: its outline is the reference's own (front, 3/4 and back views on one sheet),
and its colour is those three views projected onto it, so the strands, the waves and the light in them are real.
The waves also stand out of the surface. A second layer of the same hair under the lower half gives the ends
depth, and a dark lining closes it from inside. System python: numpy, scipy, Pillow. The reference stays private (gitignored).
Two styles: `new` (honey blonde, centre parting, past the shoulders) and `old`, her first look done properly (light
blonde wavy bob, parted on her right, fuller on her left). Same strands, other shape, other colour.
Bind pose, metres: +X her left, +Y up, +Z front. Picture sizes below are on a 2000 px wide sheet.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates
from scipy.interpolate import LinearNDInterpolator
from scipy.spatial import cKDTree

work, reference = sys.argv[1:3]
OLD = sys.argv[3:4] == ['old']
# x of the parting (her right is -x).
PART = -0.027 if OLD else 0.0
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
# (The bob is the same picture, less tall.)
TALLNESS = 0.000492 if OLD else SCALE
height = lambda y: CROWN - (y - TOP) * TALLNESS
row_at = lambda h: TOP + (CROWN - h) / TALLNESS
half = gaussian_filter1d(((FRONT[1] - FRONT[0]) + (BACK[1] - BACK[0])) / 4, 10)
dome = np.sqrt(np.clip(1 - (1 - np.clip((ROWS - TOP) / 150, 0, 1)) ** 2, 0, 1))
HALF = np.where(ROWS < TOP + 60, np.minimum(half, 186 * dome), half) * SCALE
HALF = gaussian_filter1d(HALF, 3)
HALF[0] = 0.0005
if OLD:
    # Full round the chin, turned in a little at the ends.
    HALF = HALF * np.interp(ROWS, [184, 330, 480, 640, 760, 872], [1.0, 0.955, 0.845, 0.755, 0.735, 0.68])

# Her face shows between the front pieces: low soft hairline, the pieces falling forward over the edge of her face.
OPEN = (lambda f: (lambda h: np.interp(-np.asarray(h, float), *np.array([(-a, b) for a, b in f]).T)))(
    [(1.682, 0.0), (1.680, 0.009), (1.674, 0.019), (1.664, 0.029), (1.650, 0.038), (1.632, 0.0465), (1.61, 0.053), (1.58, 0.0565), (1.55, 0.056), (1.52, 0.057), (1.48, 0.060), (1.44, 0.066), (1.40, 0.068)])


def opening(h, side):
    """Where the hair starts beside her face, measured to that side (a side parting makes one side start across it)."""
    if not OLD:
        return OPEN(h)
    # Her left side is swept across from the parting and frames her eye; her right side falls straight from it.
    left = np.interp(-np.asarray(h, float), *np.array([(-a, b) for a, b in [
        (1.684, PART), (1.682, -0.019), (1.676, -0.006), (1.668, 0.007), (1.657, 0.019), (1.644, 0.030), (1.629, 0.0405), (1.612, 0.0485), (1.59, 0.0545), (1.56, 0.0570), (1.53, 0.0550), (1.50, 0.052), (1.46, 0.052), (1.42, 0.056)]]).T)
    right = np.interp(-np.asarray(h, float), *np.array([(-a, b) for a, b in [
        (1.684, -PART), (1.682, 0.0275), (1.673, 0.0310), (1.658, 0.0370), (1.638, 0.0440), (1.616, 0.0510), (1.59, 0.0580), (1.56, 0.0590), (1.53, 0.0570), (1.50, 0.054), (1.46, 0.054), (1.42, 0.057)]]).T)
    return np.where(np.asarray(side) > 0, left, right)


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
    # (Above her hairline both sides start on one and the same line, all the way up to the crown.)
    gap = np.clip(opening(h, side), -a * 0.42, np.where(h > 1.684, a * 0.42, a * 0.8)) if OLD else np.minimum(OPEN(h), a * 0.8)
    # Her front pieces wave too: in over the edge of her cheek and out again.
    gap = gap + 0.0050 * np.sin(2 * np.pi * h / 0.105 + 0.7 + 0.5 * side) * smooth(-h, -1.645, -1.58)
    start = np.arcsin(np.clip(gap / np.maximum(a, 1e-4), -1 if OLD else 0, 1))
    # (The opening moves only the front of a row: the back never feels where the hairline starts.)
    phi = np.pi * s + start * (1 - s) ** 4
    round_ = np.clip(a / (0.112 if OLD else 0.099), 0, 1)
    ahead = round_ * np.interp(-h, [-1.70, -1.64, -1.56, -1.50, -1.40], [0.124, 0.123, 0.126, 0.118, 0.112])
    behind = round_ * np.interp(-h, [-1.70, -1.62, -1.54, -1.47, -1.40], [0.136, 0.143, 0.146, 0.152, 0.146])
    if OLD:
        # The front falls in to her neck, not out in the air before it.
        ahead = ahead * (1 - 0.17 * smooth(-h, -1.565, -1.47))
    a, ahead, behind = (np.maximum(k - inset, 0.0003) for k in (a, ahead, behind))
    z = AXIS_Z + np.where(np.cos(phi) > 0, ahead, behind) * np.cos(phi)
    x = side * a * np.sin(phi)
    # The front edge rolls in to her face instead of standing off it.
    z = z - 0.020 * np.exp(-((s / 0.055) ** 1.5)) * smooth(gap, 0.012, 0.045)
    # Over her shoulders it is a little shorter; front and back hang free.
    ends = smooth(-h, -1.55, -1.42) * (0.85 if OLD else 1)
    h = h + 0.022 * ends * np.sin(phi) ** 6 + 0.006 * ends * np.sin(phi * 5 + side)
    # A thin parting from the hairline to the crown.
    groove = np.exp(-((x - (np.maximum(PART, -a * 0.42) if OLD else 0)) / 0.004) ** 2) * (z > AXIS_Z - 0.02) * (h > 1.69) * 0.0022
    return np.stack([x, h - groove, z], -1), y, phi, side, a, gap


# --- project the three views onto it --------------------------------------------------------------------------
WIDE, TALL, SHELL = 2048, 880, 720
uu, vv = np.meshgrid((np.arange(WIDE) + 0.5) / WIDE, (np.arange(SHELL) + 0.5) / SHELL)
point, y, phi, side, a, gap = volume(uu, vv)
# (Places are read off the mesh as it will be drawn, so the picture never slips against the surface.)
NR, NC = 62, 117
steps = np.linspace(0, 1, NR)
fine = np.linspace(0, 1, 20001)
for h_ in ((1.6842, 1.6825, 1.6785, 1.6725) if OLD else (1.6822, 1.6800, 1.6745)):
    v_ = fine[np.argmin(np.abs(height(level(fine)) - h_))]
    free = np.argsort(np.abs(steps - v_))
    steps[free[0]] = v_
steps = np.sort(steps)
grid_u, grid_v = np.meshgrid(np.linspace(0, 1, NC), steps)
# Closer together at the front edges, where the outline is looked at.
grid_u = grid_u - 0.012 * np.sin(2 * np.pi * grid_u)
drawn, *_ = volume(grid_u, grid_v)
cell = [np.interp(vv, steps, np.arange(NR)), np.interp(uu, grid_u[0], np.arange(NC))]
point = np.stack([map_coordinates(drawn[..., k], cell, order=1, mode='nearest') for k in range(3)], -1)
x, z = point[..., 0], point[..., 2]
lerp = lambda p, q, t: p + (q - p) * np.clip(t, 0, 1)
out_x = x * side if OLD else np.abs(x)
band = np.clip((out_x - gap) / np.maximum(a - gap, 1e-4), 0, 1)
# (Row by row the picture is laid between the volume's own edges, so nothing of the backdrop gets on it.)
# (Her hairline sits lower on the sheet than the wig's: the front of the picture is let down to meet it.)
yf = np.interp(y, [TOP, row_at(1.684) if OLD else 348, 560, END], [TOP, 278, 560, END])
right = side > 0
views = []
facing = 1 - smooth(np.degrees(phi), 44, 66)
own = lerp(FRONT_IN[1](yf) + 5, row(FRONT[1], yf) - 9, band)
other = lerp(FRONT_IN[-1](yf) - 5, row(FRONT[0], yf) + 9, band)
# (Up to the cheek both sides use the side of the picture where the hair is not tucked back.)
tucked = np.where(right, 1 - smooth(yf, 455, 520), 1.0)
views.append((other, yf, facing * tucked))
views.append((own, yf, facing * (1 - tucked)))
turn = np.radians(40)
seen = out_x * np.cos(turn) - (z - AXIS_Z) * np.sin(turn)
near = gap * np.cos(turn) - np.interp(vv[:, 0], vv[:, 0], z[:, 0] - AXIS_Z)[:, None] * np.sin(turn)
far = seen.max(1, keepdims=True)
views.append((lerp(QUARTER_IN(yf) + 6, row(QUARTER[1], yf) - 9, (seen - near) / np.maximum(far - near, 1e-4)), yf, smooth(np.degrees(phi), 44, 66) * (1 - smooth(np.degrees(phi), 104, 124))))
bx = np.where(right, lerp(np.full_like(y, 1638), row(BACK[0], y) + 9, np.abs(x) / a), lerp(np.full_like(y, 1638), row(BACK[1], y) - 9, np.abs(x) / a))
views.append((bx, y, smooth(np.degrees(phi), 104, 124)))

# --- the top and the front: combed ------------------------------------------------------------------------------
# From in front the picture sees the top of the head edge-on, so it cannot give the hair there. It is laid along
# real combing lines instead: out of the parting, back and down over the sides, the first ones along the edge by
# her face. The strands come from the crown of the back view, the left half for one side, the right for the other.
MIDDLE = np.array([0, 1.62, AXIS_Z])
way_of = lambda p: (p - MIDDLE) / np.linalg.norm(p - MIDDLE, axis=-1, keepdims=True)
flat_of = lambda d, sd: np.stack([d[..., 1], d[..., 2]], -1) / (1 + (np.maximum(d[..., :1] * sd, -0.6) if OLD else np.abs(d[..., :1])))


def even_steps(p, count):
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    return np.stack([np.interp(np.linspace(0, d[-1], count), d, p[:, k]) for k in range(3)], 1), d[-1]


EDGE = {}
combed = np.zeros_like(y)
strand_x, strand_y, strand_s, turn_ = [np.full_like(y, 1638.0) for _ in range(2)], y.copy(), np.ones_like(y), np.ones_like(y)
edge_far, edge_along = np.full_like(y, 1.0), np.zeros_like(y)
reach_tree = cKDTree(way_of(point[::6, ::8].reshape(-1, 3)))
reach_far = np.linalg.norm(point[::6, ::8].reshape(-1, 3) - MIDDLE, axis=1)
for sd, u_edge in ((1, 0.0), (-1, 1.0)):
    line, *_ = volume(np.full(1600, u_edge), np.linspace(0.1, 1, 1600))
    line, long_ = even_steps(line[(line[:, 1] < (1.6842 if OLD else 1.6822)) & (line[:, 1] > 1.41)], 700)
    EDGE[sd] = (line, long_)
    first, _ = even_steps(line[line[:, 1] > 1.553], 120)
    t = np.linspace(0, 1, 120)[:, None]
    e0, e1 = way_of(np.array([0.0, CROWN - 0.001, AXIS_Z - 0.030])), way_of(np.array([sd * np.sin(np.radians(118)) * 0.125, 1.553, AXIS_Z + 0.145 * np.cos(np.radians(118))]))
    angle = np.arccos(e0 @ e1)
    last = (np.sin((1 - t) * angle) * e0 + np.sin(t * angle) * e1) / np.sin(angle)
    q = np.linspace(-0.04, 1.04, 130)
    lines = way_of(first)[None] * (1 - q[:, None, None]) + last[None] * q[:, None, None]
    if OLD:
        # Every line sets off exactly on the parting, wherever it runs.
        ridge, *_ = volume(np.full(1500, u_edge), np.linspace(0.004, 0.5, 1500))
        ridge, _ = even_steps(ridge[ridge[:, 1] >= 1.6842][::-1], 130)
        slip = way_of(ridge) - lines[:, 0] / np.linalg.norm(lines[:, 0], axis=-1, keepdims=True)
        lines = lines + slip[:, None] * (1 - t[None]) ** 2
    lines /= np.linalg.norm(lines, axis=-1, keepdims=True)
    _, at_ = reach_tree.query(lines.reshape(-1, 3), k=4)
    where = lines * reach_far[at_].mean(1).reshape(130, 120, 1)
    far_ = np.concatenate([np.zeros((130, 1)), np.cumsum(np.linalg.norm(np.diff(where, axis=1), axis=2), axis=1)], 1)
    # Each line sets off a little higher or lower in the picture, so no two sides and no neighbours match.
    find = LinearNDInterpolator(flat_of(lines, sd).reshape(-1, 2), np.stack([np.repeat(q, 120), far_.ravel()], 1))
    mine = (side == sd) & (point[..., 1] > 1.56) & (np.abs(point[..., 0]) >= 0)
    got = find(flat_of(way_of(point[mine]), sd))
    ok = np.isfinite(got[:, 0])
    qq, ss = np.where(ok, got[:, 0], 0.5), np.where(ok, got[:, 1], 0.05)
    h_ = point[mine][:, 1]
    # Lock by lock it goes over into the waves below, each at its own height.
    locks = gaussian_filter1d(rng.normal(size=400), 5)
    own_end = (1.612 if OLD else 1.584) + 0.017 * np.interp(qq, np.linspace(-0.05, 1.05, 400), locks / locks.std()).clip(-1.6, 1.6)
    combed[mine] = ok * smooth(h_, own_end - 0.007, own_end + 0.007) * (1 - smooth(qq, 0.88, 1.0))
    rows_ = 252 + 0.72 * ss / SCALE + (0 if sd > 0 else 14)
    # The picture is not wide enough for a whole side: two runs of it take turns, each where the other one ends.
    tile = qq * 1.55 + (0.12 if sd > 0 else 0.47)
    for n_, shift in enumerate((0.0, 0.5)):
        share = 0.05 + 0.63 * ((tile + shift) % 1)
        strand_x[n_][mine] = 1638 + np.where(sd > 0, share * (row(BACK[1], rows_) - 1646), -share * (1630 - row(BACK[0], rows_)))
    turn_[mine] = smooth(np.minimum(tile % 1, 1 - tile % 1), 0.06, 0.16)
    strand_y[mine], strand_s[mine] = rows_, ss
    # How far every point is from the edge by her face, and how far along it.
    d_, i_ = cKDTree(line).query(point[side == sd])
    edge_far[side == sd], edge_along[side == sd] = d_, i_ / 700 * long_
combed = gaussian_filter(combed, (3, 1.5))
# (Where the combed hair ends at the back of the crown the back view goes on, not the side one.)
high = smooth(point[..., 1], 1.640, 1.668) if OLD else smooth(point[..., 1], 1.625, 1.655)
quarter = views[2][2]
views[2] = (*views[2][:2], quarter * (1 - high))
views[3] = (*views[3][:2], views[3][2] + quarter * high)
views = [(px, py, weight * (1 - combed)) for px, py, weight in views] + [(strand_x[0], strand_y, combed)]

inside = matte * smooth(light, 26, 46)
even = []
for n_, (px, py, weight) in enumerate(views):
    rgb, a_, body = look(sheet, px, py), look(matte, px, py), look(inside, px, py)
    if n_ == len(views) - 1:
        # Drawn out along the strand, so the picture's own grain does not run across it.
        one, two = (np.mean([look(sheet, x_, py + k) for k in np.linspace(-9, 9, 13)], axis=0) for x_ in strand_x)
        rgb = one * turn_[..., None] + two * (1 - turn_[..., None])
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
TONES = np.array([(0, 32, 20, 12), (28, 62, 38, 21), (52, 95, 63, 36), (76, 131, 93, 55), (102, 163, 122, 77), (134, 197, 157, 106), (170, 220, 189, 142), (255, 232, 210, 176)], float)


if OLD:
    # Bright light blonde: pale and creamy, only a breath of gold, soft beige at the roots.
    TONES = np.array([(0, 84, 64, 42), (28, 114, 88, 58), (52, 154, 124, 86), (76, 191, 163, 120), (102, 217, 193, 152), (134, 237, 220, 185), (170, 248, 238, 214), (255, 255, 249, 235)], float)


def tint(l, row_):
    """Honey blonde for a brightness of the picture; `row_` its height on the sheet."""
    root = np.exp(-np.clip(row_ - TOP, 0, None) / 62)
    ends = smooth(row_, 520, 800)
    # A soft band of shine round the crown, along the strands that catch it.
    shine = np.exp(-((row_ - 282) / 46) ** 2)
    l = l * (1 - 0.30 * root) * (1 + 0.10 * ends) + shine * np.clip(l - 66, 0, None) * 0.20 + shine * 3
    return np.stack([np.interp(l, TONES[:, 0], TONES[:, c]) for c in (1, 2, 3)], -1)


# (More between light and dark strands than the soft studio light left.)
deep = gaussian_filter(lum, 10)
lum = np.clip(deep + (lum - deep) * (1.0 + 0.35 * combed), 3, 240)
# The parting: hair darkens into it from both sides.
lum = lum * (1 - (0.22 if OLD else 0.42) * combed * np.exp(-strand_s / 0.0055))
atlas = np.zeros((TALL, WIDE, 3))
cover = np.zeros((TALL, WIDE))
atlas[:SHELL] = tint(lum, y * (1 - combed) + (TOP + 16 + (strand_y - 252) / 0.72) * combed)
fringe = smooth(y, 742, 800)
cover[:SHELL] = 1 - (0 if OLD else fringe * (1 - alpha))
if OLD:
    # (The felt throws green up into pale tips: they are a little warmer than the rest.)
    atlas[:SHELL] *= 1 + smooth(y, 560, 780)[..., None] * np.array([0.03, -0.035, -0.10])
# Uneven ends that thin out strand by strand (the strands lean with the waves they come from).
lean = 26 * np.sin(y / 38 + uu * 2 * np.pi * 9)
at = [np.zeros_like(y).ravel(), ((uu * WIDE + lean) % WIDE).ravel()]
noise = lambda sigma: (lambda v: v / v.std())(gaussian_filter1d(rng.normal(size=WIDE), sigma, mode='wrap'))
length = 800 + 5 * noise(1.8) + 13 * noise(11) + 11 * noise(40) if OLD else 812 + 13 * noise(1.6) + 11 * noise(7) + 11 * noise(38)
length = map_coordinates(length[None], at, order=1, mode='grid-wrap').reshape(y.shape)
cover[:SHELL] = np.minimum(cover[:SHELL], smooth(length - y, *((-14, 40) if OLD else (-9, 15))))
cover[SHELL - 3:SHELL] = 0
# The front edge runs out in long strands too, never a cut line.
# They leave the edge at a slant, so each one tapers off over her skin.
grain = gaussian_filter(rng.normal(size=(900, 500)), (34, 1.5))
grain /= grain.std()
run = map_coordinates(grain, [(edge_along / 0.0004) % 899, ((edge_far * 1.0 + edge_along * 0.055) / 0.0003) % 499], order=1, mode='grid-wrap')
soft = (0.007 if OLD else 0.007) + (0.005 if OLD else 0.008) * smooth(-point[..., 1], -1.655, -1.60)
cover[:SHELL] *= smooth(edge_far / soft + (0.09 if OLD else 0.20) * run, 0.12, 1.0)

# --- how far the waves stand out -------------------------------------------------------------------------------
relief = gaussian_filter(lum, 7) - gaussian_filter(lum, 46)
relief = np.clip(relief / (relief.std() * 2.2), -1, 1) * (0.0010 + 0.0064 * smooth(y, 400, 590) * (1 - 0.55 * smooth(y, 700, 800)))
if OLD:
    relief = relief * (1 - 0.12 * smooth(y, 430, 560))

CARD_Y, CARD_H = SHELL + 8, 68
left = 4
# The lining: the picture's own dark inside.
wide = 150
yy, cc = np.meshgrid(np.linspace(560, 800, CARD_H), np.linspace(300, 440, wide), indexing='ij')
l = look(light, cc, yy)
l = 24 + (l - gaussian_filter(l, 12)) * 0.5
atlas[CARD_Y:CARD_Y + CARD_H, left:left + wide] = tint(np.clip(l, 6, 50), np.full_like(l, 600)) * (np.array([0.50, 0.45, 0.39]) if OLD else 1)
cover[CARD_Y:CARD_Y + CARD_H, left:left + wide] = 1
lining = (left / WIDE, wide / WIDE)
left += wide + 8


def strands(w, h, paths, root=0.10):
    """Fine hairs drawn soft: paths of (x, y points, width, strength, taper from 0 to 1)."""
    big = 4
    out = np.zeros((h, w), np.float32)
    for xs, ys, thick, strength, tip in paths:
        layer = Image.new('L', (w * big, h * big), 0)
        draw = ImageDraw.Draw(layer)
        for k in range(len(xs) - 1):
            f = k / (len(xs) - 1)
            fade = min(1.0, f / root) ** 1.5 * (1 - max(0.0, (f - tip) / (1 - tip)) ** 1.3)
            draw.line([(xs[k] * big, ys[k] * big), (xs[k + 1] * big, ys[k + 1] * big)], fill=int(255 * strength * max(0, fade)), width=max(1, int(round(thick * big * (0.45 + 0.55 * fade)))))
        out = np.maximum(out, np.asarray(layer.resize((w, h), Image.BOX), np.float32) / 255)
    return out


# Her hairline: short fine hairs growing out from under the edge and lying back over her skin, and a breath of
# their colour on the skin itself. One strip a side: along the edge, and across it (0 under the hair .. 1 out on her skin).
LINE_W, LINE_H = 760, 60
hairlines = {}
for sd in (1, -1):
    paths = []
    for _ in range(430):
        x0 = rng.uniform(0, LINE_W)
        long_ = rng.uniform(22, 64)
        dip = rng.uniform(10, 32) * (0.75 + 0.25 * np.sin(x0 / 37 + sd))
        f = np.linspace(0, 1, 9)
        paths.append((x0 + long_ * f, 6 + dip * np.sin(f * 1.9) + rng.uniform(-2, 2), rng.uniform(0.6, 1.1), rng.uniform(0.25, 0.65), 0.2))
    hairs = strands(LINE_W, LINE_H, paths)
    across_ = (np.arange(LINE_H) + 0.5)[:, None] / LINE_H
    breath = 0.34 * (1 - smooth(across_, 0.12, 0.62))
    ends_ = smooth(np.arange(LINE_W), -1, 6) * (1 - smooth(np.arange(LINE_W), LINE_W - 90, LINE_W - 4))
    al = np.maximum(hairs * (1 - smooth(across_, 0.6, 0.95)), breath) * ends_[None]
    al[:1] = al[-1:] = 0
    shade = gaussian_filter(rng.normal(size=(LINE_H, LINE_W)), (1.0, 6))
    atlas[CARD_Y:CARD_Y + LINE_H, left:left + LINE_W] = tint(np.clip(88 + 14 * shade / shade.std(), 20, 110), np.full((LINE_H, LINE_W), 420.0))
    cover[CARD_Y:CARD_Y + LINE_H, left:left + LINE_W] = al
    hairlines[sd] = left
    left += LINE_W + 8
# Loose strands for the front pieces: gathered at the root, thinning to single hairs. Root left, tip right.
TRESS_Y, TRESS_W, TRESS_H = CARD_Y + CARD_H + 6, 660, 66
tresses = []
for k in range(3):
    paths = []
    for _ in range((40, 30, 22)[k]):
        f = np.linspace(0, 1, 40)
        lane = np.clip(rng.normal(0, 0.42), -0.95, 0.95)
        body = 0.35 + 0.65 * np.sin(np.pi * np.clip(f * 0.8 + 0.12, 0, 1))
        path = TRESS_H / 2 + (TRESS_H / 2 - 5) * lane * body + 2.2 * np.sin(f * rng.uniform(5, 10) + rng.uniform(0, 6)) * f
        paths.append((f * TRESS_W * rng.uniform(0.62, 0.99), path, rng.uniform(1.0, 2.6), rng.uniform(0.7, 1.0), rng.uniform(0.35, 0.7)))
    al = strands(TRESS_W, TRESS_H, paths, 0.34)
    x0 = 4 + k * (TRESS_W + 14)
    xx, cc = np.meshgrid(np.linspace(300, 610, TRESS_W), np.linspace(0, 1, TRESS_H))
    l = np.mean([look(light, (1500, 1700, 1590)[k] + cc * 46, xx + o) for o in np.linspace(-12, 12, 9)], axis=0)
    l = l * (80 / l.mean()) ** 0.8
    atlas[TRESS_Y:TRESS_Y + TRESS_H, x0:x0 + TRESS_W] = tint(np.clip(l, 8, 190), xx + 40)
    cover[TRESS_Y:TRESS_Y + TRESS_H, x0:x0 + TRESS_W] = al
    tresses.append(x0)
assert left < WIDE and TRESS_Y + TRESS_H < TALL, (left, TRESS_Y + TRESS_H)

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
n = np.dstack([-gx * 0.030, gy * 0.014, np.ones_like(l)])
n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8), 'RGB').resize((WIDE // 2, TALL // 2), Image.LANCZOS).save(f'{work}/hair-normal.png')

# --- her head and body: hair lies on them ------------------------------------------------------------------------
skins = {}
hairline = np.array([(OPEN(h), h) for h in np.linspace(1.62, 1.682, 40)])[::-1]
if OLD:
    both = [np.array([(sd * opening(h, sd), h) for h in np.linspace(1.62, 1.684, 60)]) for sd in (-1, 1)]
    hairline = np.vstack([both[0], both[1][::-1]])
    hairline = hairline[np.argsort(hairline[:, 0], kind='stable')]
for name in ('body', 'face', 'head'):
    p, t = load(f'{name}-p.f32', np.float32, 3).astype(float), load(f'{name}-t.i32', np.int32, 3)
    if name != 'body':
        # The top edge of her forehead goes in under the hair.
        over = p[:, 1] - np.interp(p[:, 0] if OLD else np.abs(p[:, 0]), hairline[:, 0], hairline[:, 1], right=1.62, left=1.62 if OLD else None)
        away = p - np.array([0, 1.62, AXIS_Z])
        far = np.linalg.norm(away, axis=1, keepdims=True)
        p = p - away / far * (0.014 * smooth(over, 0.007, 0.017) * smooth(p[:, 2], -0.03, 0.0) * smooth(p[:, 1], 1.62, 1.64))[:, None]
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


u, v = grid_u, grid_v
outer, _ = shell_at(u, v)
outer = keep_off(outer, 0.009, outer.shape[:2])
if OLD:
    # The two sides are one along the parting: no slit between them.
    joined = outer[:, 0, 1] > 1.6838
    outer[joined, 0] = outer[joined, -1] = (outer[joined, 0] + outer[joined, -1]) / 2
# Along her hairline it comes down onto her skin: nothing to look in under.
fronts = ways[:, 2] > 0.25
face_xy, face_at = cKDTree(spots[fronts][:, :2]), spots[fronts]
for sd in (1, -1):
    line = EDGE[sd][0]
    mine = (np.sign(u - 0.5) != sd) | (u == 0.5)
    # (Both sides are measured from both lines, so they stay together all along the parting.)
    d_, _ = cKDTree(np.vstack([EDGE[1][0], EDGE[-1][0]]) if OLD else line).query(outer[mine])
    _, near_ = face_xy.query(outer[mine][:, :2], k=6)
    skin_z = face_at[near_][..., 2].mean(1) + 0.0032
    hug = (1 - smooth(d_, 0.0, 0.052 if OLD else 0.034)) ** 1.6 * (1 - smooth(np.abs(outer[mine][:, 0]), *((0.040, 0.057) if OLD else (0.026, 0.047)))) * (outer[mine][:, 2] > 0)
    q_ = outer[mine]
    q_[:, 2] += (skin_z - q_[:, 2]) * hug
    outer[mine] = q_
geo = surface_normals(outer)
near_edge = np.minimum(cKDTree(EDGE[1][0]).query(outer)[0], cKDTree(EDGE[-1][0]).query(outer)[0])[..., None]
geo = np.where((geo * round_normal(outer)).sum(-1, keepdims=True) < 0, -geo, geo)
# (Where it bends down to her skin it is still lit as the round of her hair, not as a wall.)
share_ = 0.68 * smooth(near_edge, 0.006, 0.060 if OLD else 0.036)
normal = geo * share_ + round_normal(outer) * (1 - share_)
add(outer, normal, np.stack([np.clip(u, 0.0004, 0.9996), v * SHELL / TALL * 0.996], -1))

# Lining: inside it, meeting it at the front edges and running short of the ends.
lu, lv = np.meshgrid(np.linspace(0.060, 0.940, 45), np.linspace(fine[np.argmin(np.abs(height(level(fine)) - (1.676 if OLD else 1.668)))], 0.90, 24))
lu = 0.5 + (lu - 0.5) * (1 - (0.17 if OLD else 0.13) * (1 - smooth(-height(level(lv)), -1.62, -1.575)))
inner, *_ = volume(lu, lv, 0.0)
edge = smooth(np.minimum(lu, 1 - lu), 0.0, 0.06) 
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

# Her hairline: the strips of fine hair, flat on her skin.
for sd in (1, -1):
    line, long_ = EDGE[sd]
    part_ = line[line[:, 1] > (1.652 if OLD else 1.600)]
    along_, reach_ = even_steps(part_, 26)
    tangent = np.gradient(along_[:, :2], axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    inward = np.stack([tangent[:, 1], -tangent[:, 0]], 1) * sd
    inward[(inward * (np.array([0, 1.60 if OLD else 1.62]) - along_[:, :2])).sum(1) < 0] *= -1
    o = np.linspace(-0.005, 0.013, 6)
    xy = along_[:, None, :2] + inward[:, None] * o[None, :, None]
    xy[..., 0] = np.maximum(xy[..., 0] * sd, PART * sd - 0.0008) * sd
    _, near_ = face_xy.query(xy.reshape(-1, 2), k=6)
    z_ = gaussian_filter(face_at[near_][..., 2].mean(1).reshape(26, 6), (1.0, 0.6), mode='nearest')
    strip = np.concatenate([xy, z_[..., None] + 0.0016], -1)
    uvs = np.stack(np.broadcast_arrays((hairlines[sd] + 1 + (LINE_W - 2) * np.linspace(0, 1, 26)[:, None]) / WIDE, (CARD_Y + 0.5 + (LINE_H - 1) * np.linspace(0, 1, 6)[None]) / TALL), -1)
    add(strip, round_normal(strip) * 0.5 + np.array([0, 0.1, 0.5]), uvs)

# The front pieces: a few loose tapered strands each side, out of the hair by the parting and past her cheek.
FRONTS = [  # starts at, ends at (height), how far in over her cheek, how far off it, width, which strands
    (1.672, 1.548, 0.0020, 0.0040, 0.013, 2), (1.655, 1.500, -0.0010, 0.0060, 0.017, 1),
    (1.632, 1.560, 0.0045, 0.0030, 0.010, 2), (1.615, 1.465, -0.0020, 0.0070, 0.019, 0),
]
if OLD:
    FRONTS = [(1.606, 1.500, 0.0010, 0.0035, 0.012, 2), (1.598, 1.455, -0.0015, 0.0050, 0.016, 1)]
for sd in (1, -1):
    line, _ = EDGE[sd]
    down = np.argsort(-line[:, 1])
    for k, (h0, h1, over_, off_, wide_, which) in enumerate(FRONTS):
        if OLD and sd < 0 and k != 1:
            continue  # (That side is swept off her cheek.)
        h0, h1 = h0 - (0 if sd > 0 else 0.004 * (k % 2)), h1 + (0 if sd > 0 else 0.014 * np.sin(k * 2.1))
        f = np.linspace(0, 1, 20)
        h_ = h0 + (h1 - h0) * f
        x_ = np.interp(-h_, -line[down, 1], line[down, 0] * sd if OLD else np.abs(line[down, 0]))
        z_ = np.interp(-h_, -line[down, 1], line[down, 2])
        x_ = x_ + (0.004 if OLD and sd > 0 else 0.009) * (1 - smooth(f, 0, 0.35)) - over_ * np.sin(np.pi * np.clip(f * 0.75 + 0.08, 0, 1)) + 0.0035 * np.sin(f * (h0 - h1) * 2 * np.pi / 0.075 + k * 1.3 + sd) * f
        mid = np.stack([x_ * sd, h_, z_ + off_ * smooth(f, 0.05, 0.4) - 0.001], 1)
        step_ = np.gradient(mid, axis=0)
        step_ /= np.linalg.norm(step_, axis=1, keepdims=True)
        out_ = np.array([sd * 0.45, 0, 0.9])
        across_ = np.cross(step_, out_)
        across_ /= np.linalg.norm(across_, axis=1, keepdims=True)
        c = np.linspace(-0.5, 0.5, 3)
        ribbon = mid[:, None] + across_[:, None] * c[None, :, None] * wide_ * (0.65 + 0.35 * np.sin(np.pi * f))[:, None, None]
        ribbon = keep_off(ribbon, 0.0045, ribbon.shape[:2])
        flip = -1 if (k + (sd < 0)) % 2 else 1
        uvs = np.stack(np.broadcast_arrays((tresses[which] + 1 + (TRESS_W - 2) * f[:, None]) / WIDE, (TRESS_Y + TRESS_H / 2 + flip * c[None] * (TRESS_H - 1)) / TALL), -1)
        add(ribbon, round_normal(ribbon) * 0.6 + out_ * 0.4, uvs)

p, n, uv, w = (np.concatenate(OUT[k]).astype(np.float32) for k in ('p', 'n', 'uv', 'w'))
t = np.vstack(OUT['t']).astype(np.int32)
# Wind every sheet outward (the way most of its normals look), never triangle by triangle.
first = 0
for part in OUT['t']:
    c = p[part]
    if (np.cross(c[:, 1] - c[:, 0], c[:, 2] - c[:, 0]) * n[part].mean(1)).sum() < 0:
        t[first:first + len(part)] = t[first:first + len(part)][:, [0, 2, 1]]
    first += len(part)
for name, array in (('p', p), ('n', n), ('uv', uv), ('w', w)):
    array.tofile(f'{work}/hair-{name}.f32')
t.tofile(f'{work}/hair-t.i32')
print(f'hair: {len(p)} vertices, {len(t)} triangles, {p[:, 1].min():.3f} to {p[:, 1].max():.3f} high, {p[:, 0].max() * 2:.3f} wide')
