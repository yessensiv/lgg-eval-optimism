from collections import Counter
from dataclasses import replace
from math import ceil

import pandas as pd
import pytest

from ml.splits import ROLES, make_folds, validate_folds


@pytest.fixture
def cohort():
    """Deliberately unequal site and patient sizes, with non-positional index labels."""
    rows = []
    for site, size in zip(("AA", "BB", "CC", "DD", "EE"), (8, 6, 5, 4, 2)):
        for patient in range(size):
            for number in range(8 + patient % 3):
                rows.append((f"TCGA_{site}_{patient:04}", site, number))
    index = pd.DataFrame(rows, columns=["patient", "site", "slice"])
    index.index = [f"row-{i}" for i in range(len(index))]
    return index


def patients(index, rows):
    return set(index.iloc[list(rows)]["patient"])


@pytest.mark.parametrize("protocol", ["A", "B", "B_matched", "C"])
def test_oof_coverage_and_role_counts(cohort, protocol):
    folds = make_folds(cohort, protocol, 42)
    assert folds == make_folds(cohort, protocol, 42)
    assert Counter(row for f in folds for row in f.test) == Counter(range(len(cohort)))
    for f in folds:
        train, val, test = (patients(cohort, getattr(f, role)) for role in ROLES)
        if protocol == "A":
            assert train & test and train & val
        else:
            assert not (train & val or val & test or test & train)
        summary = f.summary(cohort)
        for role in ROLES:
            data = cohort.iloc[list(getattr(f, role))]
            assert summary[f"n_{role}_slices"] == len(data)
            assert summary[f"n_{role}_patients"] == len(set(data.patient))
            assert summary[f"{role}_sites"] == sorted(set(data.site))
    if protocol != "A":
        counts = Counter(p for f in folds for p in patients(cohort, f.test))
        assert counts == Counter(cohort["patient"].unique())


def test_b_small_sites_balance_and_seed_changes_actual_membership(cohort):
    groups = []
    for seed in (42, 43):
        folds = make_folds(cohort, "B", seed)
        groups.append({frozenset(patients(cohort, f.test)) for f in folds})
        counts = [f.summary(cohort)["n_test_patients"] for f in folds]
        assert max(counts) - min(counts) <= 1
        for site in set(cohort.site):
            counts = [
                cohort.iloc[list(f.test)].query("site == @site")["patient"].nunique()
                for f in folds
            ]
            assert max(counts) - min(counts) <= 1
    assert groups[0] != groups[1]


@pytest.mark.parametrize("seed", [17, 42, 43])
def test_c_and_b_matched_partition_counts_and_low_n(cohort, seed):
    real = make_folds(cohort, "C", seed)
    pseudo = make_folds(cohort, "B_matched", seed)
    assert len(real) == len(pseudo) == cohort.site.nunique()
    assert {f.matching_site for f in real if f.low_n} == {"DD", "EE"}
    for c, m in zip(real, pseudo):
        assert (c.fold, c.matching_site, c.low_n) == (m.fold, m.matching_site, m.low_n)
        c_summary, m_summary = c.summary(cohort), m.summary(cohort)
        for role in ROLES:
            assert c_summary[f"n_{role}_patients"] == m_summary[f"n_{role}_patients"]
        assert c_summary["test_sites"] == [c.matching_site]
        assert c.matching_site not in set(c_summary["train_sites"] + c_summary["val_sites"])
        test_size = cohort.loc[cohort.site == c.matching_site, "patient"].nunique()
        assert c_summary["n_test_patients"] == test_size
        assert c_summary["n_val_patients"] == ceil((cohort.patient.nunique() - test_size) * 0.15)
    assert any(len(set(cohort.iloc[list(f.test)].site)) > 1 for f in pseudo)
    occurrences = Counter(p for f in pseudo for p in patients(cohort, f.test))
    assert occurrences == Counter(cohort.patient.unique())


def test_two_institutions_with_two_patient_remaining_pool(cohort):
    index = cohort[cohort.site.isin(["AA", "EE"])]
    real, pseudo = (make_folds(index, p, 17) for p in ("C", "B_matched"))
    for f, m in zip(real, pseudo):
        assert [len(patients(index, getattr(f, role))) for role in ROLES] == [
            len(patients(index, getattr(m, role))) for role in ROLES
        ]
    aa = next(f for f in real if f.matching_site == "AA")
    assert [len(patients(index, getattr(aa, role))) for role in ROLES] == [1, 1, 8]


def test_b_with_only_small_sites_still_produces_full_nonempty_folds(cohort):
    index = cohort[cohort.site.isin(["DD", "EE"])]
    folds = make_folds(index, "B", 19)
    assert len(folds) == 5
    assert sorted(len(patients(index, f.test)) for f in folds) == [1, 1, 1, 1, 2]


def test_c_follows_actual_site_count_and_config(cohort):
    # Four institutions, including sites below k. Raising the minimum flags another site.
    subset = cohort[cohort.site != "EE"]
    folds = make_folds(subset, "C", 4, k=3, min_patients_per_site=6, validation_fraction=0.25)
    assert len(folds) == 4
    assert {f.matching_site for f in folds if f.low_n} == {"CC", "DD"}
    for f in folds:
        test = patients(subset, f.test)
        assert len(patients(subset, f.val)) == ceil((subset.patient.nunique() - len(test)) / 4)


def test_leaky_baseline_rejects_patient_holdouts(cohort):
    with pytest.raises(AssertionError, match="failed to share patients"):
        validate_folds(cohort, make_folds(cohort, "B", 42), "A")


@pytest.mark.parametrize("role1,role2", [("train", "test"), ("val", "test"), ("train", "val")])
def test_leaked_patient_caught_in_every_role(cohort, role1, role2):
    folds = make_folds(cohort, "B", 7)
    f = folds[0]
    first, second = getattr(f, role1), getattr(f, role2)
    folds[0] = replace(f, **{role1: first[1:] + second[:1], role2: second[1:] + first[:1]})
    with pytest.raises(AssertionError, match="Patient overlap"):
        validate_folds(cohort, folds, "B")


def transfer_patient(index, fold, source, destination):
    rows = getattr(fold, source)
    patient = index.iloc[rows[0]]["patient"]
    moved = tuple(row for row in rows if index.iloc[row]["patient"] == patient)
    return replace(fold, **{
        source: tuple(row for row in rows if row not in moved),
        destination: getattr(fold, destination) + moved,
    })


def test_c_rejects_institution_leak_even_if_patients_disjoint(cohort):
    folds = make_folds(cohort, "C", 21)
    folds[0] = transfer_patient(cohort, folds[0], "test", "val")
    with pytest.raises(AssertionError, match="Institution overlap"):
        validate_folds(cohort, folds, "C")


def test_matched_must_have_same_validation_and_training_patient_counts(cohort):
    real, pseudo = (make_folds(cohort, p, 8) for p in ("C", "B_matched"))
    pseudo[0] = transfer_patient(cohort, pseudo[0], "val", "train")
    with pytest.raises(AssertionError, match="counts differ from C"):
        validate_folds(cohort, pseudo, "B_matched", reference_c=real)


def test_matched_rejects_repeated_test_group(cohort):
    real, pseudo = (make_folds(cohort, p, 8) for p in ("C", "B_matched"))
    # Re-label a duplicate fold as the second pseudo-institution.
    pseudo[1] = replace(pseudo[0], fold=1, matching_site=pseudo[1].matching_site)
    with pytest.raises(AssertionError, match="Slice tested in multiple folds"):
        validate_folds(cohort, pseudo, "B_matched", reference_c=real)


def test_rejects_malformed_site_mapping(cohort):
    cohort.iloc[0, cohort.columns.get_loc("site")] = "ZZ"
    with pytest.raises(AssertionError, match="multiple sites"):
        make_folds(cohort, "B", 42)
