import json

import pandas as pd
import pytest

from ml.splits import Fold
from ml.train import train_one


def test_training_preserves_existing_artifacts(tmp_path):
    old = tmp_path / "keep"
    old.write_text("previous run", encoding="utf-8")
    with pytest.raises(FileExistsError, match="empty staging"):
        train_one(None, None, model_name="unet", seed=1, config={}, output=tmp_path)
    assert old.read_text(encoding="utf-8") == "previous run"


def test_validation_counts_native_lesions_lost_to_resize():
    import torch

    from ml.train import _validate

    tiny = torch.zeros(1, 1, 4, 4, dtype=torch.bool)
    tiny[0, 0, 0, 0] = True
    batch = {
        "image": torch.zeros(1, 1, 2, 2),
        "mask": torch.zeros(1, 1, 2, 2),
        "native_mask": tiny,
    }
    threshold, dice = _validate(torch, torch.nn.Identity(), [batch], "cpu", [0.5, 0.6])
    assert threshold == 0.5 and dice == pytest.approx(2 / 17)


@pytest.mark.parametrize("demo", [False, True])
def test_selection_restores_best_before_one_test_pass(tmp_path, monkeypatch, demo):
    import torch

    from ml import dataset, models, train

    index = pd.DataFrame({
        "patient": ["train", "val", "test"], "site": ["A", "B", "C"], "slice": [1, 1, 1],
    })
    if demo:
        index = index.iloc[:2]
    fold = Fold(fold=0, train=(0,), val=(1,), test=() if demo else (2,))
    config = {
        "image_size": 2, "normalization": "per_slice", "protocol": "B",
        "training": {
            "epochs": 2, "patience": 1, "amp": False, "thresholds": [0.5],
            "grad_clip_norm": 1, "batch_size": 1, "num_workers": 0, "encoder_weights": None,
            "learning_rate": 0.1, "weight_decay": 0.0,
        },
    }
    events, validation_weights = [], []
    model = torch.nn.Conv2d(3, 1, 1)
    torch.nn.init.zeros_(model.weight)
    torch.nn.init.zeros_(model.bias)

    def loader(rows, *, training, **options):
        role = rows.patient.iloc[0]
        events.append(("create", role))
        assert training == (role == "train")
        if role == "test":
            assert (tmp_path / "best.pth").is_file()
            assert torch.equal(model.weight.detach(), validation_weights[0])
            assert not torch.equal(validation_weights[0], validation_weights[-1])

        class Batches:
            def __iter__(self):
                events.append(("iterate", role))
                yield {
                    "image": torch.ones(1, 3, 2, 2), "mask": torch.ones(1, 1, 2, 2),
                    "native_mask": torch.ones(1, 1, 4, 4, dtype=torch.bool),
                    "patient": [role], "site": [rows.site.iloc[0]], "slice": [1], "has_tumor": [True],
                }

        return Batches()

    def known_validation_curve(torch_api, network, loader, device, thresholds):
        assert len(list(loader)) == 1
        validation_weights.append(network.weight.detach().clone())
        return (0.5, 0.8) if len(validation_weights) == 1 else (0.7, 0.2)

    monkeypatch.setattr(dataset, "make_loader", loader)
    monkeypatch.setattr(models, "build_model", lambda *args, **kwargs: model)
    monkeypatch.setattr(train, "_validate", known_validation_curve)
    train_one(index, fold, model_name="unet", seed=3, config=config, device="cpu",
              output=tmp_path, demo=demo)
    log = json.loads((tmp_path / "run.json").read_text(encoding="utf-8"))
    assert log["status"] == "complete" and log["best_epoch"] == 1 and log["threshold"] == 0.5
    assert len(validation_weights) == 2
    if demo:
        assert all(role != "test" for _, role in events)
        assert not (tmp_path / "predictions.csv").exists()
    else:
        assert events[-2:] == [("create", "test"), ("iterate", "test")]
        assert events.count(("iterate", "test")) == 1
        predictions = pd.read_csv(tmp_path / "predictions.csv")
        assert predictions.role.tolist() == ["test"]
        assert predictions[["height", "width"]].iloc[0].tolist() == [4, 4]
        assert predictions[["tp", "fp", "fn", "tn"]].to_numpy().sum() == 16
        assert predictions.tp.tolist() == [16]
        assert predictions.site_low_n.tolist() == [True]
        assert predictions.low_n.tolist() == predictions.site_low_n.tolist()
        assert predictions.fold_low_n.tolist() == [False]
