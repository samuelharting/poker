# Labrador Dog (kenchoo)

- Title: Labrador Dog
- Author: kenchoo (https://sketchfab.com/kenchoo)
- Source: https://sketchfab.com/3d-models/labrador-dog-1f56cfbab07e4fe49b5d9e521c82073a
  (page live and showing CC BY 4.0 on 2026-12-17). kenchoo credits it as rebuilt,
  with a simple idle, from "Dog" by all of life, also CC BY 4.0.
- License: CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/). Commercial use allowed; the author must be credited.
- Files here: the unchanged Sketchfab glTF export (scene.gltf, scene.bin,
  textures/*.png, license.txt). Sketchfab downloads need a login, so this copy
  came from a public mirror of the same export:
  https://github.com/Robspin/next-three-ascii/tree/master/public/labrador
  Downloaded 2026-12-17.

## Attribution text

This work is based on "Labrador Dog" (https://sketchfab.com/3d-models/labrador-dog-1f56cfbab07e4fe49b5d9e521c82073a) by kenchoo (https://sketchfab.com/kenchoo) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)

## Changes made for the game

public/models/dog/dog.glb is built from these files by
`node scripts/build-room-dog.mjs assets-src/dog/labrador-kenchoo/scene.gltf public/models/dog/dog.glb`:
the idle clip removed, duplicate UV sets and tangents dropped, textures
resized (1024/1024/512 px) and stored as WebP, meshopt compression. In the
game it is posed from its bones (lying, getting up, circling, breathing) and
its coat material is retuned for the room light (components/three/roomDogModel.ts).
