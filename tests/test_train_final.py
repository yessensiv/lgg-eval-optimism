import hashlib
import json
import sys
from types import SimpleNamespace

import pandas as pd
import pytest

from ml.provenance import exclusive_run
from ml.train_final import _recover_publication, demo_fold, fit_demo, open_verified_demo


def _index():
    return pd.DataFrame({"patient": [f"TCGA_XA_{i:04d}" for i in range(25) for _ in range(3)]})


def test_demo_groups_all_patients_without_test_assignment():
    index = _index()
    fold = demo_fold(index, 11, 0.15)
    assert not fold.test
    assert len(index.iloc[list(fold.val)].patient.unique()) == 4
    train_patients = set(index.iloc[list(fold.train)].patient)
    val_patients = set(index.iloc[list(fold.val)].patient)
    assert train_patients.isdisjoint(val_patients)
    assert train_patients | val_patients == set(index.patient)
    assert fold == demo_fold(index, 11, 0.15)
    assert fold != demo_fold(index, 13, 0.15)


def test_demo_rejects_patient_normalization_before_fit(tmp_path):
    with pytest.raises(ValueError, match="per_slice"):
        fit_demo(_index(), model="unet", seed=1, config={"normalization": "per_patient"},
                 data="synthetic", directory=tmp_path, fingerprint="test")


def test_demo_publication_reuse_and_failed_fit(tmp_path, monkeypatch):
    calls = []

    def fixture_writer(index, fold, *, model_name, seed, config, output, device, demo):
        assert demo and not fold.test
        output.mkdir()
        calls.append(seed)
        if seed == 2:
            (output / "run.json").write_text('{"status":"failed"}', encoding="utf-8")
            raise RuntimeError("staged training failure")
        (output / "best.pth").write_bytes(b"fixture file for checkpoint publishing only")
        record = {
            "base_channels": 4, "threshold": 0.5, "encoder_weights_used": None,
            "seed": seed, "date_utc": "fixture-date", "git_hash": "fixture-git",
        }
        (output / "run.json").write_text(json.dumps(record), encoding="utf-8")

    monkeypatch.setitem(sys.modules, "ml.train", SimpleNamespace(train_one=fixture_writer))
    kwargs = {
        "model": "unet", "data": "synthetic", "directory": tmp_path, "fingerprint": "sample",
        "config": {"normalization": "per_slice", "image_size": 32, "validation_fraction": 0.15},
    }
    index = _index()
    checkpoint = fit_demo(index, seed=1, **kwargs)
    assert checkpoint == tmp_path / "final_unet.pth"
    with open_verified_demo(checkpoint) as (file, metadata):
        assert hashlib.sha256(file.read()).hexdigest() == metadata["sha256"]
        assert metadata["purpose"] == "demo"
        assert metadata["dataset"] == "synthetic"
        assert metadata["image_size"] == 32 and metadata["normalization"] == "per_slice"
        assert set(metadata["train_patients"]).isdisjoint(metadata["validation_patients"])
    fit_demo(index, seed=1, **kwargs)
    assert calls == [1]
    with pytest.raises(RuntimeError, match="staged training failure"):
        fit_demo(index, seed=2, **kwargs)
    failed_record, = (tmp_path / "failed_demo_runs").glob("*.json")
    assert json.loads(failed_record.read_text(encoding="utf-8"))["status"] == "failed"
    with open_verified_demo(checkpoint) as (_, meta):
        assert meta == metadata
    checkpoint.write_bytes(b"damaged")
    with pytest.raises(ValueError, match="checksum"):
        with open_verified_demo(checkpoint):
            pytest.fail("Opened corrupted pair")
    fit_demo(index, seed=1, **kwargs)
    assert calls == [1, 2, 1]


def test_recover_interrupted_pair_publication(tmp_path):
    checkpoint = tmp_path / "final_unet.pth"
    checkpoint.write_bytes(b"new weight fixture")
    pending = tmp_path / ".final_unet.pending.json"
    metadata = {"sha256": hashlib.sha256(checkpoint.read_bytes()).hexdigest()}
    pending.write_text(json.dumps(metadata), encoding="utf-8")
    _recover_publication(checkpoint, pending)
    assert not pending.exists()
    with open_verified_demo(checkpoint) as (_, recovered):
        assert recovered == metadata
    pending.write_text(json.dumps({"sha256": "other-content"}), encoding="utf-8")
    _recover_publication(checkpoint, pending)
    assert not pending.exists()
    with open_verified_demo(checkpoint) as (_, recovered):
        assert recovered == metadata


def test_competing_writer_cannot_publish(tmp_path):
    path = tmp_path / "final.lock"
    with exclusive_run(path):
        with pytest.raises(RuntimeError):
            with exclusive_run(path):
                pytest.fail("Competing writer acquired an exclusive lock")
    with exclusive_run(path):
        assert path.exists()
