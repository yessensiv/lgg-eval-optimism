"""Audit institution–genomic cluster associations at the patient level."""

import argparse
import csv
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from scipy.stats import chi2_contingency, fisher_exact

from ml.provenance import ROOT, exclusive_run, write_run_log
from ml.report_stats import holm_adjust
from ml.run_protocols import prepare_index
from ml.smoke_test import CLUSTER_COLUMNS
from ml.training_config import load_study_config

NOTICE = "Small patient sample. These exploratory associations cannot establish causality."
MISSING = {
    "", "na", "n/a", "nan", "null", "none", "--", "not available", "[not available]",
    "not reported", "[not reported]", "not applicable", "[not applicable]",
}


def _patient(value):
    patient = str(value).strip().upper().replace("-", "_")
    if not re.fullmatch(r"TCGA_[A-Z0-9]{2}_[A-Z0-9]{4}", patient):
        raise ValueError(f"Unrecognized TCGA patient identifier: {value!r}")
    return patient


def _read_mapping(path, patient_column, cluster_columns):
    with Path(path).open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle, strict=True)
        headers = next(reader, [])
        print(f"Observed data.csv headers: {headers!r}")
        if not (patient_column and isinstance(cluster_columns, (tuple, list)) and cluster_columns):
            raise ValueError(
                "Set genomics.patient_column and genomics.cluster_columns using the observed "
                f"data.csv headers: {headers!r}"
            )
        fields = [patient_column, *cluster_columns]
        if any(not isinstance(name, str) or not name.strip() for name in fields):
            raise ValueError("Each mapped CSV column must have a nonempty literal header")
        if len(set(fields)) != len(fields):
            raise ValueError("Duplicate or overlapping patient/cluster column mapping")
        canonical_headers = [name.strip().casefold() for name in headers]
        for name in fields:
            if name not in headers:
                raise ValueError(f"Mapped column {name!r} absent. Observed headers: {headers!r}")
            if canonical_headers.count(name.strip().casefold()) != 1:
                raise ValueError(f"Ambiguous CSV header {name!r}. Observed headers: {headers!r}")
        positions = [headers.index(name) for name in fields]
        records = []
        for row in reader:
            if not row:
                continue
            if len(row) != len(headers):
                raise ValueError(f"Wrong field count at {path}, CSV line {reader.line_num}")
            records.append([row[position].strip() for position in positions])
    # Keep annotation labels indexed separately; user headers can include "patient" or "site".
    frame = pd.DataFrame.from_records(records, columns=fields)
    frame.index = pd.Index([_patient(x) for x in frame.pop(patient_column)], name="patient")
    repeated = frame.index[frame.index.duplicated(keep=False)].unique().tolist()
    if repeated:
        raise ValueError(f"Duplicate patients after CSV identifier normalization: {repeated}")
    return headers, frame


def _test_association(counts, rng, permutations):
    counts = counts.loc[counts.sum(axis=1) > 0, counts.sum(axis=0) > 0].to_numpy(dtype=np.int64)
    sites, clusters = counts.shape
    n = int(counts.sum())
    result = {
        "n_patients": n, "n_sites": sites, "n_categories": clusters,
        "method": "not estimable", "permutations": 0, "min_expected": np.nan,
        "pearson_chi2": np.nan, "cramers_v": np.nan, "p_value": np.nan,
    }
    if sites < 2 or clusters < 2:
        return result
    statistic, analytic_p, _, expected = chi2_contingency(counts, correction=False)
    result.update(
        min_expected=float(expected.min()), pearson_chi2=float(statistic),
        cramers_v=float(np.sqrt(statistic / (n * min(sites - 1, clusters - 1)))),
    )
    if (expected >= 5).all():
        result.update(method="Pearson chi-square", p_value=float(analytic_p))
    elif counts.shape == (2, 2):
        result.update(method="Fisher exact (two-sided)", p_value=float(fisher_exact(counts).pvalue))
    else:
        # Reconstruct patient labels from the table. Permuting column labels fixes both margins.
        row_index, col_index = np.indices(counts.shape)
        offsets = np.repeat(row_index.ravel(), counts.ravel()) * clusters
        labels = np.repeat(col_index.ravel(), counts.ravel())
        extremes = 0
        for _ in range(permutations):
            permuted = np.bincount(offsets + rng.permutation(labels), minlength=counts.size)
            perm_chi2 = np.sum((permuted.reshape(counts.shape) - expected) ** 2 / expected)
            # Preserve equality in the tail when two tables differ only in summation order.
            extremes += perm_chi2 >= statistic or np.isclose(
                perm_chi2, statistic, rtol=1e-12, atol=1e-12
            )
        result.update(
            method="Monte Carlo permutation Pearson chi-square",
            p_value=(int(extremes) + 1) / (permutations + 1), permutations=permutations,
        )
    return result


def run_audit(
    index, csv_path, *, patient_column, cluster_columns, seed, permutations, output,
    min_patients_per_site=5, dataset="unspecified", config=None,
):
    """Write descriptive tables and institution-level tests into a dataset results root."""
    if type(permutations) is not int or permutations < 1:
        raise ValueError("permutations must be a positive integer")
    if type(min_patients_per_site) is not int or min_patients_per_site < 1:
        raise ValueError("min_patients_per_site must be a positive integer")
    headers, annotations = _read_mapping(csv_path, patient_column, cluster_columns)
    cases = index.loc[:, ["patient", "site"]].drop_duplicates().copy()
    cases["patient"] = cases["patient"].map(_patient)
    if cases.empty or cases["patient"].duplicated().any() or cases["site"].isna().any():
        raise ValueError("Expected one unambiguous institution per indexed patient")
    if not cases["site"].eq(cases["patient"].str.split("_").str[1]).all():
        raise ValueError("Indexed institution disagrees with TCGA patient identifier")
    sites = cases.set_index("patient")["site"].sort_index()
    extra = annotations.index.difference(sites.index).tolist()
    missing = sites.index.difference(annotations.index).tolist()
    if missing or extra:
        raise ValueError(
            f"Patient cohort mismatch. Missing from CSV: {missing}. Unrecognized CSV IDs: {extra}"
        )
    annotations = annotations.loc[sites.index]
    site_sizes = sites.value_counts().sort_index()
    low_n = site_sizes < min_patients_per_site
    if "low_n" in index:
        expected_flags = index["site"].map(low_n)
        if index["low_n"].isna().any() or not index["low_n"].eq(expected_flags).all():
            raise ValueError("Index low_n flag disagrees with site counts and min_patients_per_site")
    summary, contingency_rows, missing_rows = [], [], []
    for column in cluster_columns:
        labels = annotations[column]
        present = ~labels.str.casefold().isin(MISSING)
        table = pd.crosstab(sites[present], labels[present]).reindex(site_sizes.index, fill_value=0)
        counts_observed = present.groupby(sites).sum()
        for site, size in site_sizes.items():
            known = int(counts_observed.loc[site])
            info = {"cluster_column": column, "site": site, "low_n": bool(low_n.loc[site])}
            missing_rows.append({
                **info, "n_total": size, "n_observed": known, "n_missing": size - known
            })
            for category, count in table.loc[site].items():
                contingency_rows.append({**info, "category": category, "n_patients": int(count)})
        test = _test_association(table.loc[~low_n], np.random.default_rng(seed), permutations)
        summary.append({
            "cluster_column": column, "n_total": len(sites), "n_missing": int((~present).sum()),
            "n_observed_low_n": int((present & sites.map(low_n)).sum()),
            "excluded_low_n_sites": json.dumps(low_n.index[low_n].tolist()),
            **test, "seed": seed, "notice": NOTICE,
        })
    summary = pd.DataFrame(summary)
    estimable = summary["p_value"].notna()
    summary["p_holm"] = np.nan
    summary.loc[estimable, "p_holm"] = holm_adjust(summary.loc[estimable, "p_value"])
    summary["holm_family_size"] = int(estimable.sum())
    tables = {
        "confounding_audit.csv": summary,
        "confounding_contingencies.csv": pd.DataFrame(contingency_rows, columns=[
            "cluster_column", "site", "low_n", "category", "n_patients",
        ]),
        "confounding_missingness.csv": pd.DataFrame(missing_rows),
    }
    output = Path(output)
    with exclusive_run(output / ".confounding_audit.lock"):
        with TemporaryDirectory(dir=output) as tmp:
            staging = Path(tmp)
            (output / "tables").mkdir(exist_ok=True)
            for name, table in tables.items():
                table.assign(dataset=dataset).to_csv(staging / name, index=False)
            log = "confounding_audit_run.json"
            write_run_log(
                staging / log, config=config or {}, seed=seed, dataset=dataset, notice=NOTICE,
                csv_path=Path(csv_path).resolve(), headers=headers, patient_column=patient_column,
                cluster_columns=cluster_columns, requested_permutations=permutations,
                min_patients_per_site=min_patients_per_site, missing_tokens=sorted(MISSING),
                n_patients=len(sites), tables=list(tables),
            )
            for name in tables:
                (staging / name).replace(output / "tables" / name)
            (staging / log).replace(output / log)
    return summary.assign(dataset=dataset)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    parser.add_argument("--data", choices=("real", "synthetic"), default="real")
    parser.add_argument("--seed", type=int)
    parser.add_argument("--permutations", type=int)
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    config = load_study_config(args.config)
    index = prepare_index(config, args.data)
    synthetic = args.data == "synthetic"
    root = ROOT / config["paths"]["synthetic" if synthetic else "raw"]
    output = ROOT / config["paths"]["results"]
    if synthetic:
        output /= "synthetic"
    mapping = config["genomics"]
    audit = run_audit(
        index, root / "data.csv",
        patient_column="Patient" if synthetic else mapping.get("patient_column"),
        cluster_columns=CLUSTER_COLUMNS if synthetic else mapping.get("cluster_columns"),
        seed=config["seeds"][0] if args.seed is None else args.seed,
        permutations=(
            config["statistics"]["audit_permutations"]
            if args.permutations is None else args.permutations
        ),
        output=args.output_dir or output, min_patients_per_site=config["min_patients_per_site"],
        dataset=args.data, config=config,
    )
    print(NOTICE)
    print(audit.to_string(index=False))


if __name__ == "__main__":
    main()
