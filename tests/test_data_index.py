import csv
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from PIL import Image

from ml.data_index import (
    COLUMNS,
    DataValidationError,
    build_index,
    main,
    read_csv_headers,
    site_table,
)

VISIT = "TCGA_A1_A12B_20010101"
SIDE = 16


def pair(root, visit=VISIT, number=1, positive=True):
    folder = root / visit
    folder.mkdir(exist_ok=True)
    image = folder / f"{visit}_{number}.tif"
    mask = folder / f"{visit}_{number}_mask.tif"
    Image.fromarray(np.zeros((SIDE, SIDE, 3), dtype=np.uint8)).save(image)
    lesion = np.zeros((SIDE, SIDE), dtype=np.uint8)
    if positive:
        lesion[3:6, 4:8] = 255
    Image.fromarray(lesion).save(mask)
    return image, mask


def index(root):
    return build_index(
        root,
        strict=True,
        expected_patients=None,
        expected_pairs=None,
        image_size=SIDE,
    )


def test_index_patient_site_order_and_empty_mask(tmp_path):
    pair(tmp_path, number=10)
    pair(tmp_path, number=2, positive=False)
    pair(tmp_path, visit="TCGA_B2_0012_20010304")
    result = index(tmp_path)
    assert result.columns.tolist() == COLUMNS
    assert result.index.equals(pd.RangeIndex(3))
    assert result["slice"].tolist() == [2, 10, 1]
    assert result["has_tumor"].tolist() == [False, True, True]
    assert result["patient"].tolist() == ["TCGA_A1_A12B", "TCGA_A1_A12B", "TCGA_B2_0012"]
    assert all(Path(p).is_file() for p in result["img_path"])
    assert site_table(result).to_dict("records") == [
        {"site": "A1", "n_patients": 1, "n_slices": 2},
        {"site": "B2", "n_patients": 1, "n_slices": 1},
    ]


def test_unexpected_counts_warn_or_raise(tmp_path):
    pair(tmp_path)
    with pytest.warns(UserWarning, match="patients: observed 1, expected 110"):
        assert len(build_index(tmp_path, image_size=SIDE)) == 1
    with pytest.raises(DataValidationError, match="pairs: observed 1, expected 3929"):
        build_index(tmp_path, strict=True, image_size=SIDE)
    exact = build_index(
        tmp_path, expected_patients=1, expected_pairs=1, strict=True, image_size=SIDE
    )
    assert len(exact) == 1


@pytest.mark.parametrize("visit", ["TCGA__1234_20010101", "TCGA_A1_20010101", "other"])
def test_malformed_patient_or_site(tmp_path, visit):
    pair(tmp_path, visit=visit)
    with pytest.raises(DataValidationError, match="parse patient/site"):
        index(tmp_path)


def test_malformed_filename(tmp_path):
    image, _ = pair(tmp_path)
    image.rename(image.with_name("wrong_1.tif"))
    with pytest.raises(DataValidationError, match="Malformed slice filename"):
        index(tmp_path)


@pytest.mark.parametrize("remove", [0, 1])
def test_orphan_mask_or_missing_mask(tmp_path, remove):
    pair(tmp_path)[remove].unlink()
    with pytest.raises(DataValidationError, match="Missing paired"):
        index(tmp_path)


def test_duplicate_slice_across_visits(tmp_path):
    pair(tmp_path)
    pair(tmp_path, visit="TCGA_A1_A12B_20020101")
    with pytest.raises(DataValidationError, match="Duplicate patient/slice"):
        index(tmp_path)


@pytest.mark.parametrize(
    ("which", "shape", "expected"),
    [
        (0, (SIDE, SIDE), "3 channel"),
        (1, (SIDE, SIDE, 3), "1 channel"),
        (0, (SIDE, SIDE + 1, 3), "dimensions"),
        (1, (SIDE - 1, SIDE), "dimensions"),
    ],
)
def test_dimensions_and_channels(tmp_path, which, shape, expected):
    paths = pair(tmp_path)
    Image.fromarray(np.zeros(shape, dtype=np.uint8)).save(paths[which])
    with pytest.raises(DataValidationError, match=expected):
        index(tmp_path)


def test_binary_mask_and_tiff_magic(tmp_path):
    image, mask = pair(tmp_path)
    Image.fromarray(np.ones((SIDE, SIDE), dtype=np.uint8)).save(mask)
    assert bool(index(tmp_path).at[0, "has_tumor"])
    Image.fromarray(np.full((SIDE, SIDE), 127, dtype=np.uint8)).save(mask)
    with pytest.raises(DataValidationError, match="non-binary"):
        index(tmp_path)
    Image.fromarray(np.zeros((SIDE, SIDE, 3), dtype=np.uint8)).save(image, format="PNG")
    with pytest.raises(DataValidationError, match="TIFF frame"):
        index(tmp_path)


def test_cli_reports_literal_headers_and_exports(tmp_path, monkeypatch, capsys):
    data = tmp_path / "cohort"
    data.mkdir()
    pair(data)
    headers = ["Arbitrary patient identifier", "Cluster, unknown mapping"]
    with (data / "data.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        csv.writer(handle).writerow(headers)
    assert read_csv_headers(data) == headers
    output = tmp_path / "index"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "ml.data_index", "--root", str(data), "--output-dir", str(output),
            "--strict", "--expected-patients", "1", "--expected-pairs", "1",
            "--image-size", str(SIDE),
        ],
    )
    main()
    assert str(headers) in capsys.readouterr().out
    assert pd.read_csv(output / "index.csv").columns.tolist() == COLUMNS
    assert pd.read_csv(output / "sites.csv").iloc[0].tolist() == ["A1", 1, 1, True]
    provenance = json.loads((output / "run.json").read_text(encoding="utf-8"))
    assert provenance["seed"] is None
    assert provenance["config"]["min_patients_per_site"] == 5
    assert provenance["dataset_root"] == str(data.resolve())
    assert provenance["csv_headers"] == headers
