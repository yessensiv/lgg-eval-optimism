import numpy as np
import pytest

from ml.metrics import choose_threshold, metrics_from_counts, pixel_counts


def test_counts_and_metrics_match_hand_calculation():
    pred = np.array([[255, 255, 0], [0, 0, 0]], dtype=np.uint8)
    truth = np.array([[1, 0, 1], [1, 0, 0]], dtype=bool)
    counts = pixel_counts(pred[..., None], truth[None, ...])
    assert counts == {"tp": 1, "fp": 1, "fn": 2, "tn": 2}
    assert all(isinstance(n, int) for n in counts.values())
    assert metrics_from_counts(**counts) == pytest.approx(
        {"dice": 2 / 5, "iou": 1 / 4, "precision": 1 / 2, "recall": 1 / 3}
    )


@pytest.mark.parametrize(
    ("pred", "truth", "value"),
    [([[0]], [[0]], 1.0), ([[1]], [[1]], 1.0), ([[0]], [[1]], 0.0), ([[1]], [[0]], 0.0)],
)
def test_empty_and_perfect_foreground_conventions(pred, truth, value):
    metrics = metrics_from_counts(**pixel_counts(pred, truth))
    assert metrics == dict.fromkeys(("dice", "iou", "precision", "recall"), value)


def test_counts_do_not_overflow_and_reject_invalid_data():
    positive = np.ones((256, 256), dtype=np.uint8)
    assert pixel_counts(positive, positive)["tp"] == 256 * 256
    with pytest.raises(ValueError, match="binary"):
        pixel_counts([[0.4]], [[1]])
    with pytest.raises(ValueError, match="same spatial shape"):
        pixel_counts([[1]], [[0, 0]])
    with pytest.raises(ValueError, match="nonnegative"):
        metrics_from_counts(1, -1, 0, 2)


def test_threshold_uses_positive_validation_slices_and_inclusive_boundary():
    probs = [[[0.4, 0.35]]] + [[[0.5, 0.3]]] * 4
    masks = [[[1, 0]]] + [[[0, 0]]] * 4
    assert choose_threshold(iter(probs), iter(masks), [0.4, 0.6]) == (0.4, 1.0)


def test_threshold_averages_dice_per_positive_slice():
    probabilities = np.array([[[0.9] * 4], [[0.0] * 4]])
    masks = np.array([[[1] * 4], [[0, 0, 0, 1]]])
    assert choose_threshold(probabilities, masks, [0.5]) == (0.5, 0.5)


@pytest.mark.parametrize(("thresholds", "best"), [([0.7, 0.3], 0.3), ([0.3, 0.5, 0.8], 0.5)])
def test_threshold_ties(thresholds, best):
    assert choose_threshold([[[0.9, 0.1]]], [[[1, 0]]], thresholds) == (best, 1.0)


def test_invalid_validation_inputs_are_explicit():
    with pytest.raises(ValueError, match="no tumor-positive"):
        choose_threshold([[[0.4]]], [[[0]]], [0.5])
    with pytest.raises(ValueError, match="number of slices"):
        choose_threshold([[[0.4]]], [], [0.5])
    with pytest.raises(ValueError, match="finite"):
        choose_threshold([[[np.nan]]], [[[1]]], [0.5])
    with pytest.raises(ValueError, match="spatial shape"):
        choose_threshold([[[0.4]]], [[[1, 0]]], [0.5])
    with pytest.raises(ValueError, match="threshold"):
        choose_threshold([[[0.4]]], [[[1]]], [])
