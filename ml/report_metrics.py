"""Aggregate native-grid out-of-fold predictions. Rows describe one dataset.

Each patient is reconstructed across folds before pooling foreground counts.
Patients have equal weight in the primary Dice, IoU, precision and recall
summaries. Within each patient, seeds have equal weight. Slice summaries
weight each eligible native slice equally after averaging its seeds. An empty
denominator is reported as missing together with a count of zero.
"""

import numpy as np
import pandas as pd

from ml.metrics import metrics_from_counts

EXPERIMENT = ["model", "protocol"]
PATIENT = [*EXPERIMENT, "patient", "site", "low_n"]
PIXELS = ["tp", "fp", "fn", "tn"]
RATIOS = ["dice", "iou", "precision", "recall"]
SIZE_LABELS = ("small", "medium", "large")


def _bool_column(series):
    # CSV reads may yield strings. Python's bool("False") would corrupt every group.
    parsed = series.map({True: True, False: False, "True": True, "False": False})
    if parsed.isna().any():
        raise ValueError(f"Invalid boolean value in {series.name}")
    return parsed.astype(bool)


def _checked_slices(raw):
    columns = [*PATIENT, "slice", "fold", "seed", "has_tumor", *PIXELS]
    missing = set(columns).difference(raw.columns)
    if missing:
        raise ValueError(f"Required prediction columns missing: {sorted(missing)}")
    if raw.empty or raw[columns].isna().any().any():
        raise ValueError("Expected complete, nonempty prediction records")
    if "role" in raw and not raw["role"].eq("test").all():
        raise ValueError("Only outer-test predictions are eligible for reporting")
    frame = raw[columns].copy()
    for column in ("has_tumor", "low_n"):
        frame[column] = _bool_column(frame[column])
    for column in PIXELS:
        values = pd.to_numeric(frame[column], errors="raise")
        if not (np.isfinite(values) & (values >= 0) & (values == np.floor(values))).all():
            raise ValueError(f"Invalid pixel counts in {column}")
        frame[column] = values.astype("int64")
    frame["area"] = frame["tp"] + frame["fn"]
    frame["total_pixels"] = frame[PIXELS].sum(axis=1)
    if not frame["total_pixels"].gt(0).all():
        raise ValueError("Empty native pixel grid")
    if not frame["area"].gt(0).eq(frame["has_tumor"]).all():
        raise ValueError("has_tumor disagrees with the native ground truth")
    if frame.groupby("patient")["site"].nunique().gt(1).any():
        raise ValueError("Inconsistent patient site")
    if frame.groupby("site")["low_n"].nunique().gt(1).any():
        raise ValueError("Inconsistent low_n site flag")
    native_key = ["patient", "slice"]
    if frame.duplicated([*EXPERIMENT, "seed", *native_key]).any():
        raise ValueError("Repeated out-of-fold prediction for one patient/slice/seed")
    if frame.groupby(native_key)[["area", "total_pixels"]].nunique().gt(1).any().any():
        raise ValueError("Native ground truth or slice dimensions differ across predictions")
    # Seeds are repeated measurements of the same cohort within an experiment.
    repeats = frame.groupby([*EXPERIMENT, *native_key])["seed"].transform("size")
    if not repeats.eq(frame.groupby(EXPERIMENT)["seed"].transform("nunique")).all():
        raise ValueError("Seeds do not cover the same set of native slices")
    denominator = 2 * frame["tp"] + frame["fp"] + frame["fn"]
    frame["slice_dice"] = (2 * frame["tp"]).div(denominator.where(denominator > 0)).fillna(1.0)
    frame["positive_dice"] = frame["slice_dice"].where(frame["has_tumor"])
    frame["empty_fp"] = ~frame["has_tumor"] & frame["fp"].gt(0)
    return frame


def _patient_tables(frame):
    # Fold is deliberately absent from the key. Under A a patient can span many test folds.
    groups = frame.groupby([*PATIENT, "seed"], sort=True)
    patient_seed = groups[PIXELS].sum().join(
        groups.agg(
            n_slices=("slice", "size"),
            n_positive_slices=("has_tumor", "sum"),
            n_test_folds=("fold", "nunique"),
            sum_slice_dice=("slice_dice", "sum"),
            sum_positive_slice_dice=("positive_dice", "sum"),
            n_empty_fp_slices=("empty_fp", "sum"),
        )
    ).reset_index()
    patient_seed["n_empty_slices"] = patient_seed["n_slices"] - patient_seed["n_positive_slices"]
    pooled = [metrics_from_counts(*counts) for counts in patient_seed[PIXELS].itertuples(
        index=False, name=None
    )]
    patient_seed[RATIOS] = pd.DataFrame(pooled, columns=RATIOS)
    groups = patient_seed.groupby(PATIENT)
    counts = ["n_slices", "n_positive_slices", "n_empty_slices"]
    repeated = [*RATIOS, "sum_slice_dice", "sum_positive_slice_dice", "n_empty_fp_slices"]
    patients = groups[counts].first().join(groups[repeated].mean()).join(
        groups["seed"].size().rename("n_seeds")
    ).reset_index().rename(columns={"n_empty_fp_slices": "mean_n_empty_fp_slices"})
    for table, false_positives in (
        (patient_seed, "n_empty_fp_slices"), (patients, "mean_n_empty_fp_slices")
    ):
        table["all_slice_mean_dice"] = table["sum_slice_dice"] / table["n_slices"]
        table["tumor_positive_slice_dice"] = table["sum_positive_slice_dice"].div(
            table["n_positive_slices"].where(table["n_positive_slices"] > 0)
        )
        table["empty_slice_fp_rate"] = table[false_positives].div(
            table["n_empty_slices"].where(table["n_empty_slices"] > 0)
        )
    return patient_seed, patients


def _summaries(patients, keys):
    rows = []
    for identity, group in patients.groupby(keys, sort=True):
        n_slices = int(group["n_slices"].sum())
        n_positive = int(group["n_positive_slices"].sum())
        n_empty = n_slices - n_positive
        low_n = group.loc[group["low_n"]]
        rows.append({
            **dict(zip(keys, identity, strict=True)),
            "n_patients": len(group), "n_seeds": int(group["n_seeds"].iloc[0]),
            "n_sites": group["site"].nunique(), "n_low_n_sites": low_n["site"].nunique(),
            "n_low_n_patients": len(low_n), "n_slices": n_slices, "n_positive_slices": n_positive,
            "n_empty_slices": n_empty, "n_patients_with_positive_slices": int(
                group["n_positive_slices"].gt(0).sum()
            ),
            **{f"mean_patient_{metric}": group[metric].mean() for metric in RATIOS},
            "worst_patient_dice": group["dice"].min(),
            "all_slice_mean_dice": group["sum_slice_dice"].sum() / n_slices,
            "all_slice_note": "Both-empty slices score 1 and can inflate this mean.",
            "tumor_positive_slice_dice": (
                group["sum_positive_slice_dice"].sum() / n_positive if n_positive else np.nan
            ),
            "mean_n_empty_fp_slices": group["mean_n_empty_fp_slices"].sum(),
            "empty_slice_fp_rate": group["mean_n_empty_fp_slices"].sum() / n_empty if n_empty else np.nan,
        })
    return pd.DataFrame(rows)


def _size_table(frame):
    positive = frame.loc[frame["has_tumor"]]
    cohort = positive.drop_duplicates(["patient", "slice"])
    areas = np.sort(cohort["area"].to_numpy())
    n = len(areas)
    lower = int(areas[(n - 1) // 3]) if n else np.nan
    upper = int(areas[(2 * n - 1) // 3]) if n else np.nan
    # Cutoffs are observed (nearest-rank) quantiles. Ties stay in the lower band.
    slices = positive.groupby([*PATIENT, "slice", "area"], as_index=False)["slice_dice"].mean()
    slices["tertile"] = np.select(
        [slices["area"] <= lower, slices["area"] <= upper], SIZE_LABELS[:2], default="large"
    )
    groups = slices.groupby([*EXPERIMENT, "tertile"])
    rows = []
    for model, protocol in frame[EXPERIMENT].drop_duplicates().sort_values(EXPERIMENT).itertuples(
        index=False, name=None
    ):
        for label in SIZE_LABELS:
            key = (model, protocol, label)
            group = groups.get_group(key) if key in groups.indices else slices.iloc[:0]
            patients = group.groupby("patient")["slice_dice"].mean()
            rows.append({
                "model": model, "protocol": protocol, "tumor_size_tertile": label,
                "cutoff_small_px": lower, "cutoff_medium_px": upper,
                "n_cutoff_positive_slices": n, "n_patients": len(patients), "n_slices": len(group),
                "n_low_n_patients": group.loc[group["low_n"], "patient"].nunique(),
                "mean_slice_dice": group["slice_dice"].mean(),
                "mean_patient_slice_dice": patients.mean(),
            })
    return pd.DataFrame(rows)


def summarize(raw: pd.DataFrame) -> dict[str, pd.DataFrame]:
    """Compute descriptive tables from certified out-of-fold rows on a single cohort.

    Slice means average seed results per native slice and then average slices.
    Patient metrics average each patient's per-seed pooled ratios. Denominators
    count distinct slices or patients, never repeats. The empty-slice FP rate is
    the fraction of GT-empty slices that contain at least one predicted pixel.
    """
    frame = _checked_slices(raw)
    patient_seed, patients = _patient_tables(frame)
    comparison = _summaries(patients, EXPERIMENT)
    site_keys = [*EXPERIMENT, "site", "low_n"]
    site_c = _summaries(patients.loc[patients["protocol"] == "C"], site_keys)
    if site_c.empty:
        site_c = pd.DataFrame(columns=[*site_keys, *comparison.columns.difference(EXPERIMENT)])
    site_c["eligible_for_site_inference"] = ~site_c["low_n"].astype(bool)
    return {
        "metrics_comparison": comparison,
        "patient_seed": patient_seed,
        "patients": patients,
        "site_c": site_c,
        "tumor_size_tertiles": _size_table(frame),
    }
