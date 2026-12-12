"""Publication replay tests with a miniature TIFF-free cohort."""

import hashlib
import json

import pandas as pd
import pytest

from ml.splits import PROTOCOLS, Fold, make_folds
from scripts.export_split_membership import assign_roles, build_asset


def write_manifest(directory, cohort_hash):
    artifacts = {name: hashlib.sha256((directory / name).read_bytes()).hexdigest()
                 for name in ("run.json", "predictions.csv")}
    (directory / "complete.json").write_text(json.dumps({
        "dataset_sha256": cohort_hash, "artifacts": artifacts,
    }), encoding="utf-8")


@pytest.fixture
def publication(tmp_path):
    real = tmp_path / "results/real"
    report_dir = real / "draft_fixture"
    (report_dir / "tables").mkdir(parents=True)
    (real / "index").mkdir()
    index = pd.DataFrame(
        [(f"TCGA_{site}_{p:04d}", site, z)
         for site in ("AA", "BB", "00") for p in range(3) for z in range(1, 5)],
        columns=["patient", "site", "slice"],
    )
    index.to_csv(real / "index/index.csv", index=False)
    cohort_hash = hashlib.sha256((real / "index/index.csv").read_bytes()).hexdigest()
    cfg = {"k_folds": 2, "validation_fraction": 0.2, "min_patients_per_site": 5}
    counts = index.groupby(["patient", "site"]).size().reset_index(name="n_slices")
    tables = []
    n_rows = 0
    # The configured but unevaluated seed is deliberately absent from the report tables.
    seed = 7
    for protocol in PROTOCOLS:
        tables.append(counts.assign(model="unet", protocol=protocol, seed=seed))
        for fold in make_folds(index, protocol, seed, k=cfg["k_folds"],
                               validation_fraction=cfg["validation_fraction"],
                               min_patients_per_site=cfg["min_patients_per_site"]):
            path = real / f"runs/fixture/{protocol}/unet/seed_{seed}/fold_{fold.fold}"
            path.mkdir(parents=True)
            (path / "run.json").write_text(json.dumps({
                "config": {**cfg, "dataset": "real"}, "seed": seed, "model_name": "unet",
                "protocol": protocol, "fold": fold.fold, "status": "complete", "demo": False,
                "fold_summary": fold.summary(index),
            }), encoding="utf-8")
            rows = index.iloc[list(fold.test)].assign(model="unet", protocol=protocol, seed=seed,
                                                      fold=fold.fold, role="test")
            rows.to_csv(path / "predictions.csv", index=False)
            n_rows += len(rows)
            write_manifest(path, cohort_hash)
    table = "tables/patient_seed.csv"
    pd.concat(tables).to_csv(report_dir / table, index=False)
    (report_dir / "report.json").write_text(json.dumps({
        "dataset": "real", "patients": index.patient.nunique(), "models": ["unet"],
        "config": {**cfg, "seeds": [seed, seed + 1]}, "presets": ["fixture"], "files": [table],
        "cohort_verification": {"current_dataset_sha256": cohort_hash}, "prediction_rows": n_rows,
    }), encoding="utf-8")
    return tmp_path, cohort_hash


def test_verified_replay(publication):
    root, _ = publication
    asset = build_asset(root, "draft_fixture")
    assert [plan["seed"] for plan in asset["plans"]] == [7]
    slices = [(*asset["patients"][i], z) for i, z in asset["slices"]]
    assert any(site == "00" for _, site, _ in slices)
    for protocol, folds in asset["plans"][0]["protocols"].items():
        for fold in folds:
            csv = root / f"results/real/runs/fixture/{protocol}/unet/seed_7/fold_{fold['fold']}/predictions.csv"
            records = pd.read_csv(csv, dtype={"site": str})
            test_set = set(records[["patient", "site", "slice"]].itertuples(index=False, name=None))
            assert {key for key, role in zip(slices, fold["roles"], strict=True)
                    if role == asset["roleCodes"]["test"]} == test_set
        assert all(roles.count("X") == 1 for roles in zip(*(fold["roles"] for fold in folds), strict=True))
    assert asset["verifiedTestRows"] == len(slices) * len(PROTOCOLS)


@pytest.mark.parametrize("failure,expected", [
    ("wrong slice", "Wrong or duplicated"),
    ("duplicate slice", "Wrong or duplicated"),
    ("bad checksum", "checksum mismatch"),
    ("missing fold", "Missing or duplicate"),
    ("unparseable patient", "tissue source site"),
])
def test_refuse_unverified_membership(publication, failure, expected):
    root, cohort_hash = publication
    folder = root / "results/real/runs/fixture/A/unet/seed_7/fold_0"
    path = folder / "predictions.csv"
    if failure == "missing fold":
        folder.rename(folder.with_name("unpublished"))
    elif failure == "unparseable patient":
        path = root / "results/real/index/index.csv"
        rows = pd.read_csv(path, dtype={"site": str})
        rows.loc[0, "site"] = "CC"
        rows.to_csv(path, index=False)
    else:
        rows = pd.read_csv(path, dtype={"site": str})
        if failure == "duplicate slice":
            rows.loc[0] = rows.loc[1]
        else:
            rows.loc[0, "slice"] += 1000
        rows.to_csv(path, index=False)
        if failure != "bad checksum":
            write_manifest(folder, cohort_hash)
    with pytest.raises(AssertionError, match=expected):
        build_asset(root, "draft_fixture")


def test_reject_incomplete_coverage_and_overlapping_roles():
    fold = Fold(0, (0,), (1,), (2,))
    with pytest.raises(AssertionError, match="tested exactly once"):
        assign_roles(range(3), [fold, fold, fold])
    with pytest.raises(AssertionError, match="repeated slice position"):
        assign_roles(range(3), [Fold(0, (0, 1), (1,), (2,))])
