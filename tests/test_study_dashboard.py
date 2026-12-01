import hashlib
import json

from backend.study import study_details
from backend.study_examples import study_example


def test_index_is_independent_of_report_and_rejects_a_truncated_cohort(tmp_path):
    index = tmp_path / "real" / "index"
    index.mkdir(parents=True)
    (index / "run.json").write_text(json.dumps({"dataset": "real", "config": {}}), encoding="utf-8")
    (index / "sites.csv").write_text("site,n_patients,n_slices,low_n\nX,1,2,True\n", encoding="utf-8")
    header = "site,patient,slice\n"
    slices = index / "index.csv"
    slices.write_text(header + "X,subject,1\nX,subject,2\n", encoding="utf-8")
    (tmp_path / "report.json").write_text("{", encoding="utf-8")
    response = study_details(tmp_path, "real")
    assert response["index"]["n_slices"] == 2
    assert response["index"]["sites"][0]["low_n"]
    assert response["report"] is None and response["audit"] is None
    assert study_details(tmp_path, "synthetic")["index"] is None
    slices.write_text(header + "X,subject,1\n", encoding="utf-8")
    assert study_details(tmp_path, "real")["index"] is None


def test_archive_skips_unverified_folds_and_reports_damaged_examples(tmp_path):
    fold = tmp_path / "real/runs/paper_stage1/C/unet/seed_0/fold_0"
    fold.mkdir(parents=True)
    samples = json.dumps([{"patient": "subject", "site": "X", "slice": 1, "mask": "prediction_positive.png"}]).encode()
    original = json.dumps({"status": "complete", "demo": False, "config": {"dataset": "real"}, "model_name": "unet",
                           "protocol": "C", "seed": 0, "fold": 0}).encode()
    predictions = b"patient,site,slice\n"
    digests = {name: hashlib.sha256(content).hexdigest() for name, content in (
        ("samples.json", samples), ("run.json", original), ("predictions.csv", predictions),
    )}
    (fold / "samples.json").write_bytes(samples)
    (fold / "complete.json").write_text(json.dumps({"artifacts": digests}), encoding="utf-8")
    (fold / "run.json").write_bytes(original + b" ")
    response = study_example(tmp_path, tmp_path, "real", "unet", "C", 0)
    assert response["total"] == 0 and response["unverified_folds"] == 1 and response["sample"] is None
    (fold / "run.json").write_bytes(original)
    assert study_example(tmp_path, tmp_path, "real", "unet", "C", 0)["issue"] == "missing_source"
    (fold / "predictions.csv").write_bytes(predictions + b"changed\n")
    response = study_example(tmp_path, tmp_path, "real", "unet", "C", 0)
    assert response["total"] == 1 and response["sample"] is None and response["issue"] == "checksum_mismatch"
    other = study_example(tmp_path, tmp_path, "synthetic", "unet", "C", 0)
    assert other["total"] == 0 and other["sample"] is None
