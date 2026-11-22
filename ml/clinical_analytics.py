"""Native-grid measurements for a single segmentation and an RGB contour preview.

Images are finite real-valued arrays shaped H×W (grayscale) or H×W×3 (RGB).
Measurements use original pixel values. Masks are H×W, with boolean, 0/1 or
0/255 encoding. Coordinates start at the top left: x is column and y is row.
"""

from math import isfinite
from numbers import Real

import numpy as np
from PIL import Image


def _inputs(image, mask):
    raw = np.asarray(image)
    if not (raw.ndim == 2 or (raw.ndim == 3 and raw.shape[2] == 3)):
        raise ValueError("Expected a native grayscale (H,W) or RGB (H,W,3) image")
    if not raw.size or raw.dtype.kind not in "buif" or not np.isfinite(raw).all():
        raise ValueError("The source image must contain finite numeric pixels on a nonempty grid")
    labels = np.asarray(mask)
    if labels.shape != raw.shape[:2]:
        raise ValueError("Mask shape must match the native height and width of the source image")
    if labels.dtype.kind not in "buif" or not np.isfinite(labels).all():
        raise ValueError("The mask must contain finite numeric or boolean pixels")
    if not np.all((labels == 0) | (labels == 1)) and not np.all((labels == 0) | (labels == 255)):
        raise ValueError("Expected a binary mask with boolean, 0/1 or 0/255 encoding")
    return raw, labels != 0


def _area_from_spacing(area_px, spacing):
    pair = np.asarray(spacing, dtype=object)
    if pair.shape != (2,) or any(
        not isinstance(v, Real) or isinstance(v, (bool, np.bool_)) for v in pair
    ):
        raise ValueError("spacing must be a [row_mm, column_mm] pair of positive finite numbers")
    row, column = map(float, pair)
    if not (isfinite(row) and isfinite(column) and row > 0 and column > 0):
        raise ValueError("spacing must contain positive finite row and column spacing")
    area = area_px * row * column
    if not isfinite(area):
        raise ValueError("Configured spacing gives an unrepresentable area")
    return area


def analyze(image, mask, *, spacing=None):
    """Measure all mask pixels; the percentage counts only the overlap with brain.

    A source pixel is classified as brain if any original channel is strictly
    positive. Brain area is measured independently of the mask. For an empty
    mask the centroid and inclusive bounding box use zero coordinates. A zero
    brain denominator gives zero percent and leaves any outside area visible.
    """
    raw, lesion = _inputs(image, mask)
    brain = raw > 0 if raw.ndim == 2 else np.any(raw > 0, axis=2)
    ys, xs = np.nonzero(lesion)
    area = int(xs.size)
    brain_area = int(np.count_nonzero(brain))
    overlap = int(np.count_nonzero(brain & lesion))
    if area:
        centroid = {"x": float(xs.mean()), "y": float(ys.mean())}
        bounds = {"x_min": int(xs.min()), "y_min": int(ys.min()),
                  "x_max": int(xs.max()), "y_max": int(ys.max())}
    else:
        centroid = {"x": 0.0, "y": 0.0}
        bounds = {"x_min": 0, "y_min": 0, "x_max": 0, "y_max": 0}
    result = {
        "area_px": area,
        "brain_area_px": brain_area,
        "overlap_px": overlap,
        "outside_brain_px": area - overlap,
        "percent_of_brain": 100.0 * overlap / brain_area if brain_area else 0.0,
        "centroid": centroid,
        "bounding_box": bounds,
    }
    if spacing is not None:
        result["area_mm2"] = _area_from_spacing(area, spacing)
    return result


def _rgb_preview(raw):
    """Preserve uint8 levels; rescale higher ranges using one scale for all channels."""
    if raw.dtype == np.uint8:
        preview = raw
    else:
        levels = np.maximum(raw.astype(np.float64), 0)
        peak = levels.max()
        if peak <= 1:
            levels *= 255
        elif peak > 255:
            levels *= 255 / peak
        preview = np.rint(levels).astype(np.uint8)
    if preview.ndim == 2:
        return np.repeat(preview[..., None], 3, axis=2)
    return preview.copy()


def contour_overlay(image, mask):
    """Draw a one-pixel, four-connected inner boundary at native resolution.

    Image borders count as outside the mask. A cyan alternate keeps the line
    visible where the source itself already has the primary coral outline color.
    """
    raw, lesion = _inputs(image, mask)
    preview = _rgb_preview(raw)
    padded = np.pad(lesion, 1, constant_values=False)
    interior = (padded[:-2, 1:-1] & padded[2:, 1:-1]
                & padded[1:-1, :-2] & padded[1:-1, 2:])
    boundary = lesion & ~interior
    primary = np.array([255, 58, 85], dtype=np.uint8)
    boundary_colors = preview[boundary]
    similar = np.max(np.abs(boundary_colors.astype(np.int16) - primary), axis=1) < 64
    preview[boundary] = np.where(similar[:, None], [0, 255, 255], primary)
    return Image.fromarray(preview)
