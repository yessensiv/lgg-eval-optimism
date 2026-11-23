import numpy as np
import pandas as pd
import pytest
from PIL import Image

from ml.dataset import (
    SliceDataset,
    make_loader,
    normalize_slice,
    patient_statistics,
    preprocess_slice,
)


def write_sample(root, patient, number, pixels):
    image = root / f"{patient}_{number}.tif"
    mask = root / f"{patient}_{number}_mask.tif"
    Image.fromarray(pixels).save(image)
    target = np.zeros(pixels.shape[:2], dtype=np.uint8)
    target[:1, :1] = 255
    Image.fromarray(target).save(mask)
    return {
        "patient": patient, "site": "AA", "slice": number,
        "img_path": str(image), "mask_path": str(mask), "has_tumor": True,
    }


def cohort(root):
    raw = np.array([[[1, 4, 3], [3, 4, 0]], [[0, 0, 0], [0, 0, 0]]], dtype=np.uint8)
    peak = np.zeros_like(raw)
    peak[0, 0] = [8, 4, 9]
    rows = [
        write_sample(root, "P1", 1, raw),
        write_sample(root, "P1", 2, peak),
        write_sample(root, "P2", 3, raw * 7),
    ]
    return pd.DataFrame(rows), raw


def test_slice_normalization_per_channel_and_background():
    image = np.array([[[1, 0, 4], [3, 6, 4]], [[0, 0, 0], [0, 0, 0]]])
    expected = [[[-1, -1, 0], [1, 1, 0]], [[0, 0, 0], [0, 0, 0]]]
    result = normalize_slice(image)
    np.testing.assert_allclose(result, expected)
    assert result.dtype == np.float32
    np.testing.assert_array_equal(normalize_slice(np.zeros((2, 2, 3))), np.zeros((2, 2, 3)))


def test_resize_serving_matches_evaluation_and_preserves_background(tmp_path):
    frame, raw = cohort(tmp_path)
    dataset = SliceDataset(frame, image_size=8, normalization="per_slice", training=False, seed=93)
    example = dataset[0]
    assert example["patient"] == "P1" and example["site"] == "AA"
    assert example["slice"] == 1 and example["has_tumor"]
    assert example["image"].shape == (3, 8, 8)
    assert example["mask"].shape == (1, 8, 8)
    assert example["image"].flags.c_contiguous
    assert set(np.unique(example["mask"])) == {0.0, 1.0}
    assert example["mask"].sum() == 16
    assert example["native_mask"].dtype == np.bool_
    assert example["native_mask"].shape == (1, 2, 2)
    assert example["native_mask"].sum() == 1
    served = preprocess_slice(Image.fromarray(raw), 8)
    np.testing.assert_array_equal(np.moveaxis(served, -1, 0), example["image"])
    assert not served[4:].any()


def test_patient_statistics_are_pixel_weighted_and_role_local(tmp_path):
    frame, _ = cohort(tmp_path)
    stats = patient_statistics(frame, 2)
    pixels = np.array([[1, 4, 3], [3, 4, 0], [8, 4, 9]])
    np.testing.assert_allclose(stats["P1"].mean, pixels.mean(axis=0))
    np.testing.assert_allclose(stats["P1"].std, pixels.std(axis=0))
    np.testing.assert_allclose(stats["P2"].mean, [14, 28, 10.5])
    # Same patient as the train slice, but assigned to A's test role.
    # If construction reads that held-out path this test will fail.
    frame.loc[1, "img_path"] = str(tmp_path / "held-out-unavailable.tif")
    train = SliceDataset(
        frame.iloc[[0, 2]], image_size=2, normalization="per_patient", training=False, seed=1
    )
    np.testing.assert_allclose(train.stats["P1"].mean, [2, 4, 1.5])
    np.testing.assert_allclose(train[0]["image"][:, 0, 0], [-1, 0, 1])


def test_reject_invalid_preprocessing(tmp_path):
    frame, _ = cohort(tmp_path)
    with pytest.raises(ValueError, match="Unknown normalization"):
        SliceDataset(frame, image_size=2, normalization="population", training=False, seed=1)
    with pytest.raises(ValueError, match="three-channel"):
        preprocess_slice(np.ones((2, 2)), 2)
    with pytest.raises(ValueError, match="non-finite"):
        preprocess_slice(np.full((2, 2, 3), np.nan), 2)


@pytest.mark.parametrize("normalization", ["per_slice", "per_patient"])
@pytest.mark.parametrize("image_size", [2, 8])
def test_cached_loader_preserves_bytes_across_epochs_and_never_reopens(
    tmp_path, monkeypatch, normalization, image_size
):
    from ml import dataset

    frame, _ = cohort(tmp_path)
    options = dict(image_size=image_size, normalization=normalization, training=True,
                   batch_size=2, seed=721, num_workers=0)

    def batch_bytes(loader):
        return [[{k: v.numpy().tobytes() if hasattr(v, "numpy") else v for k, v in b.items()}
                 for b in loader] for _ in range(2)]

    expected = batch_bytes(make_loader(frame, **options))
    cached = make_loader(frame, cache_inputs=True, **options)
    monkeypatch.setattr(dataset, "_read_pair", lambda *_: pytest.fail("reopened a cached TIFF"))
    assert batch_bytes(cached) == expected


@pytest.mark.parametrize("workers", [0, 1])
def test_loader_reproduces_two_epochs_of_shuffle_and_joint_augmentation(tmp_path, workers):
    import torch

    frame, _ = cohort(tmp_path)

    def epochs(seed):
        loader = make_loader(
            frame, image_size=8, normalization="per_slice", training=True, batch_size=2,
            seed=seed, num_workers=workers,
        )
        return [
            [(b["slice"], b["image"], b["mask"]) for b in loader]
            for _ in range(2)
        ]

    run1, run2 = epochs(721), epochs(721)
    for epoch1, epoch2 in zip(run1, run2, strict=True):
        assert sorted(n.item() for batch in epoch1 for n in batch[0]) == [1, 2, 3]
        for one, two in zip(epoch1, epoch2, strict=True):
            for value1, value2 in zip(one, two, strict=True):
                assert torch.equal(value1, value2)
            assert one[1].shape[1:] == (3, 8, 8)
            assert one[2].shape[1:] == (1, 8, 8)
