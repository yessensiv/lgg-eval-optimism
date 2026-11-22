from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from PIL import Image

from ml.report_plots import PROTOCOLS, _grid_data, plot_report


@pytest.fixture
def plotted_cohort(tmp_path):
    models = ("unet", "attention_unet")
    patients = []
    samples = []
    pixels = np.zeros((8, 9, 3), dtype=np.uint8)
    pixels[2:6, 2:7, 1] = 45
    pixels[..., 2] = 11
    truth = np.zeros((8, 9), dtype=np.uint8)
    truth[4, 3] = 255
    img_path = tmp_path / "input.tif"
    mask_path = tmp_path / "ref.tif"
    Image.fromarray(pixels).save(img_path)
    Image.fromarray(truth).save(mask_path)
    for i, model in enumerate(models):
        pred = np.zeros_like(truth)
        pred[i, i] = 255
        pred_path = tmp_path / f"{model}.png"
        Image.fromarray(pred).save(pred_path)
        for j, protocol in enumerate(PROTOCOLS):
            for n in range(3):
                patients.append({
                    "patient": f"P{n}", "model": model, "protocol": protocol, "site": str(n // 2),
                    "low_n": n == 2, "dice": (i + j + n) / 10,
                })
            samples.append({
                "model": model, "protocol": protocol, "fold": 0, "seed": 42, "patient": "P0",
                "slice": 1, "site": "0", "img_path": img_path, "mask_path": mask_path,
                "prediction_path": pred_path,
            })
    return {"patients": pd.DataFrame(patients)}, pd.DataFrame(samples)


def test_figures_are_openable_and_explicitly_identify_synthetic(tmp_path, plotted_cohort):
    patients, samples = plotted_cohort
    outputs = plot_report(patients, samples, tmp_path / "plots", dataset="synthetic")
    assert {p.name for p in outputs} == {
        "ladder.png", "institution_c.png", "patient_distributions.png",
        *(f"prediction_grid_{p}.png" for p in PROTOCOLS),
    }
    for path in outputs:
        with Image.open(path) as image:
            assert image.format == "PNG" and image.info["Title"].startswith("Synthetic cohort")
            assert image.width > 600 and image.height > 400
            image.verify()


def test_grid_matches_flair_and_saved_masks_and_uses_stable_fold(plotted_cohort):
    _, samples = plotted_cohort
    models = ["unet", "attention_unet"]
    additional = samples.assign(seed=43, fold=1, prediction_path=Path("missing-example.png"))
    shuffled = pd.concat([additional, samples]).sample(frac=1, random_state=9)
    seed, fold, rows = _grid_data(shuffled, "C", models)
    assert (seed, fold) == (42, 0)
    ((patient, site, number), flair, truth, predictions), = rows
    assert (patient, site, number) == ("P0", "0", 1)
    assert flair.min() == 0 and flair.max() == 45
    assert truth.sum() == 1 and truth[4, 3]
    assert predictions[0].sum() == 1 and predictions[0][0, 0]
    assert predictions[1].sum() == 1 and predictions[1][1, 1]


def test_grid_refuses_missing_mismatched_or_unaligned_saved_masks(tmp_path, plotted_cohort):
    _, samples = plotted_cohort
    selected = (samples.protocol == "C") & (samples.model == "unet")
    models = ["unet", "attention_unet"]
    with pytest.raises(ValueError, match="No shared seed/fold"):
        _grid_data(samples[~selected], "C", models)
    mismatch = samples.copy()
    mismatch.loc[selected, "slice"] = 2
    with pytest.raises(ValueError, match="disagree across models"):
        _grid_data(mismatch, "C", models)
    with pytest.raises(FileNotFoundError):
        _grid_data(samples.assign(prediction_path=tmp_path / "missing.png"), "C", models)
    bad = tmp_path / "bad.png"
    Image.fromarray(np.zeros((7, 9), dtype=np.uint8)).save(bad)
    with pytest.raises(ValueError, match="native"):
        _grid_data(samples.assign(prediction_path=bad), "C", models)


def test_plot_refuses_scoring_each_seed_as_a_separate_patient(tmp_path, plotted_cohort):
    tables, samples = plotted_cohort
    duplicated = pd.concat([tables["patients"], tables["patients"]])
    with pytest.raises(ValueError, match="one seed-averaged row"):
        plot_report({"patients": duplicated}, samples, tmp_path, dataset="synthetic")
