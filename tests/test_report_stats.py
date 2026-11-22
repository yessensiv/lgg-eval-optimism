import numpy as np
import pandas as pd
import pytest
from scipy.stats import mannwhitneyu

from ml.report_stats import CONTRASTS, holm_adjust, paired_comparisons, site_intervals


def patient_rows(groups):
    return pd.DataFrame([
        {"model": "unet", "protocol": name, "patient": pid, "site": f"site{pid % 2}",
         "low_n": pid % 2 == 0, "dice": value}
        for name, values in groups.items() for pid, value in values
    ])


def test_holm_known_values_and_order():
    assert holm_adjust([0.03, 0.8, 0.01, 0.02]) == pytest.approx([0.06, 0.8, 0.04, 0.06])
    assert holm_adjust([]).size == 0
    assert holm_adjust([0.9, 0.9]).tolist() == [1, 1]
    with pytest.raises(ValueError, match="finite"):
        holm_adjust([np.nan])


def test_pairing_direction_rank_ties_and_per_patient_sampling():
    # Nonzero differences +.2, -.2, +.3 have average ranks 1.5,1.5,3.
    frame = patient_rows({
        "A": [(0, 0.4), (1, 0.3), (2, 0.6), (3, 0.15)],
        "B": [(3, 0.15), (0, 0.2), (2, 0.3), (1, 0.5)],
    })
    result = paired_comparisons(frame, seed=8).iloc[0]
    assert (result.protocol_left, result.protocol_right, result.n_matched) == ("A", "B", 4)
    assert result.rank_biserial_effect == pytest.approx(0.5)
    assert result.mean_difference == pytest.approx(0.075)
    assert result.ci_low == pytest.approx(-0.10)
    assert result.ci_high == pytest.approx(0.25)
    assert result.resamples == 10_000 and result.unit == "patient" and result.seed == 8
    assert result.n_left_only == result.n_right_only == 0
    assert result.method == "Wilcoxon signed-rank"
    pd.testing.assert_frame_equal(
        paired_comparisons(frame, seed=8),
        paired_comparisons(frame.sample(frac=1, random_state=1), seed=8),
    )


def test_all_ties_and_holm_families_are_separate_per_model():
    frame = patient_rows({name: [(0, 0.83), (1, 0.18)] for name in ("A", "B", "C", "B_matched")})
    both = pd.concat([frame, frame.assign(model="resnet_unet")], ignore_index=True)
    summary = paired_comparisons(both, seed=3, resamples=50)
    assert len(summary) == 2 * len(CONTRASTS)
    assert set(zip(summary.protocol_left, summary.protocol_right)) == set(CONTRASTS)
    assert (summary.holm_family_size == 5).all()
    assert (summary[["p_value", "p_holm"]] == 1).all().all()
    assert (summary[["mean_difference", "ci_low", "ci_high", "rank_biserial_effect"]] == 0).all().all()


def test_partial_overlap_separates_cohort_difference_and_paired_inference():
    frame = patient_rows({"A": [(0, 0.5), (1, 0.4), (2, 0.2)], "B": [(0, 0.3), (9, 1.0)]})
    entry = paired_comparisons(frame, seed=5, resamples=100).iloc[0]
    assert (entry.n_left, entry.n_right, entry.n_matched) == (3, 2, 1)
    assert entry.p_value == 1.0
    assert entry.mean_difference == pytest.approx(0.2)
    assert entry.cohort_mean_difference == pytest.approx(1.1 / 3 - 0.65)
    assert entry.ci_low == pytest.approx(entry.ci_high)
    assert "Partially overlapping" in entry.note
    assert entry.rank_biserial_effect == pytest.approx(1.0)


def test_mann_whitney_when_sets_are_disjoint():
    frame = patient_rows({"A": [(0, 0.9), (1, 1.0)], "B": [(2, 0.4), (3, 0.6)]})
    entry = paired_comparisons(frame, seed=12, resamples=500).iloc[0]
    assert entry.method == "Mann-Whitney U" and entry.n_matched == 0
    assert entry.p_value == pytest.approx(mannwhitneyu([0.9, 1.0], [0.4, 0.6]).pvalue)
    assert entry.rank_biserial_effect == pytest.approx(1.0)
    assert entry.mean_difference == pytest.approx(0.45)
    assert 0.0 < entry.ci_low < entry.ci_high < 1.0


def test_duplicate_patients_rejected_before_inference():
    frame = patient_rows({"A": [(0, 1), (0, 0.2)], "B": [(0, 0.5)]})
    with pytest.raises(ValueError, match="seed averaging"):
        paired_comparisons(frame, seed=0)


def test_site_intervals_exclude_small_sites_from_inference_only():
    frame = patient_rows({
        "C": [(0, 0.2), (1, 0.4), (3, 0.6), (5, 0.8), (7, 0.9), (9, 0.3)],
        "A": [(0, 1.0)],
    })
    result = site_intervals(frame, seed=29, resamples=211).set_index("site")
    small, eligible = result.loc["site0"], result.loc["site1"]
    assert small.n_patients == 1 and small.mean_patient_dice == pytest.approx(0.2)
    assert np.isnan(small.ci_low) and np.isnan(small.ci_high)
    assert small.status == "descriptive only (low_n)" and small.resamples == 0
    assert eligible.n_patients == 5 and eligible.mean_patient_dice == pytest.approx(0.6)
    assert eligible.ci_low < eligible.mean_patient_dice < eligible.ci_high
    assert eligible.status == "eligible for within-site CI"
    assert result["protocol"].tolist() == ["C", "C"]
    shuffled = frame.sample(frac=1, random_state=2)
    pd.testing.assert_frame_equal(
        result, site_intervals(shuffled, seed=29, resamples=211).set_index("site")
    )
