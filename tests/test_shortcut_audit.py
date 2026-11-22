import json

import numpy as np
import pandas as pd
import pytest
from sklearn.metrics import balanced_accuracy_score, pairwise_distances_argmin

from ml.data_index import build_index
from ml.shortcut_audit import (
    SETTINGS,
    _accuracy,
    _features,
    _image_features,
    _moments,
    _partition,
    _shuffled_labels,
    run_audit,
)
from ml.smoke_test import generate_synthetic


def test_patient_cv_drops_singleton_and_reduces_folds():
    rows = [
        (f"{s}-{p}", s, i)
        for s, size in [("01", 5), ("02", 2), ("03", 1)]
        for p in range(size) for i in range(2)
    ]
    index = pd.DataFrame(rows, columns=["patient", "site", "slice"])
    patients, sites, y = _partition(index, 5, 39, 5)
    assert sites.set_index("site").eligible.to_dict() == {"01": True, "02": True, "03": False}
    assert sites.set_index("site").low_n.to_dict() == {"01": False, "02": True, "03": True}
    assert patients.patient.is_unique and len(patients) == 7 and patients.fold.nunique() == 2
    for _, held_out in patients.groupby("fold"):
        assert set(held_out.site) == {"01", "02"}
    shuffled = _shuffled_labels(y, patients.fold.to_numpy(), 21, 39)
    np.testing.assert_array_equal(shuffled[0], y)
    assert (shuffled[1:] != y).any()
    for fold in patients.fold.unique():
        block = patients.fold == fold
        np.testing.assert_array_equal(
            np.sort(shuffled[:, block], axis=1), np.tile(np.sort(y[block]), (len(shuffled), 1))
        )
    conflict = pd.DataFrame([("01-0", "03", 5)], columns=index.columns)
    with pytest.raises(ValueError, match="multiple sites"):
        _partition(pd.concat((index, conflict)), 5, 39, 5)
    with pytest.raises(ValueError, match="at least two sites"):
        _partition(index[index.site != "02"], 5, 39, 5)


def test_analytic_normalization_equals_transforming_native_pixels():
    rng = np.random.default_rng(55)
    images = [rng.normal(loc=i, size=(6, 7, 3)) for i in (1, 5)]
    brains = [rng.random((6, 7)) >= 0.25 for _ in images]
    moments = [_moments(image, brain) for image, brain in zip(images, brains)]
    actual = _image_features(moments)
    all_pixels = np.concatenate([image[brain] for image, brain in zip(images, brains)])
    for name in ("per_patient", "per_slice"):
        expected = []
        for image, brain in zip(images, brains):
            pixels = all_pixels if name == "per_patient" else image[brain]
            z = (image - pixels.mean(axis=0)) / pixels.std(axis=0)
            _, location, texture = _moments(z, brain)
            expected.append(np.concatenate((location, texture)).ravel())
        np.testing.assert_allclose(actual[name], np.mean(expected, axis=0), atol=1e-12)


def test_masked_intensities_and_shape_features_are_invariant_to_tumor_signal(tmp_path):
    from PIL import Image

    brain = np.arange(75, dtype=np.uint8).reshape(5, 5, 3)
    mask = np.zeros((5, 5), dtype=np.uint8)
    mask[2:4, 2:4] = 255
    img_path, mask_path = tmp_path / "input.tif", tmp_path / "truth.tif"
    Image.fromarray(brain).save(img_path)
    Image.fromarray(mask).save(mask_path)
    rows = pd.DataFrame([{"patient": "p", "slice": 1, "img_path": img_path, "mask_path": mask_path}])
    first = _features(rows, ["p"])
    brain[mask != 0] = 190
    Image.fromarray(brain).save(img_path)
    second = _features(rows, ["p"])
    assert not np.allclose(first["full", "raw"], second["full", "raw"])
    for key in [("mask_only", "none"), *(("tumor_zeroed", n) for n in ("raw", "per_slice", "per_patient"))]:
        np.testing.assert_array_equal(first[key], second[key])


def test_vectorized_permutation_refits_match_explicit_training_only_scaler():
    x = np.array([[0.0, 1], [5, -1], [20, 12], [4, 3], [3, 6], [1e3, -8]])
    assigned = np.array([0, 1, 2, 0, 1, 2])
    y = np.array([0, 0, 0, 1, 1, 1])
    labels = _shuffled_labels(y, assigned, 19, 2)
    scores, actual = _accuracy(x, labels, assigned)
    for number, row in enumerate(labels):
        expected = np.zeros_like(row)
        for fold in set(assigned):
            train = assigned != fold
            x_train = x[train]
            transformed = (x - x_train.mean(axis=0)) / x_train.std(axis=0)
            centers = np.stack([
                transformed[train & (row == label)].mean(axis=0) for label in sorted(set(y))
            ])
            expected[~train] = pairwise_distances_argmin(transformed[~train], centers)
        if number == 0:
            np.testing.assert_array_equal(actual, expected)
        assert scores[number] == pytest.approx(balanced_accuracy_score(row, expected))


def test_end_to_end_detects_planted_signal_and_records_all_settings(tmp_path):
    root = generate_synthetic(tmp_path / "phantoms", image_size=32)
    index = build_index(root, expected_patients=25, expected_pairs=None, strict=True, image_size=32)
    output = tmp_path / "tables"
    result = run_audit(index, seed=42, folds=5, permutations=99, output=output, dataset="synthetic")
    assert result.balanced_accuracy.between(0.0, 1.0).all()
    assert set(result[["region", "normalization"]].itertuples(index=False, name=None)) == set(SETTINGS)
    raw = result.loc[(result.region == "full") & (result.normalization == "raw")].iloc[0]
    assert raw.balanced_accuracy > raw.chance and raw.p_value < 0.05
    assert raw.chance == 1 / index.site.nunique()
    np.testing.assert_allclose(result.p_value, (1 + result.null_at_least_observed) / 100)
    assert (result.p_holm >= result.p_value).all()
    oof = pd.read_csv(output / "shortcut_folds.csv")
    assert len(oof) == index.patient.nunique() and oof.patient.is_unique
    reported = balanced_accuracy_score(oof.site, oof["prediction_full_raw"])
    assert raw.balanced_accuracy == pytest.approx(reported)
    record = json.loads((output / "shortcut_audit_run.json").read_text(encoding="utf-8"))
    assert record["dataset"] == "synthetic" and record["seed"] == 42 and record["effective_folds"] == 5
