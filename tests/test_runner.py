import json
from argparse import Namespace

import pandas as pd
import pytest

from ml import run_protocols
from ml.provenance import ROOT
from ml.run_protocols import (
    MODELS,
    _run_job,
    finished,
    load_study_config,
    plan_jobs,
    study_fingerprint,
)


def cohort():
    return pd.DataFrame(
        [(f"{s}_{p}", s, i) for s in "ABCDE" for p in range(5) for i in range(8)],
        columns=["patient", "site", "slice"],
    )


@pytest.mark.parametrize("preset,expected_size,epochs,seeds", [
    ("smoke", 64, 2, [42]), ("quick", 128, 4, [42]),
    ("paper_stage1", 256, 40, [42]), ("paper_stage2", 256, 40, [43, 44]),
])
def test_presets_keep_cohort_fixed_and_schedule_intended_repeats(preset, expected_size, epochs, seeds):
    config = load_study_config(ROOT / "configs/config.yaml", preset)
    args = Namespace(protocol=None, fold=None, preset=preset, model=None, seed=None)
    jobs = plan_jobs(cohort(), config, args)
    assert config["image_size"] == expected_size and config["dataset_seed"] == 42
    assert config["training"]["epochs"] == epochs
    assert config["training"]["patience"] == 8
    assert {job.seed for job in jobs} == set(seeds)
    models = {config["primary_model"]} if preset == "paper_stage2" else set(MODELS)
    assert {job.model for job in jobs} == models
    assert len(jobs) == 4 * 5 * len(models) * len(seeds)


def test_partial_artifacts_are_never_reused(tmp_path):
    frame = cohort()
    args = Namespace(protocol="B", fold=0, preset="quick", model="unet", seed=42)
    config = load_study_config(ROOT / "configs/config.yaml", "quick")
    job = plan_jobs(frame, config, args)[0]
    output = tmp_path / "run"

    def fail_midway(*_, output, **kwargs):
        (output / "best.pth").write_bytes(b"test fixture")
        raise RuntimeError("test interruption")

    with pytest.raises(RuntimeError, match="interruption"):
        _run_job(fail_midway, frame, job, config, "cpu", "synthetic", output, "signature")
    assert not output.exists()

    def fixture_trainer(index, fold, *, output, **kwargs):
        index.iloc[list(fold.test)].assign(role="test").to_csv(output / "predictions.csv", index=False)
        (output / "best.pth").write_bytes(b"test fixture")
        for name in ("config.json", "run.json"):
            (output / name).write_text(json.dumps({"fixture": True}))
        (output / "samples.json").write_text('[{"mask":"prediction_empty.png"}]')
        (output / "prediction_empty.png").write_bytes(b"test fixture")

    _run_job(fixture_trainer, frame, job, config, "cpu", "synthetic", output, "signature")
    assert finished(output, "signature")
    assert _run_job(fail_midway, frame, job, config, "cpu", "synthetic", output, "signature") is None
    with pytest.raises(ValueError, match="changed"):
        finished(output, "new signature")
    (output / "best.pth").write_bytes(b"changed")
    with pytest.raises(ValueError, match="changed artifact"):
        finished(output, "signature")


def test_fingerprint_changes_with_edited_pixels(tmp_path):
    image = tmp_path / "image.tif"
    mask = tmp_path / "mask.tif"
    image.write_bytes(b"first")
    mask.write_bytes(b"mask")
    index = cohort().iloc[:1].assign(img_path=str(image), mask_path=str(mask))
    original = study_fingerprint(index)
    image.write_bytes(b"other")
    assert study_fingerprint(index) != original


def test_resume_fingerprints_track_code_used_by_each_fit(tmp_path, monkeypatch):
    package = tmp_path / "ml"
    (package / "models").mkdir(parents=True)
    for name in (*run_protocols.TRAINING_SOURCES, "train_final.py", "models/unet.py"):
        (package / name).write_text("# original\n", encoding="utf-8")
    monkeypatch.setattr(run_protocols, "ROOT", tmp_path)

    def signatures():
        return run_protocols.code_fingerprint(), run_protocols.code_fingerprint(demo=True)

    original = signatures()
    for name in ("evaluate.py", "shortcut_audit.py", "confounding_audit.py", "clinical_analytics.py"):
        (package / name).write_text("# new analysis module\n", encoding="utf-8")
    assert signatures() == original

    for name in ("dataset.py", "train.py", "models/unet.py"):
        before = signatures()
        (package / name).write_text("# updated training implementation\n", encoding="utf-8")
        cv, demo = signatures()
        assert cv != before[0] and demo != before[1], name

    before = signatures()
    (package / "train_final.py").write_text("# updated demo split\n", encoding="utf-8")
    cv, demo = signatures()
    assert cv == before[0] and demo != before[1]
