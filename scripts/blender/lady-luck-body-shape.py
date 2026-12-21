"""Shapes Lady Luck's Body mesh (see scripts/lady-luck-body-shape.mjs). Run by it: blender -b -P this -- <dir>

1. Her body as one closed skin (voxel union of every piece), smoothed until the ledges the stock clothes
   left (waistband, shorts cuffs, camisole hems) are gone.
2. Anatomy as height over that skin: chest with weight and a slope from the collarbone, rounded seat with a
   soft fold, an easy waist to hip line. Positions are in metres, bind pose, +X her left, +Z front, +Y up.
3. The textured mesh, split finer on the torso, hips and thighs, laid onto it: texture coordinates never change.
"""
import json
import sys
import numpy as np
import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

work = sys.argv[sys.argv.index('--') + 1]
load = lambda name, kind, width: np.fromfile(f'{work}/{name}', dtype=kind).reshape(-1, width) if width > 1 else np.fromfile(f'{work}/{name}', dtype=kind)
P = load('pos.f32', np.float32, 3).astype(np.float64)
N = load('nrm.f32', np.float32, 3).astype(np.float64)
UV = load('uv.f32', np.float32, 2).astype(np.float64)
J = load('joints.i32', np.int32, 4)
W = load('weights.f32', np.float32, 4).astype(np.float64)
T = load('index.i32', np.int32, 3)
HEAD = load('head.f32', np.float32, 3).astype(np.float64)
names = json.load(open(f'{work}/joints.json'))


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bump(d, width):
    return np.exp(-0.5 * (d / width) ** 2)


# --- dense weights, and which part of her a vertex belongs to ---------------------------------------------
dense = np.zeros((len(P), len(names)))
np.add.at(dense, (np.repeat(np.arange(len(P)), 4), J.ravel()), W.ravel())
dense /= np.maximum(dense.sum(1, keepdims=True), 1e-9)
column = lambda *words: np.array([any(word in name for word in words) for name in names])


# --- split finer where the outline shows ------------------------------------------------------------------
def region(points, weights):
    arm = weights[:, column('UpperArm', 'Forearm', 'Hand', 'Finger')].sum(1)
    y = points[:, 1]
    return (y > 0.5) & (y < 1.345) & (arm < 0.5)


def split(P, N, UV, D, T, pick):
    """One level of 1:4 splits on picked triangles; neighbours are cut to match (no T-junctions, seams too)."""
    key = {}
    weld = np.array([key.setdefault(tuple(np.round(p, 5)), len(key)) for p in P])
    marked = set()
    for tri in T[pick]:
        for a, b in ((0, 1), (1, 2), (2, 0)):
            marked.add(tuple(sorted((weld[tri[a]], weld[tri[b]]))))
    P2, N2, UV2, D2 = [P], [N], [UV], [D]
    made, count, out = {}, len(P), []

    def middle(i, j):
        nonlocal count
        k = (min(i, j), max(i, j))
        if k not in made:
            made[k] = count
            count += 1
            a, b = P[i], P[j]
            na, nb = N[i], N[j]
            # Rounded, not flat: the middle of the edge bows out by the two normals (PN triangle edge).
            mid = (a + b) / 2 + (np.dot(b - a, na) * na - np.dot(b - a, nb) * nb) / 8 * -1
            n = na + nb
            P2.append(mid[None]); N2.append((n / max(np.linalg.norm(n), 1e-9))[None]); UV2.append(((UV[i] + UV[j]) / 2)[None]); D2.append(((D[i] + D[j]) / 2)[None])
        return made[k]

    for tri in T:
        cut = [tuple(sorted((weld[tri[a]], weld[tri[b]]))) in marked for a, b in ((0, 1), (1, 2), (2, 0))]
        i, j, k = tri
        total = sum(cut)
        if total == 0:
            out.append((i, j, k))
        elif total == 3:
            a, b, c = middle(i, j), middle(j, k), middle(k, i)
            out += [(i, a, c), (a, j, b), (c, b, k), (a, b, c)]
        else:
            # Turn it so the first edge is cut (and the last is not, for two cuts).
            for _ in range(3):
                if cut[0] and not cut[2]:
                    break
                i, j, k = j, k, i
                cut = cut[1:] + cut[:1]
            a = middle(i, j)
            if total == 1:
                out += [(i, a, k), (a, j, k)]
            else:
                b = middle(j, k)
                out += [(a, j, b), (i, a, b), (i, b, k)]
    return np.vstack(P2), np.vstack(N2), np.vstack(UV2), np.vstack(D2), np.array(out, dtype=np.int64)


def closest_target(points, bvh):
    hit = np.empty_like(points)
    normal = np.empty_like(points)
    for index, point in enumerate(points):
        location, direction, _, _ = bvh.find_nearest(Vector(point))
        hit[index] = location
        normal[index] = direction
    return hit, normal


# --- 1. one closed, smooth skin ----------------------------------------------------------------------------
mesh = bpy.data.meshes.new('union')
mesh.from_pydata(P.tolist(), [], T.tolist())
bm = bmesh.new()
bm.from_mesh(mesh)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
bmesh.ops.holes_fill(bm, edges=[edge for edge in bm.edges if edge.is_boundary], sides=0)
bmesh.ops.triangulate(bm, faces=bm.faces)
bm.to_mesh(mesh)
bm.free()
obj = bpy.data.objects.new('union', mesh)
bpy.context.scene.collection.objects.link(obj)
bpy.context.view_layer.objects.active = obj
mesh.remesh_voxel_size = 0.0035
mesh.remesh_voxel_adaptivity = 0
bpy.ops.object.voxel_remesh()
mesh = obj.data
S = np.empty(len(mesh.vertices) * 3)
mesh.vertices.foreach_get('co', S)
S = S.reshape(-1, 3)
edges = np.empty(len(mesh.edges) * 2, dtype=np.int64)
mesh.edges.foreach_get('vertices', edges)
edges = edges.reshape(-1, 2)
# Keep the biggest shell only (pockets inside her are dropped by the outside test below).
raw = S.copy()
rawTree = BVHTree.FromPolygons(raw.tolist(), [tuple(p.vertices) for p in mesh.polygons])
degree = np.bincount(edges.ravel(), minlength=len(S)).astype(np.float64)[:, None]


def relax(values, steps, amount):
    """Taubin: smooths without shrinking her."""
    v = values.copy()
    for _ in range(steps):
        for k in (0.55, -0.565):
            total = np.zeros_like(v)
            np.add.at(total, edges[:, 0], v[edges[:, 1]])
            np.add.at(total, edges[:, 1], v[edges[:, 0]])
            v = v + (total / degree - v) * k * amount
    return v


def mask(points):
    """Where the old clothes were: from under the arms to the knees; not hands, arms, neck or boots."""
    x, y = np.abs(points[:, 0]), points[:, 1]
    armLine = 0.150 + np.clip(1.36 - y, 0, 1) * 0.55  # arms hang away from her below this line
    trunk = 1 - smooth(x, armLine - 0.012, armLine + 0.012) * smooth(y, 1.0, 1.06)
    return trunk * smooth(y, 0.47, 0.53) * (1 - smooth(y, 1.350, 1.392))


soft = mask(S)[:, None]
polygons = [tuple(p.vertices) for p in mesh.polygons]
tri = np.array([[p[0], p[k], p[k + 1]] for p in polygons for k in range(1, len(p) - 1)], dtype=np.int64)


def normals_of(points):
    a, b, c = points[tri[:, 0]], points[tri[:, 1]], points[tri[:, 2]]
    face = np.cross(b - a, c - a)
    total = np.zeros_like(points)
    for k in range(3):
        np.add.at(total, tri[:, k], face)
    return total / np.maximum(np.linalg.norm(total, axis=1, keepdims=True), 1e-12)


def diffuse(values, steps, amount):
    v = values.copy()
    for _ in range(steps):
        total = np.zeros_like(v)
        np.add.at(total, edges[:, 0], v[edges[:, 1]])
        np.add.at(total, edges[:, 1], v[edges[:, 0]])
        v = v + (total / degree - v) * 0.55 * amount
    return v


# Broad smoothing takes the ledges out; what that shrinks (more where she is slimmer) is put back along the normal.
wide = diffuse(S, 190, soft)
grown = normals_of(wide)
lost = diffuse(((S - wide) * grown).sum(1, keepdims=True), 260, np.ones_like(soft))
S = wide + grown * lost * soft

# --- 2. anatomy --------------------------------------------------------------------------------------------
def anatomy(points, normals):
    x, y, z = points[:, 0], points[:, 1], points[:, 2]
    side = np.where(x >= 0, 1.0, -1.0)
    ax = np.abs(x)
    out = points.copy()

    # Waist and hip line (seen from the front): a little more waist, hips a touch narrower and rounder.
    body = (1 - smooth(ax, 0.215, 0.25)) * (1 - smooth(y, 1.24, 1.30)) * smooth(y, 0.55, 0.66)
    # (No sudden flare under the waist: the widest point sits low, and the line runs on into the thigh.)
    scale = 1 + 0.085 * bump(y - 1.09, 0.06) + 0.075 * bump(y - 1.0, 0.035) - 0.045 * bump(y - 0.90, 0.04) - 0.062 * bump(y - 0.80, 0.085)
    out[:, 0] = x * (1 + (scale - 1) * body)
    return out


S = anatomy(S, None)


def solve_smooth(points, inside, steps):
    """The smoothest sheet through the edge of a patch of skin, on the skin's own points."""
    picked = np.nonzero(inside)[0]
    local = -np.ones(len(points), dtype=np.int64)
    local[picked] = np.arange(len(picked))
    pairs = np.vstack([edges, edges[:, ::-1]])
    pairs = pairs[local[pairs[:, 0]] >= 0]
    rows, others = local[pairs[:, 0]], pairs[:, 1]
    amount = np.bincount(rows, minlength=len(picked)).astype(np.float64)[:, None]
    v = points.copy()
    previous = v[picked].copy()
    omega = 1.0
    for step in range(steps):
        total = np.zeros((len(picked), 3))
        np.add.at(total, rows, v[others])
        fresh = total / amount
        # (Chebyshev steps: thousands of plain ones would be needed.)
        rate = 0.99985
        omega = 1.0 if step < 8 else (2 / (2 - rate * rate) if step == 8 else 4 / (4 - rate * rate * omega))
        now = v[picked]
        v[picked] = omega * (fresh - previous) + previous if step >= 8 else fresh
        previous = now
    return v


# (The fold underneath stays above the band of her top: same coverage.)
CHEST = dict(cx=0.071, cy=1.240, inner=0.065, outer=0.080, up=0.120, down=0.067, out=0.104, tilt=0.09)


def chest_height(x, y):
    """How far each breast stands off the ribs: weight low and round, a long easy slope from the collarbone."""
    c = CHEST
    ax = np.abs(x)
    dx = ax - (c['cx'] + (c['cy'] - y) * c['tilt'])
    u = dx / np.where(dx < 0, c['inner'], c['outer'])
    dy = y - c['cy']
    v = dy / np.where(dy > 0, c['up'], c['down'])
    rho = np.sqrt(u * u + v * v)
    upper = smooth(v, -0.2, 0.8)
    return c['out'] * np.power(np.clip(1 - rho ** 2, 0, 1), 0.62 + 0.9 * upper)


n0 = normals_of(S)
x, y, z = S[:, 0], S[:, 1], S[:, 2]
patch = (np.abs(x) < 0.150) & (y > 1.128) & (y < 1.356) & (z > 0.012) & (n0[:, 2] > -0.35)
ribs = solve_smooth(S, patch, 900)
stands = np.linalg.norm(S - ribs, axis=1)[patch].max()
rn = diffuse(normals_of(ribs), 60, np.ones_like(soft))
rn /= np.linalg.norm(rn, axis=1, keepdims=True)
# Out from the ribs, mostly forward and a little apart.
way = rn * 0.45 + np.array([0, -0.06, 0.62]) + np.stack([np.sign(x) * 0.10 * smooth(np.abs(x), 0.0, 0.06), 0 * x, 0 * x], 1)
way /= np.linalg.norm(way, axis=1, keepdims=True)
fit = np.clip(diffuse(patch.astype(np.float64)[:, None], 14, np.ones_like(soft)) * 1.6 - 0.3, 0, 1)
rise = chest_height(ribs[:, 0], ribs[:, 1])[:, None] * fit
shaped = ribs + way * rise
chestZone = diffuse(patch.astype(np.float64)[:, None], 25, np.ones_like(soft))
S = diffuse(shaped, 26, np.clip(chestZone * 1.5, 0, 1))
# (The slope runs out into the collarbone, no line across the top.)
S = diffuse(S, 90, (bump(y - 1.348, 0.02) * (z > 0.0) * (np.abs(x) < 0.16))[:, None])
print(f'body: chest stands {stands * 1000:.0f} mm off the ribs before, {np.linalg.norm(S - ribs, axis=1)[patch].max() * 1000:.0f} mm after')

SEAT = dict(cx=0.081, cy=0.900, rx=0.095, up=0.120, down=0.098, out=0.019)
n1 = normals_of(S)
x, y, z = S[:, 0], S[:, 1], S[:, 2]
c = SEAT
u = (np.abs(x) - c['cx']) / c['rx']
dy = y - c['cy']
v = dy / np.where(dy > 0, c['up'], c['down'])
rho = np.sqrt(u * u + v * v)
seat = c['out'] * np.clip(1 - rho ** 2, 0, 1) ** (0.75 + 0.55 * smooth(v, -0.1, 0.8))
# The line between, and the soft fold where the seat meets the thigh.
cleft = 0.013 * bump(x, 0.011) * smooth(y, 0.80, 0.83) * (1 - smooth(y, 0.94, 0.985))
fold = 0.0095 * bump(y - (0.803 + 0.16 * np.clip(np.abs(x) - 0.07, 0, 1)), 0.0105) * smooth(np.abs(x), 0.02, 0.05) * (1 - smooth(np.abs(x), 0.11, 0.155))
back = smooth(-n1[:, 2], 0.0, 0.7) * smooth(-z, 0.0, 0.04)
push = n1 * 0.6 + np.array([0, 0.05, -0.55])
push /= np.linalg.norm(push, axis=1, keepdims=True)
S = S + push * ((seat - cleft - fold) * back)[:, None]
target = relax(S, 6, mask(S)[:, None])
targetNormal = normals_of(target)

# --- 3. the textured mesh onto it --------------------------------------------------------------------------
arms = column('UpperArm', 'Forearm', 'Hand', 'Finger')
tri_mean = lambda values, T: values[T].mean(1)
for level in range(2):
    pick = region(P, dense)[T].all(1)
    if level == 1:
        # Once more round the seat and its fold.
        pick &= ((P[:, 1] > 0.755) & (P[:, 1] < 0.90) & (P[:, 2] < -0.03))[T].all(1)
    # (Her chest was already split finer by the build.)
    size = np.linalg.norm(P[T[:, 1]] - P[T[:, 0]], axis=1) + np.linalg.norm(P[T[:, 2]] - P[T[:, 0]], axis=1)
    pick &= size > (0.026 if level == 0 else 0.018)
    P, N, UV, dense, T = split(P, N, UV, dense, T, pick)
print(f'body: {len(P)} vertices, {len(T)} triangles')

rawTri = BVHTree.FromPolygons(raw.tolist(), polygons)
tree = KDTree(len(raw))
for index, point in enumerate(raw):
    tree.insert(Vector(point), index)
tree.balance()
targetTree = BVHTree.FromPolygons(target.tolist(), polygons)
tree2 = KDTree(len(target))
for index, point in enumerate(target):
    tree2.insert(Vector(point), index)
tree2.balance()
moved = P.copy()
turned = N.copy()
amount = mask(P)
headTree = KDTree(len(HEAD))
for index, point in enumerate(HEAD):
    headTree.insert(Vector(point), index)
headTree.balance()
for index in np.nonzero(amount > 0.001)[0]:
    point = P[index]
    # The skin around it before smoothing, and where that same skin is now.
    near = tree.find_n(Vector(point), 12)
    weights = np.array([1 / (hit[2] ** 2 + 4e-6) for hit in near])
    ids = np.array([hit[1] for hit in near])
    # Skin facing the same way only (the other thigh, the back of a thin edge do not count).
    same = np.einsum('ij,j->i', targetNormal[ids], N[index]) > 0.0
    if same.any():
        weights = weights * same
    weights /= weights.sum()
    shift = (weights[:, None] * (target[ids] - raw[ids])).sum(0)
    location, normal, _, distance = rawTri.find_nearest(Vector(point))
    inside = (Vector(point) - location).dot(normal)
    outer = (weights[:, None] * targetNormal[ids]).sum(0)
    outer /= max(np.linalg.norm(outer), 1e-9)
    # Layers that lay under another piece stay just under it, never through it.
    height = -min(max(-inside - 0.0008, 0) * 0.5, 0.0011)
    q, qn, _, _ = targetTree.find_nearest(Vector(point + shift))
    wish = np.array(q)
    # Chest: straight out from inside her through where the skin was, so the cups, the ring between them and
    # the straps stay where they are painted.
    chest = smooth(np.array(point[1]), 1.10, 1.14) * (1 - smooth(np.array(point[1]), 1.35, 1.38)) * smooth(np.array(point[2]), -0.02, 0.03) * (1 - smooth(np.array(abs(point[0])), 0.148, 0.165))
    if chest > 0:
        origin = Vector((point[0] * 0.5, point[1], -0.05))
        hit = targetTree.ray_cast(origin, (Vector(point) - origin).normalized())
        if hit[0] is not None:
            wish = wish * (1 - chest) + np.array(hit[0]) * chest
            _, qn, _, _ = targetTree.find_nearest(Vector(wish))
            around = tree2.find_n(Vector(wish), 4)
            smoothN = sum((targetNormal[k] / (d * d + 1e-6) for _, k, d in around), np.zeros(3))
            outer = outer * (1 - chest) + smoothN / max(np.linalg.norm(smoothN), 1e-9) * chest
            outer /= max(np.linalg.norm(outer), 1e-9)
    final = wish + np.array(qn) * height
    toHead = headTree.find(Vector(point))[2]
    keep = amount[index] * smooth(np.array(toHead), 0.004, 0.03)
    moved[index] = point + (final - point) * keep
    n = N[index] * (1 - keep) + outer * keep
    turned[index] = n / max(np.linalg.norm(n), 1e-9)
P, N = moved, turned
# Lips of the stock clothes that fold back inside: they face into her now and only show as dark slivers.
face = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
length = np.linalg.norm(face, axis=1)
facing = (face * N[T].mean(1)).sum(1) / np.maximum(length, 1e-12)
drop = (facing < 0.05) & (amount[T].min(1) > 0.9)
print(f'body: {int(drop.sum())} inside-out slivers dropped')
T = T[~drop]
used = np.unique(T)
renumber = -np.ones(len(P), dtype=np.int64)
renumber[used] = np.arange(len(used))
T = renumber[T]
P, N, UV, dense, amount = P[used], N[used], UV[used], dense[used], amount[used]

# --- fuller shoulders and upper arms, so they belong to the hips ---------------------------------------------
key = {}
weld = np.array([key.setdefault(tuple(np.round(p, 5)), len(key)) for p in P])
common = np.zeros((len(key), 3))
np.add.at(common, weld, N)
common /= np.maximum(np.linalg.norm(common, axis=1, keepdims=True), 1e-9)
upper, fore, collar = (dense[:, column(word)].sum(1) for word in ('UpperArm', 'Forearm', 'Clavicle'))
reach = np.abs(P[:, 0])
grow = 0.0062 * np.clip(upper + 0.55 * collar * smooth(reach, 0.10, 0.17), 0, 1) * (1 - 0.35 * smooth(reach, 0.27, 0.36)) + 0.0026 * fore * (1 - smooth(reach, 0.42, 0.50))
grow *= smooth(np.array([headTree.find(Vector(p))[2] for p in P]), 0.01, 0.05)
P = P + common[weld] * grow[:, None]

# --- weights: even them out over the joints (hips, knees, waist, shoulders) --------------------------------
key = {}
weld = np.array([key.setdefault(tuple(np.round(p, 5)), len(key)) for p in P])
groups = len(key)
count = np.bincount(weld, minlength=groups).astype(np.float64)[:, None]
groupW = np.zeros((groups, len(names)))
np.add.at(groupW, weld, dense)
groupW /= count
groupP = np.zeros((groups, 3))
np.add.at(groupP, weld, P)
groupP /= count
e = np.unique(np.sort(np.vstack([weld[T[:, [0, 1]]], weld[T[:, [1, 2]]], weld[T[:, [2, 0]]]]), axis=1), axis=0)
e = e[e[:, 0] != e[:, 1]]
near = [KDTree(groups), None]
for index, point in enumerate(groupP):
    near[0].insert(Vector(point), index)
near[0].balance()
fingers = groupW[:, column('Hand', 'Finger', 'Foot', 'Toe', 'Neck', 'Head')].sum(1)
even = (1 - smooth(fingers, 0.02, 0.2)) * smooth(groupP[:, 1], 0.4, 0.46) * (1 - smooth(groupP[:, 1], 1.36, 1.40))
nearHead = np.array([headTree.find(Vector(p))[2] for p in groupP])
even *= smooth(nearHead, 0.004, 0.04)
links = e[(np.sign(groupP[e[:, 0], 0]) == np.sign(groupP[e[:, 1], 0])) | (groupP[e[:, 0], 1] > 0.84)]
deg = np.maximum(np.bincount(links.ravel(), minlength=groups), 1).astype(np.float64)[:, None]
for _ in range(5):
    total = np.zeros_like(groupW)
    np.add.at(total, links[:, 0], groupW[links[:, 1]])
    np.add.at(total, links[:, 1], groupW[links[:, 0]])
    groupW += (total / deg - groupW) * 0.5 * even[:, None]
dense = groupW[weld]
order = np.argsort(-dense, axis=1)[:, :4]
kept = np.take_along_axis(dense, order, axis=1)
kept[kept < 0.004] = 0
kept /= kept.sum(1, keepdims=True)

# --- a few folded bills tucked in her waistband at her left hip ---------------------------------------------
# Plain play money, tucked under the band. Every row carries the weights of the skin right behind it.
skin = BVHTree.FromPolygons(P.tolist(), [tuple(int(v) for v in t) for t in T])
spot, facing, triangle, _ = skin.ray_cast(Vector((0.128, 0.905, 0.4)), Vector((0, 0, -1)))
spot, facing = np.array(spot), np.array(facing)
up = np.array([0, 1.0, 0]) - facing * facing[1]
up /= np.linalg.norm(up)
across = np.cross(up, facing)
bp, bn, bu, bt, bw = [], [], [], [], []
WIDE, TALL, HIDDEN, ROWS = 0.034, 0.066, 0.014, 6
for bill, (turn, shift, height) in enumerate(((-0.42, -0.017, 0.004), (0.30, 0.012, 0.000), (-0.10, -0.004, 0.010), (0.10, 0.004, -0.004))):
    axis = up * np.cos(turn) + across * np.sin(turn)
    sideways = across * np.cos(turn) - up * np.sin(turn)
    lift = 0.0016 + 0.0017 * bill
    start = len(bp)
    for row in range(ROWS):
        t = row / (ROWS - 1)
        along = t * TALL - HIDDEN + height
        # Flat under the band, then curling away from her with a soft fold down the middle.
        free = max(0.0, along)
        curl = 5.2 * free * free - (0 if along > 0 else lift + 0.0035)
        for column_ in range(3):
            u = column_ / 2 - 0.5
            bow = (0.0022 - 0.0044 * abs(u)) * (0.4 + 0.6 * t)
            bp.append(spot + sideways * (u * WIDE + shift) + axis * along + facing * (lift + curl + bow))
            normal = facing - axis * (10.4 * free) + sideways * (0.35 * np.sign(u) if u else 0)
            hit = skin.find_nearest(Vector(bp[-1]))
            if along <= 0:
                bp[-1] = np.array(hit[0]) - np.array(hit[1]) * 0.004
            bw.append(dense[T[hit[2]]].mean(0))
            bn.append(normal / np.linalg.norm(normal))
            bu.append((column_ / 2, 1 - t))
    for row in range(ROWS - 1):
        for column_ in range(2):
            a = start + row * 3 + column_
            bt += [(a, a + 1, a + 4), (a, a + 4, a + 3)]
np.array(bp, dtype=np.float32).tofile(f'{work}/bill-pos.f32')
np.array(bn, dtype=np.float32).tofile(f'{work}/bill-nrm.f32')
np.array(bu, dtype=np.float32).tofile(f'{work}/bill-uv.f32')
# (Each row keeps one set of weights, so a bill bends with her but never stretches sideways.)
bw = np.repeat(np.array(bw).reshape(-1, 3, len(names)).mean(1), 3, axis=0)
billTop = np.argsort(-bw, axis=1)[:, :4]
billShare = np.take_along_axis(bw, billTop, axis=1)
billShare /= billShare.sum(1, keepdims=True)
np.where(billShare > 0, billTop, 0).astype(np.int32).tofile(f'{work}/bill-joints.i32')
billShare.astype(np.float32).tofile(f'{work}/bill-weights.f32')
np.array(bt, dtype=np.int32).tofile(f'{work}/bill-index.i32')
print(f'body: bills at {np.round(spot, 3).tolist()}')

for name, values, kind in (('out-pos.f32', P, np.float32), ('out-nrm.f32', N, np.float32), ('out-uv.f32', UV, np.float32),
                           ('out-joints.i32', np.where(kept > 0, order, 0), np.int32), ('out-weights.f32', kept, np.float32), ('out-index.i32', T, np.int32)):
    np.ascontiguousarray(values).astype(kind).tofile(f'{work}/{name}')
print('body: done')
