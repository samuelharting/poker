"""Lady Luck's hair (see scripts/lady-luck-hair.mjs). Run by it: blender -b -P this -- <dir>

Shoulder length, parted in the centre: close and smooth over the crown, loose S-waves from eye level down, full
uneven ends. A cap over the skull and three layers of curved locks (inside dark, middle, outside) with a few
thin strands over them. Every lock starts lying on the scalp along the way hair is combed from the part, falls
free where the head turns under, and is kept off her face, neck, shoulders, back and chest.
Bind pose, metres: +X her left, +Y up, +Z front.
"""
import sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

work = sys.argv[sys.argv.index('--') + 1]
load = lambda name, kind, width: np.fromfile(f'{work}/{name}', dtype=kind).reshape(-1, width)
rng = np.random.default_rng(12)


def biggest_piece(p, t):
    """Her skin without the loose bits (hoops): only real skin holds hair off."""
    _, same = np.unique(np.round(p, 5), axis=0, return_inverse=True)
    same = same.ravel()
    group = np.arange(same.max() + 1)

    def find(a):
        while group[a] != a:
            group[a] = group[group[a]]
            a = group[a]
        return a
    for tri in same[t]:
        a = find(tri[0])
        group[find(tri[1])] = a
        group[find(tri[2])] = a
    owner = np.array([find(a) for a in same[t[:, 0]]])
    return t[owner == np.bincount(owner).argmax()]


meshes = []
for name in ('body', 'face', 'head'):
    p, t = load(f'{name}-p.f32', np.float32, 3).astype(float), load(f'{name}-t.i32', np.int32, 3)
    meshes.append((p, biggest_piece(p, t) if name == 'head' else t))


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# --- the scalp: an ellipsoid a little outside her skull ----------------------------------------------------
C = np.array([0.0, 1.620, -0.060])
R = np.array([0.0835, 0.137, 0.112])


def on_scalp(direction, lift=0.0):
    d = np.asarray(direction, float)
    d = d / np.linalg.norm(d)
    r = 1 / np.sqrt(((d / R) ** 2).sum())
    return C + d * (r + lift)


def direction_at(azimuth, y):
    """Unit-ish direction from the centre to the scalp at a height (azimuth 0 front, pi/2 her side, pi back)."""
    h = np.clip((y - C[1]) / R[1], -0.98, 0.99)
    k = np.sqrt(1 - h * h)
    return np.array([np.sin(azimuth) * k * R[0], h * R[1], np.cos(azimuth) * k * R[2]])


HAIRLINE = 1.678
CROWN = np.array([0.0, 0.128, -0.045])


def root_direction(q):
    """The part: from the middle of the hairline (q 0) back over the top to the crown (q 1); the crown after that."""
    front = direction_at(0.0, HAIRLINE)
    k = min(q, 1.0)
    d = front * (1 - k) + CROWN * k
    d[1] += 0.055 * np.sin(np.pi * k)
    return d


def end_azimuth(q):
    """Round the head where a strand from q leaves it: her temple, over the ear, round to the nape."""
    return np.interp(q, [0, 0.25, 0.6, 1.0, 2.0], np.radians([58, 74, 98, 122, 180]))


LEAVE = 1.618  # eye level, where the head turns under and the hair falls free


def guide(q, side, lift, samples=60):
    """The comb line over the scalp from the part to where it leaves the head."""
    a = root_direction(q)
    b = direction_at(end_azimuth(q), LEAVE)
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    angle = np.arccos(np.clip(a @ b, -1, 1))
    out = []
    for t in np.linspace(0, 1, samples):
        d = (np.sin((1 - t) * angle) * a + np.sin(t * angle) * b) / np.sin(angle)
        # Off the part it rises a touch before it falls (lift at the root), and swings back off her face.
        d[2] -= 0.10 * np.sin(np.pi * t) * np.linalg.norm(d) * max(0.0, 1 - q * 1.6)
        p = on_scalp(d, lift * (0.35 + 0.65 * smooth(t, 0.0, 0.35)) + 0.004 * np.sin(np.pi * min(1, t * 2.4)) * (q < 1.2))
        out.append(p)
    out = np.array(out)
    out[:, 0] = np.maximum(out[:, 0], -0.0010) * side
    return out


# --- her forehead's top edge (the face and the old head under it) goes in under the hair -------------------------
line = guide(0.0, 1, 0.0)
for name, (p, _) in zip(('body', 'face', 'head'), meshes):
    if name == 'body':
        continue
    order = np.argsort(line[:, 0])
    over = p[:, 1] - np.interp(np.abs(p[:, 0]), line[order, 0], line[order, 1])
    away = p - C
    p -= away / np.linalg.norm(away, axis=1, keepdims=True) * (0.018 * smooth(over, 0.0, 0.007) * smooth(p[:, 2], -0.03, 0.0))[:, None]
    p.astype(np.float32).tofile(f'{work}/{name}-out.f32')

offset, points, faces = 0, [], []
for p, t in meshes:
    points.append(p)
    faces.append(t + offset)
    offset += len(p)
points, faces = np.vstack(points), np.vstack(faces)
skin = BVHTree.FromPolygons(points.tolist(), [tuple(int(v) for v in f) for f in faces])


def resample(curve, count, waves=False):
    d = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(curve, axis=0), axis=1))])
    if waves:
        # Points where it bends: twice as close together in the waves as over the scalp.
        d = np.concatenate([[0], np.cumsum(np.diff(d) * (1 + 1.0 * smooth(LEAVE - (curve[1:, 1] + curve[:-1, 1]) / 2, -0.02, 0.05)))])
    t = np.linspace(0, d[-1], count)
    return np.stack([np.interp(t, d, curve[:, k]) for k in range(3)], 1), d[-1]


def keep_off(curve, margin, start):
    """Pushes a lock out of her (face, neck, shoulders), then evens the push so it bends, never kinks."""
    push = np.zeros_like(curve)
    for i in range(start, len(curve)):
        p = curve[i]
        # (Her head model has no scalp: up and back there the ellipsoid already keeps the hair out.)
        if p[1] > 1.57 and p[2] < 0.005:
            continue
        hit, normal, _, distance = skin.find_nearest(Vector(p))
        if hit is None:
            continue
        away = np.array(normal)
        inside = (Vector(p) - hit).dot(normal)
        # (Deep inside means the nearest skin is the far side of something: leave that point to its neighbours.)
        if -0.035 < inside < margin:
            # On her shoulders hair slides to the front or the back, it does not stand up on them.
            flat = away * np.array([1, 0.55, 1.25])
            push[i] = flat / max(np.linalg.norm(flat), 1e-6) * (margin - inside)
    for _ in range(3):
        push[1:-1] = push[1:-1] * 0.5 + (push[:-2] + push[2:]) * 0.25
    return curve + push


OUT = dict(p=[], n=[], uv=[], w=[], t=[])
AXIS = np.array([0.0, 1.62, -0.060])


def volume_normal(p):
    """As if the hair were one full round shape: this is what makes it shade as hair and not as cards."""
    d = (p - AXIS) * np.array([1.0, 1.0, 0.85])
    below = smooth(AXIS[1] - p[1], -0.02, 0.09)
    d[1] = d[1] * (1 - below) + 0.022 * below
    return d / max(np.linalg.norm(d), 1e-6)


def hang_weight(y):
    """Share of the loose hair's own swing (the rest rides on the head)."""
    return 0.92 * smooth(LEAVE + 0.012 - y, 0.0, 0.17)


def add_lock(curve, width, column, twist, bow, taper=(0.45, 1.0, 1.0, 0.70), v0=0.0, v1=1.0):
    n = len(curve)
    start = len(OUT['p'])
    tangent = np.gradient(curve, axis=0)
    tangent /= np.maximum(np.linalg.norm(tangent, axis=1, keepdims=True), 1e-9)
    normals = np.array([volume_normal(p) for p in curve])
    left, right = (256 + column * 128 + 3) / 1024, (256 + column * 128 + 125) / 1024
    for i in range(n):
        s = i / (n - 1)
        out = normals[i] - tangent[i] * (normals[i] @ tangent[i])
        out /= max(np.linalg.norm(out), 1e-6)
        across = np.cross(tangent[i], out)
        angle = twist * smooth(s, 0.25, 0.75)
        across, out = across * np.cos(angle) + out * np.sin(angle), out * np.cos(angle) - across * np.sin(angle)
        wide = width * np.interp(s, [0, 0.16, 0.6, 1], taper)
        for j, u in enumerate((-0.5, 0.0, 0.5)):
            p = curve[i] + across * u * wide - out * bow * (abs(u) * 2) ** 2 * wide
            normal = volume_normal(p) * 0.86 + (out + across * u * 1.1) * 0.30
            OUT['p'].append(p)
            OUT['n'].append(normal / np.linalg.norm(normal))
            OUT['uv'].append((left + (right - left) * (u + 0.5), v0 + (v1 - v0) * s))
            OUT['w'].append(hang_weight(p[1]))
    for i in range(n - 1):
        for j in range(2):
            a = start + i * 3 + j
            OUT['t'] += [(a, a + 1, a + 3), (a + 1, a + 4, a + 3)]


def lock(q, side, layer, column, width, wave, phase, end, segments, begin, over_next=0.0):
    """One lock: along the scalp from `begin` of the comb line, then falling in waves to height `end`."""
    lift, flare = {0: (0.0015, 0.006), 1: (0.0070, 0.020), 2: (0.0125, 0.030), 3: (0.0115, 0.036)}[layer]
    # Neighbours lie over and under each other, and start to wave at their own heights.
    lift += over_next
    onset = rng.uniform(-0.05, 0.16)
    over = guide(q, side, lift)
    over = over[int(begin * (len(over) - 1)):]
    # It comes out from under the cap; the top locks start at the part itself, so no cut end shows on her head.
    rise = smooth(np.arange(len(over)) / max(1, len(over) - 1), 0.0, 0.10 if layer >= 2 else 0.30)[:, None]
    outward = (over - C) / np.linalg.norm(over - C, axis=1, keepdims=True)
    over = over - outward * (1 - rise) * (lift + 0.0055)
    leave = over[-1]
    azimuth = end_azimuth(q)
    radial = np.array([np.sin(azimuth) * side, 0, np.cos(azimuth)])
    around = np.array([np.cos(azimuth) * side, 0, -np.sin(azimuth)])
    drop = np.linspace(0, 1, 40)[1:]
    fall = leave[1] - end
    y = leave[1] - fall * drop
    # Out over the fullest part, then a little in again at the ends.
    belly = flare * np.sin(np.pi * np.clip(drop * 0.78, 0, 1)) + 0.010 * layer * drop
    amount = wave * smooth(drop, onset, onset + 0.36) * (1 - 0.25 * smooth(drop, 0.8, 1))
    turn = 2 * np.pi * (fall * drop) / 0.118 + phase
    sway = np.sin(turn) * amount
    depth = np.cos(turn) * amount * 0.62
    # The front frames her face: it goes back off the cheek first, then comes forward onto her chest.
    front = max(0.0, 1 - q / 0.45)
    ahead = front * (0.030 * smooth(drop, 0.25, 0.9) - 0.006 * np.sin(np.pi * drop))
    free = leave + np.outer(belly + depth, radial) + np.outer(sway, around) + np.outer(ahead, [0, 0, 1.0])
    free[:, 1] = y + 0.004 * np.sin(turn * 0.5 + phase)
    over = np.array([clear_of_skull(p, 0.003) if p[2] > 0 else p for p in over])
    curve, _ = resample(np.vstack([over, free]), segments, waves=True)
    first = int(np.argmax(curve[:, 1] < LEAVE + 0.01)) if (curve[:, 1] < LEAVE + 0.01).any() else segments
    for _ in range(3):
        curve = keep_off(curve, 0.007 + 0.0045 * layer, max(1, first - 2))
    # Side by side along the part; drawn together where they all start at the crown.
    start = np.interp(q, [0.8, 1.2], [1.0, 0.5]) if layer == 2 else 0.45
    add_lock(curve, width, column, rng.uniform(-0.28, 0.28), 0.22 if layer < 2 else 0.14, taper=(start, 1.0, 1.0, 0.70), v0=0.065 if layer == 2 else 0.0)


def clear_of_skull(p, margin):
    """Never inside her head: at least `margin` outside the skin on the way out from the middle of the skull."""
    d = p - C
    far = np.linalg.norm(d)
    way, reach, at = Vector(d / far), 0.0, Vector(C)
    # The outermost skin on the way (there are layers inside: mouth, sockets).
    for _ in range(12):
        hit = skin.ray_cast(at, way, 0.17 - reach)
        if hit[0] is None:
            break
        reach = (hit[0] - Vector(C)).length
        at = hit[0] + way * 1e-4
    return p if reach + margin <= far else C + d / far * (reach + margin)


# --- cap ---------------------------------------------------------------------------------------------------
capStart = 0
for side in (1, -1):
    rows, cols = 22, 38
    base = len(OUT['p'])
    for c in range(cols):
        q = 2.0 * (c / (cols - 1)) ** 1.05
        line = guide(q, side, 0.0)
        # Down behind the ears and to the nape: the dark inside seen past her neck.
        low = 1.60 if q < 0.25 else np.interp(q, [0.25, 0.7, 2.0], [1.585, 1.52, 1.49])
        tail = [line[-1] + np.array([0, -(line[-1][1] - low) * t, 0]) + np.array([-line[-1][0] * 0.10, 0, -(line[-1][2] - C[2]) * 0.10]) * t ** 2 for t in np.linspace(0, 1, 12)[1:]]
        curve, _ = resample(np.vstack([line, tail]), rows)
        for r, p in enumerate(curve):
            if c == 0 and r < 5:
                p = p - np.array([0, 0.007 * (1 - r / 5), 0])
            p = clear_of_skull(p, 0.0045)
            OUT['p'].append(p)
            OUT['n'].append(volume_normal(p))
            OUT['uv'].append(((6 + 242 * abs(((c * 0.21 + (0.5 if side == 1 else 0.0)) % 2) - 1)) / 1024, 0.02 + 0.9 * r / (rows - 1)))
            OUT['w'].append(hang_weight(p[1]) * 0.25)
    for c in range(cols - 1):
        for r in range(rows - 1):
            a, b = base + c * rows + r, base + (c + 1) * rows + r
            quad = [(a, b, a + 1), (a + 1, b, b + 1)]
            OUT['t'] += quad if side == -1 else [(i, k, j) for i, j, k in quad]
capEnd = len(OUT['t'])

# --- locks, inside out ---------------------------------------------------------------------------------------
for side in (1, -1):
    for layer, count, width, wave, segments, begins in ((0, 11, 0.050, 0.006, 11, (0.8, 0.98)), (1, 17, 0.045, 0.0100, 25, (0.22, 0.55)), (2, 24, 0.037, 0.0128, 34, (0.0, 0.01)), (3, 9, 0.017, 0.0145, 32, (0.0, 0.04))):
        swing = rng.uniform(0, 6)
        for k in range(count):
            q = 2.0 * np.clip((k + 0.5 + rng.uniform(-0.3, 0.3)) / count, 0, 1) ** 1.05
            if layer >= 2 and k == 0:
                q = 0.02
            # Neighbours wave together, loosely.
            phase = swing + k * 0.55 + rng.normal(0, 0.5)
            end = {0: 1.450, 1: 1.425, 2: 1.408, 3: 1.402}[layer] + rng.uniform(-0.014, 0.022) + 0.012 * np.exp(-((q - 0.6) / 0.35) ** 2)
            column = (4 + k % 2) if layer == 0 else int(rng.integers(0, 4)) if layer != 1 else int(rng.integers(0, 3))
            lock(q, side, layer, column, width * rng.uniform(0.88, 1.15), wave * rng.uniform(0.8, 1.2), phase, end, segments, rng.uniform(*begins), (0.0, 0.0016, 0.0007, 0.0024)[k % 4] if layer == 2 else 0.0)

p, n, uv, w = (np.array(OUT[k], dtype=np.float32) for k in ('p', 'n', 'uv', 'w'))
t = np.array(OUT['t'], dtype=np.int32)
# Her height is what the game scales her by: the crown stays exactly where it was.
high = p[:, 1] > 1.70
p[high, 1] = 1.70 + (p[high, 1] - 1.70) * (1.7531 - 1.70) / (p[:, 1].max() - 1.70)
p.tofile(f'{work}/hair-p.f32')
n.tofile(f'{work}/hair-n.f32')
uv.tofile(f'{work}/hair-uv.f32')
w.tofile(f'{work}/hair-w.f32')
t.tofile(f'{work}/hair-t.i32')
print(f'hair: {len(p)} vertices, {len(t)} triangles (cap {capEnd}), {p[:, 1].min():.3f} to {p[:, 1].max():.3f} high, {p[:, 0].max() * 2:.3f} wide')
