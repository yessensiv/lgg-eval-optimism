from pathlib import Path

import pytest
import yaml

from ml.training_config import load_study_config, resolve_training_workers

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize("preset", [None, "smoke", "quick", "paper_stage1", "paper_stage2"])
@pytest.mark.parametrize("system", ["Windows", "Linux"])
def test_effective_worker_count_is_recorded_before_training(monkeypatch, preset, system):
    path = ROOT / "configs/config.yaml"
    original = yaml.safe_load(path.read_text(encoding="utf-8"))
    original["training"]["num_workers"] = 3
    monkeypatch.setattr(yaml, "safe_load", lambda _: original)
    monkeypatch.setattr("ml.training_config.platform.system", lambda: system)
    config = load_study_config(path, preset)
    training = config["training"]
    assert training["num_workers"] == (0 if system == "Windows" or preset == "smoke" else 3)
    if system == "Windows":
        assert training["num_workers_requested"] == 3
        assert resolve_training_workers(config) == config


@pytest.mark.parametrize("preset,side,epochs", [
    ("smoke", 64, 2), ("quick", 128, 4), ("paper_stage1", 256, 40), ("paper_stage2", 256, 40),
])
def test_default_preset_settings(preset, side, epochs):
    config = load_study_config(ROOT / "configs/config.yaml", preset)
    assert config["seeds"] == [42, 43, 44]
    assert config["dataset_seed"] == 42
    assert config["image_size"] == side
    assert config["training"]["epochs"] == epochs
    assert config["training"]["patience"] == 8


def test_resolving_workers_preserves_the_source_config(monkeypatch):
    monkeypatch.setattr("ml.training_config.platform.system", lambda: "Windows")
    original = {"training": {"num_workers": 3}}
    effective = resolve_training_workers(original)
    assert original == {"training": {"num_workers": 3}}
    assert effective["training"] == {"num_workers_requested": 3, "num_workers": 0}


@pytest.mark.parametrize("workers", [-1, 1.5, "3", True])
def test_invalid_worker_count(workers):
    with pytest.raises(ValueError, match="num_workers"):
        resolve_training_workers({"training": {"num_workers": workers}})
