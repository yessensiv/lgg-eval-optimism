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
    _logistic_predict,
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


def test_tumor_zeroing_changes_the_actual_raw_patient_feature_vector(tmp_path):
    from PIL import Image

    mask = np.zeros((5, 5), dtype=np.uint8)
    mask[1:3, 2:4] = 255
    image = np.full((5, 5, 3), 8, dtype=np.uint8)
    image[mask != 0] = 200
    paths = [tmp_path / name for name in ("image.tif", "mask.tif", "zeroed.tif", "empty.tif")]
    for path, array in zip(paths, (image, mask, np.where(mask[..., None], 0, image),
                                   np.zeros_like(mask)), strict=True):
        Image.fromarray(array).save(path)
    frame = pd.DataFrame([dict(patient="p", slice=1, img_path=paths[0], mask_path=paths[1])])
    raw = _features(frame, ["p"])
    literal = _features(frame.assign(img_path=paths[2], mask_path=paths[3]), ["p"])
    assert np.max(np.abs(raw["full", "raw"] - raw["tumor_zeroed", "raw"])) > 0
    np.testing.assert_array_equal(raw["tumor_zeroed", "raw"], literal["full", "raw"])


@pytest.mark.parametrize("n_classes", [2, 4])
def test_logistic_observed_and_permuted_refits_match_sklearn(n_classes):
    from sklearn.linear_model import LogisticRegression
    from sklearn.multiclass import OneVsRestClassifier

    rng = np.random.default_rng(33)
    x = rng.normal(size=(48, 7))
    y = np.arange(len(x)) % n_classes
    assignments = (np.arange(len(x)) // n_classes) % 3
    labels = _shuffled_labels(y, assignments, 5, 43)
    expected = np.empty_like(labels)
    for fold in np.unique(assignments):
        train = assignments != fold
        z = (x - x[train].mean(axis=0)) / x[train].std(axis=0)
        for i, row in enumerate(labels):
            clf = OneVsRestClassifier(LogisticRegression(solver="liblinear", random_state=43,
                                                         C=1.0, max_iter=1000, tol=1e-4))
            expected[i, ~train] = clf.fit(z[train], row[train]).predict(z[~train])
        np.testing.assert_array_equal(_logistic_predict(z[train], z[~train], labels[:, train], 43),
                                      expected[:, ~train])
    scores, pred = _accuracy(x, labels, assignments, "logistic_regression", 43)
    np.testing.assert_array_equal(pred, expected[0])
    np.testing.assert_allclose(scores, [balanced_accuracy_score(row, p)
                                       for row, p in zip(labels, expected, strict=True)])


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
    assert record["classification_level"] == "patient"
    assert set(result.classifier) == {"nearest_centroid", "logistic_regression"}


def test_repeated_seed_summary_masking_and_paired_predictions(tmp_path):
    root = generate_synthetic(tmp_path / "phantoms", image_size=32)
    index = build_index(root, expected_patients=25, expected_pairs=None, strict=True, image_size=32)
    output = tmp_path / "tables"
    result = run_audit(index, seed=42, cv_seeds=[42, 43], folds=2, permutations=3, output=output)
    oof = pd.read_csv(output / "shortcut_folds.csv")
    assert not oof.duplicated(["seed", "patient"]).any()
    assert oof.groupby("seed").size().tolist() == [25, 25]
    assert oof.pivot(index="patient", columns="seed", values="fold").nunique(axis=1).max() == 2
    summary = pd.read_csv(output / "shortcut_summary.csv")
    checks = pd.read_csv(output / "shortcut_masking.csv").set_index(["seed", "classifier"])
    for stat in summary.itertuples():
        scores = []
        for seed, patients in oof.groupby("seed"):
            prefix = "prediction" if stat.classifier == "nearest_centroid" else "prediction_logistic_regression"
            scores.append(balanced_accuracy_score(patients.site,
                                                  patients[f"{prefix}_{stat.region}_{stat.normalization}"]))
            changed = patients[f"{prefix}_full_raw"] != patients[f"{prefix}_tumor_zeroed_raw"]
            assert checks.loc[(seed, stat.classifier), "patients_with_changed_predicted_site"] == changed.sum()
        np.testing.assert_allclose([stat.balanced_accuracy_mean, stat.balanced_accuracy_min,
                                    stat.balanced_accuracy_max], [np.mean(scores), min(scores), max(scores)])
    assert set(result.n_permutations) == {3}
