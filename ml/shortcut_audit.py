"""Test whether a held-out patient's images carry information about tissue source site."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from PIL import Image
from sklearn.model_selection import StratifiedKFold

from ml.provenance import ROOT, exclusive_run, write_run_log
from ml.report_stats import holm_adjust

IMAGE_VIEWS = ("full", "tumor_zeroed")
NORMALIZATIONS = ("raw", "per_patient", "per_slice")
SETTINGS = [(view, norm) for view in IMAGE_VIEWS for norm in NORMALIZATIONS] + [("mask_only", "none")]


def _moments(image, foreground):
    """Per-channel distribution and first-order texture on native brain pixels."""
    pixels = image[foreground]
    if not len(pixels):
        return 0, np.zeros((7, 3)), np.zeros((2, 3))
    location = np.vstack((
        pixels.mean(axis=0), pixels.std(axis=0),
        np.quantile(pixels, (0.1, 0.25, 0.5, 0.75, 0.9), axis=0),
    ))
    texture = []
    for axis in (0, 1):
        # Only adjacent pairs of retained brain pixels contribute.
        valid = (foreground[:-1] & foreground[1:] if axis == 0
                 else foreground[:, :-1] & foreground[:, 1:])
        differences = np.abs(np.diff(image, axis=axis)[valid])
        texture.append(differences.mean(axis=0) if len(differences) else np.zeros(3))
    return len(pixels), location, np.array(texture)


def _image_features(summaries):
    count = np.asarray([n for n, _, _ in summaries], dtype=np.float64)
    loc = np.stack([v for _, v, _ in summaries])
    texture = np.stack([v for _, _, v in summaries])
    # z-scoring is an affine transform. Quantiles and means translate and scale,
    # SDs and absolute neighbor differences only scale. This avoids repeated TIFF reads.
    raw = np.concatenate((loc, texture), axis=1).mean(axis=0).ravel()
    weights = count / max(1.0, count.sum())
    means = loc[:, 0]
    patient_mean = weights @ means
    variance = weights @ (np.square(loc[:, 1]) + np.square(means - patient_mean))
    result = {"raw": raw}
    for name, center, scale in (
        ("per_patient", patient_mean, np.sqrt(variance)),
        ("per_slice", means, loc[:, 1]),
    ):
        denominator = np.where(scale > 1e-8, scale, 1)
        centered = (loc - np.asarray(center).reshape(-1, 1, 3)) / denominator.reshape(-1, 1, 3)
        centered[:, 1] = loc[:, 1] / denominator
        values = np.concatenate((centered, texture / denominator.reshape(-1, 1, 3)), axis=1)
        values[count == 0] = 0
        result[name] = values.mean(axis=0).ravel()
    return result


def _shape_features(mask):
    """Native mask only. A fixed zero vector represents an empty annotation."""
    y, x = np.nonzero(mask)
    if not len(x):
        return np.zeros(7)
    height, width = mask.shape
    # Include boundaries along the frame edges.
    padded = np.pad(mask, 1)
    perimeter = (np.count_nonzero(padded[:, 1:] != padded[:, :-1])
                 + np.count_nonzero(padded[1:] != padded[:-1]))
    return np.array([
        1.0, len(x) / mask.size, perimeter / (height + width), x.mean() / width,
        y.mean() / height, (x.max() - x.min() + 1) / width, (y.max() - y.min() + 1) / height,
    ])


def _features(index, patient_ids):
    groups = index.groupby("patient", sort=False)
    features = {setting: [] for setting in SETTINGS}
    for patient in patient_ids:
        summaries = {view: [] for view in IMAGE_VIEWS}
        shapes = []
        for row in groups.get_group(patient).sort_values("slice").itertuples():
            with Image.open(row.img_path) as source:
                image = np.asarray(source, dtype=np.float64)
            with Image.open(row.mask_path) as source:
                mask = np.asarray(source) != 0
            if image.ndim != 3 or image.shape[-1] != 3 or mask.shape != image.shape[:2]:
                raise ValueError(f"Expected a paired three-channel image and 2D mask for {patient}")
            brain = image.any(axis=-1)
            summaries["full"].append(_moments(image, brain))
            # Outside the annotation this is identical to zeroing its pixels first.
            # Neither normalization nor texture can see the masked intensities.
            summaries["tumor_zeroed"].append(_moments(image, brain & ~mask))
            shapes.append(_shape_features(mask))
        for view in IMAGE_VIEWS:
            for norm, vector in _image_features(summaries[view]).items():
                features[view, norm].append(vector)
        features["mask_only", "none"].append(np.mean(shapes, axis=0))
    return {setting: np.stack(rows) for setting, rows in features.items()}


def _partition(index, requested, seed, min_patients):
    if requested < 2 or min_patients < 1:
        raise ValueError("Require at least two CV folds and a positive min_patients_per_site")
    if index.empty or index[["patient", "site", "slice"]].isna().any().any():
        raise ValueError("Patient, site and slice identifiers must be present")
    if index.duplicated(["patient", "slice"]).any():
        raise ValueError("Duplicate patient/slice in shortcut audit")
    patients = index[["patient", "site"]].drop_duplicates().sort_values("patient")
    if patients.patient.duplicated().any():
        raise ValueError("A patient is associated with multiple sites")
    sites = patients.groupby("site", as_index=False).size().rename(columns={"size": "n_patients"})
    sites["eligible"] = sites.n_patients >= 2
    sites["low_n"] = sites.n_patients < min_patients
    sites["reason"] = np.where(sites.eligible, "included", "singleton: no grouped holdout possible")
    eligible = sites.loc[sites.eligible]
    if len(eligible) < 2:
        raise ValueError("Need at least two sites with at least two distinct patients; counts = "
                         + str(dict(zip(sites.site, sites.n_patients))))
    n_folds = min(requested, int(eligible.n_patients.min()))
    patients = patients.loc[patients.site.isin(eligible.site)].reset_index(drop=True)
    sites = sites.sort_values("site").reset_index(drop=True)
    patients["low_n"] = patients.site.isin(sites.loc[sites.low_n, "site"])
    y = np.asarray(pd.Categorical(patients.site, categories=sorted(eligible.site)).codes, dtype=int)
    assigned = np.full(len(y), -1, dtype=int)
    splitter = StratifiedKFold(n_splits=n_folds, shuffle=True, random_state=seed)
    for number, (train, test) in enumerate(splitter.split(np.zeros(len(y)), y)):
        assert set(patients.patient.iloc[test]).isdisjoint(patients.patient.iloc[train])
        assert set(y[test]) == set(y[train]) == set(y), "Every site needs representation in each role"
        assert np.all(assigned[test] == -1), "Patient received duplicate outer test assignment"
        assigned[test] = number
    assert np.all(assigned >= 0), "Patient omitted from shortcut cross-validation"
    patients["fold"] = assigned
    return patients, sites, y


def _shuffled_labels(y, assigned, permutations, seed):
    """Each row keeps original class counts within every fixed validation block."""
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
    labels = np.tile(y, (1 + permutations, 1))
    for fold in np.unique(assigned):
        block = np.flatnonzero(assigned == fold)
        labels[1:, block] = rng.permuted(labels[1:, block], axis=1)
    return labels


def _accuracy(x, labels, assignment):
    """Refit nearest-centroid discriminants for the observed and each permuted labeling."""
    if not np.isfinite(x).all():
        raise ValueError("Nonfinite shortcut features")
    classes = np.unique(labels[0])
    predictions = np.empty_like(labels)
    for fold in np.unique(assignment):
        train = assignment != fold
        test = ~train
        location, scale = x[train].mean(axis=0), x[train].std(axis=0)
        # Constant training features get zero weight, including tiny round-off noise.
        z = (x - location) * np.divide(1.0, scale, out=np.zeros_like(scale), where=scale > 1e-8)
        for start in range(0, len(labels), 128):
            block = labels[start:start + 128, train]
            distances = []
            for site in classes:
                membership = block == site
                centers = (membership @ z[train]) / membership.sum(axis=1)[:, None]
                distances.append(np.square(z[test][None, :, :] - centers[:, None, :]).sum(axis=2))
            predictions[start:start + len(block), test] = np.argmin(distances, axis=0)
    # Balanced accuracy = arithmetic mean of per-class recalls across held-out patients.
    correct = predictions == labels
    recalls = []
    for site in classes:
        members = labels == site
        recalls.append((correct & members).sum(axis=1) / members.sum(axis=1))
    scores = np.mean(recalls, axis=0)
    return scores, predictions[0]


def run_audit(
    index, *, seed, folds, permutations, output, min_patients_per_site=5,
    dataset="unspecified", config=None,
):
    """Run all seven prespecified comparisons; output is the target tables directory."""
    if permutations < 1:
        raise ValueError("At least one Monte Carlo permutation is required")
    patients, sites, y = _partition(index, folds, seed, min_patients_per_site)
    assigned = patients.fold.to_numpy()
    labels = _shuffled_labels(y, assigned, permutations, seed)
    features = _features(index, patients.patient)
    eligible = sorted(sites.loc[sites.eligible, "site"])
    shared = {
        "dataset": dataset, "seed": seed, "requested_folds": folds,
        "folds": int(patients.fold.nunique()), "n_patients": len(patients),
        "chance": 1 / len(eligible), "n_permutations": permutations,
        "eligible_sites": json.dumps(eligible),
        "excluded_sites": json.dumps(sorted(sites.loc[~sites.eligible, "site"])),
        "low_n_sites": json.dumps(sorted(sites.loc[sites.low_n, "site"])),
    }
    rows = []
    for region, normalization in SETTINGS:
        scores, prediction = _accuracy(features[region, normalization], labels, assigned)
        # Numerical tolerance includes null draws tied under a different summation order.
        exceedances = int(np.count_nonzero(scores[1:] >= scores[0] - 1e-12))
        rows.append({
            **shared, "region": region, "normalization": normalization,
            "balanced_accuracy": float(scores[0]), "above_chance": float(scores[0] - shared["chance"]),
            "null_at_least_observed": exceedances, "p_value": (1 + exceedances) / (1 + permutations),
        })
        patients[f"prediction_{region}_{normalization}"] = np.asarray(eligible)[prediction]
    result = pd.DataFrame(rows)
    result["p_holm"] = holm_adjust(result.p_value)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    settings = dict(config or {})
    settings.update(seed=seed, requested_folds=folds, permutations=permutations,
                    min_patients_per_site=min_patients_per_site, classifier="nearest centroid")
    with exclusive_run(output / ".shortcut.lock"), TemporaryDirectory(dir=output) as stage:
        stage = Path(stage)
        result.to_csv(stage / "shortcut_audit.csv", index=False)
        sites.assign(dataset=dataset).to_csv(stage / "shortcut_sites.csv", index=False)
        patients.assign(dataset=dataset).to_csv(stage / "shortcut_folds.csv", index=False)
        write_run_log(stage / "shortcut_audit_run.json", seed=seed, config=settings, dataset=dataset,
                      eligibility=sites.to_dict("records"), effective_folds=shared["folds"])
        for name in ("shortcut_audit.csv", "shortcut_sites.csv", "shortcut_folds.csv",
                     "shortcut_audit_run.json"):
            (stage / name).replace(output / name)
    return result


def main():
    from ml.run_protocols import prepare_index
    from ml.training_config import load_study_config

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", choices=("synthetic", "real"), default="real")
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    parser.add_argument("--seed", type=int)
    parser.add_argument("--folds", type=int)
    parser.add_argument("--permutations", type=int)
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    config = load_study_config(args.config)
    index = prepare_index(config, args.data, strict=args.strict)
    results = ROOT / config["paths"]["results"]
    output = args.output_dir or (results / "synthetic" if args.data == "synthetic" else results) / "tables"
    report = run_audit(
        index, seed=config["seeds"][0] if args.seed is None else args.seed,
        folds=config["k_folds"] if args.folds is None else args.folds,
        permutations=(config["statistics"]["audit_permutations"]
                      if args.permutations is None else args.permutations),
        min_patients_per_site=config["min_patients_per_site"], output=output,
        dataset=args.data, config=config,
    )
    print(report.to_string(index=False))


if __name__ == "__main__":
    main()
