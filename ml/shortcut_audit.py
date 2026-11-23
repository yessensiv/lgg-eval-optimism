"""Test whether a held-out patient's images carry information about tissue source site."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from PIL import Image
from sklearn.model_selection import StratifiedKFold
from sklearn.svm import _liblinear
from sklearn.svm._base import _get_liblinear_solver_type

from ml.provenance import ROOT, exclusive_run, write_run_log
from ml.report_stats import holm_adjust

IMAGE_VIEWS = ("full", "tumor_zeroed")
NORMALIZATIONS = ("raw", "per_patient", "per_slice")
SETTINGS = [(view, norm) for view in IMAGE_VIEWS for norm in NORMALIZATIONS] + [("mask_only", "none")]
CLASSIFIERS = ("nearest_centroid", "logistic_regression")
AGGREGATION = "Mean of slice feature vectors within patient; one held-out prediction per patient."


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


def _logistic_predict(train_x, test_x, labels, seed):
    """Refit scikit-learn's native one-vs-rest L2 logistic solver for every labeling.

    Using the underlying LIBLINEAR routine avoids millions of estimator/encoder
    constructions. Labels are already contiguous site codes. The regression test
    compares this path to independently fitted public LogisticRegression estimators.
    """
    solver = _get_liblinear_solver_type("ovr", "l2", "logistic_regression", False)
    _liblinear.set_verbosity_wrap(0)
    class_weights = np.ones(len(np.unique(labels[0])))
    sample_weights = np.ones(len(train_x))
    predictions = np.empty(labels.shape[:1] + (len(test_x),), dtype=int)
    for i, y in enumerate(np.ascontiguousarray(labels, dtype=np.float64)):
        coef, iterations = _liblinear.train_wrap(
            train_x, y, False, solver, 1e-4, 1.0, 1.0, class_weights, 1000, seed, 0.0,
            sample_weights,
        )
        if np.max(iterations) >= 1000:
            raise RuntimeError("Site logistic regression did not converge")
        logits = test_x @ coef[:, :-1].T + coef[:, -1]
        predictions[i] = logits[:, 0] > 0 if len(coef) == 1 else logits.argmax(axis=1)
    return predictions


def _accuracy(x, labels, assignment, classifier="nearest_centroid", seed=42):
    """Refit on each labeling and score one out-of-fold prediction per patient."""
    if not np.isfinite(x).all():
        raise ValueError("Nonfinite shortcut features")
    if classifier not in CLASSIFIERS:
        raise ValueError(f"Unknown shortcut classifier {classifier}")
    classes = np.unique(labels[0])
    predictions = np.empty_like(labels)
    for fold in np.unique(assignment):
        train = assignment != fold
        test = ~train
        location, scale = x[train].mean(axis=0), x[train].std(axis=0)
        # Constant training features get zero weight, including tiny round-off noise.
        z = (x - location) * np.divide(1.0, scale, out=np.zeros_like(scale), where=scale > 1e-8)
        if classifier == "logistic_regression":
            predictions[:, test] = _logistic_predict(z[train], z[test], labels[:, train], seed)
            continue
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


def _repeat(features, patients, sites, y, seed, folds, permutations, dataset):
    assigned = patients.fold.to_numpy()
    labels = _shuffled_labels(y, assigned, permutations, seed)
    eligible = sorted(sites.loc[sites.eligible, "site"])
    shared = {
        "dataset": dataset, "seed": seed, "requested_folds": folds,
        "folds": int(patients.fold.nunique()), "n_patients": len(patients),
        "chance": 1 / len(eligible), "n_permutations": permutations,
        "classification_level": "patient", "eligible_sites": json.dumps(eligible),
        "excluded_sites": json.dumps(sorted(sites.loc[~sites.eligible, "site"])),
        "low_n_sites": json.dumps(sorted(sites.loc[sites.low_n, "site"])),
    }
    rows, checks = [], []
    patients = patients.assign(seed=seed, dataset=dataset)
    delta = np.abs(features["full", "raw"] - features["tumor_zeroed", "raw"]).max(axis=1)
    patients["raw_feature_max_abs_difference"] = delta
    for classifier in CLASSIFIERS:
        # Retain the original nearest-centroid column names for existing OOF readers.
        prefix = "prediction" if classifier == "nearest_centroid" else f"prediction_{classifier}"
        for region, normalization in SETTINGS:
            scores, prediction = _accuracy(features[region, normalization], labels, assigned,
                                           classifier, seed)
            exceedances = int(np.count_nonzero(scores[1:] >= scores[0] - 1e-12))
            rows.append({
                **shared, "classifier": classifier, "region": region, "normalization": normalization,
                "balanced_accuracy": float(scores[0]), "above_chance": float(scores[0] - shared["chance"]),
                "null_at_least_observed": exceedances, "p_value": (1 + exceedances) / (1 + permutations),
            })
            patients[f"{prefix}_{region}_{normalization}"] = np.asarray(eligible)[prediction]
        changed = patients[f"{prefix}_full_raw"] != patients[f"{prefix}_tumor_zeroed_raw"]
        checks.append({
            "dataset": dataset, "seed": seed, "classifier": classifier, "n_patients": len(delta),
            "max_absolute_raw_feature_difference": delta.max(),
            "patients_with_changed_raw_features": np.count_nonzero(delta),
            "patients_with_changed_predicted_site": int(changed.sum()),
        })
    result = pd.DataFrame(rows)
    result["p_holm"] = result.groupby("classifier").p_value.transform(holm_adjust)
    return result, patients, pd.DataFrame(checks)


def run_audit(
    index, *, seed, folds, permutations, output, min_patients_per_site=5,
    dataset="unspecified", config=None, cv_seeds=None, jobs=1,
):
    """Use identical patient partitions and null labels across views and classifiers."""
    seeds = list(cv_seeds) if cv_seeds is not None else [seed]
    if not seeds or len(seeds) != len(set(seeds)) or seeds[0] != seed:
        raise ValueError("Supply distinct CV seeds starting with seed")
    if permutations < 1 or jobs < 1:
        raise ValueError("Permutation and worker counts must be positive")
    partitions = [_partition(index, folds, s, min_patients_per_site) for s in seeds]
    first, sites, y = partitions[0]
    features = _features(index, first.patient)
    for patients, _, codes in partitions:
        assert patients.patient.equals(first.patient) and np.array_equal(codes, y)
    repeats = Parallel(n_jobs=min(jobs, len(seeds)), prefer="processes")(
        delayed(_repeat)(features, patients, sites, y, s, folds, permutations, dataset)
        for s, (patients, _, _) in zip(seeds, partitions, strict=True)
    )
    result, patients, masking = (pd.concat(tables, ignore_index=True)
                                for tables in zip(*repeats, strict=True))
    summary = result.groupby(["dataset", "classification_level", "classifier", "region", "normalization"],
                             sort=False).balanced_accuracy.agg(
        n_seeds="size", balanced_accuracy_mean="mean", balanced_accuracy_min="min",
        balanced_accuracy_max="max",
    ).reset_index()
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    settings = dict(config or {})
    settings.update(cv_seeds=seeds, requested_folds=folds, permutations=permutations,
                    min_patients_per_site=min_patients_per_site, classifiers=list(CLASSIFIERS),
                    logistic_regression=dict(solver="LIBLINEAR one-vs-rest", penalty="L2", C=1.0,
                                             intercept_scaling=1.0, tol=1e-4, max_iter=1000),
                    holm_family="seven feature settings within classifier and CV seed",
                    classification_level="patient", aggregation=AGGREGATION)
    tables = {"shortcut_audit.csv": result, "shortcut_folds.csv": patients,
              "shortcut_sites.csv": sites.assign(dataset=dataset), "shortcut_summary.csv": summary,
              "shortcut_masking.csv": masking}
    with exclusive_run(output / ".shortcut.lock"), TemporaryDirectory(dir=output) as stage:
        stage = Path(stage)
        for name, table in tables.items():
            table.to_csv(stage / name, index=False)
        write_run_log(stage / "shortcut_audit_run.json", seed=seed if len(seeds) == 1 else seeds,
                      config=settings, dataset=dataset, eligibility=sites.to_dict("records"),
                      effective_folds=int(first.fold.nunique()), classification_level="patient",
                      aggregation=AGGREGATION)
        for name in (*tables, "shortcut_audit_run.json"):
            (stage / name).replace(output / name)
    return result


def main():
    from ml.run_protocols import prepare_index
    from ml.training_config import load_study_config

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", choices=("synthetic", "real"), default="real")
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--seed", type=int, help="Run a single CV seed")
    group.add_argument("--cv-seeds", nargs="+", type=int, help="Seeds for repeated patient CV")
    parser.add_argument("--jobs", type=int, default=1, help="Parallel CPU seed repeats")
    parser.add_argument("--folds", type=int)
    parser.add_argument("--permutations", type=int)
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--strict", action="store_true")
    args = parser.parse_args()
    config = load_study_config(args.config)
    index = prepare_index(config, args.data, strict=args.strict)
    results = ROOT / config["paths"]["results"]
    output = args.output_dir or (results / "synthetic" if args.data == "synthetic" else results) / "tables"
    seeds = args.cv_seeds or ([args.seed] if args.seed is not None else
                              list(range(42, 47)) if args.data == "real" else config["seeds"][:1])
    default_permutations = 9999 if args.data == "real" else config["statistics"]["audit_permutations"]
    run_audit(
        index, seed=seeds[0], cv_seeds=seeds, jobs=args.jobs,
        folds=config["k_folds"] if args.folds is None else args.folds,
        permutations=default_permutations if args.permutations is None else args.permutations,
        min_patients_per_site=config["min_patients_per_site"], output=output,
        dataset=args.data, config=config,
    )
    print(AGGREGATION)
    for name in ("shortcut_summary.csv", "shortcut_masking.csv"):
        print(pd.read_csv(output / name).to_string(index=False))


if __name__ == "__main__":
    main()
