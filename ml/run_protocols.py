"""Schedule segmented MRI experiments and publish only complete fold runs."""

import argparse
import hashlib
import json
import shutil
import tempfile
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from importlib import metadata
from pathlib import Path

import pandas as pd

from ml.data_index import build_index, read_csv_headers, site_table
from ml.fold_provenance import (
    ENV_PACKAGES,
    OPTIONAL_ENCODER_PACKAGE,
    historical_sources,
    same_training_sources,
)
from ml.provenance import ROOT, exclusive_run, write_run_log
from ml.run_cleanup import cleanup_stale_folds
from ml.smoke_test import generate_synthetic
from ml.splits import PROTOCOLS, Fold, make_folds
from ml.training_config import MODELS, PRESETS, load_study_config


def prepare_index(config, data, *, strict=False):
    if data not in ("real", "synthetic"):
        raise ValueError(f"Unknown dataset {data!r}")
    root = ROOT / config["paths"]["raw" if data == "real" else "synthetic"]
    if data == "synthetic":
        generate_synthetic(root, seed=config["dataset_seed"])
        index = build_index(root, strict=True, expected_patients=25, expected_pairs=None)
        sizes = index.groupby("patient").size()
        assert sizes.between(8, 10).all(), "Unexpected synthetic slice count"
    else:
        index = build_index(root, strict=strict)
    sites = site_table(index)
    sites["low_n"] = sites.n_patients < config["min_patients_per_site"]
    print(sites.to_string(index=False))
    print("data.csv headers:", read_csv_headers(root))
    return index


def _digest_file(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _digest_json(value):
    raw = json.dumps(value, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def study_fingerprint(index):
    return _digest_json([
        (r.patient, r.site, r.slice, _digest_file(r.img_path), _digest_file(r.mask_path))
        for r in index.itertuples()
    ])


# The sources used to generate a CV run. Reporting, audits and serving have
# independent lifecycles; adding a module there must not invalidate completed fits.
TRAINING_SOURCES = (
    "__init__.py", "data_index.py", "dataset.py", "losses.py", "metrics.py",
    "provenance.py", "run_protocols.py", "smoke_test.py", "splits.py", "train.py",
    "training_config.py",
)


def code_fingerprint(*, demo=False):
    package = ROOT / "ml"
    source_paths = [package / name for name in TRAINING_SOURCES]
    source_paths.extend((package / "models").rglob("*.py"))
    if demo:
        source_paths.append(package / "train_final.py")
    return _digest_json([
        (path.relative_to(ROOT).as_posix(), _digest_file(path)) for path in sorted(source_paths)
    ])


@dataclass(frozen=True)
class Job:
    protocol: str
    model: str
    seed: int
    fold: Fold

    @property
    def relative_path(self):
        return Path(self.protocol) / self.model / f"seed_{self.seed}" / f"fold_{self.fold.fold}"


def plan_jobs(index, config, args, *, single=False):
    protocols = [args.protocol] if args.protocol else PROTOCOLS
    default_models = [config["primary_model"]] if args.preset == "paper_stage2" else MODELS
    default_seeds = config["seeds"][1:] if args.preset == "paper_stage2" else config["seeds"][:1]
    if not single and args.seed is not None and args.seed not in default_seeds:
        raise ValueError(f"Seed filter is outside {args.preset}: choose from {default_seeds}")
    if args.model and args.model not in default_models:
        raise ValueError(f"{args.preset} uses only {default_models}")
    jobs = []
    for seed in ([args.seed] if args.seed is not None else default_seeds):
        for protocol in protocols:
            folds = make_folds(
                index, protocol, seed, k=config["k_folds"],
                validation_fraction=config["validation_fraction"],
                min_patients_per_site=config["min_patients_per_site"],
            )
            for model in ([args.model] if args.model else default_models):
                jobs.extend(
                    Job(protocol, model, seed, fold) for fold in folds
                    if args.fold is None or args.fold == fold.fold
                )
    if not jobs:
        raise ValueError("No fold matched the requested filters")
    return jobs


def _signature(job, config, environment):
    return _digest_json({
        "protocol": job.protocol, "model": job.model, "seed": job.seed,
        "fold": vars(job.fold), "config": config, **environment,
    })


REQUIRED = ("best.pth", "predictions.csv", "config.json", "run.json", "samples.json")


def _expected_artifacts(directory):
    samples = json.loads((directory / "samples.json").read_text(encoding="utf-8"))
    names = [sample["mask"] for sample in samples]
    if not names or any(name not in ("prediction_positive.png", "prediction_empty.png") for name in names):
        raise ValueError(f"Invalid prediction sample manifest in {directory}")
    return (*REQUIRED, *names)


def finished(path, signature, *, environment=None, legacy_check=None):
    if not path.exists():
        return False
    marker = path / "complete.json"
    if not marker.is_file():
        raise ValueError(f"Incomplete run directory {path}. Select a fresh --output-dir.")
    record = json.loads(marker.read_text(encoding="utf-8"))
    matches = record.get("signature") == signature
    if record.get("manifest_version") == 2 and environment is not None:
        matches = matches and all(record.get(k) == v for k, v in environment.items())
    if not matches and "manifest_version" not in record and legacy_check is not None:
        matches = legacy_check(record["signature"], json.loads((path / "run.json").read_text()))
    if not matches:
        raise ValueError(f"Run inputs or software have changed for {path}. Use a new --output-dir.")
    for name in _expected_artifacts(path):
        item = path / name
        if not item.is_file() or _digest_file(item) != record["artifacts"].get(name):
            raise ValueError(f"Incomplete or changed artifact {item}. Use a new --output-dir.")
    return True


def _can_resume_legacy(job, config, environment, stored_signature, log):
    for code_hash, snapshot in historical_sources(log.get("git_hash"), log.get("git_dirty")):
        original = {**environment, "code_sha256": code_hash,
                    "versions": {k: environment["versions"][k] for k in ENV_PACKAGES}}
        if _signature(job, config, original) == stored_signature:
            return same_training_sources(snapshot, job.model)
    return False


def _is_finished(output, signature, job, config, environment):
    return finished(
        output, signature, environment=environment,
        legacy_check=(lambda stored, log: _can_resume_legacy(job, config, environment, stored, log))
        if environment is not None else None,
    )


def _run_job(trainer, index, job, config, device, data, output, signature, *, environment=None):
    with exclusive_run(output.with_name(output.name + ".lock")):
        if _is_finished(output, signature, job, config, environment):
            return None
        staging = Path(tempfile.mkdtemp(prefix=f".{output.name}-", dir=output.parent))
        try:
            start = time.perf_counter()
            run_config = {**config, "protocol": job.protocol, "dataset": data}
            trainer(index, job.fold, model_name=job.model, seed=job.seed, config=run_config,
                    output=staging, device=device)
            predictions = pd.read_csv(staging / "predictions.csv",
                                      dtype={"patient": str, "site": str}, keep_default_na=False)
            expected = index.iloc[list(job.fold.test)]
            keys = ["patient", "site", "slice"]
            assert predictions.role.eq("test").all(), "Invalid role in held-out predictions"
            assert sorted(predictions[keys].itertuples(index=False, name=None)) == sorted(
                expected[keys].itertuples(index=False, name=None)
            ), "Missing or duplicate held-out predictions"
            elapsed = time.perf_counter() - start
            manifest = {
                "signature": signature, "seconds": elapsed, "artifacts": {
                    name: _digest_file(staging / name) for name in _expected_artifacts(staging)
                },
            }
            if environment is not None:
                if _signature(job, config, environment) != signature:
                    raise ValueError("Run signature disagrees with publication inputs")
                manifest.update(manifest_version=2, **environment)
            (staging / "complete.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
            staging.rename(output)
            return elapsed
        except Exception:
            if (staging / "run.json").is_file():
                failures = output.parent / "failed_runs"
                failures.mkdir(exist_ok=True)
                (staging / "run.json").replace(failures / f"{staging.name}.json")
            raise
        finally:
            if staging.exists():
                shutil.rmtree(staging)


def command(single=False):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preset", choices=PRESETS)
    parser.add_argument("--data", choices=("real", "synthetic"),
                        help="Selects quick or smoke when --preset is omitted")
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    parser.add_argument("--protocol", choices=PROTOCOLS, required=single)
    parser.add_argument("--model", choices=MODELS, required=single)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--fold", type=int, required=single)
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--device", choices=("cpu", "cuda"))
    parser.add_argument("--output-dir", type=Path, help="Override the preset's run directory")
    parser.add_argument("--plan-only", action="store_true", help="Print the validated job list")
    args = parser.parse_args()
    args.preset = args.preset or ("smoke" if args.data == "synthetic" else "quick")
    config = load_study_config(args.config, args.preset)
    data = "synthetic" if args.preset == "smoke" else "real"
    if args.data and args.data != data:
        parser.error(f"{args.preset} requires --data {data}")
    if data == "synthetic" and args.device == "cuda":
        parser.error("The smoke preset runs on CPU")
    root = args.output_dir or ROOT / config["paths"]["results"] / data / "runs" / args.preset
    if not args.plan_only:
        removed = cleanup_stale_folds(root)
        if removed:
            print(f"Removed {len(removed)} abandoned fold locks or staging directories.")
    index = prepare_index(config, data, strict=args.strict)
    jobs = plan_jobs(index, config, args, single=single)
    print(f"Planned {len(jobs)} {data} training runs using {args.preset}.", flush=True)
    if args.plan_only:
        for job in jobs:
            print(job.relative_path.as_posix())
        return

    try:
        import albumentations  # noqa: F401
        import torch
        import torchvision  # noqa: F401
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        write_run_log(
            root / "failed_runs" / f"preflight_{stamp}.json", seed=sorted({j.seed for j in jobs}),
            config=config, dataset=data, preset=args.preset, status="preflight_failed",
            error=str(error), planned_runs=len(jobs),
        )
        raise SystemExit(f"Training preflight failed: {error}. Install and verify requirements.txt.") from error

    from ml.train import train_one

    device = args.device or ("cuda" if data == "real" and torch.cuda.is_available() else "cpu")
    if device == "cuda" and not torch.cuda.is_available():
        raise SystemExit("CUDA requested but unavailable.")
    environment = {
        "dataset_sha256": study_fingerprint(index), "code_sha256": code_fingerprint(),
        "device": device, "versions": {name: metadata.version(name) for name in ENV_PACKAGES},
    }
    try:
        encoder_package = metadata.version(OPTIONAL_ENCODER_PACKAGE)
    except metadata.PackageNotFoundError:
        encoder_package = None
    environment["versions"][OPTIONAL_ENCODER_PACKAGE] = encoder_package
    remaining = []
    for job in jobs:
        signature = _signature(job, config, environment)
        if not _is_finished(root / job.relative_path, signature, job, config, environment):
            remaining.append((job, signature))
    print(f"Verified {len(jobs) - len(remaining)} completed runs. {len(remaining)} remain.")
    measured = False
    for number, (job, signature) in enumerate(remaining, start=1):
        print(f"[{number}/{len(remaining)}] {job.relative_path.as_posix()}", flush=True)
        elapsed = _run_job(train_one, index, job, config, device, data,
                           root / job.relative_path, signature, environment=environment)
        if elapsed is not None and not measured:
            measured = True
            print(f"Measured first {data} run: {elapsed:.2f} s. At that run's speed, the "
                  f"{len(remaining) - number} remaining jobs would take "
                  f"{elapsed * (len(remaining) - number) / 3600:.2f} h. "
                  "Model, fold size and early stopping can change this projection.", flush=True)


def single_main():
    command(single=True)


if __name__ == "__main__":
    command()
