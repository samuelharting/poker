"""Even skin for Lady Luck (see scripts/lady-luck-body-shape.mjs): python this <dir>

The stock texture gave her thighs, hips and belly three different tones that meet in hard lines (old shorts,
stockings and top). Broad tone is averaged over the skin's own surface, across texture seams; fine detail,
the outfit, the gold and the tattoo keep their texels. Skin roughness is evened the same way.
Also blanks the texels of the old head map that no triangle uses any more (her old face, under the new one).
Needs numpy, scipy, Pillow.
"""
import sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, binary_erosion, distance_transform_edt
from scipy.spatial import cKDTree

work = sys.argv[1]
load = lambda name, kind, width: np.fromfile(f'{work}/{name}', dtype=kind).reshape(-1, width)


def raster(uv, tri, size, values=None):
    """Triangle id coverage and interpolated per-vertex values for every texel."""
    covered = np.zeros((size, size), bool)
    out = np.zeros((size, size, values.shape[1]), np.float32) if values is not None else None
    pixels = uv * size - 0.5
    for a, b, c in tri:
        pa, pb, pc = pixels[a], pixels[b], pixels[c]
        x0, y0 = np.floor(np.minimum(np.minimum(pa, pb), pc)).astype(int) - 1
        x1, y1 = np.ceil(np.maximum(np.maximum(pa, pb), pc)).astype(int) + 1
        x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size - 1), min(y1, size - 1)
        if x1 < x0 or y1 < y0:
            continue
        area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (pb[1] - pa[1])
        if abs(area) < 1e-9:
            continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        v = ((gx - pa[0]) * (pc[1] - pa[1]) - (pc[0] - pa[0]) * (gy - pa[1])) / area
        w = ((pb[0] - pa[0]) * (gy - pa[1]) - (gx - pa[0]) * (pb[1] - pa[1])) / area
        inside = (v >= -0.02) & (w >= -0.02) & (v + w <= 1.02)
        if not inside.any():
            continue
        ys, xs = gy[inside], gx[inside]
        covered[ys, xs] = True
        if out is not None:
            vv, ww = v[inside][:, None], w[inside][:, None]
            out[ys, xs] = values[a] * (1 - vv - ww) + values[b] * vv + values[c] * ww
    return covered, out


P, N, UV, T = load('out-pos.f32', np.float32, 3), load('out-nrm.f32', np.float32, 3), load('out-uv.f32', np.float32, 2), load('out-index.i32', np.int32, 3)
color = np.asarray(Image.open(f'{work}/body_color.webp').convert('RGB')).astype(np.float32)
size = color.shape[0]
covered, place = raster(UV, T, size, np.hstack([P, N]))
r, g, b = color[..., 0] / 255, color[..., 1] / 255, color[..., 2] / 255
top, low = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
saturation = (top - low) / np.maximum(top, 1e-3)
skin = covered & (r > g) & (g > b) & (saturation > 0.15) & (saturation < 0.62) & (top > 0.5) & (g > 0.36)
skin = binary_erosion(skin, iterations=2)


def blur(values, mask, sigma):
    weight = gaussian_filter(mask.astype(np.float32), sigma)
    return np.stack([gaussian_filter(values[..., k] * mask, sigma) for k in range(values.shape[2])], -1) / np.maximum(weight, 1e-4)[..., None]


NEAR = 13
step = 5
ys, xs = np.mgrid[0:size:step, 0:size:step]
use = skin[ys, xs]
ys, xs = ys[use], xs[use]
points, normals = place[ys, xs, :3], place[ys, xs, 3:]
normals = normals / np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-6)
tree = cKDTree(points)
head = cKDTree(load('head.f32', np.float32, 3))
edge = np.clip((head.query(points)[0] - 0.012) / 0.05, 0, 1) * np.clip((points[:, 1] - 0.44) / 0.05, 0, 1)
hands = np.clip((0.50 - np.abs(points[:, 0])) / 0.08, 0, 1)
strength = (edge * hands).astype(np.float32)


def even(image, reach, share):
    near = blur(image, skin, NEAR)
    own = near[ys, xs]
    wide = np.empty_like(own)
    for start in range(0, len(points), 4000):
        chunk = slice(start, start + 4000)
        distance, index = tree.query(points[chunk], k=700, distance_upper_bound=reach * 2.4)
        ok = np.isfinite(distance)
        index = np.where(ok, index, 0)
        w = np.exp(-0.5 * (np.where(ok, distance, 9) / reach) ** 2) * ok
        w = w * np.clip(np.einsum('ijk,ik->ij', normals[index], normals[chunk]) * 1.4 - 0.2, 0.001, 1)
        wide[chunk] = (own[index] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
    middle = np.median(wide, axis=0)
    wide = wide + (middle - wide) * share
    shift = np.zeros_like(image)
    known = np.zeros((size, size), np.float32)
    shift[ys, xs] = (wide - own) * strength[:, None]
    known[ys, xs] = 1
    weight = gaussian_filter(known, 5)
    spread = np.stack([gaussian_filter(shift[..., k], 5) for k in range(image.shape[2])], -1) / np.maximum(weight, 1e-5)[..., None]
    # (Feathered over the outfit's edges and out past the seams, so filtering never picks up an old tone.)
    feather = np.clip(gaussian_filter(skin.astype(np.float32), 1.2) * 1.3, 0, 1) * (weight > 1e-5)
    outside = ~covered & (distance_transform_edt(~covered) < 10) & (weight > 1e-5)
    feather = np.maximum(feather, outside * 1.0)
    return image + spread * feather[..., None], float(np.abs(wide - own).mean())


toned, moved = even(color, 0.042, 0.35)
Image.fromarray(np.clip(toned + 0.5, 0, 255).astype(np.uint8)).save(f'{work}/body_color.png')
rough = np.asarray(Image.open(f'{work}/body_roughness.webp').convert('RGB')).astype(np.float32)
if rough.shape[0] == size:
    glossy, _ = even(rough[..., 1:2], 0.05, 0.7)
    rough = rough.copy()
    rough[..., 1] = np.clip(glossy[..., 0], 0, 255)
    Image.fromarray((rough + 0.5).astype(np.uint8)).save(f'{work}/body_roughness.png')
print(f'body: skin tone moved {moved:.1f}/255 on average')

# The old head map: only what is still drawn.
hu, ht = load('head-uv.f32', np.float32, 2), load('head-index.i32', np.int32, 3)
image = Image.open(f'{work}/head_color.webp').convert('RGB')
head = np.asarray(image).copy()
used, _ = raster(hu, ht, head.shape[0])
keep = distance_transform_edt(~used) < 14
head[~keep] = np.median(head[keep], axis=0)
Image.fromarray(head).save(f'{work}/head_color.png')
print(f'body: {100 * keep.mean():.0f}% of the old head map is still used')
