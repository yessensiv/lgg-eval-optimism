import csv
import json
from collections import Counter, defaultdict

import numpy as np
import pytest
from PIL import Image

from ml.smoke_test import MANIFEST, generate_synthetic


@pytest.fixture(scope="module")
def generated(tmp_path_factory):
    return generate_synthetic(tmp_path_factory.mktemp("synthetic") / "kaggle_3m", image_size=32)


def test_geometry_site_signatures_and_clusters(generated):
    site_signals = defaultdict(list)
    site_counts = Counter()
    patient_ids = set()
    for folder in sorted(path for path in generated.iterdir() if path.is_dir()):
        cohort, site, identifier, scan_date = folder.name.split("_")
        assert cohort == "TCGA" and len(identifier) == 4 and len(scan_date) == 8
        patient_ids.add("-".join((cohort, site, identifier)))
        site_counts[site] += 1
        masks = sorted(folder.glob("*_mask.tif"))
        assert 8 <= len(masks) <= 10
        has_tumor = set()
        for mask_path in masks:
            with Image.open(mask_path) as file:
                mask = np.asarray(file)
            with Image.open(mask_path.with_name(mask_path.name.replace("_mask.tif", ".tif"))) as file:
                image = np.asarray(file)
            assert image.shape == (32, 32, 3)
            assert mask.shape == (32, 32)
            assert set(np.unique(mask)) <= {0, 255}
            brain = image.any(axis=-1)
            assert not mask[~brain].any()
            has_tumor.add(bool(mask.any()))
            background_tissue = image[:, :, 0][brain & (mask == 0)]
            site_signals[site].append((background_tissue.mean(), background_tissue.std()))
        assert has_tumor == {True, False}
    assert list(site_counts.values()) == [5] * 5
    # Verify the planted raw intensity offset and contrast without training an audit model.
    centers = np.array([np.mean(site_signals[site], axis=0) for site in sorted(site_counts)])
    assert (np.diff(centers, axis=0) > 0).all()
    with (generated / "data.csv").open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        assert reader.fieldnames == ["Patient", "RNASeqCluster", "MethylationCluster"]
        records = list(reader)
    assert {row["Patient"] for row in records} == patient_ids
    assert len(records) == len(patient_ids)
    for site in site_counts:
        rows = [row for row in records if row["Patient"].split("-")[1] == site]
        assert sorted(Counter(row["RNASeqCluster"] for row in rows).values()) == [1, 4]
        assert Counter(row["MethylationCluster"] for row in rows) == dict.fromkeys(
            ["M1", "M2", "M3", "M4", "M5"], 1
        )


def test_reproducibility_integrity_and_protection(generated, tmp_path):
    another = generate_synthetic(tmp_path / "replica", image_size=32)
    manifest = (another / MANIFEST).read_bytes()
    assert manifest == (generated / MANIFEST).read_bytes()
    assert generate_synthetic(another, image_size=32) == another
    with pytest.raises(FileExistsError, match="different generator settings"):
        generate_synthetic(another, image_size=32, seed=7)
    raw_path = tmp_path / "real"
    raw_path.mkdir()
    protected = raw_path / "data.csv"
    protected.write_bytes(b"keep")
    with pytest.raises(FileExistsError, match="without a synthetic manifest"):
        generate_synthetic(raw_path)
    assert protected.read_bytes() == b"keep"
    next(another.glob("*/*.tif")).write_bytes(b"incomplete")
    with pytest.raises(ValueError, match="Incomplete or modified"):
        generate_synthetic(another, image_size=32)
    other_seed = generate_synthetic(tmp_path / "seed7", image_size=32, seed=7)
    assert json.loads((other_seed / MANIFEST).read_text())["files"] != json.loads(manifest)["files"]


def test_small_site_variant(tmp_path):
    root = generate_synthetic(tmp_path / "unbalanced", image_size=32, unbalanced=True)
    counts = Counter(path.name.split("_")[1] for path in root.iterdir() if path.is_dir())
    assert sorted(counts.values()) == [2, 4, 5, 6, 8]
