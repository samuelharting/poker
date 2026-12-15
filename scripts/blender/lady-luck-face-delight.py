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
MOUTH_HALF = 14.4
lip_top = sym([(0, -17.75), (2.5, -17.35), (5, -17.6), (8, -18.4), (10, -19.3), (12, -20.8), (13.5, -22.4), (14.3, -23.55), (16, -24.5)])
open_up = sym([(0, -21.0), (1.2, -20.9), (2.2, -20.35), (4, -20.2), (7, -20.1), (9, -20.4), (11, -21.2), (13, -22.6), (14, -23.35), (14.4, -23.9), (16, -24.1)])
open_lo = sym([(0, -25.1), (5, -25.0), (10, -24.9), (12.5, -24.75), (13.7, -24.6), (14.4, -23.9), (16, -23.5)])
lip_bot = sym([(0, -28.6), (5, -28.4), (8, -27.6), (10, -26.6), (12, -25.3), (14.3, -23.65), (16, -22.8)])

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
K_SHADOW, K_HIGH, K_CHROMA = 0.82, 0.35, 0.75  # share removed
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
    ref = np.array([212, 165, 148], np.float32) / 255
    refn = ref / ref.mean() * cur.mean()                 # hue only
    tone = 0.28 * np.log(refn / cur) + np.log(1.07)   # part of the hue shift, +7 % light
    print('tone: current', (cur * 255).round(), 'target', (np.exp(np.log(cur) + tone) * 255).round())
gain_log = corr + tone[None, None, :] * (w_face * (1 - m_open) * (1 - m_eye) * (1 - m_lips))[..., None]
out = np.exp(logI + gain_log) * 255.0

# upper lip: less dark and less brown (it carries the photo's shadow)
lo_med = np.median(out[m_lolip > 0.9], axis=0)
up_med = np.median(out[m_uplip > 0.9], axis=0)
lip_gain = np.clip(0.86 * lo_med / up_med, 1.0, 1.45)
print('lips: upper', up_med.round(), 'lower', lo_med.round(), 'gain', lip_gain.round(2))
out = out * (1 + (lip_gain - 1)[None, None, :] * m_uplip[..., None])
# soften the dark outline at the top edge of the upper lip and round the mouth corners
edge = np.exp(-((B - lip_top(A)) / 0.35) ** 2) * sstep(16, 13, np.abs(A))
corner = np.exp(-(((np.abs(A) - 14.6) / 1.3) ** 2 + ((B + 23.6) / 0.9) ** 2))
soft = blur(out, 0.35)
lum = out.mean(-1); sl = blur(lum, 1.2)
dark_line = np.clip((sl - lum) / np.maximum(sl, 1), 0, 0.5) * 2
wl = np.clip((edge * 0.35 + corner * 0.9) * dark_line, 0, 1)[..., None] * w_face[..., None]
skin_fill, _ = nc_blur(out, m_skin, 1.2)
out = out * (1 - wl * 0.6) + skin_fill * (wl * 0.6)

gain_only = np.exp(gain_log)  # skin shading gain (for the lead's own compose)

# ---------------------------------------------------------------- 3. mouth repaint (teeth, gums, dark corners)
def paint_mouth(out):
    SS = 3
    a0, a1, b0, b1 = -15.5, 15.5, -26.2, -19.0
    x0, x1 = int((a0 + 51.5) / 103 * N), int((a1 + 51.5) / 103 * N)
    y0, y1 = int((47.5 - b1) / 106 * N), int((47.5 - b0) / 106 * N)
    W, H = (x1 - x0) * SS, (y1 - y0) * SS
    a = ((x0 + (np.arange(W) + 0.5) / SS) / N * 103 - 51.5)[None, :].repeat(H, 0).astype(np.float32)
    b = (47.5 - (y0 + (np.arange(H) + 0.5) / SS) / N * 106)[:, None].repeat(W, 1).astype(np.float32)
    aa = np.abs(a)
    U, L = open_up(a), open_lo(a)
    # NOTE: the mesh stretches the mouth corners (a 10..14) over a deep pocket, so anything dark there
    # renders as a big black zigzag. Keep the corners lip coloured; real light does the shading.
    dark = np.array([138, 76, 70], np.float32)
    gum = np.array([186, 106, 100], np.float32)
    contact = np.array([128, 104, 90], np.float32)     # shaded enamel seen between two teeth
    # teeth: (inner edge, outer edge, gum line b, incisal edge b, bottom corner radius, neck width share)
    teeth = [
        (0.00, 4.15, -20.85, -24.80, 0.50, 0.80),
        (4.15, 7.00, -21.10, -24.62, 0.62, 0.76),
        (7.00, 9.35, -20.98, -24.62, 0.95, 0.74),
        (9.35, 11.00, -21.60, -24.52, 0.70, 0.78),
        (11.00, 12.20, -22.20, -24.36, 0.50, 0.80),
        (12.20, 13.10, -22.80, -24.10, 0.38, 0.8),
    ]
    # incisal line (bottom of the row) and gum band, both smooth along the arch
    centers = [0] + [(t[0] + t[1]) / 2 for t in teeth] + [14.5]
    inc = np.interp(aa, centers, [teeth[0][3]] + [t[3] for t in teeth] + [-23.7])
    inc = np.maximum(inc, L + 0.05)
    inner = np.array([120, 58, 54], np.float32)       # wet inner lip seen under the row
    cmix = sstep(4, 11, aa)[..., None]
    col = inner[None, None] * (1 - cmix) + dark[None, None] * cmix
    # faint lower-teeth / tongue band so the gap under the row is not a black hole
    glow = np.exp(-((b - (L + 0.22)) / 0.28) ** 2) * sstep(9, 3, aa)
    col += glow[..., None] * np.array([58, 30, 26], np.float32)
    # between the teeth: shaded enamel above the incisal line (soft tooth separations, not black)
    row = sstep(-0.05, 0.25, b - inc)
    col = col * (1 - row[..., None]) + contact * row[..., None]
    tooth_alpha = np.zeros((H, W), np.float32)
    tooth_col = np.zeros((H, W, 3), np.float32)
    gum_alpha = np.ones((H, W), np.float32)            # gum wherever no tooth reaches up
    GAP = 0.03
    for ti, (ai, ao, bg, be, rad, neck) in enumerate(teeth):
        for side in (1, -1):
            al = a * side
            c, hw = (ai + ao) / 2, (ao - ai) / 2 - GAP
            be_s = np.maximum(be - 0.12 + 0.03 * side * (ti % 2), L + 0.05)
            height = np.maximum(bg - be_s, 1e-3)
            h = (bg - b) / height                          # 0 gum line .. 1 incisal edge
            # width profile: narrower neck, full width from about 45 % down
            wprof = hw * (neck + (1 - neck) * sstep(0.0, 0.5, h))
            x = (al - c) / hw
            xl = (al - c) / np.maximum(wprof, 1e-3)
            # gum scallop: a dome over each tooth
            dome = 0.42 * hw * (1 - np.sqrt(np.clip(1 - np.clip(xl, -1, 1) ** 2, 0, 1)))
            top = bg - dome
            dy = np.clip(b - be_s, 0, None)
            r = rad * np.where(x > 0, 1.0, 0.55)
            inset = np.where(dy < r, r - np.sqrt(np.clip(r * r - (r - dy) ** 2, 0, None)), 0)
            inside = (np.abs(al - c) <= wprof - inset) & (b <= top) & (b >= be_s)
            if not inside.any():
                continue
            hc = np.clip(h, 0, 1)
            base = (np.array([214, 198, 172], np.float32)[None, None] * (1 - sstep(0, 0.5, hc))[..., None]
                    + np.array([228, 220, 204], np.float32)[None, None] * sstep(0, 0.5, hc)[..., None])
            edge_t = sstep(0.84, 1.0, hc)[..., None]
            base = base * (1 - 0.45 * edge_t) + np.array([214, 216, 212], np.float32) * 0.45 * edge_t
            shade = 1 - 0.20 * np.abs(xl) ** 2.2             # each tooth is a little barrel
            hl = 0.045 * np.exp(-(((x + 0.22) / 0.28) ** 2 + ((hc - 0.42) / 0.2) ** 2))
            tc = base * (shade + hl)[..., None] * 0.97   # clean off-white, not paper white
            tooth_col[inside] = tc[inside]
            tooth_alpha[inside] = 1
            # gum ends at the dome over this tooth (and dips down between teeth as a papilla)
            pap = bg - 0.42 * hw - 0.55 * np.clip((np.abs(al - c) - 0.72 * hw) / (0.28 * hw + 2 * GAP), 0, 1.4)
            over = (np.abs(al - c) <= hw + GAP)
            g_here = sstep(-0.04, 0.04, b - np.where(np.abs(xl) < 1, top, pap))
            gum_alpha = np.where(over, g_here, gum_alpha)
    gum_alpha = np.where(aa > 13.1, sstep(-0.05, 0.05, b + 23.0), gum_alpha) * (1 - tooth_alpha)
    gum_c = gum[None, None] * (1 - 0.10 * np.sin(aa * 2.2)[..., None] ** 2)
    col = col * (1 - gum_alpha[..., None]) + gum_c * gum_alpha[..., None]
    col = col * (1 - tooth_alpha[..., None]) + tooth_col * tooth_alpha[..., None]
    # buccal corridor: the row falls into warm shadow toward the corners
    corridor = sstep(5.0, 12.6, aa)
    col *= (1 - corridor[..., None] * np.array([0.30, 0.37, 0.41], np.float32))
    # shadow cast by the upper lip, strongest right under it
    sh = np.exp(-np.clip(U - b, 0, None) / 0.55)
    col *= (1 - 0.45 * sh)[..., None]
    # soft occlusion where the lower lip meets the opening
    sh2 = np.exp(-np.clip(b - L, 0, None) / 0.14)
    col *= (1 - 0.30 * sh2 * sstep(10, 6, aa))[..., None]
    # dark right in the corners so nothing white can poke out there
    cdark = sstep(12.7, 14.0, aa)
    col = col * (1 - 0.8 * cdark[..., None]) + np.array([150, 90, 82], np.float32) * 0.8 * cdark[..., None]
    col = cv2.GaussianBlur(col, (0, 0), SS * 1.15 * N / 2048)
    small = cv2.resize(col, (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA)
    small += rng.normal(0, 1.2, small.shape).astype(np.float32)
    m = m_open[y0:y1, x0:x1, None]
    out[y0:y1, x0:x1] = out[y0:y1, x0:x1] * (1 - m) + small * m
    # the photo's black rim on the lower lip edge and in the corners: refill with lip / skin colour
    lum = out.mean(-1)
    lipv = ((m_lolip > 0.8) & (lum > 0.72 * np.median(lum[m_lolip > 0.9]))).astype(np.float32)
    lip_fill, _ = nc_blur(out, lipv, 0.45)
    band = sstep(-0.05, 0.1, open_lo(A) - B) * sstep(0.75, 0.3, open_lo(A) - B) * sstep(-0.2, 0.2, MOUTH_HALF + 0.3 - np.abs(A))
    darkness = sstep(0.9, 0.6, lum / np.maximum(lip_fill.mean(-1), 1))
    wl2 = (band * darkness * (1 - m_open))[..., None]
    out = out * (1 - wl2) + lip_fill * wl2
    lum = out.mean(-1)
    skv = ((m_skin > 0.5) & (lum > 120)).astype(np.float32)
    sk_fill, _ = nc_blur(out, skv, 0.8)
    cz = np.exp(-(((np.abs(A) - 15.0) / 1.1) ** 2 + ((B + 23.7) / 1.0) ** 2)) * sstep(MOUTH_HALF - 0.1, MOUTH_HALF + 0.4, np.abs(A))
    wl3 = (np.clip(cz * 2.2, 0, 1) * sstep(0.97, 0.75, lum / np.maximum(sk_fill.mean(-1), 1)) * 0.9)[..., None]
    out = out * (1 - wl3) + sk_fill * wl3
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
