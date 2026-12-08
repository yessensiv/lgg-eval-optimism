import json

import numpy as np
import pandas as pd
import pytest
from PIL import Image

from ml.metrics import metrics_from_counts, pixel_counts
from ml.report_data import COUNTS, KEYS, load_oof
from ml.run_protocols import _digest_file
from ml.splits import PROTOCOLS, make_folds


def write_json(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


@pytest.fixture
def source_index(tmp_path):
    # Each patient has a positive and an empty native mask. Numeric-looking sites
    # exercise the TCGA code path that can otherwise turn "01" into "1".
    image = tmp_path / "source.tif"
    Image.fromarray(np.zeros((3, 4, 3), np.uint8)).save(image)
    rows = []
    for site in ("01", "02"):
        for patient_no in range(3):
            patient = f"TCGA_{site}_{patient_no:04}"
            for number in range(2):
                mask = np.zeros((3, 4), np.uint8)
                if number:
                    mask[1, :patient_no + 1] = 255
                path = tmp_path / f"{patient}_{number}.tif"
                Image.fromarray(mask).save(path)
                rows.append((patient, site, number, str(image), str(path), bool(mask.any())))
    return pd.DataFrame(rows, columns=[*KEYS, "img_path", "mask_path", "has_tumor"])


def publish(root, index, *, protocols=PROTOCOLS, first_fold=False,
            dataset="synthetic", model="unet", seed=12):
    directories = []
    for protocol in protocols:
        cfg = {
            "protocol": protocol, "dataset": dataset, "k_folds": 2, "validation_fraction": 0.15,
            "min_patients_per_site": 5, "image_size": 4, "training": {}, "dataset_seed": 3,
            "normalization": "per_slice",
        }
        folds = make_folds(index, protocol, seed, k=2)
        for fold in (folds[:1] if first_fold else folds):
            path = root / protocol / model / f"seed_{seed}" / f"fold_{fold.fold}"
            path.mkdir(parents=True)
            directories.append(path)
            write_json(path / "config.json", cfg)
            write_json(path / "run.json", {
                "config": cfg, "status": "complete", "demo": False, "protocol": protocol,
                "model_name": model, "seed": seed, "fold": fold.fold, "fold_summary": fold.summary(index),
            })
            rows, samples, kinds = [], [], set()
            for r in index.iloc[list(fold.test)].itertuples():
                with Image.open(r.mask_path) as image:
                    truth = np.asarray(image) != 0
                prediction = np.roll(truth, 1, axis=1)
                counts = pixel_counts(prediction, truth)
                item = {key: getattr(r, key) for key in KEYS}
                rows.append({
                    **item, **counts, "dice": metrics_from_counts(**counts)["dice"],
                    "role": "test", "has_tumor": r.has_tumor, "model": model,
                    "protocol": protocol, "fold": fold.fold, "seed": seed, "height": 3, "width": 4,
                    "fold_low_n": fold.low_n, "site_low_n": True, "low_n": True,
                    "matching_site": fold.matching_site or "",
                })
                if r.has_tumor not in kinds:
                    kinds.add(r.has_tumor)
                    name = f"prediction_{'positive' if r.has_tumor else 'empty'}.png"
                    Image.fromarray(prediction.astype(np.uint8) * 255).save(path / name)
                    samples.append({**item, "mask": name})
            pd.DataFrame(rows).to_csv(path / "predictions.csv", index=False)
            write_json(path / "samples.json", samples)
            (path / "best.pth").write_bytes(b"fixture checkpoint, unused for reporting")
            files = {item.name: _digest_file(item) for item in path.iterdir()}
            write_json(path / "complete.json", {"signature": "1" * 64, "artifacts": files})
    return sorted(directories)


def reseal(directory, artifact):
    marker = directory / "complete.json"
    data = json.loads(marker.read_text(encoding="utf-8"))
    data["artifacts"][artifact] = _digest_file(directory / artifact)
    write_json(marker, data)


def test_loads_legacy_complete_oof_and_keeps_site_codes(tmp_path, source_index):
    root = tmp_path / "stage"
    publish(root, source_index)
    rows, samples = load_oof([root], source_index, dataset="synthetic")
    assert len(rows) == len(PROTOCOLS) * len(source_index)
    assert rows.groupby(["patient", "slice", "protocol"]).size().eq(1).all()
    assert set(rows.site) == set(samples.site) == {"01", "02"}
    assert set(samples.columns) >= {*KEYS, "prediction_path", "mask_path", "img_path"}
    assert samples.prediction_path.str.endswith(".png").all()
    assert rows[COUNTS].sum(axis=1).eq(12).all()


@pytest.mark.parametrize("damage,message", [
    ("digest", "checksum"), ("scope", "Dataset/config"), ("truth", "native ground truth"),
    ("identity", "out-of-fold assignments"), ("sample", "sample format or shape"),
    ("cohort_hash", "Source cohort checksum"), ("role", "Prediction identity"),
])
def test_refuses_inconsistent_saved_evidence(tmp_path, source_index, damage, message):
    root = tmp_path / "stage"
    publish(root, source_index, protocols=("C",), first_fold=True)
    directory = root / "C/unet/seed_12/fold_0"
    pred_path = directory / "predictions.csv"
    if damage in ("digest", "role", "truth", "identity"):
        frame = pd.read_csv(pred_path, dtype={"site": str, "matching_site": str})
        if damage == "truth":
            frame.loc[0, ["tp", "tn"]] += [1, -1]
        elif damage == "identity":
            frame.loc[0, "patient"] = "not_in_fold"
        else:
            frame.loc[0, "role"] = "val"
        frame.to_csv(pred_path, index=False)
        if damage != "digest":
            reseal(directory, "predictions.csv")
    elif damage == "sample":
        name = "prediction_positive.png"
        Image.fromarray(np.zeros((4, 4), np.uint8)).save(directory / name)
        reseal(directory, name)
    elif damage == "cohort_hash":
        data = json.loads((directory / "complete.json").read_text(encoding="utf-8"))
        write_json(directory / "complete.json", {**data, "dataset_sha256": "2" * 64})
    with pytest.raises(ValueError, match=message):
        load_oof([root], source_index, dataset="real" if damage == "scope" else "synthetic")


@pytest.mark.parametrize("failure", ["fold", "protocol", "duplicate", "unpublished"])
def test_incomplete_or_duplicate_partitions_fail(tmp_path, source_index, failure):
    roots = [tmp_path / "first"]
    publish(roots[0], source_index, protocols=("B",), first_fold=failure == "fold")
    if failure == "duplicate":
        roots.append(tmp_path / "second")
        publish(roots[-1], source_index, protocols=("B",))
    if failure == "unpublished":
        (roots[0] / "B/unet/seed_12/fold_2").mkdir()
    with pytest.raises(ValueError, match={
        "fold": "Incomplete fold", "protocol": "Incomplete protocol", "duplicate": "Duplicate",
        "unpublished": "Unpublished",
    }[failure]):
        load_oof(roots, source_index, dataset="synthetic")
