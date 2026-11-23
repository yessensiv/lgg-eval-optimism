import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def test_study_design_defaults():
    config = json.loads((ROOT / "configs" / "config.yaml").read_text(encoding="utf-8"))
    assert config["normalization"] == "per_slice"
    assert config["spacing"] is None
    assert config["k_folds"] == config["min_patients_per_site"] == 5
    assert config["validation_fraction"] == 0.15
    assert config["statistics"]["bootstrap_resamples"] == 10_000
    assert len(config["seeds"]) == len(set(config["seeds"])) == 3
    assert config["primary_model"] in {"unet", "resnet_unet", "attention_unet"}
    assert config["genomics"]["patient_column"] == "Patient"
    assert config["genomics"]["cluster_columns"] == [
        "RNASeqCluster", "MethylationCluster", "miRNACluster", "CNCluster",
        "RPPACluster", "OncosignCluster", "COCCluster",
    ]


def test_scaffold_from_any_working_directory():
    for folder in ("data/raw", "ml/models", "backend", "frontend", "docs", "results"):
        assert (ROOT / folder).is_dir(), folder
    for kind in ("checkpoints", "tables", "plots"):
        assert (ROOT / "results" / kind).is_dir(), kind
