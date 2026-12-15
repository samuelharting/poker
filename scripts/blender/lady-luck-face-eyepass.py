# Evelyn (Lady Luck) face, step 3 of the finish: eye pass (by FACE-C2). Paints ONLY the eye / socket / brow area of a finished face_color map.
#
#   python scripts/blender/lady-luck-face-eyepass.py <face_color_delit.png> <out.png>
#   (order: lady-luck-face-delight.py --no-eyes, then this, then webp it as evelyn-face-color.webp)
#
# Window: changes fade to zero outside |a| 4..27, b -2..16 (chart degrees), so mouth, nose and skin are
# untouched. Landmarks were measured on swap5/r2/fin/face_color_delit.png (2026-12-15):
#   her left eye  (+a): corners a 9.4 / 19.3 (b 4.74 / 4.83), iris centre (13.35, 5.86)
#   her right eye (-a): corners a -9.75 / -19.3, iris centre (-13.86, 5.86)
#   upper lid peak b ~7.15 over the iris, lower lid b ~4.3-4.5. Iris radius ~2.2 deg.
# Steps: sockets / under-eye lifted toward the cheek level; sclera lifted and greyed; iris clearer
# hazel-green; the photo catchlight made crisp; a defined upper lash line; brows lighter and softer.
import sys
import numpy as np, cv2
from scipy.interpolate import PchipInterpolator
# chart helpers (fixed layout: u=(a+51.5)/103, v=(47.5-b)/106, v down)
def grid(N):
    xs = (np.arange(N) + 0.5) / N
    A = np.broadcast_to((xs * 103 - 51.5)[None, :], (N, N)).astype(np.float32)
    B = np.broadcast_to((47.5 - xs * 106)[:, None], (N, N)).astype(np.float32)
    return A, B
def px(a, b, N): return (a + 51.5) / 103 * N, (47.5 - b) / 106 * N
def sstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

SRC, DST = sys.argv[1], sys.argv[2]
img = cv2.imread(SRC)[:, :, ::-1].astype(np.float32)
N = img.shape[0]
A, B = grid(N)
PD = N / 104.5
rng = np.random.default_rng(5)
def blur(x, s): return cv2.GaussianBlur(x, (0, 0), max(s * PD, 0.3), borderType=cv2.BORDER_REFLECT)
def lum(x): return x @ np.array([0.2126, 0.7152, 0.0722], np.float32)
out = img.copy()

# lid curves in a per-eye local coordinate t (0 inner corner .. 1 outer corner), shape from FACE-C v1,
# corners / iris re-measured on r2
T_UP = PchipInterpolator([0, .083, .187, .29, .394, .497, .601, .705, .808, .912, 1], [4.7, 5.5, 6.3, 6.9, 7.15, 7.1, 6.85, 6.4, 5.9, 5.3, 4.85])
T_LO = PchipInterpolator([0, .083, .187, .29, .601, .705, .808, .912, 1], [4.7, 4.6, 4.45, 4.35, 4.35, 4.5, 4.6, 4.75, 4.85])
EYES = [dict(side=1, inner=9.4, outer=19.3, iris=(13.35, 5.86), r=2.2),
        dict(side=-1, inner=-9.75, outer=-19.3, iris=(-13.86, 5.86), r=2.2)]

window = (sstep(4.0, 5.0, np.abs(A)) * sstep(27.0, 26.0, np.abs(A)) * sstep(-2.0, -1.0, B) * sstep(16.0, 15.0, B)).astype(np.float32)

def eye_geom(e):
    t = (A - e['inner']) / (e['outer'] - e['inner'])
    tc = np.clip(t, 0, 1)
    up, lo = T_UP(tc).astype(np.float32), T_LO(tc).astype(np.float32)
    return t, up, lo
def aperture(e, grow=0.0, f=0.1):
    t, up, lo = eye_geom(e)
    w = abs(e['outer'] - e['inner'])
    g = grow / w
    return (sstep(-f, f, up + grow - B) * sstep(-f, f, B - lo + grow) * sstep(-g - f / w, -g + f / w, t) * sstep(-f / w, f / w, 1 + g - t)).astype(np.float32)

cheek_ref = np.median(lum(img)[(np.abs(A) > 9) & (np.abs(A) < 19) & (B < -1) & (B > -5)])
brow_zone = (np.exp(-(((np.abs(A) - 14.5) / 10.5) ** 4 + ((B - 11.6) / 2.6) ** 4)) * sstep(3.5, 5.0, np.abs(A))).astype(np.float32)

# 1. sockets and under-eye: lift the broad darkness (not the lids' lash lines, not the brows)
for e in EYES:
    ea = (e['inner'] + e['outer']) / 2
    zone = np.exp(-(((A - ea) / 7.0) ** 2 + ((B - 5.0) / 3.8) ** 2)).astype(np.float32)
    ap_w = aperture(e, 0.35, 0.25)
    Yl = blur(lum(out), 0.9)
    g = np.clip(0.95 * cheek_ref / np.maximum(Yl, 1), 1.0, 1.25)
    wz = zone * (1 - ap_w) * (1 - 0.8 * sstep(0.3, 0.6, brow_zone))
    out *= (1 + (g - 1) * wz)[..., None]
    # the dark stroke in the pocket above / inside the inner corner (a bake artifact of the deep socket,
    # not in the photo): refill it from the lighter skin round it
    pocket = np.exp(-(((A - (e['inner'] - 0.9 * e['side'])) / 2.0) ** 2 + ((B - 6.9) / 1.3) ** 2)).astype(np.float32)
    Yp = lum(out)
    valid = ((Yp > 125) * (1 - ap_w)).astype(np.float32)
    wv = blur(valid, 0.5)
    fill = np.stack([blur(out[..., k] * valid, 0.5) for k in range(3)], -1) / np.maximum(wv, 1e-3)[..., None]
    darkness = sstep(0.9, 0.6, Yp / np.maximum(lum(fill), 1)) * (wv > 0.05)
    wp = (pocket * darkness * (1 - ap_w) * 0.9)[..., None]
    out = out * (1 - wp) + fill * wp

# 2. eyes
for e in EYES:
    t, up, lo = eye_geom(e)
    ap = aperture(e, 0.12, 0.12)
    ia, ib = e['iris']
    rr = np.hypot(A - ia, B - ib) / e['r']
    iris = sstep(1.04, 0.96, rr)
    sclera = ap * (1 - iris)
    Ys = lum(out)
    sel = sclera > 0.6
    ys = Ys[sel]
    s_med = np.median(out[sel][ys >= np.percentile(ys, 70)], 0)
    s_l = lum(s_med[None])[0]
    g = np.clip(222 / max(s_l, 1), 1.0, 1.6)
    grey = out.mean(-1, keepdims=True)
    scl_new = (out * 0.5 + grey * 0.5) * g * np.array([1.0, 1.0, 1.02], np.float32)
    bright = sstep(0.45, 0.75, Ys / max(s_l, 1))
    ws = (sclera * bright * 0.9)[..., None]
    out = out * (1 - ws) + scl_new * ws
    # iris: clearer hazel-green (pupil untouched)
    pupil = sstep(0.42, 0.34, rr)
    wi = (ap * iris * (1 - pupil) * 0.85)[..., None]
    lab = cv2.cvtColor(np.clip(out / 255, 0, 1).astype(np.float32), cv2.COLOR_RGB2LAB)
    lab[..., 0] *= 1.12; lab[..., 1] = lab[..., 1] * 1.15 - 2.0; lab[..., 2] *= 1.3
    out = out * (1 - wi) + cv2.cvtColor(lab, cv2.COLOR_LAB2RGB) * 255 * wi
    # catchlight: the photo's highlight in the iris made small, crisp and bright
    Yc = lum(out) * ((ap * iris) > 0.5)
    y, x = np.unravel_index(np.argmax(Yc), Yc.shape)
    ca, cb = A[y, x], B[y, x]
    hl = np.clip(np.exp(-(((A - ca) / 0.2) ** 2 + ((B - cb) / 0.17) ** 2)) * 1.6, 0, 1) * ap
    out = out * (1 - 0.92 * hl[..., None]) + np.array([252, 252, 248], np.float32) * 0.92 * hl[..., None]
    # defined upper lash line, thicker toward the outer corner
    thick = 0.12 + 0.16 * sstep(0.3, 0.95, t)
    band = np.exp(-(np.clip(B - up + 0.04, 0, None) / thick) ** 2) * sstep(-0.10, 0.02, B - up + 0.04)
    band *= sstep(0.03, 0.15, t) * sstep(1.04, 0.95, t)
    la = (np.clip(band, 0, 1) * 0.6)[..., None]
    out = out * (1 - la) + np.array([46, 30, 26], np.float32) * la
    print('eye %+d: sclera %s -> gain %.2f, catchlight at (%.2f, %.2f)' % (e['side'], s_med.round(), g, ca, cb))

# 3. brows: lighter, softer light brown (same shape; strokes kept but lower contrast, a little softened)
Yb = lum(out); skin_b = blur(Yb, 1.6)
hair = sstep(0.03, 0.20, np.clip(1 - Yb / np.maximum(skin_b, 1), 0, 1)) * brow_zone
soft = blur(out, 0.08)
skin_c = blur(out, 1.6)
BROW = np.array([150, 112, 88], np.float32)
target = skin_c * 0.35 + BROW * (soft / np.maximum(soft.mean(-1, keepdims=True), 1)) ** 0.25 * 0.65
wb = (hair * 0.6)[..., None]
out = out * (1 - wb) + np.maximum(target, out) * wb       # only ever lighter

out = img * (1 - window[..., None]) + out * window[..., None]
cv2.imwrite(DST, np.clip(out, 0, 255)[:, :, ::-1].round().astype(np.uint8))
d = np.abs(out - img).max(-1)
print('saved', DST, '| max change outside window: %.2f' % d[window < 1e-3].max(), '| changed px', int((d > 1).sum()))
