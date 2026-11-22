import json

import pandas as pd
import pytest

from ml import evaluate
from ml.evaluate import _check_preset_coverage
from ml.training_config import MODELS

CONFIG = {"primary_model": "attention_unet", "seeds": [5, 11, 17]}
STAGE1 = [("paper_stage1", model, 5) for model in MODELS]
STAGE2 = [("paper_stage2", "attention_unet", seed) for seed in (11, 17)]


def _rows(cells):
    return pd.DataFrame(cells, columns=["preset", "model", "seed"])


@pytest.mark.parametrize("rows,presets,model", [
    (STAGE1, ["paper_stage1"], None),
    (STAGE1 + STAGE2, ["paper_stage1", "paper_stage2"], None),
    ([("paper_stage1", "attention_unet", 5), *STAGE2], ["paper_stage1", "paper_stage2"],
     "attention_unet"),
    ([("paper_stage1", "unet", 5)], ["paper_stage1", "paper_stage2"], "unet"),
    ([("smoke", "attention_unet", 5)], ["smoke"], "attention_unet"),
    ([("quick", model, 5) for model in MODELS], ["quick"], None),
])
def test_complete_preset_coverage(rows, presets, model):
    _check_preset_coverage(_rows(rows), CONFIG, presets, model)


@pytest.mark.parametrize("rows,presets,model", [
    (STAGE1[:-1], ["paper_stage1"], None),
    (STAGE1, ["paper_stage1", "paper_stage2"], None),
    (STAGE1 + STAGE2[:1], ["paper_stage1", "paper_stage2"], None),
    (STAGE1 + [("paper_stage1", "attention_unet", 11), STAGE2[1]], ["paper_stage1", "paper_stage2"], None),
    (STAGE1 + STAGE2 + [("paper_stage2", "unet", 11)], ["paper_stage1", "paper_stage2"], None),
    ([("quick", "unet", 5)], ["quick"], None),
    ([("smoke", "attention_unet", 17)], ["smoke"], "attention_unet"),
    ([], ["paper_stage2"], "unet"),
])
def test_missing_or_unexpected_model_seed_cells_are_rejected(rows, presets, model):
    with pytest.raises(ValueError, match="preset/model/seed coverage"):
        _check_preset_coverage(_rows(rows), CONFIG, presets, model)


def test_stage2_only_publishes_separately_and_retains_cohort_verification(tmp_path, monkeypatch):
    results = tmp_path / "results"
    (results / "real" / "runs" / "paper_stage2").mkdir(parents=True)
    canonical = results / "metrics_comparison.csv"
    canonical.write_bytes(b"existing combined report")
    config = {**CONFIG, "paths": {"results": str(results)}, "statistics": {"bootstrap_resamples": 2}}
    raw = _rows(STAGE2).assign(patient="fixture")
    raw.attrs["cohort_verification"] = {"strategy": "fixture"}
    monkeypatch.setattr(evaluate, "load_study_config", lambda path: config)
    monkeypatch.setattr(evaluate, "prepare_index", lambda cfg, data: pd.DataFrame())
    monkeypatch.setattr(evaluate, "load_oof", lambda *args, **kwargs: (raw, pd.DataFrame()))
    monkeypatch.setattr(evaluate, "summarize", lambda rows: {"patients": rows, "metrics_comparison": rows})
    monkeypatch.setattr(evaluate, "paired_comparisons", lambda *args, **kwargs: pd.DataFrame())
    monkeypatch.setattr(evaluate, "site_intervals", lambda *args, **kwargs: pd.DataFrame())
    monkeypatch.setattr(evaluate, "plot_report", lambda *args, **kwargs: [])
    output = evaluate.report(config_path=tmp_path / "config.yaml", data="real", presets=["paper_stage2"])
    assert canonical.read_bytes() == b"existing combined report"
    assert output == results / "real" / "reports" / "paper_stage2" / "all"
    manifest = json.loads((output / "report.json").read_text(encoding="utf-8"))
    assert manifest["cohort_verification"] == raw.attrs["cohort_verification"]
