#!/usr/bin/env python3
"""Strip Meshy clip GLBs (<body>__<clip>.glb: textured mesh + armature + action) down to the armature and its
action, so the source clips kept in the repository are small. tools/blender_export.py reads either form.
  strip_clips.py <src dir> <out dir>"""
import bpy, sys, pathlib
src, out = map(pathlib.Path, sys.argv[1:3]); out.mkdir(parents=True, exist_ok=True)
for f in sorted(src.glob("*__*.glb")):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(f))
    # keep the armature and a token skinned mesh (glTF only keeps bones as a skeleton when a skin uses them)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    keep = next((o for o in meshes if o.parent and o.parent.type == "ARMATURE" and o.vertex_groups), None)
    for o in meshes:
        if o is not keep: bpy.data.objects.remove(o)
    if keep:
        keep.data.materials.clear()
        m = keep.modifiers.new("dec", "DECIMATE"); m.ratio = 0.01
        bpy.context.view_layer.objects.active = keep
        keep.modifiers.move(len(keep.modifiers) - 1, 0)
        bpy.ops.object.modifier_apply(modifier="dec")
    bpy.ops.export_scene.gltf(filepath=str(out / f.name), export_format="GLB", export_animations=True,
                              export_morph=False, export_materials="NONE", export_image_format="NONE")
    print(f.name, (out / f.name).stat().st_size, flush=True)
