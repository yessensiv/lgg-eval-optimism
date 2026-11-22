"""Train a separate demo checkpoint with a patient-grouped validation holdout."""

import argparse
import hashlib
import json
import platform
from contextlib import contextmanager
from importlib.metadata import distributions
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from ml.provenance import ROOT, exclusive_run
from ml.run_protocols import (
    MODELS,
    code_fingerprint,
    load_study_config,
    prepare_index,
    study_fingerprint,
)
from ml.splits import Fold, _validation_split
from ml.training_config import resolve_training_workers


def demo_fold(index, seed, validation_fraction):
    if not 0 < validation_fraction < 1:
        raise ValueError("validation_fraction must be between zero and one")
    patients = index["patient"]
    assert patients.notna().all(), "Missing patient identifier in demo cohort"
    train, val = _validation_split(set(patients), seed, 0, validation_fraction)
    assert set(train).isdisjoint(val), "Patient overlap in demo validation"
    roles = [tuple(np.flatnonzero(patients.isin(group)).tolist()) for group in (train, val)]
    assert sum(map(len, roles)) == len(index), "Demo split omitted slices"
    return Fold(0, *roles, test=())


def _digest(file):
    digest = hashlib.sha256()
    for block in iter(lambda: file.read(1024 * 1024), b""):
        digest.update(block)
    return digest.hexdigest()


@contextmanager
def open_verified_demo(checkpoint):
    """Yield an open, checksum-verified file and its matching sidecar for inference."""
    checkpoint = Path(checkpoint)
    metadata = json.loads(checkpoint.with_suffix(".json").read_text(encoding="utf-8"))
    with checkpoint.open("rb") as stream:
        if _digest(stream) != metadata["sha256"]:
            raise ValueError(f"Demo weights failed the sidecar checksum: {checkpoint}")
        stream.seek(0)
        yield stream, metadata


def _recover_publication(checkpoint, pending):
    # A process may have stopped after the weights replacement and before the
    # sidecar replacement. Finish that publication only if the bytes match.
    if pending.is_file():
        metadata = json.loads(pending.read_text(encoding="utf-8"))
        if checkpoint.is_file():
            with checkpoint.open("rb") as stream:
                if _digest(stream) == metadata["sha256"]:
                    pending.replace(checkpoint.with_suffix(".json"))
                    return
        pending.unlink()


def fit_demo(index, *, model, seed, config, data, directory, fingerprint, device=None):
    if model not in MODELS or data not in {"real", "synthetic"}:
        raise ValueError("Unknown model or dataset")
    if config["normalization"] != "per_slice":
        raise ValueError("Single-image demo inference requires normalization: per_slice")
    config = resolve_training_workers(config)
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    checkpoint = directory / f"final_{model}.pth"
    pending = directory / f".final_{model}.pending.json"
    versions = {dist.metadata["Name"]: dist.version for dist in distributions() if dist.metadata["Name"]}
    identity = {
        "model": model, "seed": seed, "dataset": data, "cohort_sha256": fingerprint,
        "config": config, "source_sha256": code_fingerprint(demo=True), "device_requested": device,
        "package_versions": versions, "python": platform.python_version(),
    }
    signature = hashlib.sha256(json.dumps(identity, sort_keys=True, default=str).encode()).hexdigest()
    with exclusive_run(directory / f".final_{model}.lock"):
        _recover_publication(checkpoint, pending)
        if checkpoint.is_file() and checkpoint.with_suffix(".json").is_file():
            try:
                with open_verified_demo(checkpoint) as (_, metadata):
                    if metadata.get("fit_signature") == signature:
                        print(f"Reusing verified demo weights at {checkpoint}")
                        return checkpoint
            except (ValueError, KeyError):
                pass  # An incomplete or damaged pair cannot be reused.

        from ml.train import train_one

        fold = demo_fold(index, seed, config["validation_fraction"])
        with TemporaryDirectory(prefix=f".{model}-fit-", dir=directory) as stage:
            staging = Path(stage)
            fit = staging / "training"
            try:
                train_one(index, fold, model_name=model, seed=seed, config=config,
                          output=fit, device=device, demo=True)
            except Exception:
                report_file = fit / "run.json"
                if report_file.is_file():
                    failures = directory / "failed_demo_runs"
                    failures.mkdir(exist_ok=True)
                    report_file.replace(failures / f"{staging.name[1:]}.json")
                raise
            weights = fit / "best.pth"
            report = json.loads((fit / "run.json").read_text(encoding="utf-8"))
            with weights.open("rb") as stream:
                checksum = _digest(stream)
            metadata = {
                **report, "model": model, "dataset": data, "purpose": "demo",
                "usage_note": "Demo-only fit. Cross-validation results describe separate models.",
                "base_channels": report["base_channels"], "threshold": report["threshold"],
                "encoder_weights_used": report["encoder_weights_used"],
                "image_size": config["image_size"], "normalization": config["normalization"],
                "sha256": checksum, "fit_signature": signature, "cohort_sha256": fingerprint,
                "train_patients": sorted(index.iloc[list(fold.train)].patient.unique()),
                "validation_patients": sorted(index.iloc[list(fold.val)].patient.unique()),
            }
            sidecar = staging / "final.json"
            sidecar.write_text(json.dumps(metadata, indent=2, sort_keys=True), encoding="utf-8")
            sidecar.replace(pending)
            weights.replace(checkpoint)
            pending.replace(checkpoint.with_suffix(".json"))
        return checkpoint


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    parser.add_argument("--model", choices=("all", *MODELS), default="all")
    parser.add_argument("--seed", type=int)
    parser.add_argument("--data", choices=("real", "synthetic"), default="real")
    parser.add_argument("--device")
    args = parser.parse_args()
    config = load_study_config(args.config, "smoke" if args.data == "synthetic" else None)
    if config["normalization"] != "per_slice":
        parser.error("single-image demo inference requires per_slice normalization")
    seed = config["seeds"][0] if args.seed is None else args.seed
    index = prepare_index(config, args.data)
    fingerprint = study_fingerprint(index)
    root = ROOT / config["paths"]["results"]
    directory = (root / "synthetic" if args.data == "synthetic" else root) / "checkpoints"
    for model in MODELS if args.model == "all" else (args.model,):
        checkpoint = fit_demo(
            index, model=model, seed=seed, config=config, data=args.data, directory=directory,
            fingerprint=fingerprint, device=args.device or ("cpu" if args.data == "synthetic" else None),
        )
        print(f"Demo weights: {checkpoint}")


if __name__ == "__main__":
    main()
