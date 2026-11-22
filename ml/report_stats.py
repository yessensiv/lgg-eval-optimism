"""Patient-level protocol contrasts from seed-averaged, out-of-fold pooled Dice."""

import numpy as np
import pandas as pd
from scipy.stats import mannwhitneyu, rankdata, wilcoxon

CONTRASTS = (("A", "B"), ("B", "C"), ("A", "C"), ("B_matched", "B"), ("B_matched", "C"))


def holm_adjust(pvalues):
    """Step-down Holm familywise adjustment in original input order."""
    p = np.asarray(pvalues, dtype=np.float64)
    if p.ndim != 1 or not np.all(np.isfinite(p) & (p >= 0) & (p <= 1)):
        raise ValueError("p-values must be a one-dimensional sequence of finite values in [0, 1]")
    order = np.argsort(p, kind="stable")
    adjusted = np.empty_like(p)
    adjusted[order] = np.minimum(1, np.maximum.accumulate(p[order] * np.arange(p.size, 0, -1)))
    return adjusted


def _signed_rank(differences):
    # Rounding only for ranks prevents nominal ties being broken by subtraction noise.
    differences = np.round(differences, decimals=14)
    nonzero = differences[differences != 0]
    if nonzero.size == 0:
        return 0.0, 1.0, 0.0
    ranks = rankdata(np.abs(nonzero), method="average")
    effect = np.dot(np.sign(nonzero), ranks) / ranks.sum()
    if nonzero.size == 1:
        return 0.0, 1.0, float(effect)
    result = wilcoxon(nonzero, alternative="two-sided", method="auto")
    return float(result.statistic), float(result.pvalue), float(effect)


def _bootstrap(shared_left, shared_right, left_only, right_only, rng, resamples):
    """Repeat the patient sampling scheme, preserving all shared pairs and group sizes."""
    paired_means = np.empty(resamples) if shared_left.size else None
    cohort_means = np.empty(resamples)
    n_left = shared_left.size + left_only.size
    n_right = shared_right.size + right_only.size
    for start in range(0, resamples, 256):
        stop = min(start + 256, resamples)
        size = stop - start
        left_sum, right_sum = np.zeros(size), np.zeros(size)
        if shared_left.size:
            draws = rng.integers(shared_left.size, size=(size, shared_left.size))
            left_sum = shared_left[draws].sum(axis=1)
            right_sum = shared_right[draws].sum(axis=1)
            paired_means[start:stop] = (left_sum - right_sum) / shared_left.size
        if left_only.size:
            draws = rng.integers(left_only.size, size=(size, left_only.size))
            left_sum += left_only[draws].sum(axis=1)
        if right_only.size:
            draws = rng.integers(right_only.size, size=(size, right_only.size))
            right_sum += right_only[draws].sum(axis=1)
        cohort_means[start:stop] = left_sum / n_left - right_sum / n_right
    cohort_ci = np.quantile(cohort_means, [0.025, 0.975])
    primary_ci = np.quantile(paired_means, [0.025, 0.975]) if shared_left.size else cohort_ci
    return primary_ci, cohort_ci


def _contrast(left, right, rng, resamples):
    shared = left.index.intersection(right.index, sort=True)
    shared_left = left.loc[shared].to_numpy()
    shared_right = right.loc[shared].to_numpy()
    left_only = left.drop(shared).to_numpy()
    right_only = right.drop(shared).to_numpy()
    primary_ci, cohort_ci = _bootstrap(
        shared_left, shared_right, left_only, right_only, rng, resamples
    )
    cohort_difference = left.mean() - right.mean()
    if shared.size:
        differences = shared_left - shared_right
        statistic, p_value, rank_biserial = _signed_rank(differences)
        difference = differences.mean()
        method = "Wilcoxon signed-rank"
        estimand = "mean paired difference among matched patients"
        effect_type = "matched-pairs rank-biserial"
        note = "Identical patient sets."
        if left_only.size or right_only.size:
            note = (
                "Partially overlapping cohorts. Primary inference uses only the shared patients. "
                "The cohort summary uses all patients and resamples shared pairs together, "
                "with separate resampling of unmatched patients within each side."
            )
    else:
        test = mannwhitneyu(left_only, right_only, alternative="two-sided", method="auto")
        statistic, p_value = float(test.statistic), float(test.pvalue)
        rank_biserial = 2 * statistic / (left.size * right.size) - 1
        difference = cohort_difference
        method = "Mann-Whitney U"
        estimand = "difference of independent cohort means"
        effect_type = "independent-sample rank-biserial"
        note = (
            "No shared patients. Bootstrap samples each cohort independently. "
            "The two-sided U test compares distributions."
        )
    return {
        "n_left": left.size, "n_right": right.size, "n_matched": shared.size,
        "n_left_only": left_only.size, "n_right_only": right_only.size,
        "method": method, "estimand": estimand, "mean_difference": difference,
        "ci_low": primary_ci[0], "ci_high": primary_ci[1],
        "rank_biserial_effect": rank_biserial, "rank_biserial_type": effect_type,
        "test_statistic": statistic, "p_value": p_value,
        "cohort_mean_difference": cohort_difference,
        "cohort_ci_low": cohort_ci[0], "cohort_ci_high": cohort_ci[1], "note": note,
    }


def paired_comparisons(patients, *, seed, resamples=10000):
    """Contrast protocols left minus right. Holm adjusts all available contrasts per model.

    Input must contain one seed-averaged pooled Dice value per model, protocol, and
    patient. Pooled analyses retain patients from low-n institutions. Confidence
    intervals are percentile patient-level bootstrap intervals for mean differences.
    """
    if not isinstance(resamples, (int, np.integer)) or resamples < 1:
        raise ValueError("resamples must be a positive integer")
    keys = ["model", "protocol", "patient"]
    data = patients.loc[:, [*keys, "site", "low_n", "dice"]].copy()
    if data.empty or data.isna().any().any():
        raise ValueError("Patient rows and their identifiers, site, low_n and Dice are required")
    if data.duplicated(keys).any():
        raise ValueError(
            "Expected exactly one row per patient, model and protocol after seed averaging"
        )
    if data.groupby("patient")["site"].nunique().gt(1).any():
        raise ValueError("Site must be consistent for each patient")
    data["dice"] = pd.to_numeric(data["dice"], errors="raise")
    if not data["dice"].between(0, 1).all():
        raise ValueError("Patient Dice must be finite and in [0, 1]")
    rows = []
    for model, model_data in data.groupby("model", sort=True):
        scores = {
            name: group.set_index("patient")["dice"].sort_index()
            for name, group in model_data.groupby("protocol")
        }
        contrasts = []
        for left_name, right_name in CONTRASTS:
            if left_name not in scores or right_name not in scores:
                continue
            contrasts.append({
                "model": model, "protocol_left": left_name, "protocol_right": right_name,
                "direction": f"{left_name} minus {right_name}", "unit": "patient",
                "seed": int(seed), "resamples": resamples, "confidence_level": 0.95,
                "ci_method": "patient-level percentile bootstrap", "alternative": "two-sided",
                **_contrast(
                    scores[left_name], scores[right_name], np.random.default_rng(seed), resamples
                ),
            })
        adjusted = holm_adjust([entry["p_value"] for entry in contrasts])
        for entry, p_holm in zip(contrasts, adjusted):
            rows.append({**entry, "p_holm": p_holm, "holm_family_size": len(contrasts)})
    return pd.DataFrame.from_records(rows)


def site_intervals(patients, *, seed, resamples=10000):
    """Within-site percentile CIs for Protocol C's patient-average pooled Dice.

    The site size rule determines inference eligibility. Always return observed
    descriptive means and counts for small sites, leaving their CI bounds missing.
    """
    if not isinstance(resamples, (int, np.integer)) or resamples < 1:
        raise ValueError("resamples must be a positive integer")
    fields = ["model", "site", "patient", "low_n", "dice"]
    data = patients.loc[patients["protocol"] == "C", fields].copy()
    if data.isna().any().any() or data.duplicated(["model", "patient"]).any():
        raise ValueError("Protocol C requires one complete row per seed-averaged patient and model")
    data["dice"] = pd.to_numeric(data["dice"], errors="raise")
    if not data["dice"].between(0, 1).all():
        raise ValueError("Patient Dice must be finite and in [0, 1]")
    if not data["low_n"].isin([True, False]).all() or data.groupby("site")["low_n"].nunique().gt(1).any():
        raise ValueError("low_n must be a consistent boolean for each site")
    output = []
    for (model, site), group in data.groupby(["model", "site"], sort=True):
        values = group.sort_values("patient")["dice"].to_numpy()
        low_n = bool(group["low_n"].iloc[0])
        interval = [np.nan, np.nan]
        if not low_n:
            rng = np.random.default_rng(seed)
            means = np.empty(resamples)
            for start in range(0, resamples, 256):
                stop = min(start + 256, resamples)
                draws = rng.integers(values.size, size=(stop - start, values.size))
                means[start:stop] = values[draws].mean(axis=1)
            interval = np.quantile(means, [0.025, 0.975])
        output.append({
            "model": model, "protocol": "C", "site": site, "low_n": low_n,
            "n_patients": len(values), "mean_patient_dice": values.mean(),
            "ci_low": interval[0], "ci_high": interval[1],
            "status": "descriptive only (low_n)" if low_n else "eligible for within-site CI",
            "seed": seed, "resamples": 0 if low_n else resamples, "confidence_level": 0.95,
        })
    return pd.DataFrame.from_records(output, columns=[
        "model", "protocol", "site", "low_n", "n_patients", "mean_patient_dice",
        "ci_low", "ci_high", "status", "seed", "resamples", "confidence_level",
    ])
