import numpy as np
import pandas as pd
import pytest

from ml.report_metrics import summarize


def row(patient, number, tp, fp, fn, *, seed=1, fold=0, protocol="A", site="X", low_n=True):
    return {
        "model": "unet", "protocol": protocol, "seed": seed, "fold": fold, "role": "test",
        "patient": patient, "site": site, "slice": number, "low_n": low_n, "has_tumor": tp + fn > 0,
        "tp": tp, "fp": fp, "fn": fn, "tn": 100 - tp - fp - fn,
    }


def repeated():
    return pd.DataFrame([
        row("p1", 1, 1, 1, 0),
        row("p1", 2, 0, 0, 0, fold=1),
        row("p2", 1, 0, 0, 2, site="Y", low_n=False),
        row("p1", 1, 1, 0, 0, seed=2, fold=2),
        row("p1", 2, 0, 2, 0, seed=2, fold=3),
        row("p2", 1, 2, 0, 0, seed=2, fold=1, site="Y", low_n=False),
    ])


def test_pool_across_folds_then_average_seeds_within_each_patient():
    raw = repeated()
    # Extra columns from the training step can be stale. Recompute from native counts.
    raw["dice"] = 0.987
    tables = summarize(raw)
    patient_seed = tables["patient_seed"].set_index(["patient", "seed"])
    assert patient_seed.loc[("p1", 1), "n_test_folds"] == 2
    assert patient_seed.loc[("p1", 1), "dice"] == pytest.approx(2 / 3)
    assert patient_seed.loc[("p1", 2), "dice"] == pytest.approx(1 / 2)
    patients = tables["patients"].set_index("patient")
    assert patients.loc["p1", "dice"] == pytest.approx((2 / 3 + 1 / 2) / 2)
    assert patients.loc["p1", "n_seeds"] == 2
    assert patients.loc["p2", "dice"] == 0.5
    summary = tables["metrics_comparison"].iloc[0]
    assert (summary.n_slices, summary.n_patients, summary.n_seeds) == (3, 2, 2)
    assert (summary.n_positive_slices, summary.n_empty_slices) == (2, 1)
    assert summary.mean_patient_dice == pytest.approx((7 / 12 + 1 / 2) / 2)
    assert summary.worst_patient_dice == 0.5
    assert summary.all_slice_mean_dice == pytest.approx((2 / 3 + 1 + 0 + 1 + 0 + 1) / 6)
    assert summary.tumor_positive_slice_dice == pytest.approx((2 / 3 + 0 + 1 + 1) / 4)
    assert summary.empty_slice_fp_rate == 0.5
    assert summary.mean_patient_precision == pytest.approx(((1 / 2 + 1 / 3) / 2 + 1 / 2) / 2)
    assert summary.mean_patient_iou == pytest.approx(((1 / 2 + 1 / 3) / 2 + 1 / 2) / 2)
    assert summary.mean_patient_recall == pytest.approx(0.75)
    assert summary.n_low_n_patients == 1
    assert "inflate" in summary.all_slice_note
    assert tables["site_c"].empty


def test_tertiles_use_unique_native_slices_ties_stay_together_and_empty_bins_visible():
    # Six native slices. With cuts 2, 2 all ties enter the small band.
    sizes = [1, 2, 2, 2, 9, 10]
    raw = pd.DataFrame([
        row("p", i, sz if i else 0, 0, 0 if i else sz, fold=i % 2)
        for i, sz in enumerate(sizes)
    ])
    # Additional repeats and protocols must leave the native reference distribution unchanged.
    raw = pd.concat([raw, raw.assign(seed=3), raw.assign(protocol="C")], ignore_index=True)
    tables = summarize(raw)
    bins = tables["tumor_size_tertiles"].query("protocol == 'A'").set_index("tumor_size_tertile")
    assert (bins.cutoff_small_px == 2).all() and (bins.cutoff_medium_px == 2).all()
    assert (bins.n_cutoff_positive_slices == 6).all()
    assert bins.loc[["small", "medium", "large"], "n_slices"].tolist() == [4, 0, 2]
    assert bins.loc["small", "mean_slice_dice"] == pytest.approx(3 / 4)
    assert np.isnan(bins.loc["medium", "mean_slice_dice"])
    assert bins.loc["large", "mean_patient_slice_dice"] == 1
    assert tables["site_c"].iloc[0].low_n
    assert not tables["site_c"].iloc[0].eligible_for_site_inference
    assert np.isnan(tables["metrics_comparison"].iloc[0].empty_slice_fp_rate)


def test_all_empty_and_no_false_positive():
    tables = summarize(pd.DataFrame([row("p", 0, 0, 0, 0)]))
    summary = tables["metrics_comparison"].iloc[0]
    assert summary.all_slice_mean_dice == 1 and summary.mean_patient_dice == 1
    assert summary.empty_slice_fp_rate == 0 and summary.n_empty_slices == 1
    assert np.isnan(summary.tumor_positive_slice_dice)
    sizes = tables["tumor_size_tertiles"]
    assert len(sizes) == 3 and sizes.cutoff_small_px.isna().all()
    assert (sizes.n_slices == 0).all() and sizes.mean_slice_dice.isna().all()


def test_duplicates_seed_denominators_and_changed_native_truth_rejected():
    raw = repeated()
    with pytest.raises(ValueError, match="Repeated out-of-fold"):
        summarize(pd.concat([raw, raw.iloc[:1].assign(fold=8)]))
    with pytest.raises(ValueError, match="same set of native slices"):
        summarize(raw.iloc[1:])
    changed = raw.copy()
    changed.loc[0, ["fn", "tn"]] = [1, 97]
    with pytest.raises(ValueError, match="ground truth"):
        summarize(changed)
    with pytest.raises(ValueError, match="outer-test"):
        summarize(raw.assign(role="val"))


def test_metadata_flags_and_pixel_counts_checked():
    raw = repeated()
    with pytest.raises(ValueError, match="has_tumor"):
        summarize(raw.assign(has_tumor=0))
    with pytest.raises(ValueError, match="pixel counts"):
        summarize(raw.assign(tn=-1))
    with pytest.raises(ValueError, match="pixel counts"):
        summarize(raw.assign(tn=0.5))
    with pytest.raises(ValueError, match="boolean"):
        summarize(raw.assign(low_n="unknown"))
    tables = summarize(raw.assign(low_n=raw.low_n.astype(str)))
    assert tables["metrics_comparison"].iloc[0].n_low_n_patients == 1
