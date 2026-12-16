# De-light + feature repaint for Evelyn's face_color chart texture (first written by the FACE-C agent).
#
#   python scripts/blender/lady-luck-face-delight.py <face_color.png> <out_dir> [--no-teeth] [--no-eyes] [--no-tone]
#   python scripts/blender/lady-luck-face-maps.py <out_dir>
#   then store face_color_delit / face_normal / face_orm as scripts/assets/evelyn-face-{color,normal,orm}.webp
#   (see scripts/build-lady-luck.mjs; face_color.png is what `build-lady-luck.mjs --debug <dir>` dumps).
#
# The mouth curves below must match FACE_FEATURES.mouth.open in scripts/lady-luck-head-swap.mjs.
#
# Input : any face_color.png in the lead's FIXED chart layout (square, any size, 2048 expected):
#           u = (a + 51.5) / 103,  v = (47.5 - b) / 106   (a, b in degrees, v down from the top)
# Output: <out_dir>/face_color_delit.png   de-lit colour, same size (sRGB)
#         <out_dir>/delight_gain.png       16-bit RGB, gain = value / 16384 (skin shading gain only,
#                                          no feature repaint) to multiply into a future build
#         <out_dir>/mask_*.png             skin / lips / teeth / eye / brow / face weight masks
# Needs python with numpy, opencv-python, scipy. Deterministic (fixed seed).
import sys, os
import numpy as np
import cv2
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

args = [a for a in sys.argv[1:] if not a.startswith('--')]
flags = set(a for a in sys.argv[1:] if a.startswith('--'))
SRC, OUT = args[0], args[1]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

img = cv2.imread(SRC, cv2.IMREAD_COLOR)[:, :, ::-1].astype(np.float32)  # RGB 0..255
N = img.shape[0]
PX = N / 103.0   # px per degree (a)
PY = N / 106.0   # px per degree (b)
PD = (PX + PY) / 2
xs = (np.arange(N) + 0.5) / N
A = np.broadcast_to((xs * 103 - 51.5)[None, :], (N, N)).astype(np.float32)
B = np.broadcast_to((47.5 - xs * 106)[:, None], (N, N)).astype(np.float32)

def sstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)

def blur(x, sigma_deg):
    s = sigma_deg * PD
    return cv2.GaussianBlur(x, (0, 0), s, borderType=cv2.BORDER_REFLECT)

def sym(points):
    """curve b(|a|) from [(absA, b), ...]"""
    p = np.array(points, np.float32)
    f = PchipInterpolator(p[:, 0], p[:, 1], extrapolate=True)
    return lambda a: f(np.abs(a)).astype(np.float32)

# ---------------------------------------------------------------- feature curves (chart degrees)
MOUTH_HALF = 14.2
lip_top = sym([(0, -17.6), (2.5, -17.35), (5, -18.0), (8, -19.2), (10, -20.4), (12, -21.7), (13.2, -22.7), (14.2, -23.65), (16, -24.2)])
open_up = sym([(0, -20.15), (2, -20.30), (4, -20.62), (6, -21.12), (8, -21.70), (10, -22.32), (12, -22.90), (13.2, -23.30), (14.2, -23.65), (16, -23.90)])
open_lo = sym([(0, -24.38), (4, -24.44), (8, -24.58), (10, -24.58), (12, -24.42), (13.2, -24.12), (14.2, -23.65), (16, -23.30)])
lip_bot = sym([(0, -28.6), (5, -28.4), (8, -27.7), (10, -26.7), (12, -25.5), (14.2, -23.85), (16, -22.8)])

# eyes: curves for her LEFT eye (+a); right eye is the mirror shifted by EYE_R_SHIFT
EYE_R_SHIFT = -0.6
_up = PchipInterpolator([9.2, 10, 11, 12, 13, 14, 15, 16, 17, 18, 18.85], [4.7, 5.5, 6.3, 6.9, 7.15, 7.1, 6.85, 6.4, 5.9, 5.3, 4.85])
_lo = PchipInterpolator([9.2, 10, 11, 12, 15, 16, 17, 18, 18.85], [4.7, 4.6, 4.45, 4.35, 4.35, 4.5, 4.6, 4.75, 4.85])
EYE_IN, EYE_OUT = 9.2, 18.85
IRIS = dict(a=13.35, b=5.8, r=2.15)

def eye_local(side):
    """returns al = 'left eye equivalent' a for each pixel"""
    return A if side > 0 else (-(A) + EYE_R_SHIFT)

def eye_mask(side, grow=0.0, feather=0.12):
    al = eye_local(side)
    ac = np.clip(al, EYE_IN, EYE_OUT)
    up = _up(ac).astype(np.float32) + grow
    lo = _lo(ac).astype(np.float32) - grow
    m = sstep(-feather, feather, up - B) * sstep(-feather, feather, B - lo)
    m *= sstep(EYE_IN - grow - feather, EYE_IN - grow + feather, al) * sstep(-feather, feather, EYE_OUT + grow - al)
    return m.astype(np.float32)

# ---------------------------------------------------------------- masks
F = 0.15
in_mouth_x = sstep(-F, F, MOUTH_HALF - np.abs(A))
m_open = (sstep(-F, F, open_up(A) - B) * sstep(-F, F, B - open_lo(A)) * in_mouth_x).astype(np.float32)
m_uplip = (sstep(-F, F, lip_top(A) - B) * sstep(-F, F, B - open_up(A)) * sstep(-F, F, 15.2 - np.abs(A))).astype(np.float32)
m_lolip = (sstep(-F, F, open_lo(A) - B) * sstep(-F, F, B - lip_bot(A)) * in_mouth_x).astype(np.float32)
m_lips = np.clip(m_uplip + m_lolip, 0, 1)
m_eye = np.clip(eye_mask(1) + eye_mask(-1), 0, 1)
m_eye_wide = np.clip(eye_mask(1, 0.5, 0.3) + eye_mask(-1, 0.5, 0.3), 0, 1)

# brows: band round the landmark curve (inner end, peak, outer end)
def brow_mask(side):
    al = A * side
    f = PchipInterpolator([4.5, 5.5, 11, 17, 21, 25, 27], [9.0, 9.6, 12.0, 13.1, 12.6, 11.2, 10.2])
    c = f(np.clip(al, 4.5, 27)).astype(np.float32)
    half = 1.5 - 0.6 * sstep(15, 27, al)
    return (sstep(half + 0.5, half - 0.2, np.abs(B - c)) * sstep(3.6, 5.0, al) * sstep(28.5, 26.5, al)).astype(np.float32)
m_brow = np.clip(brow_mask(1) + brow_mask(-1), 0, 1)

# face weight: 1 on the new face, 0 before the rim (the lead blends the rim to her old skin)
w_face = (sstep(40, 31, np.abs(A)) * sstep(-45, -37, B) * sstep(39, 30, B)).astype(np.float32)
# skin colour test: drops hair (yellower), background and anything not skin
R, G, Bc = img[..., 0], img[..., 1], img[..., 2]
yellow = (G - Bc) / np.maximum(R, 1)
skin_col = ((R > G) & (G > Bc) & (R > 95) & (yellow < 0.235) & (R - Bc > 20)).astype(np.float32)
skin_col = cv2.erode(skin_col, np.ones((5, 5), np.uint8))
m_hair = 1 - blur(cv2.dilate(skin_col, np.ones((9, 9), np.uint8)), 0.3)
m_hair = np.clip(m_hair * 1.5, 0, 1) * (1 - np.clip(m_eye_wide + m_lips + m_open + m_brow, 0, 1))
w_face = w_face * (1 - m_hair)
m_skin = (skin_col * (1 - np.clip(m_eye_wide + m_lips + m_open + m_brow, 0, 1)) > 0.5).astype(np.float32)

# ---------------------------------------------------------------- 1. de-light (skin)
# Work in log space per channel. Detail below S1 stays (pores, freckles, fine lines); very broad
# tone above S2 stays; the band between (baked shadows / highlights) is taken out.
S1, S2 = 0.42, 6.0            # degrees
K_SHADOW, K_HIGH, K_CHROMA = 0.62, 0.35, 0.75  # share removed
MAX_UP, MAX_DOWN = 0.50, 0.22  # log clamp (x1.65 / x0.80)
logI = np.log(np.maximum(img, 1.0) / 255.0)

def nc_blur(x, valid, sigma):
    w = blur(valid, sigma)
    out = np.empty_like(x)
    for k in range(3):
        out[..., k] = blur(x[..., k] * valid, sigma) / np.maximum(w, 1e-4)
    return out, w

small, w_small = nc_blur(logI, m_skin, S1)
big, _ = nc_blur(logI, m_skin, S2)
# where there is no skin nearby (inside eyes / lips), take the correction from a wider fill
fill, _ = nc_blur(logI, m_skin, 1.6)
t = sstep(0.05, 0.4, w_small)[..., None]
small = small * t + fill * (1 - t)
D = small - big
LW = np.array([0.30, 0.55, 0.15], np.float32)
Dl = (D * LW).sum(-1)                                   # luminance part = shading
cl = np.where(Dl < 0, -K_SHADOW * Dl, -K_HIGH * Dl)
# colour part: only inside real shadows (they are redder); blush and freckles keep their colour
chroma = (D - Dl[..., None]) * (sstep(0.04, 0.22, -Dl) * K_CHROMA)[..., None]
corr = cl[..., None] - chroma
corr = np.clip(corr, -MAX_DOWN, MAX_UP)
for k in range(3):
    corr[..., k] = blur(corr[..., k], 0.2)
# feature weights: teeth get none (repainted), eyes little, lips some
w_corr = w_face * (1 - m_open) * (1 - 0.75 * m_eye) * (1 - 0.8 * m_lips)
corr *= w_corr[..., None]

# ---------------------------------------------------------------- 2. tone (toward the reference beige)
# Reference skin (front photo medians): about (212,165,148): pinker / less orange than the build.
# Body + neck are more orange and cannot change, so only the hue moves part of the way and the
# shift fades out with w_face.
tone = np.zeros(3, np.float32)
if '--no-tone' not in flags:
    sel = (m_skin > 0.5) & (w_face > 0.9)
    cur = np.exp(np.median((logI + corr)[sel], axis=0))  # 0..1
    ref = np.array([214, 162, 144], np.float32) / 255
    refn = ref / ref.mean() * cur.mean()                 # hue only
    tone = 0.55 * np.log(refn / cur) + np.log(0.955)   # richer sun-kissed peach-tan matching reference without chalking
    print('tone: current', (cur * 255).round(), 'target', (np.exp(np.log(cur) + tone) * 255).round())
gain_log = corr + tone[None, None, :] * (w_face * (1 - m_open) * (1 - m_eye) * (1 - m_lips))[..., None]
out = np.exp(logI + gain_log) * 255.0

# upper lip & lower lip polish (ROI-scoped to mouth; soft dusty-rose, tooth/cavity-bleed healed, glare-free, ladyLuckSkin=1.0)
def polish_lips(out):
    x0, x1 = int((-18.0 + 51.5) / 103 * N), int((18.0 + 51.5) / 103 * N)
    y0, y1 = int((47.5 - (-14.5)) / 106 * N), int((47.5 - (-31.5)) / 106 * N)

    a = A[y0:y1, x0:x1]
    b = B[y0:y1, x0:x1]
    aa = np.abs(a)
    patch = out[y0:y1, x0:x1].copy()
    mlo = m_lolip[y0:y1, x0:x1]
    mup = m_uplip[y0:y1, x0:x1]
    mop = m_open[y0:y1, x0:x1]
    msk = m_skin[y0:y1, x0:x1]
    wf = w_face[y0:y1, x0:x1]
    imx = in_mouth_x[y0:y1, x0:x1]

    def nc_local(x, valid, sigma):
        w = blur(valid, sigma)
        r = np.empty_like(x)
        for k in range(3):
            r[..., k] = blur(x[..., k] * valid, sigma) / np.maximum(w, 1e-4)
        return r

    lt, ou, ol, lb = lip_top(a), open_up(a), open_lo(a), lip_bot(a)

    # Soft-feathered outer lip masks so lip color blends organically into skin (never a sharp liner edge)
    m_up_soft = (sstep(-0.58, 0.58, lt - b) * sstep(-0.08, 0.14, b - ou) * sstep(15.2, 12.2, aa)).astype(np.float32)
    m_lo_soft = (sstep(-0.08, 0.14, ol - b) * sstep(-0.68, 0.68, b - lb) * sstep(15.0, 12.0, aa)).astype(np.float32)

    # Gently brighten shadowed upper lip toward lower lip luminance (excluding neutral tooth bleed from medians;
    # capped at 1.28 and gated away from bright pixels & lip_top so upper lip rim never blows out)
    chroma_span = patch.max(-1) - patch.min(-1)
    lo_med_sel = (mlo > 0.9) & (chroma_span >= 38.0)
    up_med_sel = (mup > 0.9) & (chroma_span >= 38.0)
    lo_med = np.median(patch[lo_med_sel], axis=0) if lo_med_sel.any() else np.median(patch[mlo > 0.9], axis=0)
    up_med = np.median(patch[up_med_sel], axis=0) if up_med_sel.any() else np.median(patch[mup > 0.9], axis=0)
    lip_gain = np.clip(0.95 * lo_med / np.maximum(up_med, 1.0), 1.0, 1.28)
    print('lips: upper', up_med.round(), 'lower', lo_med.round(), 'gain', lip_gain.round(2))
    up_gain_gate = sstep(150.0, 98.0, patch.mean(-1)) * sstep(0.05, 0.45, lt - b)
    patch = patch * (1.0 + (lip_gain - 1.0)[None, None, :] * (m_up_soft * up_gain_gate)[..., None])

    # Original baked photo mouth opening borders: any pixel inside the old opening that now sits inside the
    # flattened/tightened m_uplip or m_lolip is guaranteed old baked teeth/cavity and must be cleanly replaced
    # with true lip color sampled strictly outside the old opening!
    old_ou = sym([(0, -20.15), (2, -20.10), (4, -20.05), (6, -20.12), (8, -20.38), (10, -20.95), (12, -22.15), (13.2, -23.10), (14.2, -24.20), (16, -24.30)])(a)
    old_ol = sym([(0, -25.18), (4, -25.14), (8, -25.05), (10, -24.98), (12, -24.88), (13.2, -24.75), (14.2, -24.20), (16, -23.50)])(a)

    # Heal baked dark double-crease AND 100% of exposed old teeth/cavity inside the lowered m_uplip
    up_h = np.maximum(lt - ou, 0.35)
    up_frac = (b - ou) / up_h
    up_lum = patch.mean(-1)
    up_chroma = patch.max(-1) - patch.min(-1)
    up_true_lip = (mup > 0.65) & (b > old_ou + 0.20) & (up_chroma >= 35.0)
    if not up_true_lip.any():
        up_true_lip = (mup > 0.75) & (up_frac > 0.55)
    up_ref_lum = float(np.median(up_lum[up_true_lip])) if up_true_lip.any() else float(np.median(up_lum[mup > 0.9]))
    up_clean = (up_true_lip & (up_lum >= 0.78 * up_ref_lum)).astype(np.float32)
    up_fill = nc_local(patch, up_clean, 1.15)
    up_broad = nc_local(patch, mup, 0.38)
    up_detail = patch - up_broad
    up_old_zone = sstep(0.35, -0.10, b - old_ou)
    tooth_bleed = np.maximum(up_old_zone, sstep(48.0, 28.0, up_chroma) * sstep(110.0, 150.0, up_lum))
    cavity_dark = sstep(0.84, 0.58, up_lum / max(up_ref_lum, 1.0))
    detail_keep = (1.0 - np.clip(tooth_bleed + cavity_dark, 0.0, 1.0))[..., None]
    up_target = up_fill * (0.88 + 0.12 * sstep(0.0, 0.55, up_frac))[..., None] + up_detail * (0.55 * detail_keep)
    dark_groove = sstep(0.98, 0.72, up_broad.mean(-1) / np.maximum(up_fill.mean(-1), 1.0))
    low_zone = m_up_soft * sstep(0.68, 0.08, up_frac)
    w_groove = np.clip((0.92 * dark_groove + 0.25) * low_zone, 0.0, 0.94)
    m_up_inner = sstep(-0.58, 0.58, lt - b) * sstep(-0.14, 0.02, b - ou) * sstep(15.2, 12.2, aa)
    w_bleed = np.clip(np.maximum(tooth_bleed, cavity_dark) * m_up_inner, 0.0, 1.0)
    w_heal = np.maximum(w_groove, w_bleed)[..., None]
    patch = patch * (1.0 - w_heal) + up_target * w_heal

    # Heal 100% of exposed old teeth/cavity inside the raised top band of m_lolip
    lo_lum = patch.mean(-1)
    lo_chroma = patch.max(-1) - patch.min(-1)
    lo_true_lip = (mlo > 0.8) & (b < old_ol - 0.25) & (lo_chroma >= 35.0)
    if not lo_true_lip.any():
        lo_true_lip = (mlo > 0.85) & ((ol - b) > 0.9)
    lo_ref_lum = float(np.median(lo_lum[lo_true_lip])) if lo_true_lip.any() else float(np.median(lo_lum[mlo > 0.9]))
    lo_clean = (lo_true_lip & (lo_lum >= 0.78 * lo_ref_lum)).astype(np.float32)
    lo_fill = nc_local(patch, lo_clean, 0.95)
    lo_old_zone = sstep(-0.40, 0.08, b - old_ol)
    lo_rim_band = sstep(-0.10, 0.02, ol - b) * sstep(1.35, 0.35, ol - b) * imx
    lo_dark_notch = sstep(0.88, 0.55, lo_lum / np.maximum(lo_fill.mean(-1), 1.0))
    lo_tooth_bleed = np.maximum(lo_old_zone, sstep(48.0, 28.0, lo_chroma) * sstep(110.0, 150.0, lo_lum))
    w_lofix = np.clip(lo_rim_band * np.maximum(0.92 * lo_dark_notch, lo_tooth_bleed), 0.0, 1.0)[..., None]
    patch = patch * (1.0 - w_lofix) + lo_fill * w_lofix

    # Kill baked lower-lip specular bar (compress bright glare above 1.04 * clean lower-lip median)
    lo_glare_sel = (mlo > 0.85) & ((patch.max(-1) - patch.min(-1)) >= 38.0)
    lo_lum_med = float(np.median(patch[lo_glare_sel].mean(-1))) if lo_glare_sel.any() else float(np.median(patch[mlo > 0.85].mean(-1)))
    cur_lum = patch.mean(-1, keepdims=True)
    excess = np.clip(cur_lum - 1.04 * lo_lum_med, 0.0, None)
    glare_scale = (cur_lum - 0.75 * excess) / np.maximum(cur_lum, 1.0)
    patch = patch * (1.0 - m_lo_soft[..., None] + m_lo_soft[..., None] * glare_scale)

    # Cohesive dusty-rose lip tint with compressed luminance across both lips
    lip_lum = patch.mean(-1, keepdims=True) / 255.0
    rose_base = np.array([186, 120, 114], np.float32)[None, None, :]
    rose_lip = rose_base * np.clip(lip_lum * 1.12 + 0.24, 0.64, 1.02)
    w_rose = (0.46 * m_up_soft + 0.44 * m_lo_soft)[..., None]
    patch = patch * (1.0 - w_rose) + rose_lip * w_rose

    # Softly remove dark vermilion outline around lip_top, wider mentolabial shadow below lip_bot, and pinched mouth corners
    edge_top = np.exp(-((b - lt) / 0.50) ** 2) * sstep(15.6, 12.2, aa)
    edge_bot = np.exp(-((b - (lb - 0.35)) / 0.85) ** 2) * sstep(15.0, 11.0, aa)
    corner_z = np.exp(-(((aa - 14.5) / 1.35) ** 2 + ((b + 23.8) / 1.05) ** 2))
    lum = patch.mean(-1)
    sl = blur(lum, 1.3)
    skin_fill = nc_local(patch, msk, 1.2)
    dark_line = np.clip((sl - lum) / np.maximum(sl, 1.0), 0.0, 0.55) * 2.15
    sf_lum = skin_fill.mean(-1)
    dark_bot = np.clip((sf_lum - lum) / np.maximum(sf_lum, 1.0), 0.0, 0.55) * 2.15
    wl = np.clip((edge_top * 0.68 + corner_z * 0.95) * dark_line + edge_bot * 0.74 * dark_bot * (1.0 - 0.65 * mlo), 0.0, 1.0)[..., None] * wf[..., None]
    patch = patch * (1.0 - wl * 0.76) + skin_fill * (wl * 0.76)

    # Enforce ladyLuckSkin = 1.0 smoothly across all lips (eliminates dark brown saturation-dropout ring)
    m_lips_guard = np.clip(m_up_soft + m_lo_soft, 0.0, 1.0) * (1.0 - mop)
    r_c, g_c, b_c = patch[..., 0], patch[..., 1], patch[..., 2]
    b_safe = np.maximum(b_c, 0.59 * r_c)
    g_safe = np.maximum(g_c, b_safe + 4.5)
    safe_rgb = np.stack([r_c, g_safe, b_safe], axis=-1)
    mg = sstep(0.08, 0.35, m_lips_guard)[..., None]
    patch = patch * (1.0 - mg) + safe_rgb * mg

    out[y0:y1, x0:x1] = patch
    return out

out = polish_lips(out)

gain_only = np.exp(gain_log)  # skin shading gain (for the lead's own compose)

# ---------------------------------------------------------------- 3. mouth repaint (reference-matched teeth & cavity)
def paint_mouth(out):
    """
    Photorealistic reference-matched teeth & mouth interior for Lady Luck (self-contained, SS=3):
      - 10 natural ovoid-sculpted pearl-ivory upper teeth (8 main visible + 2 shadowed corner premolars),
        with 3D cylindrical-arch foreshortening compensation so front-view proportions match reference-face.jpg.
      - Warm subsurface enamel optics: rosy-amber cervical neck blend into tiny shadowed pink papillae,
        soft pearl-ivory mid-body sheen, subtle translucent incisal tip, delicate warm contact creases.
      - Snug, subtle, warm out-of-focus lower teeth peek tucked right behind the upper incisors.
      - Smooth warm dark buccal corridors framing the smile (zero pink leaks, zero fangs, zero black seams).
    Uses a dedicated local RNG so paint_eye()'s global rng sequence remains 100% bit-for-bit identical.
    """
    mrng = np.random.default_rng(19)
    SS = 3
    a0, a1, b0, b1 = -15.5, 15.5, -26.2, -19.0
    x0, x1 = int((a0 + 51.5) / 103 * N), int((a1 + 51.5) / 103 * N)
    y0, y1 = int((47.5 - b1) / 106 * N), int((47.5 - b0) / 106 * N)
    W, H = (x1 - x0) * SS, (y1 - y0) * SS

    a_1d = ((x0 + (np.arange(W) + 0.5) / SS) / N * 103 - 51.5).astype(np.float32)
    b_1d = (47.5 - (y0 + (np.arange(H) + 0.5) / SS) / N * 106).astype(np.float32)
    a = a_1d[None, :].repeat(H, 0)
    b = b_1d[:, None].repeat(W, 1)
    aa = np.abs(a)

    U = open_up(a)
    L = open_lo(a)
    open_h = np.maximum(U - L, 0.16)
    s = (U - b) / open_h   # 0 at upper lip inner edge, 1 at lower lip inner edge

    # Smooth horizontal arch lighting envelope (front bright -> curving premolars -> warm dark buccal corners)
    arch_light = 1.0 - 0.92 * (sstep(4.0, 11.8, aa) ** 1.38)

    # 1. Warm mouth cavity background (softer warm shadow so lower edge never looks like a black trench)
    cav_center = np.array([112, 68, 60], np.float32)[None, None, :]
    cav_corner = np.array([34, 17, 15], np.float32)[None, None, :]
    t_cor = sstep(5.0, 11.4, aa)[..., None]
    canvas = cav_center * (1.0 - t_cor) + cav_corner * t_cor

    # 2. Snug warm soft-focus lower teeth peek tucked immediately behind upper incisal edges
    lo_seams = [0.0, 2.00, 4.00, 6.00, 7.80]
    lo_enamel = np.array([170, 136, 122], np.float32)[None, None, :]
    lo_col = np.zeros((H, W, 3), np.float32)
    lo_wsum = np.zeros((H, W), np.float32)
    lo_alpha = np.zeros((H, W), np.float32)

    s_lo_top0 = 0.855
    for side in (-1.0, 1.0):
        for idx in range(len(lo_seams) - 1):
            ain, aout = lo_seams[idx], lo_seams[idx + 1]
            lo_a, hi_a = sorted([side * (ain - 0.45), side * (aout + 0.45)])
            c0 = max(0, int(np.searchsorted(a_1d, lo_a)))
            c1 = min(W, int(np.searchsorted(a_1d, hi_a)))
            if c1 <= c0:
                continue
            as_ = a[:, c0:c1] * side
            ss = s[:, c0:c1]
            aas = aa[:, c0:c1]
            ac = 0.5 * (ain + aout) + 0.04 * side * ((idx % 2) - 0.5)
            hw = 0.5 * (aout - ain)
            tx = (as_ - ac) / hw
            s_top_lo = s_lo_top0 - 0.015 * idx + 0.045 * (tx ** 2)
            mx = sstep(1.08, 0.72, np.abs(tx))
            my = sstep(s_top_lo - 0.04, s_top_lo + 0.05, ss) * sstep(1.18, 0.96, ss)
            mt = mx * my
            barrel = 0.90 + 0.10 * np.sqrt(np.clip(1.0 - 0.50 * tx ** 2, 0.2, 1.0))
            fade_lat = 1.0 - 0.78 * sstep(1.5, 7.4, aas)
            sh_ov = 0.76 + 0.24 * sstep(s_top_lo, s_top_lo + 0.10, ss)
            sh_bot = 1.0 - 0.18 * sstep(0.92, 1.06, ss)
            tcol = lo_enamel * (barrel * fade_lat * sh_ov * sh_bot)[..., None]
            lo_col[:, c0:c1] += tcol * mt[..., None]
            lo_wsum[:, c0:c1] += mt
            lo_alpha[:, c0:c1] = np.maximum(lo_alpha[:, c0:c1], mt)

    lo_valid = lo_wsum > 1e-4
    lo_col[lo_valid] /= lo_wsum[lo_valid, None]
    lo_col = cv2.GaussianBlur(lo_col, (0, 0), SS * 1.65)
    lo_alpha = cv2.GaussianBlur(lo_alpha, (0, 0), SS * 1.20) * 0.88
    canvas = canvas * (1.0 - lo_alpha[..., None]) + lo_col * lo_alpha[..., None]

    # 3. Soft shadowed dusty-pink gingiva (tiny papillae tucked under upper lip shadow)
    gum_lit = np.array([148, 82, 74], np.float32)[None, None, :]
    gum_dark = np.array([68, 32, 27], np.float32)[None, None, :]
    gum_col = gum_lit * arch_light[..., None] + gum_dark * (1.0 - arch_light[..., None])
    gum_col *= (1.0 - 0.24 * sstep(0.10, 0.36, s))[..., None]
    m_gum = sstep(0.40, 0.20, s) * sstep(11.0, 7.8, aa)
    canvas = canvas * (1.0 - m_gum[..., None]) + gum_col * m_gum[..., None]

    # 4. 10 sculpted ovoid upper teeth (5 per side) matched pixel-for-pixel to reference-face.jpg:
    #    (a_in, a_out, s_top, s_bot, dome_arch, bot_curve, bot_pow, taper_top, tilt, bright, warm_rgb, zshift)
    upper_teeth_spec = [
        # 0: Central incisor — snug down to lower lip, compact ovoid-shield, flat-convex bottom
        (0.00,  3.22, 0.068, 0.925, 0.25, 0.036, 3.0, 0.14,  0.02, 1.00, (1.000, 1.000, 1.000),  0.10),
        # 1: Lateral incisor — neat, slightly shorter, softly rounded ovoid bottom
        (3.22,  5.48, 0.085, 0.892, 0.26, 0.085, 2.3, 0.17,  0.07, 0.96, (0.998, 0.992, 0.984),  0.08),
        # 2: Canine — soft feminine rounded-oval cusp (never a fang!), hugging lower lip smoothly
        (5.48,  7.60, 0.068, 0.885, 0.27, 0.130, 2.0, 0.19,  0.09, 0.88, (1.006, 0.978, 0.938),  0.06),
        # 3: 1st Premolar — smoothly ascending smile arc, warmer receding tone
        (7.60,  9.55, 0.088, 0.852, 0.25, 0.125, 2.1, 0.18,  0.08, 0.68, (1.004, 0.938, 0.875),  0.04),
        # 4: 2nd Premolar — dim warm corner tooth receding smoothly into dark buccal shadow
        (9.55, 11.20, 0.125, 0.812, 0.23, 0.120, 2.1, 0.17,  0.06, 0.36, (0.975, 0.855, 0.775),  0.02),
    ]

    enamel_mid = np.array([211, 202, 187], np.float32)[None, None, :]
    noise_hi = mrng.normal(0, 1, (H // 2, W // 2)).astype(np.float32)
    noise_hi = cv2.GaussianBlur(noise_hi, (0, 0), 1.6)
    noise_hi = cv2.resize(noise_hi, (W, H), interpolation=cv2.INTER_LINEAR)
    noise_hi /= (noise_hi.std() + 1e-6)

    teeth_col = np.zeros((H, W, 3), np.float32)
    teeth_alpha = np.zeros((H, W), np.float32)
    teeth_wsum = np.zeros((H, W), np.float32)
    seam_shadow = np.ones((H, W), np.float32)

    for side in (-1.0, 1.0):
        for idx, (ain, aout, s_top, s_bot, dome_arch, bot_curve, bot_pow, taper_top, tilt, bright, warm, zshift) in enumerate(upper_teeth_spec):
            lo_a, hi_a = sorted([side * (ain - 0.5), side * (aout + 0.5)])
            c0 = max(0, int(np.searchsorted(a_1d, lo_a)))
            c1 = min(W, int(np.searchsorted(a_1d, hi_a)))
            if c1 <= c0:
                continue

            as_ = a[:, c0:c1] * side
            ss = s[:, c0:c1]
            al_s = arch_light[:, c0:c1]
            nh_s = noise_hi[:, c0:c1]

            ac = 0.5 * (ain + aout)
            hw = 0.5 * (aout - ain)
            s_bot_j = s_bot + 0.005 * side * ((idx % 2) * 2 - 1)

            ty_approx = np.clip((ss - s_top) / max(s_bot_j - s_top, 0.1), -0.3, 1.3)
            tx = (as_ - ac) / hw + tilt * (ty_approx - 0.55)

            tx_z = np.clip((tx - zshift) / np.where(tx >= zshift, 1.0 - zshift, 1.0 + zshift), -1.3, 1.3)
            y_top = s_top + dome_arch * (s_bot_j - s_top) * (np.abs(tx_z) ** 1.85)

            tx_b = np.where(tx > 0, tx * (1.07 if idx <= 1 else 1.02), tx)
            y_bot = s_bot_j - bot_curve * (s_bot_j - s_top) * (np.abs(tx_b) ** bot_pow)

            th = np.maximum(y_bot - y_top, 0.08)
            ty = (ss - y_top) / th

            top_taper = taper_top * (np.clip(1.0 - ty / 0.44, 0.0, 1.0) ** 1.75)
            bot_round = (0.14 if idx == 0 else (0.19 if idx == 1 else 0.23)) * (np.clip((ty - 0.72) / 0.28, 0.0, 1.0) ** 2.0)
            half_lim = 1.005 - top_taper - bot_round

            mx = sstep(half_lim + 0.070, half_lim - 0.055, np.abs(tx))
            my_top = sstep(-0.085, 0.115, ty)
            my_bot = sstep(1.055, 0.935, ty)
            mt = (mx * my_top * my_bot).astype(np.float32)

            barrel = np.sqrt(np.clip(1.0 - 0.55 * (tx ** 2), 0.22, 1.0))
            sh_x = 0.87 + 0.15 * barrel
            lobes = 1.0 + (0.010 if idx <= 1 else 0.005) * np.cos(tx * np.pi * 2.4) * sstep(0.08, 0.35, ty) * sstep(1.0, 0.75, ty)

            cerv_t = sstep(0.38, 0.0, ty)[..., None]
            inc_t = sstep(0.79, 1.0, ty)[..., None]
            cerv_tint = np.array([0.925, 0.845, 0.780], np.float32)[None, None, :]
            inc_tint = np.array([0.928, 0.912, 0.906], np.float32)[None, None, :]
            v_tint = (1.0 - cerv_t) + cerv_t * cerv_tint
            v_tint = v_tint * (1.0 - inc_t) + inc_tint * inc_t

            sheen = np.exp(-(((ty - 0.47) / 0.24) ** 2 + ((tx + 0.06 * side) / 0.58) ** 2))
            sheen_amp = 0.052 if idx <= 1 else (0.032 if idx == 2 else 0.012)

            edge_warm = sstep(0.52, 1.0, np.abs(tx))[..., None]
            contact_tint = np.array([0.985, 0.932, 0.878], np.float32)[None, None, :]
            c_tint = (1.0 - edge_warm) + edge_warm * contact_tint

            warm_arr = np.array(warm, np.float32)[None, None, :]
            tooth_rgb = enamel_mid * warm_arr * v_tint * c_tint
            tooth_rgb *= (sh_x * lobes * (bright * 0.62 + al_s * 0.38))[..., None]
            tooth_rgb += (sheen * sheen_amp * 255.0 * bright)[..., None] * np.array([1.0, 0.985, 0.96], np.float32)[None, None, :]
            tooth_rgb += (nh_s * 1.5)[..., None]

            teeth_col[:, c0:c1] += tooth_rgb * mt[..., None]
            teeth_wsum[:, c0:c1] += mt
            teeth_alpha[:, c0:c1] = np.clip(teeth_alpha[:, c0:c1] + mt - teeth_alpha[:, c0:c1] * mt, 0.0, 1.0)

            seam_env = np.exp(-((np.abs(tx) - 1.0) / 0.12) ** 2) * sstep(0.05, 0.25, ty) * sstep(1.02, 0.82, ty)
            seam_depth = 0.095 if idx == 0 else 0.115
            seam_shadow[:, c0:c1] = np.minimum(seam_shadow[:, c0:c1], 1.0 - seam_depth * seam_env)

    # Soft warm midline contact valley between central incisors (zero black vertical stripe)
    c_mid0 = max(0, int(np.searchsorted(a_1d, -0.9)))
    c_mid1 = min(W, int(np.searchsorted(a_1d, 0.9)))
    mid_seam = np.exp(-((a[:, c_mid0:c_mid1] / 0.20) ** 2)) * sstep(0.14, 0.30, s[:, c_mid0:c_mid1]) * sstep(0.85, 0.72, s[:, c_mid0:c_mid1])
    seam_shadow[:, c_mid0:c_mid1] = np.minimum(seam_shadow[:, c_mid0:c_mid1], 1.0 - 0.095 * mid_seam)

    tvalid = teeth_wsum > 1e-4
    teeth_col[tvalid] /= teeth_wsum[tvalid, None]
    seam_tint = np.stack([0.98 + 0.02 * seam_shadow, 0.90 + 0.10 * seam_shadow, 0.83 + 0.17 * seam_shadow], axis=-1)
    teeth_col *= seam_shadow[..., None] * seam_tint

    # Soft warm cast shadow directly beneath upper teeth onto lower teeth / cavity
    shift_px = int(round(SS * 3.0 * N / 2048.0))
    if shift_px > 0 and shift_px < H:
        cast_sh = np.zeros_like(teeth_alpha)
        cast_sh[shift_px:, :] = teeth_alpha[:-shift_px, :]
        cast_sh = cv2.GaussianBlur(cast_sh, (0, 0), SS * 1.45)
        canvas *= (1.0 - 0.20 * cast_sh * (1.0 - teeth_alpha))[..., None]

    canvas = canvas * (1.0 - teeth_alpha[..., None]) + teeth_col * teeth_alpha[..., None]

    # 5. Upper-lip cast shadow (with tight contact AO directly under lip overhang) & warm buccal corridors
    du_pos = np.clip(U - b, 0.0, None)
    up_sh = np.exp(-((du_pos / 0.62) ** 1.25))
    up_ao = np.exp(-((du_pos / 0.19) ** 2.0))
    up_sh_rgb = np.stack([
        1.0 - 0.28 * up_sh - 0.24 * up_ao,
        1.0 - 0.39 * up_sh - 0.28 * up_ao,
        1.0 - 0.44 * up_sh - 0.30 * up_ao,
    ], axis=-1)
    canvas *= np.clip(up_sh_rgb, 0.22, 1.0)

    dl_pos = np.clip(b - L, 0.0, None)
    lo_sh = np.exp(-((dl_pos / 0.22) ** 1.3))
    canvas *= (1.0 - 0.10 * lo_sh)[..., None]

    buccal = sstep(9.5, 12.6, aa)
    canvas = canvas * (1.0 - 0.90 * buccal[..., None]) + np.array([30, 15, 13], np.float32)[None, None, :] * (0.90 * buccal[..., None])

    # Creamy photographic lens MTF softness matching reference-face.jpg
    canvas = cv2.GaussianBlur(canvas, (0, 0), SS * 0.72 * N / 2048.0)

    small_mouth = cv2.resize(canvas, (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA)
    small_mouth += mrng.normal(0, 0.75, small_mouth.shape).astype(np.float32)

    a_nat = A[y0:y1, x0:x1]
    b_nat = B[y0:y1, x0:x1]
    m_comp = (sstep(-0.12, 0.10, open_up(a_nat) - b_nat) *
              sstep(-0.12, 0.10, b_nat - open_lo(a_nat)) *
              sstep(-0.14, 0.12, MOUTH_HALF - np.abs(a_nat))).astype(np.float32)[..., None]
    out[y0:y1, x0:x1] = out[y0:y1, x0:x1] * (1.0 - m_comp) + small_mouth * m_comp

    # 6. Wet inner lip rim shading (for 3D inner lip walls) & corner shadow cleanup (ROI-scoped)
    dl_out = open_lo(A) - B
    inner_lo = sstep(0.45, 0.0, dl_out) * sstep(-0.04, 0.05, dl_out) * in_mouth_x
    out *= (1.0 - 0.20 * inner_lo)[..., None]

    du_out = B - open_up(A)
    inner_up = sstep(0.35, 0.0, du_out) * sstep(-0.04, 0.05, du_out) * in_mouth_x
    out *= (1.0 - 0.12 * inner_up)[..., None]

    cx0_, cx1_ = int((-17.5 + 51.5) / 103 * N), int((17.5 + 51.5) / 103 * N)
    cy0_, cy1_ = int((47.5 - (-20.0)) / 106 * N), int((47.5 - (-28.0)) / 106 * N)
    p_c = out[cy0_:cy1_, cx0_:cx1_]
    a_c, b_c = A[cy0_:cy1_, cx0_:cx1_], B[cy0_:cy1_, cx0_:cx1_]
    lum_c = p_c.mean(-1)
    skv = ((m_skin[cy0_:cy1_, cx0_:cx1_] > 0.5) & (lum_c > 120)).astype(np.float32)
    w_sk = blur(skv, 0.85)
    sk_fill = np.empty_like(p_c)
    for k in range(3):
        sk_fill[..., k] = blur(p_c[..., k] * skv, 0.85) / np.maximum(w_sk, 1e-4)
    cz = np.exp(-(((np.abs(a_c) - 14.9) / 1.15) ** 2 + ((b_c + 23.8) / 1.0) ** 2)) * sstep(MOUTH_HALF - 0.15, MOUTH_HALF + 0.35, np.abs(a_c))
    wl3 = (np.clip(cz * 2.0, 0.0, 1.0) * sstep(0.96, 0.72, lum_c / np.maximum(sk_fill.mean(-1), 1.0)) * 0.85)[..., None]
    out[cy0_:cy1_, cx0_:cx1_] = p_c * (1.0 - wl3) + sk_fill * wl3
    return out

if '--no-teeth' not in flags:
    out = paint_mouth(out)

# ---------------------------------------------------------------- 4. eye repaint (sclera, iris, lash line)
def paint_eye(out, side):
    SS = 3
    al0, al1, b0, b1 = 6.0, 22.0, 2.5, 9.6
    if side > 0:
        a0, a1 = al0, al1
    else:
        a0, a1 = -al1 + EYE_R_SHIFT, -al0 + EYE_R_SHIFT
    x0, x1 = int((a0 + 51.5) / 103 * N), int((a1 + 51.5) / 103 * N)
    y0, y1 = int((47.5 - b1) / 106 * N), int((47.5 - b0) / 106 * N)
    W, H = (x1 - x0) * SS, (y1 - y0) * SS
    a = ((x0 + (np.arange(W) + 0.5) / SS) / N * 103 - 51.5)[None, :].repeat(H, 0).astype(np.float32)
    b = (47.5 - (y0 + (np.arange(H) + 0.5) / SS) / N * 106)[:, None].repeat(W, 1).astype(np.float32)
    al = a if side > 0 else (-a + EYE_R_SHIFT)
    ac = np.clip(al, EYE_IN, EYE_OUT)
    up, lo = _up(ac).astype(np.float32), _lo(ac).astype(np.float32)
    tcorner = (al - EYE_IN) / (EYE_OUT - EYE_IN)          # 0 inner .. 1 outer
    # sclera
    scl = np.empty((H, W, 3), np.float32); scl[:] = np.array([196, 186, 180], np.float32)
    warm = np.array([198, 160, 148], np.float32)
    wc = np.clip(sstep(0.30, 0.0, tcorner) * 0.85 + sstep(0.72, 1.0, tcorner) * 0.6, 0, 1)[..., None]
    scl = scl * (1 - wc) + warm * wc
    # veins: a few thin wandering lines from both corners
    vein = np.zeros((H, W), np.float32)
    for i in range(9):
        from_inner = i % 2 == 0
        px_ = (EYE_IN + 0.5 if from_inner else EYE_OUT - 0.6)
        py_ = 4.9 + rng.uniform(-0.2, 0.9)
        ang = rng.uniform(-0.4, 0.4) + (0 if from_inner else np.pi)
        pts = []
        for s in range(60):
            pts.append((px_, py_))
            ang += rng.normal(0, 0.22)
            px_ += np.cos(ang) * 0.06; py_ += np.sin(ang) * 0.06
        if side < 0:
            pts = [(-(p[0]) + EYE_R_SHIFT, p[1]) for p in pts]
        poly = np.array([[((p[0] + 51.5) / 103 * N - x0) * SS, ((47.5 - p[1]) / 106 * N - y0) * SS] for p in pts], np.float32)
        layer = np.zeros((H, W), np.float32)
        cv2.polylines(layer, [poly.astype(np.int32)], False, 1.0, 1, cv2.LINE_AA)
        vein = np.maximum(vein, layer * rng.uniform(0.35, 0.9))
    vein = cv2.GaussianBlur(vein, (0, 0), SS * 0.7)
    scl = scl * (1 - 0.22 * vein[..., None]) + np.array([196, 120, 112], np.float32) * 0.22 * vein[..., None]
    # caruncle (pink inner corner)
    car = np.exp(-(((al - (EYE_IN + 0.45)) / 0.42) ** 2 + ((b - 4.85) / 0.3) ** 2))[..., None]
    scl = scl * (1 - 0.8 * car) + np.array([200, 128, 118], np.float32) * 0.8 * car
    # eyeball roundness: a little darker toward both corners
    scl *= (1 - 0.24 * np.abs(2 * tcorner - 1) ** 1.6)[..., None]
    # iris
    ia, ib, ir = IRIS['a'], IRIS['b'], IRIS['r']
    dx, dy = (al - ia), (b - ib)
    rr = np.hypot(dx, dy) / ir
    th = np.arctan2(dy, dx)
    # fibres: angular noise stretched along the radius
    nt = 720
    f1 = gaussian_filter1d(rng.normal(0, 1, nt).astype(np.float32), 2.2, mode='wrap')
    f2 = gaussian_filter1d(rng.normal(0, 1, nt).astype(np.float32), 5, mode='wrap')
    ti = ((th + np.pi) / (2 * np.pi) * nt).astype(np.int32) % nt
    ti2 = (((th + np.pi) / (2 * np.pi) * nt) + rr * 25).astype(np.int32) % nt
    fib = f1[ti] / (f1.std() + 1e-6) * 0.35 + f2[ti2] / (f2.std() + 1e-6) * 0.65
    c_in = np.array([126, 94, 50], np.float32)     # amber-hazel collarette round the pupil
    c_mid = np.array([110, 98, 64], np.float32)    # muted green-grey body
    c_out = np.array([82, 76, 52], np.float32)
    c_limb = np.array([44, 40, 32], np.float32)
    t1 = sstep(0.34, 0.60, rr + 0.05 * fib)[..., None]
    t2 = sstep(0.55, 0.88, rr)[..., None]
    t3 = sstep(0.80, 1.0, rr)[..., None]
    iris = (c_in * (1 - t1) + c_mid * t1)
    iris = iris * (1 - t2) + c_out * t2
    iris *= (1 + 0.13 * fib * sstep(0.3, 0.45, rr) * (1 - 0.6 * t3[..., 0]))[..., None]
    iris = iris * (1 - 0.8 * t3) + c_limb * 0.8 * t3
    pupil = sstep(0.37, 0.32, rr)[..., None]
    iris = iris * (1 - pupil) + np.array([14, 11, 10], np.float32) * pupil
    m_iris = sstep(1.03, 0.95, rr)[..., None]
    eye = scl * (1 - m_iris) + iris * m_iris
    # shadow of the upper lid and lashes on the ball (soft, wide), light one from the lower lid
    lid = np.exp(-np.clip(up - b, 0, None) / 0.55)
    eye *= (1 - 0.62 * lid)[..., None]
    eye *= (1 - 0.14 * np.exp(-np.clip(b - lo, 0, None) / 0.3))[..., None]
    # catchlight (photo side: up and toward her right) + faint lower bounce
    ca_ = ia - 0.62 * side * (1 if side > 0 else -1)   # same screen side for both eyes
    hl = np.exp(-(((al - (ia - 0.35 if side > 0 else ia + 0.35)) / 0.24) ** 2 + ((b - (ib + 0.82)) / 0.19) ** 2))
    hl = np.clip(hl * 1.5, 0, 1)[..., None] * 0.85
    eye = eye * (1 - hl) + np.array([250, 250, 246], np.float32) * hl
    eye = cv2.GaussianBlur(eye, (0, 0), SS * 0.75 * N / 2048)
    # composite into the aperture
    m_ap = (sstep(-0.10, 0.10, up - b) * sstep(-0.08, 0.08, b - lo) * sstep(EYE_IN - 0.1, EYE_IN + 0.15, al) * sstep(-0.1, 0.15, EYE_OUT - al))[..., None]
    patch = cv2.resize(out[y0:y1, x0:x1], (W, H), interpolation=cv2.INTER_CUBIC)
    res = patch * (1 - m_ap) + eye * m_ap
    # lash line: dark band on the upper lid edge, thicker to the outer side, plus short lashes
    lash_c = np.array([44, 28, 24], np.float32)
    thick = 0.16 + 0.20 * sstep(0.25, 0.9, tcorner)
    band = np.exp(-(np.clip(b - up, 0, None) / thick) ** 2) * sstep(-0.12, 0.0, b - up + 0.1)
    band *= sstep(0.02, 0.14, tcorner) * sstep(1.02, 0.94, tcorner)
    lashes = np.zeros((H, W), np.float32)
    for i in range(46):
        tl = rng.uniform(0.10, 0.99)
        a_l = EYE_IN + tl * (EYE_OUT - EYE_IN)
        b_l = float(_up(a_l))
        length = rng.uniform(0.35, 0.75) * (0.55 + 0.75 * tl)
        ang = np.pi / 2 - (tl - 0.35) * 1.5 + rng.normal(0, 0.12)   # fan outward
        pts = []
        for s in np.linspace(0, 1, 8):
            pts.append((a_l + np.cos(ang - 0.5 * s) * length * s, b_l + np.sin(ang - 0.5 * s) * length * s))
        if side < 0:
            pts = [(-(p[0]) + EYE_R_SHIFT, p[1]) for p in pts]
        poly = np.array([[((p[0] + 51.5) / 103 * N - x0) * SS, ((47.5 - p[1]) / 106 * N - y0) * SS] for p in pts], np.float32)
        cv2.polylines(lashes, [poly.astype(np.int32)], False, float(rng.uniform(0.45, 0.8)), max(1, int(SS * 0.6)), cv2.LINE_AA)
    lashes = cv2.GaussianBlur(lashes, (0, 0), SS * 0.5)
    lower = 0.30 * np.exp(-((b - (lo - 0.07)) / 0.10) ** 2) * sstep(0.35, 0.7, tcorner) * sstep(1.0, 0.92, tcorner)
    la = np.clip(band * 0.85 + lashes * 0.6 + lower, 0, 0.92)[..., None]
    res = res * (1 - la) + lash_c * la
    small = cv2.resize(res, (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA)
    small += rng.normal(0, 1.0, small.shape).astype(np.float32)
    out[y0:y1, x0:x1] = small
    return out

def kill_tear_blobs(out):
    """white specular blobs by the inner corners (they show as white specks on the 3D head)"""
    u8 = np.clip(out, 0, 255).astype(np.uint8)
    mn = out.min(-1); mx = out.max(-1)
    near = np.zeros((N, N), bool)
    for side in (1, -1):
        al = eye_local(side)
        near |= (np.hypot(al - 8.2, (B - 4.3) * 1.3) < 2.6)
    blob = near & (mn > 150) & ((mx - mn) < 70) & (m_eye < 0.2)
    lum = out.mean(-1); loc = blur(lum, 0.8)
    blob |= near & (lum > loc * 1.22) & (m_eye < 0.2)
    blob = cv2.dilate(blob.astype(np.uint8), np.ones((7, 7), np.uint8))
    if blob.sum():
        fixed = cv2.inpaint(u8[:, :, ::-1].copy(), blob, 6, cv2.INPAINT_TELEA)[:, :, ::-1].astype(np.float32)
        bm = blur(blob.astype(np.float32), 0.08)[..., None]
        out = out * (1 - bm) + fixed * bm
    print('tear blobs px', int(blob.sum()))
    return out

if '--no-eyes' not in flags:
    out = kill_tear_blobs(out)
    out = paint_eye(out, 1)
    out = paint_eye(out, -1)

# ---------------------------------------------------------------- save
def save_rgb(path, x):
    cv2.imwrite(path, np.clip(x + 0.5, 0, 255).astype(np.uint8)[:, :, ::-1])
save_rgb(os.path.join(OUT, 'face_color_delit.png'), out)
cv2.imwrite(os.path.join(OUT, 'delight_gain.png'), np.clip(gain_only * 16384, 0, 65535).astype(np.uint16)[:, :, ::-1])
for name, m in dict(skin=m_skin, lips=m_lips, uplip=m_uplip, lolip=m_lolip, teeth=m_open, eye=m_eye, brow=m_brow, face=w_face, hair=m_hair).items():
    cv2.imwrite(os.path.join(OUT, f'mask_{name}.png'), np.clip(m * 255, 0, 255).astype(np.uint8))

# numbers: region means before / after (sRGB)
def reg(x, a_, b_, r=0.6):
    m = (np.abs(A - a_) < r) & (np.abs(B - b_) < r)
    return np.median(x[m], axis=0).round().astype(int).tolist()
print('region            before           after')
for n, p in dict(forehead=(0, 25), cheekL=(22, -8), cheekR=(-22, -8), chin=(0, -36), undernose=(0, -14.5), foldL=(13, -17), foldR=(-13, -17),
                 socketL=(8, 8), socketR=(-8, 8), browridge=(0, 12), nosebridge=(0, 0), uplip=(0, -19), lolip=(0, -26.8), neck=(0, -52), rimL=(44, 0), jaw=(30, -35)).items():
    print(f'{n:12s}', reg(img, *p), reg(out, *p))
print('saved', OUT)
