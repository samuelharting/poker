"""Shared by Lady Luck's two face passes (lady-luck-face-finish.py, lady-luck-old-face.py): curves and Lab colour."""
import numpy as np
from scipy.ndimage import gaussian_filter


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def curve(x, keys):
    """Smooth monotone-ish curve through (x, value) keys (cubic Hermite, flat at both ends)."""
    kx, ky = np.array(keys, dtype=float).T
    slope = np.zeros(len(kx))
    d = np.diff(ky) / np.diff(kx)
    slope[1:-1] = np.where(d[:-1] * d[1:] > 0, 2 * d[:-1] * d[1:] / np.where(d[:-1] + d[1:] == 0, 1, d[:-1] + d[1:]), 0)
    i = np.clip(np.searchsorted(kx, x) - 1, 0, len(kx) - 2)
    h = kx[i + 1] - kx[i]
    t = np.clip((x - kx[i]) / h, 0, 1)
    return (ky[i] * (2 * t ** 3 - 3 * t ** 2 + 1) + slope[i] * h * (t ** 3 - 2 * t ** 2 + t)
            + ky[i + 1] * (-2 * t ** 3 + 3 * t ** 2) + slope[i + 1] * h * (t ** 3 - t ** 2))


M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
WHITE = np.array([0.95047, 1.0, 1.08883])


def to_lab(rgb):
    c = rgb / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    t = (c @ M.T) / WHITE
    f = np.where(t > 0.008856, np.cbrt(t), 7.787 * t + 16 / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def to_rgb(lab):
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], -1)
    t = np.where(f ** 3 > 0.008856, f ** 3, (f - 16 / 116) / 7.787) * WHITE
    c = np.clip(t @ np.linalg.inv(M).T, 0, None)
    return np.clip(np.where(c > 0.0031308, 1.055 * np.power(c, 1 / 2.4) - 0.055, c * 12.92), 0, 1) * 255


def low(values, mask, sigma):
    return gaussian_filter(values * mask, sigma) / np.maximum(gaussian_filter(mask, sigma), 1e-3)
