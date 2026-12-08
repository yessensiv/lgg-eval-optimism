import json
import shutil
from importlib import metadata

import numpy as np
import pytest
from PIL import Image

from ml.fold_provenance import ENV_PACKAGES, OPTIONAL_ENCODER_PACKAGE
from ml.report_data import load_oof
from ml.run_protocols import Job, _run_job, _signature, code_fingerprint, study_fingerprint
from ml.splits import make_folds
from tests.test_report_data import publish, reseal, write_json
from tests.test_report_data import source_index as source_index


def signed_runs(root, index, *, code=None, **publish_options):
    directories = publish(root, index, **publish_options)
    versions = {key: metadata.version(key) for key in ENV_PACKAGES}
    try:
        versions[OPTIONAL_ENCODER_PACKAGE] = metadata.version(OPTIONAL_ENCODER_PACKAGE)
    except metadata.PackageNotFoundError:
        versions[OPTIONAL_ENCODER_PACKAGE] = None
    environment = {"dataset_sha256": study_fingerprint(index), "code_sha256": code or code_fingerprint(),
                   "versions": versions, "device": "cpu"}
    jobs = []
    for directory in directories:
        log = json.loads((directory / "run.json").read_text())
        cfg = {k: v for k, v in log["config"].items() if k not in ("protocol", "dataset")}
        fold = make_folds(index, log["protocol"], log["seed"], k=2)[log["fold"]]
        job = Job(log["protocol"], log["model_name"], log["seed"], fold)
        log.update(device="cpu", packages={k.replace("-", "_"): v for k, v in versions.items() if v is not None},
                   encoder_weights_used=None)
        write_json(directory / "run.json", log)
        reseal(directory, "run.json")
        signature = _signature(job, cfg, environment)
        marker = json.loads((directory / "complete.json").read_text())
        marker.update(signature=signature, manifest_version=2, **environment)
        write_json(directory / "complete.json", marker)
        jobs.append((directory, job, cfg, signature))
    return jobs, environment


def test_publisher_writes_signed_cohort_and_execution_inputs(tmp_path, source_index):
    jobs, env = signed_runs(tmp_path / "evidence", source_index)
    source, job, cfg, signature = jobs[0]
    destination = tmp_path / "new" / job.relative_path

    def fixture_trainer(*_, output, **kwargs):
        for item in source.iterdir():
            if item.name != "complete.json":
                shutil.copyfile(item, output / item.name)

    _run_job(fixture_trainer, source_index, job, cfg, "cpu", "synthetic", destination,
             signature, environment=env)
    marker = json.loads((destination / "complete.json").read_text())
    assert marker["manifest_version"] == 2 and marker["signature"] == signature
    assert all(marker[k] == v for k, v in env.items())


def test_changed_mri_rejected_even_with_identical_masks(tmp_path, source_index):
    root = tmp_path / "signed"
    jobs, _ = signed_runs(root, source_index)
    frame, _ = load_oof([root], source_index, dataset="synthetic")
    status = frame.attrs["cohort_verification"]
    assert status["manifest_verified"] == len(jobs)
    Image.fromarray(np.ones((3, 4, 3), np.uint8)).save(source_index.iloc[0].img_path)
    with pytest.raises(ValueError, match="Source cohort checksum mismatch"):
        load_oof([root], source_index, dataset="synthetic")


@pytest.mark.parametrize("change", ["versions", "code_sha256", "encoder_weights_used"])
def test_inconsistent_training_evidence_rejected(tmp_path, source_index, change):
    root = tmp_path / "signed"
    jobs, _ = signed_runs(root, source_index)
    directory = jobs[-1][0]
    if change == "encoder_weights_used":
        log = json.loads((directory / "run.json").read_text())
        write_json(directory / "run.json", {**log, change: "different-initialization"})
        reseal(directory, "run.json")
    else:
        marker = json.loads((directory / "complete.json").read_text())
        if change == "versions":
            marker[change][OPTIONAL_ENCODER_PACKAGE] = "different-environment"
        else:
            marker[change] = "f" * 64
        write_json(directory / "complete.json", marker)
    with pytest.raises(ValueError, match="Training provenance|Training signature|Incompatible training"):
        load_oof([root], source_index, dataset="synthetic")
