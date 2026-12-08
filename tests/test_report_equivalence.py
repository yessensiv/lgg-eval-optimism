import json

import pytest

from ml import report_data
from ml.report_data import _NEW_PAPER_CODE, _OLD_PAPER_CODE, load_oof
from ml.splits import PROTOCOLS
from scripts.generate_fold_equivalence import generate_records
from tests.test_cohort_provenance import signed_runs
from tests.test_report_data import reseal, write_json
from tests.test_report_data import source_index as source_index


@pytest.fixture
def paper(tmp_path, source_index, monkeypatch):
    real = tmp_path / "results" / "real"
    root = real / "runs" / "paper_stage1"
    for model in ("unet", "resnet_unet"):
        for location, code in ((root, _OLD_PAPER_CODE), (real / "verify_head", _NEW_PAPER_CODE)):
            jobs, _ = signed_runs(location, source_index, code=code, dataset="real", model=model,
                                  seed=42, protocols=("A",), first_fold=location != root)
            anchor = jobs[0][0]
            log = json.loads((anchor / "run.json").read_text())
            log.update(best_epoch=1, history=[{"epoch": 1}], date_utc="2025-01-02T00:00:00+00:00")
            write_json(anchor / "run.json", log)
            reseal(anchor, "run.json")
    generate_records(tmp_path)
    monkeypatch.setattr(report_data, "_EQUIVALENCE_DIR", tmp_path / "docs" / "equivalence")
    return root


def test_only_comparison_code_is_normalized_and_scope_is_reported(paper, source_index):
    for model in ("unet", "resnet_unet"):
        signed_runs(paper, source_index, code=_NEW_PAPER_CODE, dataset="real", model=model, seed=42,
                    protocols=[p for p in PROTOCOLS if p != "A"])
    rows, _ = load_oof([paper], source_index, dataset="real")
    evidence = rows.attrs["cohort_verification"]["training_code_equivalence"]
    assert {r["model"] for r in evidence} == {"unet", "resnet_unet"}
    for record in evidence:
        assert record["old_code_sha256"] == _OLD_PAPER_CODE
        assert record["new_code_sha256"] == _NEW_PAPER_CODE
        assert record["fold"] == 0 and record["folds_with_old_code"] == [0, 1]
        assert record["original"] == record["verify_head"]
        assert record["best_epoch"] == 1 and record["history_identical"] is True
        assert record["date"] == "2025-01-02"
        assert record["scope"] == ("equivalence verified byte-for-byte on fold 0 only; "
                                   "remaining folds covered by extrapolation")

    directory = paper / "A/unet/seed_42/fold_1"
    log = json.loads((directory / "run.json").read_text())
    write_json(directory / "run.json", {**log, "amp": True})
    reseal(directory, "run.json")
    with pytest.raises(ValueError, match="Incompatible training settings: unet"):
        load_oof([paper], source_index, dataset="real", model="unet")


@pytest.mark.parametrize("filename", ["predictions.csv", "best.pth"])
def test_rehashed_original_does_not_match_anchor(paper, source_index, filename):
    directory = paper / "A/unet/seed_42/fold_0"
    path = directory / filename
    path.write_bytes(path.read_bytes() + b"\n")
    reseal(directory, filename)  # The fold's own manifest now agrees with the altered file.
    with pytest.raises(ValueError, match="Fold-0 equivalence checksum mismatch"):
        load_oof([paper], source_index, dataset="real", model="unet")


def test_later_fold_requires_original_fold_zero(paper, tmp_path, source_index):
    relative = "A/unet/seed_42/fold_0/complete.json"
    rerun = tmp_path / "results/real/verify_head" / relative
    (paper / relative).write_bytes(rerun.read_bytes())
    with pytest.raises(ValueError, match="Missing verified original fold 0"):
        load_oof([paper], source_index, dataset="real", model="unet")


@pytest.mark.parametrize("preset,protocol,model,seed,dataset", [
    ("paper_stage1", "B", "unet", 42, "real"),
    ("paper_stage1", "A", "attention_unet", 42, "real"),
    ("paper_stage1", "A", "unet", 43, "real"),
    ("paper_stage1", "A", "unet", 44, "real"),
    ("paper_stage2", "A", "unet", 42, "real"),
    ("paper_stage1", "A", "unet", 42, "synthetic"),
    ("paper_stage1", "A", "resnet_unet", 42, "real"),
])
def test_unet_record_cannot_authorize_other_groups(
    paper, tmp_path, source_index, preset, protocol, model, seed, dataset,
):
    (report_data._EQUIVALENCE_DIR / "A_resnet_unet.json").unlink()
    root = tmp_path / "other" / preset
    signed_runs(root, source_index, code=_OLD_PAPER_CODE, dataset=dataset, model=model, seed=seed,
                protocols=(protocol,), first_fold=True)
    with pytest.raises(ValueError, match="Unapproved training code|Missing training-code equivalence"):
        load_oof([root], source_index, dataset=dataset)


@pytest.mark.parametrize("other_code,error", [
    (_OLD_PAPER_CODE, "Missing training-code equivalence"),
    ("a" * 64, "Incompatible training settings"),
])
def test_mixed_protocols_without_records_fail(tmp_path, source_index, monkeypatch, other_code, error):
    root = tmp_path / "paper_stage1"
    monkeypatch.setattr(report_data, "_EQUIVALENCE_DIR", tmp_path / "missing")
    signed_runs(root, source_index, code=other_code, dataset="real", seed=42, protocols=("A",))
    signed_runs(root, source_index, code=_NEW_PAPER_CODE, dataset="real", seed=42, protocols=("B",))
    with pytest.raises(ValueError, match=error):
        load_oof([root], source_index, dataset="real")


@pytest.mark.parametrize("field,value", [
    ("model", "resnet_unet"), ("seed", 43), ("new_code_sha256", "b" * 64),
    ("verify_head", {"predictions.csv": "0" * 64, "best.pth": "0" * 64}),
])
def test_mismatched_record_is_rejected(paper, source_index, field, value):
    path = report_data._EQUIVALENCE_DIR / "A_unet.json"
    record = json.loads(path.read_text())
    write_json(path, {**record, field: value})
    with pytest.raises(ValueError, match="Invalid equivalence record|Fold-0 equivalence checksum"):
        load_oof([paper], source_index, dataset="real", model="unet")


@pytest.mark.parametrize("filename", ["predictions.csv", "best.pth"])
def test_generator_refuses_either_mismatch_before_writing_any_record(paper, tmp_path, filename):
    directory = tmp_path / "results/real/verify_head/A/resnet_unet/seed_42/fold_0"
    path = directory / filename
    path.write_bytes(path.read_bytes() + b"\n")
    reseal(directory, filename)
    outputs = list(report_data._EQUIVALENCE_DIR.glob("*.json"))
    assert len(outputs) == 2
    for output in outputs:
        output.write_bytes(b"existing record")
    with pytest.raises(ValueError, match="Original and verify_head artifact hashes differ"):
        generate_records(tmp_path)
    assert all(path.read_bytes() == b"existing record" for path in outputs)
