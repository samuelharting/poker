# Blender (headless) half of the Lady Luck head swap: bakes the owner's reference photo onto the
# new face's UVs. The camera fit is done in JS (scripts/lady-luck-head-swap.mjs writes a mesh whose
# second UV set says where every face vertex sits in the photo); Blender only does the bake.
#
#   node scripts/build-lady-luck.mjs --head <head.glb> --head-bake-out <face-bake.glb> --out <tmp.glb>
#   blender -b -P scripts/lady-luck-photo-bake.py -- <face-bake.glb> <reference.jpg> <face-photo.png> [size]
#   node scripts/build-lady-luck.mjs --head <head.glb> --head-photo <face-photo.png>
import sys
import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
mesh_path, photo_path, out_path = argv[0], argv[1], argv[2]
size = int(argv[3]) if len(argv) > 3 else 2048

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=mesh_path)
obj = next(o for o in bpy.context.scene.objects if o.type == "MESH")
bpy.context.view_layer.objects.active = obj
obj.select_set(True)
uv_layers = obj.data.uv_layers
face_uv, photo_uv = uv_layers[0], uv_layers[1]
uv_layers.active = face_uv
face_uv.active_render = True

mat = bpy.data.materials.new("photo")
mat.use_nodes = True
nodes, links = mat.node_tree.nodes, mat.node_tree.links
nodes.clear()
uv_node = nodes.new("ShaderNodeUVMap")
uv_node.uv_map = photo_uv.name
photo = nodes.new("ShaderNodeTexImage")
photo.image = bpy.data.images.load(photo_path)
photo.interpolation = "Cubic"
photo.extension = "EXTEND"
emit = nodes.new("ShaderNodeEmission")
out = nodes.new("ShaderNodeOutputMaterial")
links.new(uv_node.outputs["UV"], photo.inputs["Vector"])
links.new(photo.outputs["Color"], emit.inputs["Color"])
links.new(emit.outputs["Emission"], out.inputs["Surface"])
target = nodes.new("ShaderNodeTexImage")
target.image = bpy.data.images.new("face_photo", size, size, alpha=True)
target.image.generated_color = (0, 0, 0, 0)
nodes.active = target
obj.data.materials.clear()
obj.data.materials.append(mat)

scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 4
scene.render.bake.margin = 0
scene.render.bake.use_clear = True
bpy.ops.object.bake(type="EMIT")
target.image.filepath_raw = out_path
target.image.file_format = "PNG"
target.image.save()
print("baked", out_path, size)
