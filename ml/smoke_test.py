"""Generate a reproducible, site-coded synthetic MRI dataset for pipeline checks."""

import argparse
import csv
import hashlib
import json
import shutil
from datetime import date, timedelta
from pathlib import Path
from tempfile import mkdtemp

import numpy as np
from PIL import Image

from ml.provenance import write_run_log

SITES = ("XA", "XB", "XC", "XD", "XE")
CLUSTER_COLUMNS = ("RNASeqCluster", "MethylationCluster")
MANIFEST = "synthetic_manifest.json"


def _write_patient(folder, site_index, count, size, rng):
    """Keep anatomy similar across adjacent slices and vary it between patients."""
    folder.mkdir()
    axis = np.linspace(-1, 1, size, dtype=np.float32)
    y, x = np.meshgrid(axis, axis, indexing="ij")
    x = x - rng.uniform(-0.05, 0.05)
    y = y - rng.uniform(-0.04, 0.04)
    angle = rng.uniform(-0.22, 0.22)
    u = np.cos(angle) * x + np.sin(angle) * y
    v = -np.sin(angle) * x + np.cos(angle) * y
    radius = (u / rng.uniform(0.69, 0.79)) ** 2 + (v / rng.uniform(0.84, 0.93)) ** 2
    tumor_x, tumor_y = rng.uniform(-0.26, 0.26, 2)
    tumor_width, tumor_height = rng.uniform(0.14, 0.26, 2)
    phase = rng.uniform(-np.pi, np.pi)
    tissue = np.sin(11 * u + phase) * np.cos(9 * v) + 0.65 * (1 - np.clip(radius, 0, 1))
    offset = 49 + 30 * site_index + rng.uniform(-3, 3)
    contrast = 6 + 4 * site_index

    for number in range(1, count + 1):
        depth = (number - 1) * 2 / (count - 1) - 1
        brain = radius < 1 - 0.22 * depth**2
        tumor = ((u - tumor_x - 0.025 * depth) / tumor_width) ** 2
        tumor += ((v - tumor_y) / tumor_height) ** 2
        mask = brain & (tumor < 1 - (depth / 0.80) ** 2)
        noise = rng.normal(0, 1.2, size=(size, size))
        tissue_slice = tissue + 0.13 * np.sin(14 * u - 0.6 * depth)
        channels = [
            offset + bias + contrast * slope * tissue_slice + noise + enhancement * mask
            for bias, slope, enhancement in ((-7, 0.90, 13), (5, 1.1, 47), (0, 1.0, 29))
        ]
        image = np.clip(np.stack(channels, axis=-1), 1, 255).astype(np.uint8)
        image[~brain] = 0
        stem = f"{folder.name}_{number}"
        Image.fromarray(image).save(folder / f"{stem}.tif")
        Image.fromarray(mask.astype(np.uint8) * 255).save(folder / f"{stem}_mask.tif")


def _write_dataset(root, settings):
    counts = (8, 6, 5, 4, 2) if settings["unbalanced"] else (5,) * len(SITES)
    rng = np.random.default_rng(settings["seed"])
    patient_number = 9000
    with (root / "data.csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file)
        writer.writerow(("Patient", *CLUSTER_COLUMNS))
        for site_index, (site, n_patients) in enumerate(zip(SITES, counts)):
            # Exactly one instance of each independent cluster per balanced site.
            independent = rng.permutation(np.arange(n_patients) % 5)
            skewed = np.full(n_patients, site_index)
            skewed[rng.integers(n_patients)] = (site_index + 1) % len(SITES)
            for index in range(n_patients):
                patient = f"TCGA_{site}_{patient_number}"
                scan_date = date(2000, 1, 1) + timedelta(days=patient_number - 9000)
                folder = root / f"{patient}_{scan_date:%Y%m%d}"
                _write_patient(
                    folder, site_index, int(rng.integers(8, 11)), settings["image_size"], rng
                )
                writer.writerow(
                    (patient.replace("_", "-"), f"R{skewed[index]+1}", f"M{independent[index]+1}")
                )
                patient_number += 1


def _file_digests(root):
    paths = [root / "data.csv", *sorted(root.glob("*/*.tif"))]
    return {
        path.relative_to(root).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in paths
    }


def _check_existing(root, settings):
    manifest = root / MANIFEST
    if not manifest.is_file():
        raise FileExistsError(f"{root} already exists without a synthetic manifest. Choose a new directory.")
    previous = json.loads(manifest.read_text(encoding="utf-8"))
    if previous.get("settings") != settings:
        raise FileExistsError(f"{root} has different generator settings. Choose a new directory.")
    if previous.get("files") != _file_digests(root):
        raise ValueError(f"Incomplete or modified synthetic dataset at {root}. Choose a new directory.")


def generate_synthetic(root, *, seed=42, unbalanced=False, image_size=256):
    """Return the dataset root. Publish only complete data and verify it on reuse."""
    root = Path(root)
    if image_size < 24:
        raise ValueError("image_size must be at least 24 to render the ellipses.")
    settings = {"format_version": 1, "seed": seed, "unbalanced": unbalanced, "image_size": image_size}
    if root.exists():
        _check_existing(root, settings)
        return root
    root.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(mkdtemp(dir=root.parent, prefix=f".{root.name}-"))
    try:
        _write_dataset(staging, settings)
        manifest = {"settings": settings, "files": _file_digests(staging)}
        (staging / MANIFEST).write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        try:
            staging.rename(root)
        except OSError:
            if not root.exists():
                raise
            _check_existing(root, settings)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    return root


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", choices=["synthetic"], default="synthetic")
    parser.add_argument("--root", type=Path, default=Path("data/synthetic/kaggle_3m"))
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--image-size", type=int, default=256)
    parser.add_argument("--unbalanced", action="store_true", help="Generate the small-site test fixture")
    args = parser.parse_args()
    settings = {"seed": args.seed, "unbalanced": args.unbalanced, "image_size": args.image_size}
    root = generate_synthetic(args.root, **settings)
    write_run_log(
        root / "generation_run.json", seed=args.seed,
        config={"root": str(root.resolve()), "source": "synthetic", **settings},
    )
    print(f"Synthetic data ready in {root.resolve()}")


if __name__ == "__main__":
    main()
