# ruff: ignore[implicit-namespace-package] - a script Blender runs, never imported
"""
Assembles the machines of a scene description into one binary glTF, in Blender.

    Blender --background --factory-startup --python assemble-scene.py -- \
        <scene.json> <models directory> <out.glb> [instances]

`scene.json` is what `line-scene.mjs` writes: the file of each model and where
each copy stands. Every file is imported once and each further copy shares its
meshes, as an artist would assemble a line. A camera and a sun are added, since
a preassembled scene is meant to carry its own view and lighting. With
`instances`, copies are written with `EXT_mesh_gpu_instancing`.

The scene's solids are left out: the harness draws them itself.
"""

import json
import math
import sys
from pathlib import Path

import bpy

arguments = sys.argv[sys.argv.index("--") + 1 :]
description = json.loads(Path(arguments[0]).read_text(encoding="utf-8"))
directory = Path(arguments[1])
target = arguments[2]
instances = "instances" in arguments[3:]

for item in list(bpy.data.objects):
    bpy.data.objects.remove(item)

collection = bpy.context.scene.collection


def imported(url: str) -> list[bpy.types.Object]:
    """Import a model and return its meshes, each with its transform applied to the world."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(directory / Path(url).name))
    added = [item for item in bpy.data.objects if item not in before]
    bpy.context.view_layer.update()
    meshes = []
    for item in added:
        if item.type == "MESH":
            world = item.matrix_world.copy()
            item.parent = None
            item.matrix_world = world
            meshes.append(item)
    for item in added:
        if item.type != "MESH":
            bpy.data.objects.remove(item)
    return meshes


sources = {name: imported(url) for name, url in description["models"].items()}
used: set[str] = set()

for index, node in enumerate(description["nodes"]):
    if node["kind"] != "model":
        continue
    # A scene counts `y` up and Blender `z`: (x, y, z) stands at (x, -z, y).
    x, y, z = node["position"]
    anchor = bpy.data.objects.new(f"{node['name']}.{index:03}", None)
    anchor.location = (x, -z, y)
    anchor.rotation_euler = (0, 0, node["rotation"][1])
    collection.objects.link(anchor)
    first = node["name"] not in used
    used.add(node["name"])
    for source in sources[node["name"]]:
        copy = source if first else source.copy()
        if not first:
            collection.objects.link(copy)
        local = source.matrix_world.copy() if first else copy.matrix_world.copy()
        copy.parent = anchor
        copy.matrix_parent_inverse.identity()
        copy.matrix_basis = local

camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
camera.location = (24, -16, 12)
camera.rotation_euler = (math.radians(62), 0, math.radians(40))
collection.objects.link(camera)
sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
sun.data.energy = 3
sun.rotation_euler = (math.radians(40), 0, math.radians(30))
collection.objects.link(sun)

bpy.ops.export_scene.gltf(
    filepath=target,
    export_format="GLB",
    export_image_format="WEBP",
    export_cameras=True,
    export_lights=True,
    export_animations=False,
    export_yup=True,
    export_gpu_instances=instances,
)
places = sum(node["kind"] == "model" for node in description["nodes"])
sys.stdout.write(f"assemble-scene: {len(used)} models in {places} places\n")
