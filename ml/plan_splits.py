"""Inspect the cohort and export reproducible split manifests without training."""

import argparse
import json
from pathlib import Path

import pandas as pd
import yaml

from ml.data_index import build_index, read_csv_headers, site_table
from ml.provenance import ROOT, write_run_log
from ml.smoke_test import generate_synthetic
from ml.splits import PROTOCOLS, make_folds


def export_plan(index, output, *, seed, config):
    summaries = []
    assignments = []
    for protocol in PROTOCOLS:
        folds = make_folds(
            index, protocol, seed, k=config["k_folds"],
            validation_fraction=config["validation_fraction"],
            min_patients_per_site=config["min_patients_per_site"],
        )
        for fold in folds:
            identity = {
                "protocol": protocol, "fold": fold.fold, "seed": seed,
                "matching_site": fold.matching_site, "low_n": fold.low_n,
            }
            summary = {"protocol": protocol, "seed": seed, **fold.summary(index)}
            for role in ("train", "val", "test"):
                rows = index.iloc[list(getattr(fold, role))][["patient", "site", "slice"]]
                summary[f"{role}_sites"] = json.dumps(summary[f"{role}_sites"])
                assignments.append(rows.assign(**identity, role=role))
            summaries.append(summary)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    pd.concat(assignments, ignore_index=True).to_csv(output / "assignments.csv", index=False)
    pd.DataFrame(summaries).to_csv(output / "folds.csv", index=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    parser.add_argument("--data", choices=("real", "synthetic"), default="real")
    parser.add_argument("--root", type=Path, help="Directory directly containing the case folders")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--seed", type=int, help="Default: first configured study seed")
    parser.add_argument("--strict", action="store_true", help="Fail on unexpected real counts")
    args = parser.parse_args()
    config = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    seed = config["seeds"][0] if args.seed is None else args.seed
    synthetic = args.data == "synthetic"
    root = args.root or ROOT / config["paths"]["synthetic" if synthetic else "raw"]
    output = args.output_dir or ROOT / config["paths"]["results"] / args.data / "splits" / str(seed)
    if synthetic:
        # The phantom cohort must stay fixed when the *fold assignment* seed changes.
        generate_synthetic(root, seed=config["seeds"][0])
        index = build_index(root, strict=True, expected_patients=25, expected_pairs=None)
        case_sizes = index.groupby("patient").size()
        assert case_sizes.between(8, 10).all(), "Unexpected synthetic slice count"
    else:
        index = build_index(root, strict=args.strict)
    headers = read_csv_headers(root)
    sites = site_table(index)
    sites["low_n"] = sites.n_patients < config["min_patients_per_site"]
    print(sites.to_string(index=False))
    print("data.csv headers:", headers)
    export_plan(index, output, seed=seed, config=config)
    sites.to_csv(output / "sites.csv", index=False)
    index.to_csv(output / "index.csv", index=False)
    write_run_log(output / "run.json", seed=seed, config=config, dataset=args.data,
                  data_root=root.resolve(), csv_headers=headers, strict=args.strict or synthetic)
    print(f"Wrote split manifests to {output}")


if __name__ == "__main__":
    main()
