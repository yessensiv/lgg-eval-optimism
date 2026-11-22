"""Measure an existing native-grid binary mask and save its contour preview."""

import argparse
import json
from pathlib import Path

import yaml
from PIL import Image

from ml.clinical_analytics import analyze, contour_overlay
from ml.provenance import ROOT, write_run_log


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--mask", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    args = parser.parse_args()
    config = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    with Image.open(args.image) as image, Image.open(args.mask) as mask:
        values = analyze(image, mask, spacing=config["spacing"])
        overlay = contour_overlay(image, mask)
    out = args.output_dir
    out.mkdir(parents=True, exist_ok=True)
    overlay.save(out / "contour.png")
    (out / "analytics.json").write_text(json.dumps(values, indent=2), encoding="utf-8")
    write_run_log(out / "run.json", seed=None, config=config, input_image=args.image,
                  input_mask=args.mask, image_size=overlay.size)
    print(json.dumps(values, indent=2))


if __name__ == "__main__":
    main()
