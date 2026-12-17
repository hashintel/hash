#!/usr/bin/env bash
# Writes the variants of one model that the harness compares, from the file
# `usd-to-glb.py` exported:
#
#   prepare/variants.sh <models directory> <name>
#
# reads `<name>-raw.glb` and writes, beside it:
#
#   <name>-merged.glb    meshes of one material merged, nothing else changed
#   <name>-tex1k.glb     merged, textures at 1,024 pixels as WebP
#   <name>-geo.glb       merged, a tenth of the triangles
#   <name>-prepared.glb  both: what the viewer's loader takes as it ships
#   <name>-quantize.glb  prepared, vertices in 16 bits or fewer
#   <name>-meshopt.glb   quantized, compressed with Meshopt
#   <name>-draco.glb     prepared, compressed with Draco
#   <name>-ktx2.glb      Meshopt, and textures as KTX2 (Basis Universal)
#
# Measured with the native build of gltfpack 1.3, from the releases of
# https://github.com/zeux/meshoptimizer, and glTF Transform 4.5.1
# (`npm install @gltf-transform/cli`), both on the PATH.
set -euo pipefail

directory="$1"
name="$2"
# The share of its triangles a model keeps.
ratio="${SIMPLIFY_RATIO:-0.1}"
# The longest side of a texture, in pixels.
size="${TEXTURE_SIZE:-1024}"

# gltfpack merges the meshes that share a material and writes their vertices
# where the model's own transforms put them. `-noq` keeps them as floats, so
# the file needs no extension.
pack() {
  gltfpack -i "$directory/$name-raw.glb" -o "$directory/$name-$1.glb" "${@:2}"
}

pack merged -noq
pack tex1k -noq -tw -tl "$size"
pack geo -noq -si "$ratio"
pack prepared -noq -si "$ratio" -tw -tl "$size"
pack quantize -si "$ratio" -tw -tl "$size"
pack meshopt -cc -si "$ratio" -tw -tl "$size"
pack ktx2 -cc -si "$ratio" -tc -tl "$size"

gltf-transform draco "$directory/$name-prepared.glb" "$directory/$name-draco.glb"
