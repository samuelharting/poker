# Skin normal + roughness maps for Evelyn's Face mesh (chart UVs, same layout as face_color; first written by FACE-C).
#
#   python scripts/blender/lady-luck-face-maps.py <delight_out_dir> [size=2048]
#
# Reads  <dir>/face_color_delit.png and <dir>/mask_*.png (written by delight.py)
# Writes <dir>/face_normal.png   tangent-space normal, OpenGL / glTF convention (+Y up), linear
#        <dir>/face_orm.png      R = 1 (no AO), G = roughness, B = 0 (metal), linear  -> glTF metallicRoughnessTexture
#        <dir>/face_roughness_preview.png  (grey view of G)
# Roughness is authored for the runtime recipe in components/three/companionRig.ts:
#   final = 0.9 (material.roughness) * G * 0.62 on skin-coloured pixels, 0.9 * G elsewhere (teeth, eye whites).
import sys, os
import numpy as np, cv2
D = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 2048
rng = np.random.default_rng(11)
img = cv2.imread(os.path.join(D, 'face_color_delit.png'))[:, :, ::-1].astype(np.float32)
if img.shape[0] != N: img = cv2.resize(img, (N, N), interpolation=cv2.INTER_AREA)
def mask(n):
    m = cv2.imread(os.path.join(D, f'mask_{n}.png'), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
    return cv2.resize(m, (N, N), interpolation=cv2.INTER_AREA) if m.shape[0] != N else m
m_lips, m_teeth, m_eye, m_brow, m_face, m_hair = (mask(n) for n in ('lips', 'teeth', 'eye', 'brow', 'face', 'hair'))
xs = (np.arange(N) + 0.5) / N
A = np.broadcast_to((xs * 103 - 51.5)[None, :], (N, N)).astype(np.float32)
B = np.broadcast_to((47.5 - xs * 106)[:, None], (N, N)).astype(np.float32)
PD = N / 104.5
def blur(x, deg): return cv2.GaussianBlur(x, (0, 0), deg * PD)
def g(a0, b0, sa, sb): return np.exp(-(((A - a0) / sa) ** 2 + ((B - b0) / sb) ** 2))
def sstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

# ------------------------------------------------------------------ height (arbitrary units, + = out)
lum = img @ np.array([0.30, 0.55, 0.15], np.float32) / 255
# 1. what the photo already shows: fine lines and pores are darker = lower
photo_fine = (lum - blur(lum, 0.22)) / np.maximum(blur(lum, 0.22), 0.05)
photo_mid = (blur(lum, 0.12) - blur(lum, 0.7)) / np.maximum(blur(lum, 0.7), 0.05)
# 2. procedural pores: cells about 0.15 deg (3 px at 2K), denser / deeper on nose and cheeks
def noise(sig_px, seed):
    r = np.random.default_rng(seed).normal(0, 1, (N, N)).astype(np.float32)
    r = cv2.GaussianBlur(r, (0, 0), sig_px * N / 2048)
    return r / r.std()
n1, n2, n3 = noise(1.1, 1), noise(2.4, 2), noise(6.0, 3)
pores = -np.clip(n1 * 0.8 + n2 * 0.5, 0.4, None) + 0.4            # only pits
pore_zone = 0.55 + 0.45 * g(0, -5, 9, 10) + 0.7 * (g(20, -7, 10, 9) + g(-20, -7, 10, 9)) + 0.4 * g(0, -35, 8, 5) + 0.25 * g(0, 22, 18, 9)
pore_zone = np.clip(pore_zone, 0, 1.5)
micro = n3 * 0.12                                                  # very soft unevenness
# 3. lips: vertical creases
lipn = np.random.default_rng(5).normal(0, 1, (N, N)).astype(np.float32)
lipn = cv2.GaussianBlur(lipn, (0, 0), sigmaX=1.3 * N / 2048, sigmaY=9 * N / 2048); lipn /= lipn.std()
skin_only = np.clip(1 - m_lips - m_teeth - m_eye - 0.7 * m_brow - m_hair, 0, 1)
height = (photo_fine * 2.2 + photo_mid * 0.8) * skin_only
height += pores * 0.10 * pore_zone * skin_only
height += micro * 0.05 * skin_only
height += (lipn * 0.04 + photo_fine * 1.0) * m_lips
height += photo_fine * 0.5 * m_brow                                 # brow hairs: a hint only
# teeth: gentle barrel from the painted shading, eyes: flat
height += (blur(lum, 0.1) - blur(lum, 0.9)) * 0.9 * m_teeth
height *= m_face[..., None][..., 0] if False else 1
yellow = (img[..., 1] - img[..., 2]) / np.maximum(img[..., 0], 1)
hairy = cv2.dilate(((yellow > 0.2) & (blur(np.clip(m_eye + m_lips + m_teeth + m_brow, 0, 1), 0.6) < 0.02)).astype(np.float32), np.ones((1 + 2 * int(0.012 * N),) * 2, np.uint8))
fade = np.clip(m_face * (1 - np.clip(blur(hairy, 0.5) * 1.6, 0, 1)) * sstep(34, 27, B), 0, 1)   # nothing past the rim / in the hairline
height *= fade
STRENGTH = 2.2 * N / 2048
dx = cv2.Sobel(height, cv2.CV_32F, 1, 0, ksize=3) / 8
dy = cv2.Sobel(height, cv2.CV_32F, 0, 1, ksize=3) / 8              # + = downwards in the image
nx, ny = -dx * STRENGTH, dy * STRENGTH                              # OpenGL: +Y is up in the image
nz = np.ones_like(nx)
l = np.sqrt(nx * nx + ny * ny + nz * nz)
nrm = np.stack([nx / l, ny / l, nz / l], -1)
cv2.imwrite(os.path.join(D, 'face_normal.png'), np.clip((nrm * 0.5 + 0.5) * 255 + 0.5, 0, 255).astype(np.uint8)[:, :, ::-1])
print('normal: mean tilt deg', float(np.degrees(np.arccos(np.clip(nrm[..., 2], -1, 1)))[m_face > 0.9].mean().round(2)))

# ------------------------------------------------------------------ roughness (G)
SKIN, OLD = 0.84, 0.86      # new face skin (matte enough that the forehead and nose never read oily); her old head / body map value (rim must match it)
rough = np.full((N, N), SKIN, np.float32)
sheen = 0.9 * g(0, 21, 15, 8) + 1.0 * g(0, -3, 3.2, 10) + 0.9 * g(0, -10, 4.5, 3.5) + 0.6 * g(17, -4, 9, 6) + 0.6 * g(-17, -4, 9, 6) + 0.55 * g(0, -35, 6, 4) + 0.5 * g(0, -15.6, 2.6, 1.6)
rough -= 0.08 * np.clip(sheen, 0, 1)
rough += np.clip(-pores, 0, 1) * 0.05 * pore_zone                   # pits are duller
rough += n3 * 0.012
rough = rough * (1 - m_brow) + 0.9 * m_brow
rough = rough * (1 - m_lips) + (0.50 + 0.03 * np.clip(lipn, -1, 1)) * m_lips
lower_lip = m_lips * sstep(-24.6, -25.4, B)
rough -= 0.06 * lower_lip
rough = rough * (1 - m_teeth) + 0.42 * m_teeth                      # x0.9 only (not skin coloured): soft enamel sheen, no mirror
rough = rough * (1 - m_eye) + 0.70 * m_eye                          # eye: painted on a flat skin, so no mirror (catchlight is painted)
# lid rim / waterline just outside the eye is moist too
rim_wet = np.clip(blur(m_eye, 0.25) * 1.6 - m_eye, 0, 1)
rough -= 0.12 * rim_wet * (1 - m_eye)
rough = rough * fade + OLD * (1 - fade)
rough = np.clip(rough, 0.05, 1)
orm = np.zeros((N, N, 3), np.float32); orm[..., 0] = 1; orm[..., 1] = rough
cv2.imwrite(os.path.join(D, 'face_orm.png'), np.clip(orm * 255 + 0.5, 0, 255).astype(np.uint8)[:, :, ::-1])
cv2.imwrite(os.path.join(D, 'face_roughness_preview.png'), np.clip(rough * 255, 0, 255).astype(np.uint8))
def at(a, b): return float(rough[int((47.5 - b) / 106 * N), int((a + 51.5) / 103 * N)].round(2))
print('roughness G: cheek', at(25, -15), 'forehead', at(0, 21), 'nose', at(0, -3), 'lower lip', at(0, -26.8), 'tooth', at(2, -23), 'eye', at(13.3, 5.8), 'rim', at(46, 0))
