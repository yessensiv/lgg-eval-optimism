"""Replay the real report's folds and publish a compact, verified membership asset.

Slice rows are in cohort-index order. In each fold, roles[i] is the role of slices[i].
The report SHA-256 identifies the exact publication to which the asset belongs.
"""

import argparse
import hashlib
import io
import json
import platform
import re
from importlib.metadata import version
from pathlib import Path
from tempfile import NamedTemporaryFile

import pandas as pd

from ml.provenance import git_output
from ml.splits import PROTOCOLS, ROLES, make_folds

DEFAULT_ROOT = Path(r"C:\Projects\lgg-eval-optimism")
WORKTREE = Path(__file__).resolve().parents[1]
DESTINATION = WORKTREE / "frontend/public/study/split-membership.json"
KEYS = ["patient", "site", "slice"]
ROLE_CODES = {"train": "T", "val": "V", "test": "X"}


def require(condition, message):
    if not condition:
        raise AssertionError(message)


def csv_frame(data, columns):
    return pd.read_csv(io.BytesIO(data), usecols=columns, keep_default_na=False,
                       dtype={k: str for k in ("patient", "site") if k in columns})


def verified_bytes(directory, marker, name):
    data = (directory / name).read_bytes()
    require(hashlib.sha256(data).hexdigest() == marker["artifacts"][name],
            f"Published checksum mismatch: {directory / name}")
    return data


def assign_roles(index, folds):
    """Encode a full partition; enforce total per-fold and once-only test coverage."""
    tested = [0] * len(index)
    result = []
    for fold in folds:
        roles = [""] * len(index)
        for role in ROLES:
            for pos in getattr(fold, role):
                require(0 <= pos < len(index) and not roles[pos],
                        f"Invalid or repeated slice position {pos} in fold {fold.fold}")
                roles[pos] = ROLE_CODES[role]
                tested[pos] += int(role == "test")
        require(all(roles), f"Unassigned slice in fold {fold.fold}")
        result.append({"fold": fold.fold, "matchingSite": fold.matching_site,
                       "lowN": fold.low_n, "roles": "".join(roles)})
    require(all(count == 1 for count in tested), "Every slice must be tested exactly once")
    return result


def check_fold(directory, index, fold, group, settings, cohort_hash):
    model, protocol, seed = group
    marker = json.loads((directory / "complete.json").read_bytes())
    require(marker.get("dataset_sha256") == cohort_hash, f"Wrong cohort: {directory}")
    log = json.loads(verified_bytes(directory, marker, "run.json"))
    require((log["model_name"], log["protocol"], log["seed"], log["fold"]) == (*group, fold.fold)
            and log["config"]["dataset"] == "real" and log["status"] == "complete"
            and log["demo"] is False, f"Run identity mismatch: {directory}")
    require(all(log["config"][key] == value for key, value in settings.items())
            and log["fold_summary"] == fold.summary(index), f"Run split mismatch: {directory}")
    identity = {"model": model, "protocol": protocol, "seed": seed,
                "fold": fold.fold, "role": "test"}
    rows = csv_frame(verified_bytes(directory, marker, "predictions.csv"), [*KEYS, *identity])
    require(all(rows[key].eq(value).all() for key, value in identity.items()),
            f"Prediction identity mismatch: {directory}")
    expected = set(index.iloc[list(fold.test)][KEYS].itertuples(index=False, name=None))
    actual = set(rows[KEYS].itertuples(index=False, name=None))
    require(expected == actual and len(actual) == len(rows),
            f"Wrong or duplicated published test slices: {directory}")
    return len(rows)


def build_asset(project_root, report_name="draft_stage1"):
    require(re.fullmatch(r"draft_[A-Za-z0-9_-]+|report_final", report_name), "Invalid real report")
    real = Path(project_root).resolve() / "results/real"
    report_dir = real / report_name
    manifest = (report_dir / "report.json").read_bytes()
    report = json.loads(manifest)
    require(report["dataset"] == "real", "Expected a real publication")
    cohort_hash = report["cohort_verification"]["current_dataset_sha256"]
    require(re.fullmatch("[0-9a-f]{64}", cohort_hash), "Missing published cohort digest")
    index = csv_frame((real / "index/index.csv").read_bytes(), KEYS)
    require(not index.empty and not index.duplicated(["patient", "slice"]).any()
            and pd.api.types.is_integer_dtype(index["slice"])
            and index["slice"].ge(0).all(), "Invalid or duplicate indexed slices")
    parsed_sites = index.patient.str.extract(r"^TCGA_([A-Z0-9]{2})_[A-Z0-9]{4}$", expand=False)
    require(parsed_sites.notna().all() and parsed_sites.eq(index.site).all(),
            "Cannot resolve a unique tissue source site from each patient ID")
    patient_counts = index.groupby(["patient", "site"]).size().sort_index()
    require(index.patient.nunique() == report["patients"], "Published patient count mismatch")
    # Configured seeds can include planned experiments. Only this table records evaluated seeds.
    table = "tables/patient_seed.csv"
    require(table in report["files"], "Missing published per-seed table")
    published = csv_frame((report_dir / table).read_bytes(),
                          ["patient", "site", "n_slices", "model", "protocol", "seed"])
    groups = published.groupby(["model", "protocol", "seed"])
    seeds = sorted(published.seed.unique().tolist())
    model_seeds = published[["model", "seed"]].drop_duplicates()
    expected_groups = {(m, p, s) for p in PROTOCOLS for m, s in model_seeds.itertuples(index=False)}
    require(seeds and pd.api.types.is_integer_dtype(published.seed)
            and set(published.model) == set(report["models"]) and set(groups.groups) == expected_groups,
            "Incomplete published model/protocol/seed coverage")
    for name, part in groups:
        counts = part.set_index(["patient", "site"]).n_slices.sort_index()
        require(counts.equals(patient_counts), f"Published patient slice counts mismatch: {name}")
    require(report["presets"] and all(re.fullmatch(r"[A-Za-z0-9_-]+", p) for p in report["presets"]),
            "Invalid publication presets")
    preset_dirs = [real / "runs" / preset for preset in report["presets"]]
    settings = {key: report["config"][key] for key in
                ("k_folds", "validation_fraction", "min_patients_per_site")}
    plans = []
    row_count = file_count = 0
    for seed in seeds:
        protocols = {}
        for protocol in PROTOCOLS:
            folds = make_folds(index, protocol, seed, k=settings["k_folds"],
                               validation_fraction=settings["validation_fraction"],
                               min_patients_per_site=settings["min_patients_per_site"])
            protocols[protocol] = assign_roles(index, folds)
            for model in sorted(model_seeds.loc[model_seeds.seed == seed, "model"]):
                require(re.fullmatch(r"[A-Za-z0-9_-]+", model), "Invalid published model")
                bases = [root / protocol / model / f"seed_{seed}" for root in preset_dirs]
                directories = [p for base in bases for p in base.glob("fold_*") if p.is_dir()]
                require(sorted(p.name for p in directories) == sorted(f"fold_{f.fold}" for f in folds),
                        f"Missing or duplicate published fold: {model}/{protocol}/seed_{seed}")
                by_name = {p.name: p for p in directories}
                for fold in folds:
                    row_count += check_fold(by_name[f"fold_{fold.fold}"], index, fold,
                                            (model, protocol, seed), settings, cohort_hash)
                    file_count += 1
        plans.append({"seed": seed, "models": sorted(model_seeds.loc[model_seeds.seed == seed, "model"]),
                      "protocols": protocols})
    require(row_count == report["prediction_rows"], "Published prediction row count mismatch")
    # Intern identifiers. Each row references one [patient, site] pair plus native slice index.
    patients = list(index[["patient", "site"]].drop_duplicates().itertuples(index=False, name=None))
    ids = {patient: i for i, (patient, _) in enumerate(patients)}
    return {
        "schemaVersion": 1, "report": report_name, "reportSha256": hashlib.sha256(manifest).hexdigest(),
        "cohortSha256": cohort_hash, "verifiedFiles": file_count, "verifiedTestRows": row_count,
        "replay": {
            "gitHash": git_output("rev-parse", "HEAD"), "config": settings,
            "splitSourceSha256": hashlib.sha256((WORKTREE / "ml/splits.py").read_bytes()).hexdigest(),
            "python": platform.python_version(), "packages": {p: version(p) for p in ("numpy", "pandas")},
        },
        "models": report["models"], "roleCodes": ROLE_CODES, "patients": patients,
        "slices": [[ids[row.patient], row.slice] for row in index.itertuples()],
        "plans": plans,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, default=DEFAULT_ROOT, help="Read-only data checkout")
    parser.add_argument("--report", default="draft_stage1", help="Published folder below results/real")
    args = parser.parse_args()
    output = DESTINATION.resolve()
    require(output.is_relative_to(WORKTREE) and not output.is_relative_to(args.project_root.resolve())
            and not output.is_relative_to(DEFAULT_ROOT.resolve()), "Refusing to write outside the worktree asset directory")
    asset = build_asset(args.project_root, args.report)
    data = json.dumps(asset, separators=(",", ":")).encode("utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    # Replace only after all folds and files have passed, including on repeat invocation.
    with NamedTemporaryFile(dir=output.parent, delete=False) as stream:
        temporary = Path(stream.name)
    try:
        temporary.write_bytes(data)
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"{len(asset['patients'])} patients, {len(asset['slices'])} slices, "
          f"{asset['verifiedFiles']} verified predictions.csv files, {asset['verifiedTestRows']} test rows, "
          f"{len(data)} bytes -> {output}")


if __name__ == "__main__":
    main()
