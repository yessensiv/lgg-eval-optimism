"""Count parameters in the real architectures for a published evaluation report."""

import argparse
import hashlib
import json
import re
from importlib.metadata import version
from pathlib import Path
from tempfile import NamedTemporaryFile

import torch

from ml.models import MODEL_NAMES, build_model
from ml.provenance import ROOT, git_output
from ml.report_data import _identity, _published_run

DEFAULT_ROOT = Path(r"C:\Projects\lgg-eval-optimism")
DESTINATION = ROOT / "frontend/public/study/model-parameters.json"
# Requested comparison references. Neither model construction nor any count uses these.
EXPECTED = {"unet": 4_074_313, "attention_unet": 4_123_817, "resnet_unet": 22_896_417}


def settings(log):
    width = log["base_channels"]
    if type(width) is not int or width < 1:
        raise ValueError("Missing or invalid top-level base_channels")
    return width, log["config"]["training"]["encoder_weights"], log["encoder_weights_used"]


def count_checkpoint(directory, log, digest):
    path = directory / "best.pth"
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError(f"Checkpoint checksum mismatch: {path}")
    saved = torch.load(path, map_location="cpu", weights_only=True)
    name, seed = log["model_name"], log["seed"]
    if saved["architecture"] != name or saved["seed"] != seed or settings(saved) != settings(log):
        raise ValueError(f"Checkpoint configuration differs from run.json: {directory}")
    # Load the fitted encoder from the checkpoint. Initial pretrained weights would
    # be overwritten and needlessly require a network connection.
    with torch.random.fork_rng(devices=[]):
        torch.random.default_generator.manual_seed(seed)
        model = build_model(name, base_channels=log["base_channels"], encoder_weights=None)
    model.load_state_dict(saved["model_state"], strict=True)
    trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
    total = sum(p.numel() for p in model.parameters())
    return {
        "trainable": trainable, "total": total, "expectedTotal": EXPECTED[name],
        "matchesExpected": total == EXPECTED[name],
        "encoderProvider": getattr(model, "encoder_provider", None),
    }


def build_asset(project_root, report_name):
    if not re.fullmatch(r"draft_[A-Za-z0-9_-]+|report_final", report_name):
        raise ValueError("Expected a published draft or final report below results/real")
    real = project_root.resolve() / "results/real"
    raw = (real / report_name / "report.json").read_bytes()
    report = json.loads(raw)
    models = report["models"]
    if report["dataset"] != "real" or not models or not set(models).issubset(MODEL_NAMES):
        raise ValueError("Report must identify evaluated real model architectures")
    runs = {name: [] for name in models}
    for preset in report["presets"]:
        if not re.fullmatch(r"[A-Za-z0-9_-]+", preset):
            raise ValueError(f"Invalid run preset: {preset!r}")
        base = real / "runs" / preset
        for complete in sorted(base.glob("*/*/seed_*/fold_*/complete.json")):
            directory = complete.parent
            identity = _identity(directory, base)
            name = identity[1]
            if name in runs:
                marker, log = _published_run(directory, "real", identity)
                runs[name].append((directory, log, marker))
    verification = report["cohort_verification"]
    published_count = sum(verification[key] for key in
                          ("manifest_verified", "legacy_signature_verified", "legacy_counts_only"))
    if sum(map(len, runs.values())) != published_count:
        raise ValueError("Number of completed folds differs from the publication")

    records = {}
    for name, folds in runs.items():
        if not folds or len({settings(log) for _, log, _ in folds}) != 1:
            raise ValueError(f"Missing runs or inconsistent architecture settings: {name}")
        directory, log, marker = folds[0]
        width, requested, used = settings(log)
        digest = marker["artifacts"]["best.pth"]
        records[name] = {
            **count_checkpoint(directory, log, digest), "baseChannels": width,
            "encoderWeightsRequested": requested, "encoderWeightsUsed": used,
            "verifiedRunLogs": len(folds), "seeds": sorted({entry["seed"] for _, entry, _ in folds}),
            "trainingGitHashes": sorted({entry["git_hash"] for _, entry, _ in folds}),
            "checkpoint": (directory / "best.pth").relative_to(real).as_posix(),
            "checkpointSha256": digest,
        }
    packages = {"torch": version("torch"), "torchvision": version("torchvision")}
    if any(row["encoderProvider"] == "segmentation_models_pytorch" for row in records.values()):
        packages["segmentation-models-pytorch"] = version("segmentation-models-pytorch")
    return {
        "schemaVersion": 1, "report": report_name, "reportSha256": hashlib.sha256(raw).hexdigest(),
        "modelCodeGitHash": git_output("rev-parse", "HEAD"), "packages": packages, "models": records,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, default=DEFAULT_ROOT, help="Read-only study checkout")
    parser.add_argument("--report", default="draft_stage1", help="Report directory below results/real")
    args = parser.parse_args()
    output = DESTINATION.resolve()
    if (not output.is_relative_to(ROOT) or output.is_relative_to(args.project_root.resolve())
            or output.is_relative_to(DEFAULT_ROOT.resolve())):
        raise ValueError("Output must be inside the worktree and outside the data checkout")
    asset = build_asset(args.project_root, args.report)
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        temporary.write_text(json.dumps(asset, indent=2) + "\n", encoding="utf-8", newline="\n")
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    for name, row in asset["models"].items():
        status = "match" if row["matchesExpected"] else f"MISMATCH, expected {row['expectedTotal']:,}"
        print(f"{name}: {row['trainable']:,} trainable / {row['total']:,} total ({status})")


if __name__ == "__main__":
    main()
