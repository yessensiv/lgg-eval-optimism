"""Measure the paper-stage A/U-Net train and validation loaders and one fit epoch."""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
import types
from collections import Counter
from contextlib import ExitStack, contextmanager
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path
from unittest.mock import patch

import pandas as pd
import torch

from ml import dataset, metrics, train
from ml.models import build_model
from ml.provenance import ROOT, write_run_log
from ml.splits import make_folds
from ml.training_config import load_study_config

PROFILE = ROOT / "results/profile"
REFERENCE = ROOT / "results/real/runs/paper_stage1/A/unet/seed_42/fold_0"
LOSS_ATOL = 1e-7
ENV = ("TORCH_HOME", "HF_HOME", "CUBLAS_WORKSPACE_CONFIG")


class Timings:
    """Exclusive wall time; maintain inclusive totals for validation and the fit."""

    def __init__(self):
        self.exclusive = Counter()
        self.inclusive = Counter()
        self.children = []

    @contextmanager
    def stage(self, name, cuda=False):
        if cuda:
            torch.cuda.synchronize()
        start = time.perf_counter()
        self.children.append(0.0)
        try:
            yield
        finally:
            if cuda:
                torch.cuda.synchronize()
            elapsed = time.perf_counter() - start
            self.exclusive[name] += elapsed - self.children.pop()
            self.inclusive[name] += elapsed
            if self.children:
                self.children[-1] += elapsed

    def wrap(self, original, name, cuda=False):
        @wraps(original)
        def measured(*args, **kwargs):
            with self.stage(name, cuda):
                return original(*args, **kwargs)
        return measured

    @contextmanager
    def instrument(self):
        producer = train._positive_validation_pairs

        def measured_pairs(*args):
            iterator = producer(*args)
            sentinel = object()
            while True:
                with self.stage("validation_batch"):
                    item = next(iterator, sentinel)
                if item is sentinel:
                    break
                yield item

        with ExitStack() as stack:
            for owner, attr, name, cuda in (
                (dataset, "_read_pair", "decode", False),
                (dataset.SliceDataset, "augment", "augmentation", False),
                (dataset, "normalize_slice", "normalization", False),
                (dataset.CachedPair, "normalize", "normalization", False),
                (train, "_to_device", "host_to_device", True),
                (train, "_update_batch", "forward_backward_optimizer", True),
                (train, "_validate", "validation", True),
                (train, "_native_probabilities", "validation_inference_and_download", True),
                (metrics, "choose_threshold", "threshold_sweep_and_metrics", False),
                (torch, "save", "checkpoint", True),
            ):
                original = getattr(owner, attr)
                stack.enter_context(patch.object(owner, attr, self.wrap(original, name, cuda)))
            stack.enter_context(patch.object(train, "_positive_validation_pairs", measured_pairs))
            yield


def loaders(config, seed, module=dataset, **extra):
    index = pd.read_csv(ROOT / "results/real/index/index.csv", dtype={"site": str, "patient": str})
    assert (len(index), index.patient.nunique()) == (3929, 110), "Unexpected real cohort"
    fold = make_folds(index, "A", seed, k=config["k_folds"],
                      validation_fraction=config["validation_fraction"])[0]
    for role in ("train", "val"):
        rows = index.iloc[list(getattr(fold, role))]
        yield module.make_loader(
            rows, training=role == "train", seed=seed, image_size=config["image_size"],
            normalization=config["normalization"], batch_size=config["training"]["batch_size"],
            num_workers=config["training"]["num_workers"], **extra,
        )


def digest_batches(loader):
    """Hash batch boundaries, keys, shape/dtype and all bytes including signed zeros."""
    hashes = []
    for batch in loader:
        digest = hashlib.sha256()
        for key, value in sorted(batch.items()):
            digest.update(key.encode())
            if torch.is_tensor(value):
                array = value.numpy()
                digest.update(str((array.shape, array.dtype.str)).encode())
                digest.update(memoryview(array).cast("B"))
            else:
                digest.update(json.dumps(value).encode())
        hashes.append(digest.hexdigest())
    return hashes


def idle_samples():
    samples = []
    for _ in range(3):
        value = subprocess.check_output([
            "nvidia-smi", "-i", "0", "--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"
        ], text=True)
        samples.append(int(value.strip()))
        time.sleep(1)
    return samples


def original_dataset():
    source = subprocess.check_output(["git", "show", "paper-stage1-code:ml/dataset.py"], cwd=ROOT)
    module = types.ModuleType("paper_stage1_dataset")
    sys.modules[module.__name__] = module
    exec(compile(source, "paper-stage1-code:ml/dataset.py", "exec"), module.__dict__)
    return module


def prove_batches(config, seed):
    results = {}
    reference = loaders(config, seed, module=original_dataset())
    candidate = loaders(config, seed, cache_inputs=True)
    for role, before, after in zip(("train", "val"), reference, candidate, strict=True):
        baseline = digest_batches(before)
        cached = digest_batches(after)
        assert baseline == cached, f"Batch bytes/order differ in {role}"
        results[role] = {"slices": len(before.dataset), "batches": len(baseline),
                         "tagged_sha256": baseline, "cached_sha256": cached}
    return results


def verify_checkpoint(baseline, candidate, model, val_loader, config):
    old = torch.load(baseline / "best.pth", map_location="cpu", weights_only=True)
    new = torch.load(candidate / "best.pth", map_location="cpu", weights_only=True)
    model.load_state_dict(old["model_state"])
    expected = json.loads((baseline / "run.json").read_text())["history"][0]
    threshold, dice = train._validate(torch, model, val_loader, torch.device("cuda"),
                                      config["training"]["thresholds"])
    state_matches = old["model_state"].keys() == new["model_state"].keys() and all(
        a.numpy().tobytes() == new["model_state"][key].numpy().tobytes()
        for key, a in old["model_state"].items()
    )
    return {"baseline_history": expected, "threshold": threshold, "validation_positive_dice": dice,
            "same_checkpoint_exact": (threshold, dice) == (expected["threshold"],
                                                            expected["validation_positive_dice"]),
            "model_state_bytes_equal": state_matches}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["input", "cached-input", "identity", "baseline", "candidate"])
    parser.add_argument("--baseline", type=Path, help="Reference profile directory for candidate")
    parser.add_argument("--allow-display-activity", action="store_true",
                        help="Record nonzero background utilization before launching CUDA work.")
    args = parser.parse_args()
    if args.mode == "candidate" and not args.baseline:
        parser.error("candidate requires --baseline")
    seed = 42
    env = {key: os.environ.get(key) for key in ENV}
    assert Path(env["TORCH_HOME"]) == ROOT / ".cache/torch"
    assert Path(env["HF_HOME"]) == ROOT / ".cache/hf"
    assert env["CUBLAS_WORKSPACE_CONFIG"] == ":4096:8"
    config = {**load_study_config(ROOT / "configs/config.yaml", "paper_stage1"),
              "protocol": "A", "dataset": "real"}
    config["training"].pop("cache_inputs", None)  # The profile mode selects this independently.
    assert config == json.loads((REFERENCE / "config.json").read_text())
    assert config["training"]["num_workers"] == 0
    output = PROFILE / (args.mode + "-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ"))
    output.mkdir(parents=True)
    timing = Timings()
    evidence = {"environment": env, "mode": args.mode, "fold": 0, "loss_atol": LOSS_ATOL}
    train.seed_training(torch, seed)
    evidence["deterministic_algorithms"] = torch.are_deterministic_algorithms_enabled()
    evidence["cudnn_deterministic"] = torch.backends.cudnn.deterministic
    evidence["cudnn_benchmark"] = torch.backends.cudnn.benchmark
    training = config["training"]
    if args.mode == "identity":
        evidence["batches"] = prove_batches(config, seed)
        write_run_log(output / "run.json", seed=seed, config=config, **evidence)
        print("Tagged vs cached batch bytes and order match:", output)
        return
    candidate = args.mode == "candidate"
    cached = args.mode in ("candidate", "cached-input")
    if args.mode == "cached-input":
        with timing.stage("uncached_loader_setup"):
            tuple(loaders(config, seed))
    if cached:
        training["cache_inputs"] = True
    with timing.stage("loader_setup"):
        train_loader, val_loader = loaders(config, seed, cache_inputs=cached)
    with timing.instrument():
        for loader in (train_loader, val_loader):
            loader.collate_fn = timing.wrap(loader.collate_fn, "collate")
        evidence["slices"] = [len(x.dataset) for x in (train_loader, val_loader)]
        if args.mode in ("input", "cached-input"):
            with timing.stage("input_with_hashes"):
                evidence["batch_sha256"] = {
                    "train": digest_batches(train_loader), "val": digest_batches(val_loader),
                }
        else:
            samples = idle_samples()
            evidence["gpu_idle_samples_percent"] = samples
            evidence["allow_display_activity"] = args.allow_display_activity
            if any(samples) and not args.allow_display_activity:
                raise SystemExit(f"GPU busy before fit: {samples}. No training started.")
            device = torch.device("cuda")
            model = build_model("unet", encoder_weights=training["encoder_weights"],
                                base_channels=training.get("base_channels", 24)).to(device)
            metadata = {"model_name": "unet"}
            evidence["gpu"] = torch.cuda.get_device_name(device)
            with timing.stage("fit", cuda=True):
                train._fit(torch, model, train_loader, val_loader, output, config,
                           device, metadata, epoch_limit=1)
            evidence.update(metadata)
    if candidate:
        compare = verify_checkpoint(args.baseline, output, model, val_loader, config)
        ref = compare["baseline_history"]
        now = evidence["history"][0]
        compare["loss_difference"] = now["train_loss"] - ref["train_loss"]
        compare["one_epoch_pass"] = (
            abs(compare["loss_difference"]) <= LOSS_ATOL
            and now["threshold"] == ref["threshold"]
            and now["validation_positive_dice"] == ref["validation_positive_dice"]
            and compare["same_checkpoint_exact"]
        )
        evidence["comparison"] = compare
    with timing.stage("logging"):
        write_run_log(output / "run.json", seed=seed, config=config, **evidence)
    times = {"exclusive_seconds": timing.exclusive, "inclusive_seconds": timing.inclusive}
    (output / "timings.json").write_text(json.dumps(times, indent=2))
    print(output, json.dumps(times, indent=2), sep="\n")
    if candidate and not evidence["comparison"]["one_epoch_pass"]:
        raise AssertionError(f"Epoch comparison failed: {evidence['comparison']}")


if __name__ == "__main__":
    main()
