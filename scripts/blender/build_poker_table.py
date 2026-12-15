# Builds the home-game poker table's body (everything under the padded rail and
# the felt) and bakes its ambient occlusion.
#
#   blender -b -P scripts/blender/build_poker_table.py -- <out dir> [--preview file.png]
#
# Writes into <out dir> (normally public/models/room):
#   poker-table.glb            Draco GLB: table-wood, table-underside, table-metal
#   poker-table-ao.png         AO for the three meshes (second UV set)
#   poker-table-floor.png      AO the table throws onto the floor (FLOOR_SHADOW_* rectangle)
# scripts/blender/build-room-assets.mjs runs this and turns the PNGs into JPEGs.
#
# The top itself (felt, padded rail, trim bead, cup holders) stays procedural in
# components/three/tableArt.ts: hands, chips and cards are fitted to it. The
# numbers below mirror that file and tableWagerLayout.ts; tests/table-structure
# checks the two stay in step.
#
# All geometry is written in the game's coordinates (x right, y up, z toward the
# hero seat, 1 unit is about 0.37 m against the avatars) and turned into
# Blender's z-up space at the very end, so the exporter's y-up conversion hands
# three.js the same numbers back.

import bpy
import bmesh
import math
import sys
from mathutils import Matrix, Vector

# --- shared with tableArt.ts / tableWagerLayout.ts / tableStructure.ts -------
FELT_A = 2.96 * 1.56      # TABLE_FELT_SEMI_AXIS_X
FELT_B = 2.96             # TABLE_FELT_SEMI_AXIS_Z
FELT_Y = 0.4              # FELT_TOP_Y
RAIL = 0.66               # RAIL_WIDTH
RAIL_PEAK = FELT_Y + 0.26
FLOOR = -2.0              # TABLE_FLOOR_Y
UNDERSIDE_Y = FELT_Y - 0.3     # TABLE_UNDERSIDE_Y
APRON_BOTTOM = FELT_Y - 0.4    # APRON_BOTTOM_Y
TRESTLE_X = 3.05               # TRESTLE_XS
FOOT_HALF = 1.5                # TRESTLE_FOOT_HALF_LENGTH
FLOOR_SHADOW_HALF = (7.4, 5.8) # FLOOR_SHADOW_HALF_SIZE (x, z)

WOOD_U = 3.2   # world units per wood tile along the grain
WOOD_V = 1.6   # and across it

TO_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '.'
PREVIEW = argv[argv.index('--preview') + 1] if '--preview' in argv else None
AO_SIZE = 1024
FLOOR_SIZE = 512


def ellipse_frame(t):
    x, z = math.cos(t) * FELT_A, math.sin(t) * FELT_B
    nx, nz = math.cos(t) / FELT_A, math.sin(t) / FELT_B
    length = math.hypot(nx, nz)
    return x, z, nx / length, nz / length


def sweep(bm, profile, uv_layer, segments=160, u_tile=WOOD_U, v_tile=WOOD_V, v_offset=0.0, ao_strip=None):
    """Sweeps (outward offset from the felt edge, height) points round the felt
    ellipse. List the profile clockwise seen with the offset to the right (outer
    face downward first): faces then point out of the solid."""
    perimeter = [0.0]
    previous = None
    for segment in range(segments + 1):
        x, z, _, _ = ellipse_frame(segment / segments * math.tau)
        if previous:
            perimeter.append(perimeter[-1] + math.hypot(x - previous[0], z - previous[1]))
        previous = (x, z)
    u_scale = max(1, round(perimeter[-1] / u_tile)) / perimeter[-1]
    arc = [0.0]
    for index in range(1, len(profile)):
        arc.append(arc[-1] + math.hypot(profile[index][0] - profile[index - 1][0], profile[index][1] - profile[index - 1][1]))
    rings = []
    for segment in range(segments):
        x, z, nx, nz = ellipse_frame(segment / segments * math.tau)
        rings.append([bm.verts.new((x + nx * offset, height, z + nz * offset)) for offset, height in profile])
    for segment in range(segments):
        following = (segment + 1) % segments
        for column in range(len(profile) - 1):
            face = bm.faces.new((rings[segment][column], rings[following][column], rings[following][column + 1], rings[segment][column + 1]))
            us = (perimeter[segment] * u_scale, perimeter[segment + 1] * u_scale)
            vs = (arc[column] / v_tile + v_offset, arc[column + 1] / v_tile + v_offset)
            corners = ((0, 0), (1, 0), (1, 1), (0, 1))
            for loop, (du, dv) in zip(face.loops, corners):
                loop[uv_layer].uv = (us[du], vs[dv])
                if ao_strip:
                    # The bake atlas gets this part as one straight strip, full width.
                    ao = bm.loops.layers.uv['AO']
                    low, high = ao_strip
                    loop[ao].uv = ((segment + du) / segments, low + (high - low) * arc[column + dv] / arc[-1])
            if ao_strip:
                face[bm.faces.layers.int['ao_fixed']] = 1


def box_uv(faces, uv_layer, grain, offset=(0.0, 0.0)):
    """World-scale box mapping with the grain (U) along axis `grain` (0 x, 1 y, 2 z)."""
    for face in faces:
        normal = face.normal
        dominant = max(range(3), key=lambda axis: abs(normal[axis]))
        if dominant == grain:
            u_axis, v_axis = [axis for axis in range(3) if axis != grain]
            u_tile = v_tile = WOOD_V * 0.5   # end grain: tighter, no long streaks
        else:
            u_axis = grain
            v_axis = next(axis for axis in range(3) if axis != grain and axis != dominant)
            u_tile, v_tile = WOOD_U, WOOD_V
        for loop in face.loops:
            co = loop.vert.co
            loop[uv_layer].uv = (co[u_axis] / u_tile + offset[0], co[v_axis] / v_tile + offset[1])


def bevel_all(bm, verts, width, segments=2):
    edges = list({edge for vert in verts for edge in vert.link_edges})
    result = bmesh.ops.bevel(bm, geom=edges, offset=width, segments=segments, affect='EDGES', profile=0.5, clamp_overlap=True)
    return result['faces']


def faces_of(verts):
    return list({face for vert in verts for face in vert.link_faces})


def add_box(bm, uv_layer, center, size, grain, bevel=0.025, uv_offset=(0.0, 0.0)):
    created = bmesh.ops.create_cube(bm, size=1.0)['verts']
    bmesh.ops.scale(bm, vec=Vector(size), verts=created)
    bmesh.ops.translate(bm, vec=Vector(center), verts=created)
    before = set(bm.verts)
    if bevel > 0:
        bevel_all(bm, created, bevel)
    verts = [vert for vert in bm.verts if vert not in before or vert in created]
    verts = [vert for vert in verts if vert.is_valid]
    bm.normal_update()
    box_uv(faces_of(verts), uv_layer, grain, uv_offset)
    return verts


def add_prism(bm, uv_layer, outline, axis, low, high, grain, bevel=0.025, uv_offset=(0.0, 0.0)):
    """Extrudes a 2D outline (in the two axes other than `axis`, in axis order) from low to high."""
    others = [index for index in range(3) if index != axis]

    def point(pair, along):
        co = [0.0, 0.0, 0.0]
        co[others[0]], co[others[1]], co[axis] = pair[0], pair[1], along
        return co

    bottom = [bm.verts.new(point(pair, low)) for pair in outline]
    top = [bm.verts.new(point(pair, high)) for pair in outline]
    faces = [bm.faces.new(bottom), bm.faces.new(list(reversed(top)))]
    count = len(outline)
    for index in range(count):
        faces.append(bm.faces.new((bottom[index], top[index], top[(index + 1) % count], bottom[(index + 1) % count])))
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    created = bottom + top
    before = set(bm.verts)
    if bevel > 0:
        bevel_all(bm, created, bevel)
    verts = [vert for vert in bm.verts if (vert not in before or vert in created) and vert.is_valid]
    bm.normal_update()
    box_uv(faces_of(verts), uv_layer, grain, uv_offset)
    return verts


def add_cylinder(bm, uv_layer, center, radius, height, segments=20, radius_top=None, bevel=0.0):
    """Upright (y axis) cylinder or cone frustum."""
    matrix = Matrix.Translation(Vector(center)) @ Matrix.Rotation(-math.pi / 2, 4, 'X')
    created = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments, radius1=radius, radius2=radius if radius_top is None else radius_top, depth=height, matrix=matrix)['verts']
    before = set(bm.verts)
    if bevel > 0:
        bevel_all(bm, created, bevel, 1)
    verts = [vert for vert in bm.verts if (vert not in before or vert in created) and vert.is_valid]
    bm.normal_update()
    box_uv(faces_of(verts), uv_layer, 1)
    return verts


def to_object(bm, name, material, sharp_angle=38.0):
    bm.normal_update()
    bm.transform(TO_BLENDER)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    mesh.set_sharp_from_angle(angle=math.radians(sharp_angle))
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def new_bmesh():
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')
    bm.loops.layers.uv.new('AO')
    bm.faces.layers.int.new('ao_fixed')
    return bm, uv_layer


# Bake atlas layout (0..1): the swept parts as strips, the underside board as one
# ellipse, and everything else unwrapped into the big block that is left.
AO_APRON = (0.006, 0.134)
AO_FRAME = (0.15, 0.244)
AO_BOARD = (0.005, 0.262, 0.355, 0.5)     # u0, v0, u1, v1
AO_BLOCK = (0.372, 0.262, 0.996, 0.996)


# ---------------------------------------------------------------------------
# Scene

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def make_material(name, color):
    material = bpy.data.materials.new(name)
    try:
        material.use_nodes = True
    except Exception:
        pass
    material.diffuse_color = (*color, 1)
    return material


wood = make_material('wood', (0.36, 0.2, 0.1))
underside = make_material('underside', (0.05, 0.035, 0.025))
metal = make_material('metal', (0.08, 0.08, 0.085))
occluder = make_material('occluder', (0.5, 0.5, 0.5))

# --- wood: apron, sub-frame, trestles, stretcher -----------------------------
bm, uv = new_bmesh()
r = RAIL
# Apron band under the cushion: cap, cove with a bead, a plain face, a rounded
# bottom edge and a short return up to the underside board.
apron = [
    (r - 0.075, FELT_Y - 0.05),
    (r - 0.004, FELT_Y - 0.05),
    (r - 0.004, FELT_Y - 0.1),
    (r - 0.02, FELT_Y - 0.112),
]
for step in range(7):    # half-round bead standing out of the cove
    angle = math.pi / 2 - step / 6 * math.pi
    apron.append((r - 0.016 + math.cos(angle) * 0.013, FELT_Y - 0.126 + math.sin(angle) * 0.013))
apron += [
    (r - 0.024, FELT_Y - 0.142),
    (r - 0.014, FELT_Y - 0.152),
    (r - 0.014, APRON_BOTTOM + 0.03),
]
for step in range(1, 5):  # eased bottom corner
    angle = step / 4 * math.pi / 2
    apron.append((r - 0.014 - 0.03 * (1 - math.cos(angle)), APRON_BOTTOM + 0.03 - 0.03 * math.sin(angle)))
apron += [
    (r - 0.13, APRON_BOTTOM),
    (r - 0.14, APRON_BOTTOM + 0.01),
    (r - 0.14, UNDERSIDE_Y + 0.002),
]
sweep(bm, apron, uv, segments=176, ao_strip=AO_APRON)

# Sub-frame: a stout oval rail set well back under the top, where knees never reach.
FRAME_OUT, FRAME_IN, FRAME_DROP = -0.95, -1.2, 0.26
frame = [
    (FRAME_OUT, UNDERSIDE_Y + 0.002),
    (FRAME_OUT, UNDERSIDE_Y - FRAME_DROP + 0.025),
    (FRAME_OUT - 0.008, UNDERSIDE_Y - FRAME_DROP + 0.008),
    (FRAME_OUT - 0.025, UNDERSIDE_Y - FRAME_DROP),
    (FRAME_IN + 0.025, UNDERSIDE_Y - FRAME_DROP),
    (FRAME_IN + 0.008, UNDERSIDE_Y - FRAME_DROP + 0.008),
    (FRAME_IN, UNDERSIDE_Y - FRAME_DROP + 0.025),
    (FRAME_IN, UNDERSIDE_Y + 0.002),
]
sweep(bm, frame, uv, segments=96, v_offset=0.37, ao_strip=AO_FRAME)

POST_Z = 0.82
POST_W, POST_D = 0.42, 0.5            # along x, along z
FOOT_TOP = FLOOR + 0.36
CLEAT_BOTTOM = UNDERSIDE_Y - 0.26
RAIL_Y = FLOOR + 0.82                 # the low rail the stretcher runs through
for side, x in enumerate((-TRESTLE_X, TRESTLE_X)):
    shift = (0.31 * side, 0.17 * side)
    # Sled foot: a long beam across the table, shouldered down at both ends, on two pads.
    foot = [
        (FLOOR + 0.05, -FOOT_HALF), (FLOOR + 0.05, -FOOT_HALF + 0.42), (FLOOR + 0.09, -FOOT_HALF + 0.5),
        (FLOOR + 0.09, FOOT_HALF - 0.5), (FLOOR + 0.05, FOOT_HALF - 0.42), (FLOOR + 0.05, FOOT_HALF),
        (FLOOR + 0.2, FOOT_HALF), (FOOT_TOP, FOOT_HALF - 0.42), (FOOT_TOP, -FOOT_HALF + 0.42), (FLOOR + 0.2, -FOOT_HALF),
    ]
    add_prism(bm, uv, foot, 0, x - 0.23, x + 0.23, grain=2, bevel=0.022, uv_offset=shift)
    # Cleat under the top, tapering toward its ends.
    cleat_half = 1.42
    cleat = [
        (CLEAT_BOTTOM, -cleat_half + 0.5), (CLEAT_BOTTOM, cleat_half - 0.5), (UNDERSIDE_Y - 0.1, cleat_half),
        (UNDERSIDE_Y, cleat_half), (UNDERSIDE_Y, -cleat_half), (UNDERSIDE_Y - 0.1, -cleat_half),
    ]
    add_prism(bm, uv, cleat, 0, x - 0.2, x + 0.2, grain=2, bevel=0.02, uv_offset=(shift[0] + 0.4, shift[1] + 0.3))
    for z in (-POST_Z, POST_Z):
        add_box(bm, uv, (x, (FOOT_TOP + CLEAT_BOTTOM) / 2, z), (POST_W, CLEAT_BOTTOM - FOOT_TOP + 0.02, POST_D), grain=1, bevel=0.03, uv_offset=(z * 0.21 + shift[0], 0.13 + shift[1]))
        # Curved knee brace from the post out under the cleat.
        out = 1 if z > 0 else -1
        z0 = z + out * (POST_D / 2 - 0.01)
        reach, drop = 0.42, 0.5
        brace = [(CLEAT_BOTTOM + 0.01, z0), (CLEAT_BOTTOM - drop, z0)]
        for step in range(1, 8):
            angle = step / 8 * math.pi / 2
            brace.append((CLEAT_BOTTOM - drop * (1 - math.sin(angle)) * 1.0 + 0.0, z0 + out * reach * (1 - math.cos(angle))))
        brace.append((CLEAT_BOTTOM + 0.01, z0 + out * reach))
        add_prism(bm, uv, brace, 0, x - 0.11, x + 0.11, grain=2, bevel=0.012, uv_offset=(0.2 + shift[0], 0.5))
    # Low rail between the posts, and a slimmer one tucked up under the cleat.
    add_box(bm, uv, (x, RAIL_Y, 0), (0.26, 0.4, POST_Z * 2 - POST_D + 0.02), grain=2, bevel=0.02, uv_offset=(0.5 + shift[0], 0.61))
    # Tusk tenon: the stretcher's end comes through the rail and is locked with a wedge.
    outward = 1 if x > 0 else -1
    add_box(bm, uv, (x + outward * 0.27, RAIL_Y + 0.02, 0), (0.07, 0.34, 0.09), grain=1, bevel=0.012, uv_offset=(0.7, 0.2 + shift[1]))

# Stretcher: one long beam joining the trestles, proud of each by a hand's width.
add_box(bm, uv, (0, RAIL_Y, 0), (TRESTLE_X * 2 + 0.26 + 0.44, 0.24, 0.16), grain=0, bevel=0.02, uv_offset=(0.11, 0.43))
# Two runners under the top tie the cleats together (seen only from low down).
for z in (-0.55, 0.55):
    add_box(bm, uv, (0, UNDERSIDE_Y - 0.08, z), (TRESTLE_X * 2 - 0.4, 0.16, 0.12), grain=0, bevel=0.012, uv_offset=(0.3, 0.77 + z))
wood_object = to_object(bm, 'table-wood', wood)

# --- underside board ----------------------------------------------------------
bm, uv = new_bmesh()
RINGS = (0.0, 0.5, 0.8, 1.0)
edge_offset = RAIL - 0.14
ring_verts = []
SEGMENTS = 96
for ring in RINGS[1:]:
    row = []
    for segment in range(SEGMENTS):
        x, z, nx, nz = ellipse_frame(segment / SEGMENTS * math.tau)
        px, pz = (x + nx * edge_offset) * ring, (z + nz * edge_offset) * ring
        row.append(bm.verts.new((px, UNDERSIDE_Y, pz)))
    ring_verts.append(row)
centre = bm.verts.new((0, UNDERSIDE_Y, 0))
for segment in range(SEGMENTS):
    following = (segment + 1) % SEGMENTS
    bm.faces.new((centre, ring_verts[0][segment], ring_verts[0][following]))
    for row in range(len(ring_verts) - 1):
        bm.faces.new((ring_verts[row][segment], ring_verts[row + 1][segment], ring_verts[row + 1][following], ring_verts[row][following]))
bm.normal_update()
for face in bm.faces:
    if face.normal.y > 0:
        face.normal_flip()
    face[bm.faces.layers.int['ao_fixed']] = 1
    for loop in face.loops:
        co = loop.vert.co
        loop[uv].uv = (co.x / 4.0, co.z / 4.0)
        half_x, half_z = FELT_A + edge_offset, FELT_B + edge_offset
        u0, v0, u1, v1 = AO_BOARD
        loop[bm.loops.layers.uv['AO']].uv = (u0 + (u1 - u0) * (co.x / half_x * 0.5 + 0.5), v0 + (v1 - v0) * (co.z / half_z * 0.5 + 0.5))
underside_object = to_object(bm, 'table-underside', underside)

# --- metal: floor pads, bolt heads --------------------------------------------
bm, uv = new_bmesh()
for x in (-TRESTLE_X, TRESTLE_X):
    for z in (-FOOT_HALF + 0.22, FOOT_HALF - 0.22):
        add_cylinder(bm, uv, (x, FLOOR + 0.03, z), 0.11, 0.06, segments=18, radius_top=0.09)
    for z in (-POST_Z, POST_Z):
        for y in (FOOT_TOP + 0.16, CLEAT_BOTTOM - 0.14, RAIL_Y):
            for sign in (-1, 1):
                # Carriage bolt: a low dome on the post's outer and inner faces.
                head = bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=5, radius=0.034, matrix=Matrix.Translation((x + sign * (POST_W / 2 - 0.004), y, z)) @ Matrix.Scale(0.45, 4, (1, 0, 0)))['verts']
                bm.normal_update()
                box_uv(faces_of(head), uv, 1)
metal_object = to_object(bm, 'table-metal', metal, sharp_angle=50)

# --- occluders for the bake (never exported) -----------------------------------
bm, uv = new_bmesh()
top = [
    (RAIL, FELT_Y - 0.03), (RAIL, RAIL_PEAK - 0.08), (RAIL - 0.2, RAIL_PEAK), (0.25, RAIL_PEAK), (0.05, FELT_Y + 0.07), (0.0, FELT_Y),
]
sweep(bm, list(reversed(top)), uv, segments=96)
slab_centre = bm.verts.new((0, FELT_Y, 0))
slab_ring = [bm.verts.new((math.cos(i / 96 * math.tau) * FELT_A, FELT_Y, math.sin(i / 96 * math.tau) * FELT_B)) for i in range(96)]
for index in range(96):
    bm.faces.new((slab_centre, slab_ring[(index + 1) % 96], slab_ring[index]))
top_object = to_object(bm, 'occluder-top', occluder)

bm, uv = new_bmesh()
hx, hz = FLOOR_SHADOW_HALF
quad = [bm.verts.new(co) for co in ((-hx, FLOOR, -hz), (-hx, FLOOR, hz), (hx, FLOOR, hz), (hx, FLOOR, -hz))]
face = bm.faces.new(quad)
bm.normal_update()
if face.normal.y < 0:
    face.normal_flip()
for loop in face.loops:
    # u runs along +x, v along -z: the game lays the texture on a plane turned flat.
    loop[uv].uv = ((loop.vert.co.x + hx) / (2 * hx), 1 - (loop.vert.co.z + hz) / (2 * hz))
floor_object = to_object(bm, 'occluder-floor', occluder)
# A much bigger floor so rays that miss the bake rectangle still meet the ground.
bm, uv = new_bmesh()
bm.faces.new([bm.verts.new(co) for co in ((-40, FLOOR - 0.002, -40), (-40, FLOOR - 0.002, 40), (40, FLOOR - 0.002, 40), (40, FLOOR - 0.002, -40))])
to_object(bm, 'occluder-ground', occluder)

# ---------------------------------------------------------------------------
# AO bake: one atlas for the three exported meshes, one image for the floor.

table_objects = [wood_object, underside_object, metal_object]


def select_only(objects, active):
    for obj in bpy.data.objects:
        obj.select_set(False)
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


# Join for one shared unwrap, then split back by material after the bake.
select_only(table_objects, wood_object)
bpy.ops.object.join()
joined = bpy.context.view_layer.objects.active
joined.data.uv_layers.active = joined.data.uv_layers['AO']
fixed = [value for value in joined.data.attributes['ao_fixed'].data.values()]
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_mode(type='FACE')
bpy.ops.mesh.select_all(action='DESELECT')
edit = bmesh.from_edit_mesh(joined.data)
flag_layer = edit.faces.layers.int['ao_fixed']
for face in edit.faces:
    face.select_set(face[flag_layer] == 0)
edit.select_flush_mode()
bmesh.update_edit_mesh(joined.data)
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.006, area_weight=0.0, correct_aspect=True, scale_to_bounds=True)
bpy.ops.object.mode_set(mode='OBJECT')
ao_uv = joined.data.uv_layers['AO'].data
u0, v0, u1, v1 = AO_BLOCK
for polygon, flag in zip(joined.data.polygons, fixed):
    if flag.value:
        continue
    for loop_index in polygon.loop_indices:
        u, v = ao_uv[loop_index].uv
        ao_uv[loop_index].uv = (u0 + (u1 - u0) * u, v0 + (v1 - v0) * v)

scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.samples = 160
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new('world')


def bake_ao(obj, image, uv_name, distance):
    scene.world.light_settings.distance = distance
    obj.data.uv_layers.active = obj.data.uv_layers[uv_name]
    for material in obj.data.materials:
        nodes = material.node_tree.nodes
        node = nodes.get('bake-target') or nodes.new('ShaderNodeTexImage')
        node.name = 'bake-target'
        node.image = image
        for other in nodes:
            other.select = False
        node.select = True
        nodes.active = node
    select_only([obj], obj)
    bpy.ops.object.bake(type='AO', margin=10, use_clear=True)


def new_image(name, size):
    image = bpy.data.images.new(name, size, size, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    return image


def save_image(image, filename):
    image.filepath_raw = f'{OUT}/{filename}'
    image.file_format = 'PNG'
    image.save()


ao_image = new_image('poker-table-ao', AO_SIZE)
bake_ao(joined, ao_image, 'AO', 1.6)
save_image(ao_image, 'poker-table-ao.png')

floor_image = new_image('poker-table-floor', FLOOR_SIZE)
bake_ao(floor_object, floor_image, 'UVMap', 4.5)
save_image(floor_image, 'poker-table-floor.png')

# ---------------------------------------------------------------------------
# Export

select_only([joined], joined)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.separate(type='MATERIAL')
bpy.ops.object.mode_set(mode='OBJECT')
exported = [obj for obj in bpy.data.objects if obj.type == 'MESH' and not obj.name.startswith('occluder')]
for index, obj in enumerate(exported):
    obj.name = f'tmp-{index}'
for obj in exported:
    obj.name = f'table-{obj.data.materials[0].name}'
    obj.data.name = obj.name
    obj.data.uv_layers.active = obj.data.uv_layers['UVMap']
    for material in obj.data.materials:
        node = material.node_tree.nodes.get('bake-target')
        if node:
            material.node_tree.nodes.remove(node)
    print('PART', obj.name, 'verts', len(obj.data.vertices), 'tris', sum(len(p.vertices) - 2 for p in obj.data.polygons))

select_only(exported, exported[0])
bpy.ops.export_scene.gltf(
    filepath=f'{OUT}/poker-table.glb',
    export_format='GLB',
    use_selection=True,
    export_yup=True,
    export_apply=True,
    export_texcoords=True,
    export_normals=True,
    export_materials='PLACEHOLDER',
    export_animations=False,
    export_cameras=False,
    export_lights=False,
    export_extras=False,
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=7,
    export_draco_position_quantization=14,
    export_draco_normal_quantization=10,
    export_draco_texcoord_quantization=13,
)

if PREVIEW:
    # A quick look at the model on its own (clay render), for build checks only.
    for obj in bpy.data.objects:
        if obj.name in ('occluder-top',):
            obj.hide_render = False
    camera_data = bpy.data.cameras.new('preview')
    camera_data.lens = 32
    camera = bpy.data.objects.new('preview', camera_data)
    scene.collection.objects.link(camera)
    camera.location = TO_BLENDER @ Vector((9.5, 0.6, 9.0))
    direction = (TO_BLENDER @ Vector((0, -0.9, 0))) - camera.location
    camera.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    scene.camera = camera
    sun_data = bpy.data.lights.new('sun', 'SUN')
    sun_data.energy = 3
    sun = bpy.data.objects.new('sun', sun_data)
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get('Background')
    if background:
        background.inputs[1].default_value = 0.6
    scene.cycles.samples = 48
    scene.render.resolution_x, scene.render.resolution_y = 1280, 720
    scene.render.filepath = PREVIEW
    bpy.ops.render.render(write_still=True)
print('DONE')
