"""Inspect the on-disk TIFF cohort before generating splits or reading clinical metadata."""

import argparse
import csv
import re
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from PIL import Image

from ml.provenance import write_run_log

VISIT = re.compile(r"(?P<patient>TCGA_(?P<site>[A-Z0-9]{2})_[A-Z0-9]{4})_[0-9]{8}")
COLUMNS = ["patient", "site", "slice", "img_path", "mask_path", "has_tumor"]


class DataValidationError(AssertionError):
    """Invalid or ambiguous study input. Raised even under python -O."""


def _file_pairs(directory: Path):
    filename = re.compile(re.escape(directory.name) + r"_(\d+)(_mask)?")
    pairs = {}
    for path in sorted(directory.iterdir()):
        if path.suffix.lower() not in {".tif", ".tiff"}:
            continue
        match = filename.fullmatch(path.stem)
        if not match or not path.is_file():
            raise DataValidationError(f"Malformed slice filename: {path}")
        number = int(match[1])
        role = "mask" if match[2] else "image"
        pair = pairs.setdefault(number, {})
        if role in pair:
            raise DataValidationError(f"Duplicate {role} for slice {number}: {path}")
        pair[role] = path
    if not pairs:
        raise DataValidationError(f"No TIFF slices found in {directory}")
    for number, pair in sorted(pairs.items()):
        if "image" not in pair or "mask" not in pair:
            raise DataValidationError(f"Missing paired image or mask: {directory}, slice {number}")
        yield number, pair["image"], pair["mask"]


def _check_tiff(path: Path, image_size: int, *, mask: bool):
    try:
        with Image.open(path) as image:
            if image.format != "TIFF" or image.n_frames != 1:
                raise DataValidationError(f"Expected one TIFF frame: {path}")
            if image.size != (image_size, image_size):
                raise DataValidationError(f"Unexpected image dimensions {image.size}: {path}")
            expected_channels = 1 if mask else 3
            if len(image.getbands()) != expected_channels:
                raise DataValidationError(f"Expected {expected_channels} channel(s): {path}")
            image.load()
            if mask:
                return set(np.unique(np.asarray(image)).tolist())
    except (OSError, Image.DecompressionBombError) as error:
        raise DataValidationError(f"Unreadable TIFF: {path}") from error


def build_index(
    root: Path,
    *,
    strict: bool = False,
    expected_patients: int | None = 110,
    expected_pairs: int | None = 3929,
    image_size: int = 256,
) -> pd.DataFrame:
    """Return a deterministic slice index. Counts are expectations, never data imputation."""
    root = Path(root).resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Data directory does not exist: {root}")
    rows = []
    mask_levels = set()
    seen = set()
    for folder in sorted(root.iterdir()):
        if not folder.is_dir():
            if folder.suffix.lower() in {".tif", ".tiff"}:
                raise DataValidationError(f"TIFF outside a patient visit folder: {folder}")
            continue
        match = VISIT.fullmatch(folder.name)
        if not match:
            raise DataValidationError(f"Cannot parse patient/site from folder: {folder}")
        patient, site = match["patient"], match["site"]
        for number, image, mask in _file_pairs(folder):
            key = (patient, number)
            if key in seen:
                raise DataValidationError(f"Duplicate patient/slice {key}: {folder}")
            seen.add(key)
            _check_tiff(image, image_size, mask=False)
            levels = _check_tiff(mask, image_size, mask=True)
            mask_levels.update(levels)
            if not (mask_levels <= {0, 1} or mask_levels <= {0, 255}):
                raise DataValidationError(f"Inconsistent or non-binary mask values: {mask}")
            rows.append((patient, site, number, str(image), str(mask), bool(levels - {0})))
    if not rows:
        raise DataValidationError(f"No paired slices found: {root}")
    frame = pd.DataFrame(rows, columns=COLUMNS)
    frame = frame.sort_values(["patient", "slice"], ignore_index=True)
    counts = [
        ("patients", frame["patient"].nunique(), expected_patients),
        ("pairs", len(frame), expected_pairs),
    ]
    mismatches = [
        f"{label}: observed {actual}, expected {expected}"
        for label, actual, expected in counts
        if expected is not None and actual != expected
    ]
    if mismatches:
        message = "Unexpected cohort counts. " + ", ".join(mismatches)
        if strict:
            raise DataValidationError(message)
        warnings.warn(message, UserWarning, stacklevel=2)
    return frame


def site_table(index: pd.DataFrame) -> pd.DataFrame:
    """Count distinct patients and paired slices at every observed site."""
    return index.groupby("site", as_index=False).agg(
        n_patients=("patient", "nunique"),
        n_slices=("slice", "size"),
    )


def read_csv_headers(root: Path) -> list[str]:
    """Read the literal header record without guessing identifier or genomic columns."""
    path = Path(root) / "data.csv"
    with path.open(encoding="utf-8-sig", newline="") as handle:
        headers = next(csv.reader(handle), None)
    if not headers:
        raise DataValidationError(f"Missing CSV header: {path}")
    return headers


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("data/raw/kaggle_3m"))
    parser.add_argument("--output-dir", type=Path, default=Path("results/index"))
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--expected-patients", type=int, default=110)
    parser.add_argument("--expected-pairs", type=int, default=3929)
    parser.add_argument("--image-size", type=int, default=256)
    parser.add_argument("--min-patients-per-site", type=int, default=5)
    args = parser.parse_args()
    index = build_index(
        args.root,
        image_size=args.image_size,
        expected_patients=args.expected_patients,
        expected_pairs=args.expected_pairs,
        strict=args.strict,
    )
    sites = site_table(index)
    sites["low_n"] = sites["n_patients"] < args.min_patients_per_site
    headers = read_csv_headers(args.root)
    print(sites.to_string(index=False))
    print(f"data.csv headers: {headers!r}")
    args.output_dir.mkdir(parents=True, exist_ok=True)
    index.to_csv(args.output_dir / "index.csv", index=False)
    sites.to_csv(args.output_dir / "sites.csv", index=False)
    write_run_log(
        args.output_dir / "run.json",
        seed=None,
        config=vars(args),
        dataset_root=args.root.resolve(),
        csv_headers=headers,
    )


if __name__ == "__main__":
    main()
