"""Read published CV artifacts, reconstruct their splits and verify native pixel counts.

Reports verify all metadata, CSVs and sample PNGs. A recorded cohort digest is
compared with current source bytes when present. Legacy runs use fold membership
and native ground-truth checks. Checkpoints need a published digest. The two
fold-0 anchors for training-code equivalence also have their bytes hashed.
"""

import json
import re
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from pandas.api.types import is_bool_dtype, is_integer_dtype
from PIL import Image

from ml.fold_provenance import (
    ENV_PACKAGES,
    OPTIONAL_ENCODER_PACKAGE,
    historical_sources,
    same_training_sources,
)
from ml.metrics import pixel_counts
from ml.run_protocols import (
    Job,
    _digest_file,
    _expected_artifacts,
    _signature,
    code_fingerprint,
    study_fingerprint,
)
from ml.splits import PROTOCOLS, make_folds
from ml.training_config import MODELS

KEYS = ["patient", "site", "slice"]
COUNTS = ["tp", "fp", "fn", "tn"]
SAMPLE_COLUMNS = ["model", "protocol", "fold", "seed", *KEYS, "img_path", "mask_path",
                  "prediction_path"]

_OLD_PAPER_CODE = "29922af14380cf5a2c1264cc479cddc2398e0664ec2c9da79dba7ddf9d728f2f"
_NEW_PAPER_CODE = "3094e6c78d46120fc5efd32ee99547dc9beb87be6188592edd2f05abe72cae92"
_EQUIVALENCE_DIR = Path(__file__).resolve().parents[1] / "docs" / "equivalence"
_OLD_PAPER_FOLDS = {
    ("paper_stage1", "A", "unet", 42): range(5),
    ("paper_stage1", "A", "resnet_unet", 42): range(3),
}


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _package_versions(log):
    # Python distribution metadata permits hyphens, periods and underscores as aliases.
    return {re.sub(r"[-_.]+", "-", k).lower(): v for k, v in log.get("packages", {}).items()}


def _truth_table(index):
    _require(not index.empty and not index.duplicated(["patient", "slice"]).any(),
             "Empty index or duplicate cohort slices")
    _require(index[KEYS].notna().all().all() and index.groupby("patient").site.nunique().eq(1).all(),
             "Invalid or inconsistent patient/site identifiers")
    dimensions, areas = [], []
    for row in index.itertuples():
        with Image.open(row.mask_path) as source:
            mask = np.asarray(source)
            _require(mask.ndim == 2, f"Expected a native 2D mask: {row.mask_path}")
            area = int(np.count_nonzero(mask))
            _require((area > 0) == row.has_tumor, f"Mask/index mismatch: {row.mask_path}")
            dimensions.append(mask.shape)
            areas.append(area)
    truth = index.copy()
    truth["height"], truth["width"] = zip(*dimensions, strict=True)
    truth["gt_pixels"] = areas
    return truth.set_index(KEYS)


def _identity(directory, root):
    protocol, model, seed_label, fold_label = directory.relative_to(root).parts
    seed, fold = re.fullmatch(r"seed_(\d+)", seed_label), re.fullmatch(r"fold_(\d+)", fold_label)
    _require(protocol in PROTOCOLS and model in MODELS and seed and fold,
             f"Unrecognized CV run directory: {directory}")
    return protocol, model, int(seed[1]), int(fold[1])


def _published_run(directory, dataset, identity):
    marker = directory / "complete.json"
    _require(marker.is_file(), f"Unpublished or incomplete fold: {directory}")
    manifest = _read_json(marker)
    checksums = manifest["artifacts"]
    for name in _expected_artifacts(directory):
        artifact = directory / name
        _require(artifact.is_file() and re.fullmatch(r"[0-9a-f]{64}", checksums.get(name, "")),
                 f"Missing published artifact or checksum: {artifact}")
        if name != "best.pth":
            _require(_digest_file(artifact) == checksums[name], f"Artifact checksum mismatch: {artifact}")
    log = _read_json(directory / "run.json")
    config = _read_json(directory / "config.json")
    _require(config == log["config"] and config["dataset"] == dataset, f"Dataset/config mismatch: {directory}")
    _require(log["status"] == "complete" and log["demo"] is False, f"Expected a completed CV fit: {directory}")
    keys = ("protocol", "model_name", "seed", "fold")
    _require(tuple(log[k] for k in keys) == identity and config["protocol"] == identity[0],
             f"Run identity mismatch: {directory}")
    _require(re.fullmatch(r"[0-9a-f]{64}", manifest["signature"]), f"Invalid run signature: {directory}")
    return manifest, log


def _verify_training(manifest, log, fold, data_hash, current_code, directory):
    """Bind the cohort and effective training setup to the published cryptographic signature."""
    cfg = {k: v for k, v in log["config"].items() if k not in ("protocol", "dataset")}
    job = Job(log["protocol"], log["model_name"], log["seed"], fold)
    packages = _package_versions(log)
    versions = {k: packages.get(k.lower()) for k in ENV_PACKAGES}
    device = log.get("device")
    run_env = {"device": device, "versions": versions, "dataset_sha256": data_hash}
    recorded_data = manifest.get("dataset_sha256")
    if recorded_data is not None:
        _require(recorded_data == data_hash, f"Source cohort checksum mismatch: {directory}")
    if "manifest_version" in manifest:
        _require(manifest["manifest_version"] == 2, f"Unknown CV manifest version: {directory}")
        code = manifest.get("code_sha256", "")
        versions[OPTIONAL_ENCODER_PACKAGE] = packages.get(OPTIONAL_ENCODER_PACKAGE)
        _require(isinstance(code, str) and re.fullmatch(r"[0-9a-f]{64}", code) and device
                 and all(versions[k] for k in ENV_PACKAGES)
                 and all(manifest.get(k) == v for k, v in run_env.items()),
                 f"Training provenance disagrees with publication: {directory}")
        _require(_signature(job, cfg, {**run_env, "code_sha256": code}) == manifest["signature"],
                 f"Training signature mismatch: {directory}")
        return "manifest_verified", code
    if device and all(versions.values()):
        for code, snapshot in historical_sources(log.get("git_hash"), log.get("git_dirty")):
            if _signature(job, cfg, {**run_env, "code_sha256": code}) == manifest["signature"]:
                return "legacy_signature_verified", current_code if same_training_sources(snapshot, job.model) else code
        _require(False, f"Cannot verify legacy training signature against source cohort and recorded software: {directory}")
    # Pre-provenance fixture archives can still exercise synthetic reporting, but
    # cannot establish the identity of the image pixels used for a fit.
    _require(log["config"]["dataset"] == "synthetic", f"Unverifiable legacy training provenance: {directory}")
    return "legacy_counts_only", None


def _paper_comparison_code(dataset, preset, identity, directory, manifest, verified):
    """Authenticate the published fold 0 before pooling any fold with the old fingerprint."""
    protocol, model, seed, fold = identity
    group = (preset, protocol, model, seed)
    _require(dataset == "real" and fold in _OLD_PAPER_FOLDS.get(group, ())
             and manifest.get("manifest_version") == 2, f"Unapproved training code: {directory}")
    # load_oof visits each group's directories in sorted order, starting with fold_0.
    if fold == 0:
        path = _EQUIVALENCE_DIR / f"{protocol}_{model}.json"
        _require(path.is_file(), f"Missing training-code equivalence record: {path}")
        record = _read_json(path)
        expected = {"dataset": dataset, "preset": preset, "protocol": protocol, "model": model,
                    "seed": seed, "fold": 0, "old_code_sha256": _OLD_PAPER_CODE,
                    "new_code_sha256": _NEW_PAPER_CODE}
        _require(all(record.get(k) == v for k, v in expected.items())
                 and record.get("history_identical") is True, f"Invalid equivalence record: {path}")
        for name in ("predictions.csv", "best.pth"):
            digest = _digest_file(directory / name)
            _require(digest == manifest["artifacts"][name] == record.get("original", {}).get(name)
                     == record.get("verify_head", {}).get(name),
                     f"Fold-0 equivalence checksum mismatch: {directory / name}")
        verified[directory.parent] = {
            **record, "folds_with_old_code": [],
            "scope": "equivalence verified byte-for-byte on fold 0 only; "
                     "remaining folds covered by extrapolation",
        }
    _require(directory.parent in verified, f"Missing verified original fold 0: {directory.parent}")
    verified[directory.parent]["folds_with_old_code"].append(fold)
    return _NEW_PAPER_CODE


def _predictions(directory, log, fold, expected, truth, site_sizes):
    frame = pd.read_csv(directory / "predictions.csv", keep_default_na=False, dtype={
        "patient": str, "site": str, "matching_site": str,
    })
    required = set(KEYS + COUNTS + [
        "role", "model", "protocol", "fold", "seed", "height", "width", "has_tumor", "dice",
        "fold_low_n", "site_low_n", "low_n", "matching_site",
    ])
    _require(required <= set(frame), f"Incomplete predictions schema: {directory}")
    wanted = {"role": "test", "model": log["model_name"], "protocol": log["protocol"],
              "fold": fold.fold, "seed": log["seed"], "matching_site": fold.matching_site or ""}
    _require(all(frame[k].eq(v).all() for k, v in wanted.items()), f"Prediction identity mismatch: {directory}")
    actual = pd.MultiIndex.from_frame(frame[KEYS])
    _require(actual.is_unique and len(actual) == len(expected) and actual.isin(expected).all(),
             f"Wrong or duplicated out-of-fold assignments: {directory}")
    native = truth.loc[actual].reset_index()
    _require(all(is_integer_dtype(frame[c]) and frame[c].ge(0).all() for c in COUNTS),
             f"Expected nonnegative integer pixel counts: {directory}")
    pixels = native.height * native.width
    _require(frame.height.eq(native.height).all() and frame.width.eq(native.width).all()
             and frame[COUNTS].le(pixels, axis=0).all().all()
             and frame[COUNTS].sum(axis=1).eq(pixels).all()
             and (frame.tp + frame.fn).eq(native.gt_pixels).all(),
             f"Pixel counts disagree with native ground truth: {directory}")
    low_sites = frame.site.map(site_sizes) < log["config"]["min_patients_per_site"]
    flags = {"fold_low_n": fold.low_n, "site_low_n": low_sites, "low_n": low_sites,
             "has_tumor": native.gt_pixels.gt(0)}
    _require(all(is_bool_dtype(frame[k]) and frame[k].eq(v).all() for k, v in flags.items()),
             f"Incorrect tumor or small-site flags: {directory}")
    denominator = 2 * frame.tp + frame.fp + frame.fn
    computed = (2 * frame.tp / denominator.clip(lower=1)).where(denominator > 0, 1.0)
    _require(np.allclose(frame.dice, computed, rtol=1e-12, atol=1e-12),
             f"Slice Dice disagrees with saved counts: {directory}")
    return frame.assign(dice=computed)


def _samples(directory, frame, truth):
    entries = _read_json(directory / "samples.json")
    saved = frame.set_index(KEYS)
    kinds = set()
    records = []
    for entry in entries:
        key = tuple(entry[k] for k in KEYS)
        _require(key in saved.index, f"Prediction sample outside fold: {key}")
        row, native = saved.loc[key], truth.loc[key]
        expected_name = "prediction_positive.png" if row.has_tumor else "prediction_empty.png"
        _require(entry["mask"] == expected_name and expected_name not in kinds,
                 f"Incorrect prediction sample stratum: {directory}")
        kinds.add(expected_name)
        path = directory / expected_name
        with Image.open(path) as image, Image.open(native.mask_path) as ground_truth:
            _require(image.format == "PNG" and image.mode == "L" and image.size == ground_truth.size,
                     f"Incorrect native prediction sample format or shape: {path}")
            counts = pixel_counts(np.asarray(image), np.asarray(ground_truth))
        _require(all(row[k] == v for k, v in counts.items()), f"Sample/count mismatch: {key}")
        records.append({
            **dict(zip(KEYS, key, strict=True)), "model": row.model, "protocol": row.protocol,
            "fold": row.fold, "seed": row.seed, "img_path": native.img_path,
            "mask_path": native.mask_path, "prediction_path": str(path),
        })
    _require(len(records) == frame.has_tumor.nunique(), f"Missing prediction sample stratum: {directory}")
    return records


def load_oof(roots: list[Path], index: pd.DataFrame, *, dataset: str, model=None):
    """Return checked per-slice test predictions and sample paths from complete CV partitions."""
    _require(dataset in ("real", "synthetic"), f"Unknown dataset: {dataset}")
    _require(model is None or model in MODELS, f"Unknown model filter: {model}")
    roots = [Path(root).resolve() for root in roots]
    _require(roots and len(set(roots)) == len(roots), "Expected distinct CV preset directories")
    truth = _truth_table(index)
    data_hash = study_fingerprint(index)
    current_code = code_fingerprint()
    evidence = {"manifest_verified": 0, "legacy_signature_verified": 0, "legacy_counts_only": 0}
    equivalences = {}
    site_sizes = index.groupby("site").patient.nunique()
    frames, samples, plans, seen, settings = [], [], {}, set(), {}
    for root in roots:
        _require(root.is_dir(), f"Missing run directory: {root}")
        for directory in sorted(root.glob("*/*/seed_*/fold_*")):
            if not directory.is_dir():
                continue
            protocol, name, seed, fold_no = identity = _identity(directory, root)
            if model is not None and model != name:
                continue
            _require(identity not in seen, f"Duplicate protocol/model/seed/fold: {identity}")
            seen.add(identity)
            manifest, log = _published_run(directory, dataset, identity)
            cfg = log["config"]
            # Require like-for-like fits across protocols and seeds for the same model.
            fitting = {k: cfg[k] for k in (
                "image_size", "normalization", "training", "dataset_seed", "k_folds",
                "validation_fraction", "min_patients_per_site",
            )}
            key = (protocol, name, seed)
            if key not in plans:
                plans[key] = make_folds(
                    index, protocol, seed, k=cfg["k_folds"], validation_fraction=cfg["validation_fraction"],
                    min_patients_per_site=cfg["min_patients_per_site"],
                )
            _require(fold_no < len(plans[key]), f"Unexpected fold number: {directory}")
            fold = plans[key][fold_no]
            verification, code = _verify_training(manifest, log, fold, data_hash, current_code, directory)
            evidence[verification] += 1
            packages = _package_versions(log)
            fitting.update(training_code=code, device=log.get("device"),
                           versions={k: packages.get(k.lower()) for k in ENV_PACKAGES},
                           encoder_weights_used=log.get("encoder_weights_used"), amp=log.get("amp"))
            if name == "resnet_unet":
                fitting["encoder_package"] = packages.get(OPTIONAL_ENCODER_PACKAGE)
            if code == _OLD_PAPER_CODE:
                fitting["training_code"] = _paper_comparison_code(
                    dataset, root.name, identity, directory, manifest, equivalences,
                )
            _require(settings.setdefault(name, fitting) == fitting, f"Incompatible training settings: {name}")
            _require(fold.summary(index) == log["fold_summary"], f"Fold provenance mismatch: {directory}")
            expected = pd.MultiIndex.from_frame(index.iloc[list(fold.test)][KEYS])
            frame = _predictions(directory, log, fold, expected, truth, site_sizes)
            frames.append(frame.assign(dataset=dataset, preset=root.name))
            samples.extend(_samples(directory, frame, truth))
    _require(frames, "No completed CV runs match the requested data and model")
    for key, folds in plans.items():
        _require(all((*key, f.fold) in seen for f in folds), f"Incomplete fold partition: {key}")
    for _, name, seed in plans:
        missing = [p for p in PROTOCOLS if (p, name, seed) not in plans]
        _require(not missing, f"Incomplete protocol set for {name} seed {seed}: missing {missing}")
    if evidence["legacy_counts_only"]:
        warnings.warn("Legacy synthetic folds verified by membership and mask counts only; "
                      "training image identity is unverified.", UserWarning, stacklevel=2)
    result = pd.concat(frames, ignore_index=True)
    result.attrs["cohort_verification"] = {"current_dataset_sha256": data_hash, **evidence}
    if equivalences:
        result.attrs["cohort_verification"]["training_code_equivalence"] = list(equivalences.values())
    return result, pd.DataFrame(samples, columns=SAMPLE_COLUMNS)
