"""
Low-poly (LOD1) body for a Rocketbox player: Blender's collapse decimate on the
"Body" mesh only, with the hands, fingers and neck protected.

    blender -b --factory-startup -P scripts/blender/avatar_lod_decimate.py -- <in.glb> <out.glb> [cloth_keep=0.30] [hand_keep=0.6] [protect=6]

Driven by scripts/blender/build-avatar-lods.mjs, which splices the result back
into the original GLB (so the skeleton, Head with its face shapes, Hair,
materials and textures stay the source's own) and halves the textures.

- in.glb: a plain (not meshopt) player GLB from assets-src/avatars/rocketbox.
- out.glb: just the decimated Body, still skinned. Its joints are matched to the
  source skin by bone name in the splice step, so Blender's own bone order and
  bone axes do not matter.
- cloth_keep: the share of the cloth (everything but hands and neck) triangles
  to keep; hand_keep: the same for the hands. Two passes, each searching for
  the modifier ratio that hits its count.
- protect: how strongly the parts outside a pass resist collapse
  (vertex_group_factor of the Decimate modifier).

Protected (kept close to full detail):
- the hands and every finger joint: the card hold, peek and chip tricks bend
  them and the cards follow the fingertips;
- the neck, which meets the (untouched) Head mesh: a decimated collar edge would
  open a seam against it;
- the collar zone (from COLLAR_DROP below the neck joint up): shirt collars,
  lapels and hood rims are thin layered shells that tear when collapsed with the
  cloth. It is decimated with the hands, gently.
"""
import re
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if len(argv) < 2:
    raise SystemExit("usage: blender -b -P avatar_lod_decimate.py -- in.glb out.glb [ratio] [protect]")
src, dst = argv[0], argv[1]
target = float(argv[2]) if len(argv) > 2 else 0.30
hand_keep = float(argv[3]) if len(argv) > 3 else 0.6
protect_factor = float(argv[4]) if len(argv) > 4 else 6.0

HAND = re.compile(r"^Bip01 [LR] (Hand|Finger\d+)$")
NECK = re.compile(r"^Bip01 (Neck|Head)$")
# How far below the neck joint (metres) the protected collar zone starts.
COLLAR_DROP = 0.14

bpy.ops.wm.read_factory_settings(use_empty=True)
# merge_vertices: UV and normal seams come in as split vertices; merged, the
# collapse does not tear the body open along them (UVs stay per corner).
bpy.ops.import_scene.gltf(filepath=src, merge_vertices=True)

body = next((o for o in bpy.data.objects if o.type == "MESH" and o.data.name.lower().startswith("body")), None)
if body is None:
    body = next((o for o in bpy.data.objects if o.type == "MESH" and o.name.lower().startswith("body")), None)
if body is None:
    raise SystemExit(f"{src}: no Body mesh")
armature = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)


def tri_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


# Region weights per vertex: hand (hand + finger joints) and neck (it meets the
# untouched Head mesh; a decimated collar edge would open a seam against it).
groups = {g.index: g.name for g in body.vertex_groups}
hand_w, neck_w = [], []
for v in body.data.vertices:
    h = n = 0.0
    for g in v.groups:
        name = groups.get(g.group, "")
        if HAND.match(name):
            h += g.weight
        elif NECK.match(name):
            n += g.weight
    hand_w.append(min(1.0, h))
    neck_w.append(min(1.0, n))
# The collar zone: everything from a little below the neck joint up (shirt
# collars, lapels, hood rims). Those are thin layered shells; collapsed with the
# cloth they tear into shards in a close-up, and the chains rest on them.
neck_z = None
if armature and "Bip01 Neck" in armature.data.bones:
    neck_z = (armature.matrix_world @ armature.data.bones["Bip01 Neck"].head_local).z
collar_w = []
for v in body.data.vertices:
    if neck_z is None:
        collar_w.append(0.0)
        continue
    z = (body.matrix_world @ v.co).z
    t = min(1.0, max(0.0, (z - (neck_z - COLLAR_DROP - 0.04)) / 0.04))
    collar_w.append(t * t * (3 - 2 * t))
# "lod_cloth": what the first pass may collapse (everything but hands, neck and collar).
# "lod_hands": what the second pass may collapse (the hands and the collar zone).
cloth = body.vertex_groups.new(name="lod_cloth")
hands = body.vertex_groups.new(name="lod_hands")
for i in range(len(hand_w)):
    c = max(0.0, 1.0 - max(hand_w[i] + neck_w[i], collar_w[i]))
    if c > 0.0:
        cloth.add([i], c, "REPLACE")
    detail = max(hand_w[i], collar_w[i] * (1.0 - neck_w[i]))
    if detail > 0.0:
        hands.add([i], min(1.0, detail), "REPLACE")


def region_tris(obj):
    """Triangles whose vertices are all mostly hand/finger (for the report)."""
    mesh = obj.data
    group = obj.vertex_groups["lod_hands"].index
    vw = [next((g.weight for g in v.groups if g.group == group), 0.0) for v in mesh.vertices]
    return sum(len(p.vertices) - 2 for p in mesh.polygons if all(vw[i] > 0.9 for i in p.vertices))


tris_before = tri_count(body)
hands_before = region_tris(body)


def decimate(base, group, ratio):
    """Collapse on a copy of `base`, restricted to `group` (the rest resists with `protect_factor`)."""
    body.data = base.copy()
    mod = body.modifiers.new("lod", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    mod.use_symmetry = True
    mod.symmetry_axis = "X"
    # Collapse mode: the group marks what may be collapsed; outside it the cost
    # is raised by vertex_group_factor, so those parts are left (nearly) alone.
    mod.vertex_group = group
    mod.vertex_group_factor = protect_factor
    # First in the stack, so it runs on the bind shape (the armature is not applied).
    body.modifiers.move(len(body.modifiers) - 1, 0)
    with bpy.context.temp_override(object=body, active_object=body, selected_objects=[body]):
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return tri_count(body)


def decimate_to(base, group, want):
    """Bisects the modifier ratio until the body has about `want` triangles."""
    lo, hi = 0.02, 1.0
    best = None
    for _ in range(14):
        mid = (lo + hi) / 2
        tris = decimate(base, group, mid)
        if best is None or abs(tris - want) < abs(best[1] - want):
            best = (mid, tris)
        if abs(tris - want) <= max(8, want * 0.01):
            break
        if tris > want:
            hi = mid
        else:
            lo = mid
    decimate(base, group, best[0])
    return best


# Pass 1: the cloth (and bare arms) down to `target` of its own triangles.
cloth_before = tris_before - hands_before
base = body.data.copy()
cloth_ratio, after_cloth = decimate_to(base, "lod_cloth", hands_before + cloth_before * target)
# Pass 2: the hands down to `hand_keep` of theirs (each finger keeps its joints' rings).
base = body.data.copy()
hand_ratio, tris_after = decimate_to(base, "lod_hands", after_cloth - hands_before * (1.0 - hand_keep))
hands_after = region_tris(body)

# Smooth shading from the decimated faces (the imported custom normals do not survive the collapse).
for p in body.data.polygons:
    p.use_smooth = True

# Only the body and its armature go out.
bpy.ops.object.select_all(action="DESELECT")
body.select_set(True)
if armature:
    armature.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.export_scene.gltf(
    filepath=dst,
    export_format="GLB",
    use_selection=True,
    export_skins=True,
    export_influence_nb=4,
    export_all_influences=False,
    export_morph=False,
    export_animations=False,
    export_materials="NONE",
    export_normals=True,
    export_texcoords=True,
    export_def_bones=False,
    export_draco_mesh_compression_enable=False,
)
print(f"LOD_RESULT body {tris_before}->{tris_after} ({tris_after / tris_before:.1%}) cloth_ratio={cloth_ratio:.3f} hand_ratio={hand_ratio:.3f} hand_region {hands_before}->{hands_after}")
