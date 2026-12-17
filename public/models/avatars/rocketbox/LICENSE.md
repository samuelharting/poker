# Microsoft Rocketbox avatars

The `.glb` files in this folder are converted from the Microsoft Rocketbox
avatar library (Copyright (c) Microsoft Corporation), released under the MIT
License:

- Source: https://github.com/microsoft/Microsoft-Rocketbox
- Licence file: https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md

Source avatars (each avatar's `<Name>_facial.fbx` plus its TGA texture maps),
downloaded on 2026-11-30 (`male-adult-18.glb` and `business-male-05.glb` on 2026-12-15):

| File | Rocketbox avatar |
|---|---|
| `female-party-01.glb` | Female_Party_01 |
| `female-party-02.glb` | Female_Party_02 |
| `male-adult-04.glb` | Male_Adult_04 |
| `male-adult-12.glb` | Male_Adult_12 |
| `male-adult-18.glb` | Male_Adult_18 (Adults) |
| `business-male-05.glb` | Business_Male_05 (Professions) |
| `lady-luck.glb` | Female_Party_01 (textures repainted by `scripts/build-lady-luck.mjs`) |

## Modifications

The files were converted with `scripts/convert-rocketbox.mjs` (checked by
`scripts/verify-rocketbox.mjs`): FBX to binary glTF, centimetres to metres,
the mesh split by material into Body / Head / Hair, vertices welded, textures
resized and re-encoded as WebP, the specular maps turned into glTF roughness
maps, and the one-frame FBX take removed. Skeleton, skin weights, UVs and all
facial blendshapes are unchanged at that stage; those converted files and
their `manifest.json` (bones, meshes, materials and morph targets of every
file) live in `assets-src/avatars/rocketbox/`.

The files in this folder are the copies the app serves, made from them by
`scripts/optimize-models.mjs` (`npm run assets:models`): the facial
blendshapes the app does not drive are removed, the head, hair and roughness
textures are resized and re-encoded as WebP, normals and UVs are
stored as 16-bit integers, and the geometry is compressed with
`EXT_meshopt_compression`. Vertex positions, triangles, the skeleton and the
kept blendshapes are unchanged.

## License text

```
MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
