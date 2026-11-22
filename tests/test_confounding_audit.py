import csv
import json

import numpy as np
import pandas as pd
import pytest
from scipy.stats import chi2_contingency, fisher_exact

from ml.confounding_audit import NOTICE, run_audit
from ml.smoke_test import CLUSTER_COLUMNS, generate_synthetic


def write_fixture(tmp_path, table, *, field="Genotype"):
    rows = []
    index = []
    for i, counts in enumerate(table):
        site = f"X{chr(65 + i)}"
        for category, count in enumerate(counts):
            for _ in range(count):
                patient = f"TCGA_{site}_{len(rows):04d}"
                index.append({"patient": patient, "site": site})
                rows.append([patient.replace("_", "-"), str(category)])
    path = tmp_path / "data.csv"
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["Patient", field])
        writer.writerows(rows)
    return pd.DataFrame(index), path


def audit(tmp_path, index, path, *, field="Genotype", **kwargs):
    options = {
        "patient_column": "Patient", "cluster_columns": [field], "permutations": 199,
        "seed": 42, "output": tmp_path / "results", "min_patients_per_site": 1,
    }
    return run_audit(index, path, **{**options, **kwargs})


def test_planted_skew_and_independent_control_end_to_end(tmp_path):
    root = generate_synthetic(tmp_path / "synthetic", image_size=32)
    patients = [path.name.rsplit("_", 1)[0] for path in root.iterdir() if path.is_dir()]
    index = pd.DataFrame({"patient": patients, "site": [p.split("_")[1] for p in patients]})
    options = dict(cluster_columns=CLUSTER_COLUMNS, min_patients_per_site=5, dataset="synthetic")
    first = audit(tmp_path, index, root / "data.csv", **options)
    second = audit(tmp_path, index.sample(frac=1, random_state=2), root / "data.csv", **options)
    pd.testing.assert_frame_equal(first, second)
    by_field = first.set_index("cluster_column")
    skewed, independent = by_field.loc[CLUSTER_COLUMNS[0]], by_field.loc[CLUSTER_COLUMNS[1]]
    assert "Monte Carlo" in skewed.method and skewed.permutations == 199
    assert skewed.p_holm < 0.05 and skewed.cramers_v > 0
    assert independent.p_holm == 1 and independent.cramers_v == 0
    assert (first["notice"] == NOTICE).all() and first["n_patients"].tolist() == [25, 25]
    log = json.loads((tmp_path / "results/confounding_audit_run.json").read_text())
    assert log["cluster_columns"] == list(CLUSTER_COLUMNS) and log["seed"] == 42


@pytest.mark.parametrize("counts, method", [
    ([[6, 2], [1, 4]], "Fisher exact (two-sided)"),
    ([[30, 20], [15, 35]], "Pearson chi-square"),
])
def test_exact_and_asymptotic_branches(tmp_path, counts, method):
    index, path = write_fixture(tmp_path, counts)
    row = audit(tmp_path, index, path).iloc[0]
    chi = chi2_contingency(counts, correction=False)
    expected_p = fisher_exact(counts).pvalue if method.startswith("Fisher") else chi.pvalue
    assert row.method == method and row.permutations == 0
    assert row.p_holm == pytest.approx(expected_p)
    assert row.cramers_v == pytest.approx(np.sqrt(chi.statistic / np.sum(counts)))


def test_missingness_low_n_and_arbitrary_headers(tmp_path):
    field = "../cluster:genomic/status"
    index, path = write_fixture(tmp_path, [[3, 2], [1, 4], [1, 0]], field=field)
    table = pd.read_csv(path, dtype=str)
    table.loc[0, field] = "[Not Available]"
    table["no data"] = "NA"
    table.to_csv(path, index=False)
    rows = audit(tmp_path, index, path, cluster_columns=[field, "no data"], min_patients_per_site=5)
    tested, unavailable = rows.iloc[0], rows.iloc[1]
    assert (tested.n_total, tested.n_patients, tested.n_missing, tested.n_observed_low_n) == (11, 9, 1, 1)
    assert json.loads(tested.excluded_low_n_sites) == ["XC"]
    assert tested.holm_family_size == 1 and tested.p_holm == tested.p_value
    assert unavailable.method == "not estimable" and np.isnan(unavailable.p_holm)
    folder = tmp_path / "results/tables"
    contingencies = pd.read_csv(folder / "confounding_contingencies.csv", dtype={"category": str})
    assert len(contingencies) == 6
    small = contingencies[contingencies.site == "XC"].set_index("category")
    assert small.loc["1", "n_patients"] == 0 and small["low_n"].all()
    missing = pd.read_csv(folder / "confounding_missingness.csv")
    assert missing.loc[missing.cluster_column == "no data", "n_missing"].sum() == 11
    assert sorted(p.name for p in folder.iterdir()) == [
        "confounding_audit.csv", "confounding_contingencies.csv", "confounding_missingness.csv",
    ]


@pytest.mark.parametrize(
    "options, error", [
        ({"patient_column": None}, "observed"),
        ({"cluster_columns": ["guessed"]}, "Observed headers"),
        ({"cluster_columns": ["Genotype", "Genotype"]}, "Duplicate"),
        ({"cluster_columns": ["Patient"]}, "overlapping"),
    ],
)
def test_invalid_mapping_reports_observed_headers(tmp_path, options, error):
    index, path = write_fixture(tmp_path, [[1, 2], [2, 1]])
    with pytest.raises(ValueError, match=error):
        audit(tmp_path, index, path, **options)
    assert not (tmp_path / "results/confounding_audit_run.json").exists()
    path.write_text("Patient,Genotype,genotype\n", encoding="utf-8")
    with pytest.raises(ValueError, match="Ambiguous"):
        audit(tmp_path, index, path)


@pytest.mark.parametrize("mutation, error", [
    ("duplicate", "Duplicate patients"), ("missing", "Missing from CSV"),
    ("unknown", "Unrecognized CSV IDs"), ("malformed", "Unrecognized TCGA patient"),
])
def test_join_rejects_broken_identifiers(tmp_path, mutation, error):
    index, path = write_fixture(tmp_path, [[1, 2], [2, 1]])
    data = pd.read_csv(path, dtype=str)
    if mutation == "duplicate":
        data.loc[1, "Patient"] = data.loc[0, "Patient"].replace("-", "_").lower()
    elif mutation == "missing":
        data = data.iloc[:-1]
    else:
        data.loc[1, "Patient"] = "TCGA-QX-9876" if mutation == "unknown" else "TCGA-XA-0000-01A"
    data.to_csv(path, index=False)
    with pytest.raises(ValueError, match=error):
        audit(tmp_path, index, path)
