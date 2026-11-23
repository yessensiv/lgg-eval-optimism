"""Run all four CV designs, report their outcomes, and test both planted audit signals."""

import argparse
import subprocess
import sys
import time
from pathlib import Path

import pandas as pd

from ml.provenance import ROOT, write_run_log
from ml.training_config import load_study_config


def verify_signals(shortcut, confounding):
    raw = shortcut[(shortcut["region"] == "full") & (shortcut["normalization"] == "raw")]
    if "classifier" in raw:
        raw = raw[raw.classifier == "nearest_centroid"]
    planted = confounding[confounding["cluster_column"] == "RNASeqCluster"]
    if len(raw) != 1 or len(planted) != 1:
        raise AssertionError("Missing planted site or cluster audit result")
    model = raw.iloc[0]
    cluster = planted.iloc[0]
    if not (model.balanced_accuracy > model.chance and model.p_holm < 0.05):
        raise AssertionError("Raw-image audit failed to detect the synthetic site signal")
    if not (cluster.cramers_v > 0 and cluster.p_holm < 0.05):
        raise AssertionError("Cluster audit failed to detect the synthetic site skew")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    args = parser.parse_args()
    config = load_study_config(args.config, "smoke")
    model = config["primary_model"]
    destination = ROOT / config["paths"]["results"] / "synthetic"
    destination.mkdir(parents=True, exist_ok=True)
    common = ["--config", str(args.config.resolve()), "--data", "synthetic"]
    commands = [
        ("train", "ml.run_protocols", [*common, "--preset", "smoke", "--device", "cpu", "--model", model]),
        ("report", "ml.evaluate", [*common, "--model", model]),
        ("shortcut", "ml.shortcut_audit", [*common, "--permutations", "199"]),
        ("confounding", "ml.confounding_audit", [*common, "--permutations", "199"]),
    ]
    start = time.perf_counter()
    durations = {}
    status = "failed"
    try:
        for step, module, arguments in commands:
            print(f"Running {step} on the synthetic cohort.", flush=True)
            began = time.perf_counter()
            subprocess.run([sys.executable, "-u", "-m", module, *arguments], cwd=ROOT, check=True)
            durations[step] = time.perf_counter() - began
        tables = destination / "tables"
        verify_signals(pd.read_csv(tables / "shortcut_audit.csv"),
                       pd.read_csv(tables / "confounding_audit.csv"))
        status = "complete"
        print("Complete. Both planted signals passed their checks.", flush=True)
    finally:
        write_run_log(destination / "smoke_run.json", seed=config["seeds"][0],
                      config=config, dataset="synthetic", primary_model=model, status=status,
                      commands=commands, step_seconds=durations, elapsed_seconds=time.perf_counter()-start)


if __name__ == "__main__":
    main()
