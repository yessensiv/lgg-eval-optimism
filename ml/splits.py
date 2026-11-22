"""Seeded out-of-fold partitions. All row indices are positional (DataFrame.iloc)."""

from dataclasses import dataclass
from math import ceil

import numpy as np
import pandas as pd

ROLES = ("train", "val", "test")
PROTOCOLS = ("A", "B", "C", "B_matched")


@dataclass(frozen=True)
class Fold:
    fold: int
    train: tuple[int, ...]
    val: tuple[int, ...]
    test: tuple[int, ...]
    matching_site: str | None = None
    low_n: bool = False

    def summary(self, index: pd.DataFrame) -> dict:
        """Return the fold manifest record, including actual institutions in each role."""
        record = {"fold": self.fold, "matching_site": self.matching_site, "low_n": self.low_n}
        for role in ROLES:
            part = index.iloc[list(getattr(self, role))]
            record[f"n_{role}_patients"] = int(part["patient"].nunique())
            record[f"n_{role}_slices"] = len(part)
            record[f"{role}_sites"] = sorted(part["site"].unique().tolist())
        return record


def _validation_split(pool, seed, fold, fraction):
    if len(pool) < 2:
        raise ValueError(f"Fold {fold} needs at least two units outside test for train and val")
    n_val = min(len(pool) - 1, max(1, ceil(len(pool) * fraction)))
    rng = np.random.default_rng(np.random.SeedSequence([seed, 1, fold]))
    order = rng.permutation(sorted(pool))
    return order[n_val:], order[:n_val]


def _patient_fold(index, patients, test_group, number, seed, fraction, site=None, low_n=False):
    train, val = _validation_split(patients.difference(test_group), seed, number, fraction)
    roles = (train, val, test_group)
    rows = [
        tuple(np.flatnonzero(index["patient"].isin(group)).tolist())
        for group in roles
    ]
    return Fold(number, *rows, matching_site=site, low_n=low_n)


def _balanced_groups(by_site, k, rng):
    # Continue the round-robin across site boundaries. With one seeded offset, this
    # balances both per-site counts and total fold sizes, even for singleton sites.
    groups = [[] for _ in range(k)]
    slot = int(rng.integers(k))
    for site in rng.permutation(sorted(by_site)):
        for patient in rng.permutation(by_site[site]):
            groups[slot].append(patient)
            slot = (slot + 1) % k
    return groups


def make_folds(
    index: pd.DataFrame,
    protocol: str,
    seed: int,
    *,
    k: int = 5,
    validation_fraction: float = 0.15,
    min_patients_per_site: int = 5,
) -> list[Fold]:
    """Create and validate one complete OOF partition for this protocol and seed."""
    if protocol not in PROTOCOLS:
        raise ValueError(f"Unknown protocol {protocol!r}. Choose one of {PROTOCOLS}")
    if not 0 < validation_fraction < 1 or min_patients_per_site < 1:
        raise ValueError("Require 0 < validation_fraction < 1 and min_patients_per_site >= 1")
    if index.empty or not {"patient", "site"} <= set(index.columns):
        raise ValueError("Expected a nonempty index with patient and site columns")
    ids = index[["patient", "site"]]
    assert ids.notna().all().all(), "Missing patient or site"
    for column in ("patient", "site"):
        valid = ids[column].map(lambda value: isinstance(value, str) and bool(value.strip()))
        assert valid.all(), f"Expected nonempty {column} identifiers"
    assert ids.groupby("patient")["site"].nunique().eq(1).all(), "Patient has multiple sites"
    people = set(ids["patient"])
    by_site = {
        site: sorted(part["patient"].unique())
        for site, part in ids.groupby("site", sort=True)
    }
    rng = np.random.default_rng(np.random.SeedSequence([seed, 0]))
    if protocol in ("A", "B"):
        n = len(index) if protocol == "A" else len(people)
        if not 2 <= k <= n:
            raise ValueError(f"Require 2 <= k <= {n} for protocol {protocol}")
    reference_c = None
    folds = []
    if protocol == "A":
        positions = set(range(len(index)))
        for number, test in enumerate(np.array_split(rng.permutation(len(index)), k)):
            pool = positions.difference(test)
            train, val = _validation_split(pool, seed, number, validation_fraction)
            row_sets = [tuple(sorted(rows.tolist())) for rows in (train, val, test)]
            folds.append(Fold(number, *row_sets))
    elif protocol == "B":
        for number, group in enumerate(_balanced_groups(by_site, k, rng)):
            folds.append(_patient_fold(index, people, group, number, seed, validation_fraction))
    else:
        if len(by_site) < 2:
            raise ValueError("Institution holdout needs at least two institutions")
        # The real C partition is the reference even when only B_matched is requested.
        reference_c = []
        for number, (site, group) in enumerate(by_site.items()):
            reference_c.append(_patient_fold(
                index, people, group, number, seed, validation_fraction,
                site, len(group) < min_patients_per_site,
            ))
        if protocol == "C":
            folds = reference_c
        else:
            permuted = rng.permutation(sorted(people)).tolist()
            start = 0
            for template in reference_c:
                stop = start + len(by_site[template.matching_site])
                folds.append(_patient_fold(
                    index, people, permuted[start:stop], template.fold, seed,
                    validation_fraction, template.matching_site, template.low_n,
                ))
                start = stop
            assert start == len(permuted), "B_matched must consume the full patient permutation"
    validate_folds(index, folds, protocol, reference_c=reference_c)
    return folds


def validate_folds(index, folds, protocol, *, reference_c=None):
    """Check generated or replayed folds, including cross-fold coverage and C matching."""
    if protocol not in PROTOCOLS:
        raise ValueError(f"Unknown protocol {protocol!r}")
    assert folds, "Empty fold list"
    assert [f.fold for f in folds] == list(range(len(folds))), "Unexpected fold IDs"
    expected_rows = set(range(len(index)))
    seen_rows = set()
    seen_patients = set()
    if protocol == "B_matched":
        assert reference_c is not None and len(reference_c) == len(folds), (
            "Missing C reference folds"
        )
    for fold in folds:
        roles = [getattr(fold, role) for role in ROLES]
        all_rows = [row for rows in roles for row in rows]
        assert all(roles), f"Empty role in fold {fold.fold}"
        assert len(all_rows) == len(index) and set(all_rows) == expected_rows, (
            f"Duplicate, missing or out-of-range rows in fold {fold.fold}"
        )
        train, val, test = (set(index.iloc[list(rows)]["patient"]) for rows in roles)
        assert seen_rows.isdisjoint(fold.test), "Slice tested in multiple folds"
        seen_rows.update(fold.test)
        if protocol == "A":
            assert train & test, f"Protocol A failed to share patients in fold {fold.fold}"
            continue
        assert train.isdisjoint(val) and train.isdisjoint(test) and val.isdisjoint(test), (
            f"Patient overlap between roles in {protocol} fold {fold.fold}"
        )
        assert seen_patients.isdisjoint(test), f"Patient tested twice in {protocol}"
        seen_patients.update(test)
        if protocol == "C":
            train_sites, val_sites, test_sites = (
                set(index.iloc[list(rows)]["site"]) for rows in roles
            )
            assert test_sites == {fold.matching_site}, (
                f"Unexpected held-out site in fold {fold.fold}"
            )
            assert test_sites.isdisjoint(train_sites | val_sites), (
                f"Institution overlap in C fold {fold.fold}"
            )
        if protocol == "B_matched":
            reference = reference_c[fold.fold]
            assert (fold.matching_site, fold.low_n) == (reference.matching_site, reference.low_n), (
                "Pseudo-institution incorrectly linked to C fold"
            )
            c_counts = [index.iloc[list(getattr(reference, r))]["patient"].nunique() for r in ROLES]
            assert [len(train), len(val), len(test)] == c_counts, (
                f"B_matched patient counts differ from C in fold {fold.fold}"
            )
    assert seen_rows == expected_rows, "Incomplete out-of-fold slice partition"
    if protocol != "A":
        assert seen_patients == set(index["patient"]), "Incomplete out-of-fold patient partition"
    if protocol == "C":
        assert sorted(f.matching_site for f in folds) == sorted(index["site"].unique()), (
            "C must test each institution exactly once"
        )
