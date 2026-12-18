# Bakes the static basement room's lighting into a lightmap (Cycles).
#
#   blender -b -P scripts/blender/bake_room_lightmap.py -- <dump dir> <work dir> [--size 1024] [--samples 128]
#
# <dump dir> is what scripts/blender/dump-static-room.mjs wrote from a live
# tier-0 room: meta.json (every mesh, its material and world matrix), geo.json
# + geo.bin (the static meshes' vertex data) and scene.json (lights, camera).
#
# Writes into <work dir>:
#   plan.json        which meshes were baked (and how they are grouped by
#                    material), which are emitters and which overlays the baked
#                    room hides
#   lm-uv.bin        the lightmap UV of every baked triangle corner, in plan order
#   layer-*.f32      the baked layers as float RGB (size x size x 3, rows from
#                    the bottom): key (the lamp spot), fill (rims, front,
#                    bounce, wash), emit (neon, TV, bulb glow) and ao
# scripts/blender/build-baked-room.mjs mixes the layers into the shipped
# lightmap and writes the GLB the game loads (components/three/bakedRoom.ts).
#
# The layers are kept apart so their weights can be fitted against a tier-0
# screenshot without baking again: three's lights use a 1.4 to 1.6 distance
# decay with range cut-offs and an image-based ambient, none of which Cycles has.

import bpy
import bmesh
import json
import math
import os
import sys
import numpy as np
from mathutils import Matrix, Vector
from bpy_extras import bmesh_utils

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DUMP, WORK = argv[0], argv[1]
os.makedirs(WORK, exist_ok=True)
SIZE = int(argv[argv.index('--size') + 1]) if '--size' in argv else 1024
TABLE_DENSITY = float(argv[argv.index('--table-density') + 1]) if '--table-density' in argv else 2.5
SAMPLES = int(argv[argv.index('--samples') + 1]) if '--samples' in argv else 128

meta = json.load(open(f'{DUMP}/meta.json'))
geo = json.load(open(f'{DUMP}/geo.json'))
scene_info = json.load(open(f'{DUMP}/scene.json'))
blob = open(f'{DUMP}/geo.bin', 'rb').read()

# three (x right, y up, z toward the camera) -> Blender (z up).
TO_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
CAMERA_Z = scene_info['camera']['position'][2]

# Never baked or used: live screens, glows, glass.
SKIP_KEYS = ('room-leaderboard-board', 'theme-props/theme-fx', 'theme-props/theme-decor.0/theme-neon-glass')
# Emitters by key (radiance multiplier on the material's own emissive / colour).
EMIT_GAIN = {'theme-neon-sign': 1.0, 'theme-bulb.': 1.0, 'theme-bulb-filament': 1.0, 'theme-basement-lit': 1.0}


def array(entry, dtype):
    return np.frombuffer(blob, dtype=dtype, count=entry['length'] // np.dtype(dtype).itemsize, offset=entry['offset'])


def classify(m):
    key = m['key']
    if any(key.startswith(s) for s in SKIP_KEYS) or len(m['mats']) != 1:
        return None
    mat = m['mats'][0]
    emissive = max(mat.get('emissive') or [0]) * (mat.get('emissiveIntensity') or 0)
    for name in EMIT_GAIN:
        if name in key:
            return 'emit'
    if mat['type'] == 'MeshBasicMaterial':
        # Fake contact shadows and AO cards: the bake has the real thing, so the baked room hides them.
        if mat['transparent'] and not mat['depthWrite'] and mat['blending'] == 1:
            return 'hide'
        return None
    if mat['transparent'] or mat['blending'] != 1:
        return None
    if emissive > 0.2:
        return 'emit'
    if mat['type'] in ('MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshLambertMaterial'):
        return 'bake'
    return None


def albedo(mat):
    color = mat.get('color') or [1, 1, 1]
    avg = mat['map']['avg'] if mat.get('map') and isinstance(mat['map']['avg'], list) else [1, 1, 1]
    return [max(0.0, min(1.0, color[i] * avg[i])) for i in range(3)]


plan = {'size': SIZE, 'groups': [], 'hide': [], 'emit': []}
groups = {}
for m in meta:
    if str(m['id']) not in geo:
        continue
    kind = classify(m)
    if kind == 'hide':
        plan['hide'].append({'key': m['key'], 'verts': m['verts'], 'index': m['index']})
    elif kind == 'emit':
        plan['emit'].append({'id': m['id'], 'key': m['key']})
    elif kind == 'bake':
        mat = m['mats'][0]
        owner = m['owner'] or ''
        gid = f"{mat['uuid']}|{owner}"
        if gid not in groups:
            groups[gid] = {'name': f'bake-{len(groups)}', 'rep': m['key'], 'owner': owner, 'albedo': albedo(mat),
                           'vertexColors': bool(mat['vertexColors']), 'hasMap': bool(mat.get('map')), 'table': m['key'].startswith('stylized-poker-table'), 'members': []}
            plan['groups'].append(groups[gid])
        groups[gid]['members'].append({'id': m['id'], 'key': m['key'], 'verts': m['verts'], 'index': m['index']})

by_id = {m['id']: m for m in meta}

# --- scene ---------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# The room box (three coordinates): baked faces are clipped to it, since the shell
# meshes run far past the walls and the ceiling (the floor disc is 40 units wide).
ROOM_MIN = np.array([-12.46, -2.06, -9.46])
ROOM_MAX = np.array([12.46, 7.66, 11.06])


def clip_polygon(points, attrs):
    """Sutherland-Hodgman against ROOM_MIN/ROOM_MAX. points: list of 3-vectors, attrs: list of flat attribute vectors."""
    for axis in range(3):
        for sign, bound in ((1, ROOM_MIN[axis]), (-1, ROOM_MAX[axis])):
            if not points:
                return [], []
            out_p, out_a = [], []
            n = len(points)
            for i in range(n):
                p0, p1 = points[i], points[(i + 1) % n]
                a0, a1 = attrs[i], attrs[(i + 1) % n]
                d0, d1 = sign * (p0[axis] - bound), sign * (p1[axis] - bound)
                if d0 >= 0:
                    out_p.append(p0)
                    out_a.append(a0)
                if (d0 >= 0) != (d1 >= 0):
                    t = d0 / (d0 - d1)
                    out_p.append(p0 + (p1 - p0) * t)
                    out_a.append(a0 + (a1 - a0) * t)
            points, attrs = out_p, out_a
    return points, attrs


def member_corners(mid, clip=True):
    """World-space triangle corners of a dumped mesh (three coordinates): pos [N,3,3], uv0 [N,3,2] or None, col [N,3,3] or None."""
    entry = geo[str(mid)]
    m = by_id[mid]
    pos = array(entry['position'], np.float32).reshape(-1, 3).astype(np.float64)
    world = np.array(m['matrix'], dtype=np.float64).reshape(4, 4).T
    pos = (np.c_[pos, np.ones(len(pos))] @ world.T)[:, :3]
    tris = array(entry['index'], np.uint32).reshape(-1, 3).astype(np.int64) if 'index' in entry else np.arange(len(pos)).reshape(-1, 3)
    uv = array(entry['uv'], np.float32).reshape(-1, 2).astype(np.float64) if 'uv' in entry else None
    col = array(entry['color'], np.float32).reshape(-1, entry['color']['itemSize'])[:, :3].astype(np.float64) if 'color' in entry else None
    P = pos[tris]
    U = uv[tris] if uv is not None else None
    C = col[tris] if col is not None else None
    if not clip:
        return P, U, C
    inside = np.all((P >= ROOM_MIN) & (P <= ROOM_MAX), axis=(1, 2))
    gone = np.any(np.all(P < ROOM_MIN, axis=1) | np.all(P > ROOM_MAX, axis=1), axis=1)
    cut = ~inside & ~gone
    outP, outU, outC = [P[inside]], [U[inside]] if U is not None else [], [C[inside]] if C is not None else []
    for t in np.nonzero(cut)[0]:
        attrs = [np.concatenate([U[t, k] if U is not None else [], C[t, k] if C is not None else []]) for k in range(3)]
        pts, ats = clip_polygon([P[t, k] for k in range(3)], attrs)
        for k in range(1, len(pts) - 1):
            outP.append(np.array([[pts[0], pts[k], pts[k + 1]]]))
            tri_a = np.array([ats[0], ats[k], ats[k + 1]])
            if U is not None:
                outU.append(tri_a[None, :, :2])
            if C is not None:
                outC.append(tri_a[None, :, -3:])
    return np.concatenate(outP), (np.concatenate(outU) if U is not None else None), (np.concatenate(outC) if C is not None else None)


def principled(name, rgb, use_vc):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (*rgb, 1)
    bsdf.inputs['Roughness'].default_value = 1.0
    bsdf.inputs['Specular IOR Level'].default_value = 0.0
    if use_vc:
        attr = nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Col'
        mul = nodes.new('ShaderNodeMix')
        mul.data_type = 'RGBA'
        mul.blend_type = 'MULTIPLY'
        mul.inputs['Factor'].default_value = 1.0
        mul.inputs[6].default_value = (*rgb, 1)
        links.new(attr.outputs['Color'], mul.inputs[7])
        links.new(mul.outputs[2], bsdf.inputs['Base Color'])
    return mat


def emission(name, rgb, strength, use_vc):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    out = nodes.new('ShaderNodeOutputMaterial')
    em = nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*rgb, 1)
    em.inputs['Strength'].default_value = strength
    if use_vc:
        attr = nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Col'
        mul = nodes.new('ShaderNodeMix')
        mul.data_type = 'RGBA'
        mul.blend_type = 'MULTIPLY'
        mul.inputs['Factor'].default_value = 1.0
        mul.inputs[6].default_value = (*rgb, 1)
        links.new(attr.outputs['Color'], mul.inputs[7])
        links.new(mul.outputs[2], em.inputs['Color'])
    links.new(em.outputs['Emission'], out.inputs['Surface'])
    mat['emit_strength'] = strength
    return mat


def build_object(name, parts):
    """parts: list of ((pos, uv0, col) corners, material index). Returns the object and, per part, a face-kept mask."""
    verts, faces, cols, mat_index, masks = [], [], [], [], []
    base = 0
    for (P, _, C), slot in parts:
        flat = P.reshape(-1, 3)
        flat = np.c_[flat[:, 0], -flat[:, 2], flat[:, 1]]
        # Weld coincident corners (most props are triangle soups): the unwrap then sees
        # whole surfaces, not one island per triangle. Face order is kept.
        _, first, remap = np.unique(np.round(flat * 1e4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
        tris = remap.ravel().reshape(-1, 3)
        keep = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 0] != tris[:, 2])
        masks.append(keep)
        verts.append(flat[first])
        faces.append(tris[keep] + base)
        cols.append(C[keep].reshape(-1, 3) if C is not None else np.ones((int(keep.sum()) * 3, 3)))
        mat_index.append(np.full(int(keep.sum()), slot))
        base += len(first)
    v = np.concatenate(verts)
    f = np.concatenate(faces)
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(v))
    mesh.vertices.foreach_set('co', v.astype(np.float32).ravel())
    mesh.loops.add(len(f) * 3)
    mesh.loops.foreach_set('vertex_index', f.astype(np.int32).ravel())
    mesh.polygons.add(len(f))
    mesh.polygons.foreach_set('loop_start', (np.arange(len(f)) * 3).astype(np.int32))
    mesh.polygons.foreach_set('material_index', np.concatenate(mat_index).astype(np.int32))
    mesh.update(calc_edges=True)
    attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
    c = np.concatenate(cols)
    attr.data.foreach_set('color', np.c_[c, np.ones(len(c))].astype(np.float32).ravel())
    mesh.uv_layers.new(name='LM')
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    assert len(mesh.polygons) == len(f), (name, len(mesh.polygons), len(f))
    return obj, masks


bake_objects = []
member_data = {}
order = []  # (group, member, mask, object) in the order the UVs are written
for is_table in (True, False):
    parts, slots, members = [], [], []
    for group in plan['groups']:
        if group['table'] != is_table:
            continue
        slot = len(slots)
        slots.append(principled(group['name'], group['albedo'], group['vertexColors']))
        for member in group['members']:
            corners = member_corners(member['id'])
            member_data[(group['name'], member['key'], member['id'])] = corners
            parts.append((corners, slot))
            members.append((group, member))
    if not parts:
        continue
    obj, masks = build_object('bake-table' if is_table else 'bake-room', parts)
    for slot in slots:
        obj.data.materials.append(slot)
    bake_objects.append(obj)
    for (group, member), mask in zip(members, masks):
        order.append((group, member, mask, obj))

emit_objects = []
for entry in plan['emit']:
    m = by_id[entry['id']]
    mat = m['mats'][0]
    gain = next((g for k, g in EMIT_GAIN.items() if k in m['key']), 1.0)
    if mat['type'] == 'MeshBasicMaterial':
        rgb = albedo(mat)
    else:
        e = mat.get('emissive') or [0, 0, 0]
        rgb = [c * (mat.get('emissiveIntensity') or 1) for c in e]
    obj, _ = build_object(f"emit-{entry['id']}", [(member_corners(entry['id'], clip=False), 0)])
    obj.data.materials.append(emission(f"emit-{entry['id']}", rgb, gain, bool(mat['vertexColors'])))
    emit_objects.append(obj)

# The wall TV (a live screen, not in the dump): a constant average glow.
tv = bpy.data.meshes.new('tv')
tv_obj = bpy.data.objects.new('emit-tv', tv)
bm = bmesh.new()
cx, cy, cz, w, h = 3.0, 5.25, -9.38, 3.3, 1.86
for (x, y) in ((-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)):
    bm.verts.new((cx + x, -cz, cy + y))
bm.faces.new(bm.verts)
bm.to_mesh(tv)
bm.free()
tv.materials.append(emission('emit-tv', [0.3, 0.34, 0.46], 1.0, False))
scene.collection.objects.link(tv_obj)
emit_objects.append(tv_obj)

# --- lightmap UVs: one shared atlas for both objects ---------------------------

def uv_report(tag):
    if '--debug-uv' not in argv:
        return
    for obj in bake_objects:
        bm = bmesh.from_edit_mesh(obj.data)
        uv = bm.loops.layers.uv['LM']
        per = {}
        for f in bm.faces:
            a = 0.0
            l = f.loops
            (x0, y0), (x1, y1), (x2, y2) = l[0][uv].uv, l[1][uv].uv, l[2][uv].uv
            a = abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)) / 2
            per[f.material_index] = per.get(f.material_index, 0) + a
        if tag == 'packed':
            isl = []
            for island in bmesh_utils.bmesh_linked_uv_islands(bm, uv):
                us = np.array([l[uv].uv[:] for f in island for l in f.loops])
                a3 = sum(f.calc_area() for f in island)
                isl.append(((us.max(0) - us.min(0)).prod(), a3, len(island), obj.data.materials[island[0].material_index].name, us.min(0).round(3).tolist(), us.max(0).round(3).tolist()))
            isl.sort(key=lambda x: -x[0])
            print('ISL', obj.name, len(isl), isl[:6], flush=True)
        allu = np.array([l[uv].uv[:] for f in bm.faces for l in f.loops])
        print('NAN', tag, obj.name, int(np.isnan(allu).sum()), allu.min(0) if len(allu) else None, allu.max(0) if len(allu) else None, flush=True)
        print('UV', tag, obj.name, {obj.data.materials[k].name: round(v, 4) for k, v in per.items()}, flush=True)

for obj in bpy.data.objects:
    obj.select_set(obj in bake_objects)
bpy.context.view_layer.objects.active = bake_objects[0]
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
uv_report('smart')
bpy.ops.uv.average_islands_scale()
uv_report('avg')
# Behind the seated camera (and under the table top) only bounce matters: those islands get a third of the texels.
for obj in bake_objects:
    bm = bmesh.from_edit_mesh(obj.data)
    uv = bm.loops.layers.uv['LM']
    for island in bmesh_utils.bmesh_linked_uv_islands(bm, uv):
        centre = sum((f.calc_center_median() for f in island), Vector()) / len(island)
        normal = sum((f.normal * f.calc_area() for f in island), Vector())
        # Blender y = -three z: behind the camera means y < -CAMERA_Z - 1; facing away from it means normal.y < 0 there.
        hidden = centre.y < -(CAMERA_Z + 1.0) or (normal.length > 0 and normal.normalized().z < -0.9)
        # The table fills the middle of the frame: it gets 2.5x the texels per side.
        scale = 0.35 if hidden else (TABLE_DENSITY if obj.name == 'bake-table' else 1.0)
        if scale == 1.0:
            continue
        uvs = [l[uv].uv for f in island for l in f.loops]
        mid = sum((Vector(u) for u in uvs), Vector((0, 0))) / len(uvs)
        for f in island:
            for l in f.loops:
                l[uv].uv = mid + (l[uv].uv - mid) * scale
    bmesh.update_edit_mesh(obj.data)
uv_report('scaled')
bpy.ops.uv.pack_islands(rotate=True, margin_method='SCALED', margin=0.002)
uv_report('packed')
bpy.ops.object.mode_set(mode='OBJECT')

# --- lights --------------------------------------------------------------------
def to_b(p):
    return Vector((p[0], -p[2], p[1]))


# Reference distance (light -> what it mostly lights) for the decay match: three uses
# 1/d^decay (decay 1.4 to 1.6), Cycles 1/d^2, so the power is matched there.
REF = {'key': None, 'rimLeft': None, 'rimRight': None, 'bounce': 0.9, 'front': 3.9, 'wash': 2.4}
LIGHT_LAYER = {'key': 'key', 'rimLeft': 'fill', 'rimRight': 'fill', 'bounce': 'fill', 'front': 'fill', 'wash': 'fill'}
lights = {}
for name, info in scene_info['lights'].items():
    if name not in LIGHT_LAYER or info['intensity'] <= 0:
        continue
    pos = to_b(info['position'])
    spot = info['type'] == 'SpotLight'
    data = bpy.data.lights.new(name, 'SPOT' if spot else 'POINT')
    ref = REF[name] if REF[name] else (to_b(info['target']) - pos).length
    data.energy = 4 * math.pi * info['intensity'] * ref ** (2 - info['decay'])
    data.color = info['color']
    data.shadow_soft_size = 0.35 if name == 'key' else 0.25
    if spot:
        data.spot_size = 2 * info['angle']
        data.spot_blend = info['penumbra']
    obj = bpy.data.objects.new(name, data)
    obj.location = pos
    if spot:
        obj.rotation_euler = (to_b(info['target']) - pos).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(obj)
    lights[name] = obj

# Only the table casts the lamp's shadow in the game (and the lamp hangs above the ceiling plane).
blockers = bpy.data.collections.new('key-blockers')
for obj in bake_objects:
    if obj.name == 'bake-table':
        blockers.objects.link(obj)
if 'key' in lights and '--no-link' not in argv:
    lights['key'].light_linking.blocker_collection = blockers

world = bpy.data.worlds.new('world')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.0
scene.world = world

scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 3
scene.cycles.diffuse_bounces = 2
scene.cycles.glossy_bounces = 0
scene.cycles.transmission_bounces = 0
scene.cycles.transparent_max_bounces = 0
scene.render.bake.margin = 6
scene.render.threads_mode = 'AUTO'

image = bpy.data.images.new('lightmap', SIZE, SIZE, alpha=False, float_buffer=True)
image.colorspace_settings.name = 'Non-Color'
for obj in bake_objects:
    obj.data.uv_layers.active = obj.data.uv_layers['LM']
    for mat in obj.data.materials:
        nodes = mat.node_tree.nodes
        node = nodes.new('ShaderNodeTexImage')
        node.image = image
        for other in nodes:
            other.select = False
        node.select = True
        nodes.active = node


def set_layer(layer):
    for name, obj in lights.items():
        obj.hide_render = LIGHT_LAYER[name] != layer
    for obj in emit_objects:
        for mat in obj.data.materials:
            node = next(n for n in mat.node_tree.nodes if n.type == 'EMISSION')
            node.inputs['Strength'].default_value = mat['emit_strength'] if layer == 'emit' else 0.0
    # The lamp's shadow comes from the table only; for the others the room occludes as usual.
    for obj in bake_objects:
        obj.visible_shadow = not (layer == 'key' and '--no-shadow' in argv)


def bake(layer, kind='DIFFUSE'):
    import time
    t = time.time()
    set_layer(layer)
    for obj in bpy.data.objects:
        obj.select_set(obj in bake_objects)
    bpy.context.view_layer.objects.active = bake_objects[0]
    if kind == 'AO':
        scene.world.light_settings.distance = 2.2
        bpy.ops.object.bake(type='AO', margin=6, use_clear=True)
    else:
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=6, use_clear=True)
    px = np.empty(SIZE * SIZE * 4, dtype=np.float32)
    image.pixels.foreach_get(px)
    px.reshape(-1, 4)[:, :3].astype(np.float32).tofile(f'{WORK}/layer-{layer}.f32')
    print(f'LAYER {layer} {time.time() - t:.1f}s mean {px.reshape(-1, 4)[:, :3].mean():.4f}', flush=True)


for layer in ('key', 'fill', 'emit'):
    bake(layer)
bake('ao', 'AO')

# --- write the baked groups' corners (plan order) -------------------------------
# Per group, one float32 block of triangles x 3 corners x [pos 3, uv0 2, lm 2, (col 3)].
uv_cache = {}
offsets = {}
for obj in bake_objects:
    data = np.empty(len(obj.data.loops) * 2, dtype=np.float32)
    obj.data.uv_layers['LM'].data.foreach_get('uv', data)
    uv_cache[obj.name] = data.reshape(-1, 3, 2)
    offsets[obj.name] = 0
lm_of = {}
for group, member, mask, obj in order:
    kept = int(mask.sum())
    tris = uv_cache[obj.name][offsets[obj.name]:offsets[obj.name] + kept]
    offsets[obj.name] += kept
    lm_of[(group['name'], member['key'], member['id'])] = (mask, tris)
with open(f'{WORK}/corners.bin', 'wb') as out:
    offset = 0
    for group in plan['groups']:
        blocks = []
        for member in group['members']:
            ident = (group['name'], member['key'], member['id'])
            P, U, C = member_data[ident]
            mask, lm = lm_of[ident]
            P, U, C = P[mask], (U[mask] if U is not None else np.zeros((int(mask.sum()), 3, 2))), (C[mask] if C is not None else None)
            parts = [P, U, lm]
            if group['vertexColors']:
                parts.append(C if C is not None else np.ones((len(P), 3, 3)))
            blocks.append(np.concatenate(parts, axis=2).astype(np.float32))
            member['triangles'] = int(len(P))
        block = np.concatenate(blocks)
        group['stride'] = int(block.shape[2])
        group['triangles'] = int(block.shape[0])
        group['offset'] = offset
        out.write(block.tobytes())
        offset += block.nbytes
json.dump(plan, open(f'{WORK}/plan.json', 'w'), indent=1)
print('DONE', len(plan['groups']), 'groups', sum(len(g['members']) for g in plan['groups']), 'meshes', flush=True)
