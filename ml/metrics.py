"""Pixel confusion counts and single-slice binary segmentation metrics."""

from itertools import zip_longest
from operator import index

import numpy as np

EPSILON = np.finfo(np.float64).eps


def _slice_array(value):
    array = np.asarray(value)
    if array.ndim == 3 and array.shape[0] == 1:
        array = array[0]
    elif array.ndim == 3 and array.shape[-1] == 1:
        array = array[..., 0]
    if array.ndim != 2 or array.size == 0:
        raise ValueError("Each slice must be a nonempty 2D array, optionally with one channel.")
    return array


def _binary_slice(value):
    array = _slice_array(value)
    if array.dtype == np.bool_:
        return array
    if not np.all((array == 0) | (array == 1) | (array == 255)):
        raise ValueError("Expected a binary slice encoded as boolean, 0/1, or 0/255.")
    return array != 0


def pixel_counts(prediction, target):
    """Count pixels in one thresholded prediction and ground-truth slice."""
    prediction = _binary_slice(prediction)
    target = _binary_slice(target)
    if prediction.shape != target.shape:
        raise ValueError("Prediction and target must have the same spatial shape.")
    tp = int(np.count_nonzero(prediction & target))
    fp = int(np.count_nonzero(prediction)) - tp
    fn = int(np.count_nonzero(target)) - tp
    return {"tp": tp, "fp": fp, "fn": fn, "tn": int(target.size) - tp - fp - fn}


def metrics_from_counts(tp, fp, fn, tn):
    """Compute scalar metrics from nonnegative integer counts for a slice or pool.

    When both foregrounds are empty, all four metrics are one. For a one-sided
    empty foreground all four are zero, including an undefined precision or
    recall. Epsilon guards the denominator without changing nonempty ratios.
    """
    tp, fp, fn, tn = (index(value) for value in (tp, fp, fn, tn))
    if min(tp, fp, fn, tn) < 0:
        raise ValueError("Confusion counts must be nonnegative.")
    if tp + fp + fn == 0:
        return {"dice": 1.0, "iou": 1.0, "precision": 1.0, "recall": 1.0}
    return {
        "dice": float(2 * tp / max(2 * tp + fp + fn, EPSILON)),
        "iou": float(tp / max(tp + fp + fn, EPSILON)),
        "precision": float(tp / max(tp + fp, EPSILON)),
        "recall": float(tp / max(tp + fn, EPSILON)),
    }


def choose_threshold(probabilities, masks, thresholds):
    """Choose a threshold using only validation slices with positive ground truth.

    Supply aligned iterables of probability maps and binary masks (N,H,W or
    one channel per slice). Predict positive at probability >= threshold.
    Ties favor the threshold closest to 0.5, then the smaller threshold.
    Return (threshold, arithmetic mean of the positive slices' Dice).
    """
    thresholds = [float(value) for value in thresholds]
    if not thresholds or not all(np.isfinite(t) and 0 <= t <= 1 for t in thresholds):
        raise ValueError("Supply at least one finite threshold in [0, 1].")
    ordered = sorted(set(thresholds), key=lambda t: (round(abs(t - 0.5), 15), t))
    scores = dict.fromkeys(ordered, 0.0)
    positive_slices = 0
    missing = object()
    for prediction, target in zip_longest(probabilities, masks, fillvalue=missing):
        if prediction is missing or target is missing:
            raise ValueError("Probabilities and masks must contain the same number of slices.")
        probability = _slice_array(prediction)
        target = _binary_slice(target)
        if probability.shape != target.shape:
            raise ValueError("Each probability map and mask must have the same spatial shape.")
        if not np.all(np.isfinite(probability) & (probability >= 0) & (probability <= 1)):
            raise ValueError("Probabilities must be finite and in [0, 1].")
        target_pixels = int(np.count_nonzero(target))
        if not target_pixels:
            continue
        positive_slices += 1
        for threshold in ordered:
            foreground = probability >= threshold
            tp = int(np.count_nonzero(foreground & target))
            scores[threshold] += (2 * tp) / (np.count_nonzero(foreground) + target_pixels)
    if not positive_slices:
        raise ValueError("Validation has no tumor-positive slices for threshold selection.")
    best = max(ordered, key=scores.__getitem__)
    return best, float(scores[best] / positive_slices)
