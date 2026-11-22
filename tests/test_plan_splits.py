import json
from collections import Counter

import pandas as pd

from ml.plan_splits import PROTOCOLS, export_plan
from ml.provenance import write_run_log


def test_exported_counts_and_membership_agree(tmp_path):
    records = [
        (f"TCGA_{site}_{patient:04}", site, scan)
        for site in ("XA", "XB", "XC", "XD", "XE")
        for patient in range(5)
        for scan in range(8)
    ]
    index = pd.DataFrame(records, columns=["patient", "site", "slice"])
    config = {"k_folds": 5, "validation_fraction": 0.15, "min_patients_per_site": 5}
    export_plan(index, tmp_path, seed=7, config=config)
    assignments = pd.read_csv(tmp_path / "assignments.csv")
    folds = pd.read_csv(tmp_path / "folds.csv")
    assert set(folds.protocol) == set(PROTOCOLS)
    assert set(assignments.role) == {"train", "val", "test"}
    for row in folds.itertuples():
        current = assignments[(assignments.protocol == row.protocol) & (assignments.fold == row.fold)]
        for role, subset in current.groupby("role"):
            assert subset.patient.nunique() == getattr(row, f"n_{role}_patients")
            assert len(subset) == getattr(row, f"n_{role}_slices")
            assert set(subset.site) == set(json.loads(getattr(row, f"{role}_sites")))
    expected = Counter(zip(index.patient, index.slice, strict=True))
    for _, test in assignments[assignments.role == "test"].groupby("protocol"):
        assert Counter(zip(test.patient, test.slice, strict=True)) == expected


def test_provenance_records_actual_environment(tmp_path):
    target = tmp_path / "run.json"
    write_run_log(target, seed=3, config={"normalization": "per_slice"}, dataset="synthetic")
    log = json.loads(target.read_text(encoding="utf-8"))
    assert log["seed"] == 3 and log["dataset"] == "synthetic"
    assert log["config"] == {"normalization": "per_slice"}
    assert log["date_utc"] and log["python"] and "git_hash" in log
    assert log["packages"]["pandas"] == pd.__version__
