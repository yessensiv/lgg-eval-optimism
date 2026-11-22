import numpy as np
import pytest
from PIL import Image

from ml.clinical_analytics import analyze, contour_overlay


def test_native_geometry_and_percentage_use_different_pixel_sets():
    image = np.zeros((5, 9, 3), dtype=np.uint8)
    image[1:4, 2:7, 1] = 75
    image[0, 8, 2] = 1
    mask = np.zeros(image.shape[:2], dtype=np.uint8)
    mask[1, 5:8] = 255
    mask[2, 6] = 255
    result = analyze(image, mask)
    assert result["area_px"] == 4
    assert result["brain_area_px"] == 16
    assert result["overlap_px"] == 3
    assert result["outside_brain_px"] == 1
    assert result["percent_of_brain"] == pytest.approx(100 * 3 / 16)
    assert result["centroid"] == pytest.approx({"x": 6.0, "y": 1.25})
    assert result["bounding_box"] == {"x_min": 5, "y_min": 1, "x_max": 7, "y_max": 2}
    assert all("mm" not in key.lower() for key in result)
    measured = analyze(image, mask, spacing=[0.5, 0.75])
    assert measured.pop("area_mm2") == pytest.approx(4 * 0.5 * 0.75)
    assert measured == result


@pytest.mark.parametrize("value", [0, 32])
def test_empty_mask_has_zero_geometry_and_preserves_observed_brain_area(value):
    image = np.full((3, 7, 3), value, dtype=np.uint8)
    mask = np.zeros((3, 7), dtype=bool)
    result = analyze(image, mask, spacing=[2.0, 0.75])
    assert result["brain_area_px"] == (21 if value else 0)
    assert result["centroid"] == {"x": 0, "y": 0}
    assert result["bounding_box"] == {"x_min": 0, "y_min": 0, "x_max": 0, "y_max": 0}
    for key in ["area_px", "overlap_px", "outside_brain_px", "percent_of_brain", "area_mm2"]:
        assert result[key] == 0
    np.testing.assert_array_equal(np.asarray(contour_overlay(image, mask)), image)


def test_mask_outside_empty_brain_returns_finite_percentage():
    image = np.zeros((3, 7, 3), dtype=np.uint8)
    mask = np.ones((3, 7), dtype=np.uint8)
    result = analyze(image, mask)
    assert result["brain_area_px"] == result["overlap_px"] == result["percent_of_brain"] == 0
    assert result["outside_brain_px"] == result["area_px"] == 21
    assert result["centroid"] == pytest.approx({"x": 3.0, "y": 1.0})
    assert result["bounding_box"] == {"x_min": 0, "y_min": 0, "x_max": 6, "y_max": 2}


def test_rgb_overlay_only_changes_inner_boundary_including_frame_edges():
    image = np.full((9, 13, 3), [11, 29, 43], dtype=np.uint8)
    original = image.copy()
    mask = np.zeros(image.shape[:2], dtype=bool)
    mask[0:7, 2:10] = True
    overlay = contour_overlay(image, mask)
    assert isinstance(overlay, Image.Image) and overlay.mode == "RGB" and overlay.size == (13, 9)
    boundary = mask.copy()
    boundary[1:6, 3:9] = False
    changed = np.any(np.asarray(overlay) != original, axis=-1)
    np.testing.assert_array_equal(changed, boundary)
    np.testing.assert_array_equal(image, original)


@pytest.mark.parametrize("spacing", [[1], [1, 2, 3], [0, 1], [-1, 1], [1, np.inf], [np.nan, 1]])
def test_bad_spacing_rejected_even_if_mask_is_empty(spacing):
    with pytest.raises(ValueError):
        analyze(np.zeros((4, 6, 3), dtype=np.uint8), np.zeros((4, 6), dtype=bool), spacing=spacing)


@pytest.mark.parametrize("function", [analyze, contour_overlay])
@pytest.mark.parametrize("mask_shape", [(6, 4), (4,), (4, 6, 3)])
def test_mask_requires_matching_spatial_dimensions(function, mask_shape):
    image = np.zeros((4, 6, 3), dtype=np.uint8)
    with pytest.raises(ValueError):
        function(image, np.zeros(mask_shape, dtype=np.uint8))
