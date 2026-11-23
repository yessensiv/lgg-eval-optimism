"""Shared MRI preprocessing and deterministic, role-local data loading.

Training, validation and test each receive their own already-split DataFrame.
Patient statistics are computed only from that frame. This includes protocol A,
where different slices of one patient can appear in different roles.

preprocess_slice accepts one three-channel input and returns float32 HWC.
make_loader yields batches of float32 BCHW images and B1HW binary masks plus
patient, site, slice and has_tumor. Evaluation batches also include native_mask
(B1HW at source resolution) for scoring. Evaluation positivity refers to the
original annotation. Neither validation nor test is augmented.
"""

import random
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image


def resize_slice(image, image_size: int) -> np.ndarray:
    """Bilinear image resize, retaining the nearest-resized native brain footprint."""
    raw = np.asarray(image, dtype=np.float32)
    if image_size < 1 or raw.ndim != 3 or raw.shape[2] != 3 or 0 in raw.shape:
        raise ValueError("Expected a nonempty three-channel image and positive image_size")
    if not np.isfinite(raw).all():
        raise ValueError("Image contains non-finite pixel values")
    size = (image_size, image_size)
    if raw.shape[:2] == size:
        return raw
    brain = Image.fromarray(raw.any(axis=-1)).resize(size, Image.Resampling.NEAREST)
    channels = [
        np.asarray(Image.fromarray(channel).resize(size, Image.Resampling.BILINEAR))
        for channel in np.moveaxis(raw, -1, 0)
    ]
    resized = np.stack(channels, axis=-1)
    resized[~np.asarray(brain)] = 0
    return resized


def _resize_mask(binary, image_size):
    if binary.ndim != 2:
        raise ValueError("Expected a single-channel segmentation mask")
    resized = Image.fromarray(binary).resize((image_size, image_size), Image.Resampling.NEAREST)
    return np.asarray(resized)


@dataclass
class ChannelStats:
    """Population moments over pixels inside one patient's brain in one role."""

    mean: np.ndarray
    std: np.ndarray


def patient_statistics(index_subset, image_size: int) -> dict[str, ChannelStats]:
    """Pool brain pixels by patient, weighting each pixel equally across slices."""
    result = {}
    for patient, rows in index_subset.groupby("patient", sort=False):
        count = 0
        total = np.zeros(3, dtype=np.float64)
        squared = np.zeros(3, dtype=np.float64)
        for path in rows["img_path"]:
            with Image.open(path) as source:
                image = resize_slice(source, image_size)
            pixels = image[image.any(axis=-1)].astype(np.float64)
            count += pixels.shape[0]
            total += pixels.sum(axis=0)
            squared += np.square(pixels).sum(axis=0)
        denominator = max(count, 1)
        mean = total / denominator
        std = np.sqrt(np.maximum(squared / denominator - np.square(mean), 0.0))
        result[patient] = ChannelStats(mean, std)
    return result


def normalize_slice(image: np.ndarray, patient_stats: ChannelStats | None = None) -> np.ndarray:
    """Channel z-scores on pixels where any channel is nonzero. Background stays zero."""
    raw = np.asarray(image, dtype=np.float32)
    if raw.ndim != 3 or raw.shape[-1] != 3:
        raise ValueError("Expected a three-channel HWC image")
    brain = raw.any(axis=-1)
    output = np.zeros_like(raw)
    if not brain.any():
        return output
    pixels = raw[brain]
    if patient_stats is None:
        mean = pixels.mean(axis=0, dtype=np.float64)
        std = pixels.std(axis=0, dtype=np.float64)
    else:
        mean, std = patient_stats.mean, patient_stats.std
    output[brain] = (pixels - mean) / np.where(std > 1e-8, std, 1.0)
    return output


def preprocess_slice(image, image_size: int, *, patient_stats=None) -> np.ndarray:
    """Preprocess an image for the model. Omit patient_stats for the single-image API."""
    return normalize_slice(resize_slice(image, image_size), patient_stats)


def _training_transforms(seed):
    import albumentations as A

    return A.Compose(
        [
            A.HorizontalFlip(p=0.5),
            A.Affine(scale=(0.97, 1.03), rotate=(-7, 7), p=0.35),
        ],
        additional_targets={"brain": "mask"},
        seed=seed,
    )


def _read_pair(row):
    with Image.open(Path(row["img_path"])) as source:
        image = np.asarray(source)
    with Image.open(Path(row["mask_path"])) as source:
        mask = (np.asarray(source) != 0).astype(np.uint8)
    return image, mask


@dataclass
class CachedPair:
    image: np.ndarray
    native_mask: np.ndarray
    # Each table holds the exact float32 output for each uint8 channel value.
    # Horizontal flipping changes pixel reduction order, so it gets its own table.
    tables: tuple

    @classmethod
    def load(cls, row, image_size, stats, training):
        image, mask = _read_pair(row)
        tables = []
        if image.dtype == np.uint8 and image.shape == (image_size, image_size, 3):
            for view in ([image, image[:, ::-1]] if training else [image]):
                normalized = normalize_slice(view, stats)
                brain = view.any(axis=-1)
                table = np.zeros((3, 256), dtype=np.float32)
                for channel in range(3):
                    values = view[..., channel][brain]
                    table[channel, values] = normalized[..., channel][brain]
                tables.append(table)
        return cls(image, mask, tuple(tables))

    def normalize(self, raw, stats):
        for position, table in enumerate(self.tables):
            view = self.image if position == 0 else self.image[:, ::-1]
            if not np.array_equal(raw, view):
                continue
            # The read-only source is uint8. Only exact native orientations can hit;
            # interpolation with different intensities follows the original algorithm.
            output = np.empty(view.shape, dtype=np.float32)
            for channel in range(3):
                output[..., channel] = table[channel][view[..., channel]]
            output[~view.any(axis=-1)] = 0
            return output
        return normalize_slice(raw, stats)


class SliceDataset:
    """Map-style dataset of a single role. Torch collates its contiguous NumPy arrays."""

    def __init__(self, index_subset, *, image_size, normalization, training, seed, cache_inputs=False):
        if normalization not in {"per_slice", "per_patient"}:
            raise ValueError(f"Unknown normalization mode: {normalization}")
        if not isinstance(cache_inputs, bool):
            raise ValueError("training.cache_inputs must be a boolean")
        self.rows = index_subset.to_dict("records")
        self.image_size = image_size
        self.training = training
        self.stats = (
            patient_statistics(index_subset, image_size) if normalization == "per_patient" else {}
        )
        self.cache = [
            CachedPair.load(row, image_size, self.stats.get(row["patient"]), training)
            for row in self.rows
        ] if cache_inputs else None
        self.reset_augmentation(seed)

    def reset_augmentation(self, seed):
        self.augmentation_seed = seed
        self.augmentation = None

    def __len__(self):
        return len(self.rows)

    def augment(self, raw, mask):
        if self.augmentation is None:
            self.augmentation = _training_transforms(self.augmentation_seed)
        transformed = self.augmentation(
            image=raw, mask=mask, brain=raw.any(axis=-1).astype(np.uint8)
        )
        # Bilinear geometry may spill intensities beyond the nearest-warped brain.
        raw = np.where(transformed["brain"][..., None] != 0, transformed["image"], 0)
        return raw, transformed["mask"]

    def __getitem__(self, idx):
        row = self.rows[idx]
        cached = self.cache[idx] if self.cache is not None else None
        source, native_mask = (cached.image, cached.native_mask) if cached else _read_pair(row)
        raw = resize_slice(source, self.image_size)
        mask = _resize_mask(native_mask, self.image_size)
        if self.training:
            raw, mask = self.augment(raw, mask)
        stats = self.stats.get(row["patient"])
        image = cached.normalize(raw, stats) if cached else normalize_slice(raw, stats)
        sample = {
            "image": np.ascontiguousarray(np.moveaxis(image, -1, 0)),
            "mask": np.ascontiguousarray(mask[None], dtype=np.float32),
            "patient": row["patient"],
            "site": row["site"],
            "slice": int(row["slice"]),
            "has_tumor": bool(mask.any()) if self.training else bool(native_mask.any()),
        }
        if not self.training:
            sample["native_mask"] = native_mask[None].astype(np.bool_)
        return sample


def _seed_worker(_worker_id):
    import torch

    # DataLoader seeds torch before calling this function, including on spawn.
    seed = torch.initial_seed()
    random.seed(seed)
    np.random.seed(seed % (2**32))
    torch.utils.data.get_worker_info().dataset.reset_augmentation(seed % (2**32))


def make_loader(
    index_subset, *, image_size, normalization, batch_size, training, seed, num_workers=0,
    cache_inputs=False,
):
    """Build with an explicit worker count. Training commands resolve the OS policy beforehand.

    Rebuilding with the same seed reproduces epochs for a fixed worker count.
    """
    import torch

    dataset = SliceDataset(
        index_subset, image_size=image_size, normalization=normalization,
        training=training, seed=seed, cache_inputs=cache_inputs,
    )
    generator = torch.Generator().manual_seed(seed)
    return torch.utils.data.DataLoader(
        dataset,
        batch_size=batch_size,
        shuffle=training,
        num_workers=num_workers,
        generator=generator,
        worker_init_fn=_seed_worker,
        persistent_workers=False,
    )
