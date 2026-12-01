# Microsoft Rocketbox avatars

The `.glb` files in this folder are converted from the Microsoft Rocketbox
avatar library (Copyright (c) Microsoft Corporation), released under the MIT
License:

- Source: https://github.com/microsoft/Microsoft-Rocketbox
- Licence file: https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md

Source avatars (each avatar's `<Name>_facial.fbx` plus its TGA texture maps),
downloaded on 2026-11-30:

| File | Rocketbox avatar |
|---|---|
| `female-adult-01.glb` | Female_Adult_01 |
| `female-adult-09.glb` | Female_Adult_09 |
| `female-adult-12.glb` | Female_Adult_12 |
| `female-adult-15.glb` | Female_Adult_15 |
| `female-party-01.glb` | Female_Party_01 |
| `female-party-02.glb` | Female_Party_02 |
| `male-adult-03.glb` | Male_Adult_03 |
| `male-adult-04.glb` | Male_Adult_04 |
| `male-adult-10.glb` | Male_Adult_10 |
| `male-adult-12.glb` | Male_Adult_12 |
| `lady-luck.glb` | Female_Party_01 (textures repainted by `scripts/build-lady-luck.mjs`) |

## Modifications

The files were converted with `scripts/convert-rocketbox.mjs` (checked by
`scripts/verify-rocketbox.mjs`): FBX to binary glTF, centimetres to metres,
the mesh split by material into Body / Head / Hair, vertices welded, textures
resized and re-encoded as WebP, the specular maps turned into glTF roughness
maps, and the one-frame FBX take removed. Skeleton, skin weights, UVs and all
facial blendshapes are unchanged. `manifest.json` lists the bones, meshes,
materials and morph targets of every file.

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
