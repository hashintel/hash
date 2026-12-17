# ruff: ignore[implicit-namespace-package] - a script Blender runs, never imported
"""
Converts one OpenUSD asset to a self-contained binary glTF, in Blender.

    Blender --background --factory-startup --python usd-to-glb.py -- <asset.usd> <out.glb>

Nothing is reduced: every mesh, every instance and every texture at the size
the asset ships it. The file this writes is what a model costs before anyone
prepares it. Measured with Blender 5.3.1.
"""

import sys
import time

import bpy

source, target = sys.argv[sys.argv.index("--") + 1 :][:2]

for item in list(bpy.data.objects):
    bpy.data.objects.remove(item)

started = time.time()
bpy.ops.wm.usd_import(
    filepath=source,
    import_cameras=False,
    import_lights=False,
    import_materials=True,
    import_all_materials=False,
    import_usd_preview=True,
    # Physics colliders and other guide geometry are not what is drawn.
    import_guide=False,
    import_proxy=False,
    import_render=True,
    import_textures_mode="IMPORT_NONE",
)
imported = time.time()

meshes = [item for item in bpy.data.objects if item.type == "MESH"]
sys.stdout.write(
    f"usd-to-glb: imported {len(bpy.data.objects)} objects, {len(meshes)} with a mesh, "
    f"{len(bpy.data.meshes)} meshes, {len(bpy.data.materials)} materials, "
    f"{len(bpy.data.images)} images in {imported - started:.1f} s\n"
)

bpy.ops.export_scene.gltf(
    filepath=target,
    export_format="GLB",
    # The importer keeps what an instance draws in collections of its own,
    # outside the view. Exporting those too would write every mesh twice.
    use_visible=True,
    export_image_format="AUTO",
    export_cameras=False,
    export_lights=False,
    export_animations=False,
    export_skins=False,
    export_morph=False,
    export_yup=True,
    export_apply=False,
)
sys.stdout.write(f"usd-to-glb: exported in {time.time() - imported:.1f} s\n")
