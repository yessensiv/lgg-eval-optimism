"""Export aggregate audit data and a bounded gallery of verified, rendered fold examples."""

import base64
import hashlib
import json
import sys
from pathlib import Path

import yaml

SITE = Path(__file__).resolve().parent
ROOT = SITE.parent.parent
OUTPUT = SITE / "out" / "study"
sys.path.insert(0, str(ROOT))

from backend.study import MODELS, PROTOCOLS, study_details  # noqa: E402
from backend.study_examples import study_example  # noqa: E402


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")


def public_sample(sample):
    if not sample:
        return None
    record = {field: sample[field] for field in ("site", "slice", "model", "protocol", "seed", "fold", "preset",
                                                  "dice", "colors", "git_hash")}
    images = {}
    for field in ("original", "reference", "prediction", "errors"):
        png = base64.b64decode(sample["images"][field], validate=True)
        if not png.startswith(bytes.fromhex("89504e470d0a1a0a")):
            raise ValueError("Invalid rendered example")
        digest = hashlib.sha256(png).hexdigest()
        target = OUTPUT / "images" / (digest + ".png")
        if not target.exists():
            target.write_bytes(png)
        images[field] = digest
    return {**record, "images": images}


def main():
    paths = yaml.safe_load((ROOT / "configs" / "config.yaml").read_text(encoding="utf-8"))["paths"]
    results = ROOT / paths["results"]
    (OUTPUT / "images").mkdir(parents=True, exist_ok=True)
    for dataset in ("real", "synthetic"):
        study = study_details(results, dataset)
        write_json(OUTPUT / dataset / "study.json", {**study, "report": None})
        raw = ROOT / paths["raw" if dataset == "real" else "synthetic"]
        for model in MODELS:
            for protocol in PROTOCOLS:
                examples = []
                for position in range(2):
                    row = study_example(results, raw, dataset, model, protocol, position)
                    if position >= row["total"]:
                        break
                    examples.append({**{key: row[key] for key in ("issue", "note", "unverified_folds")},
                                     "sample": public_sample(row["sample"])})
                write_json(OUTPUT / dataset / "examples" / f"{model}-{protocol}.json", examples)


if __name__ == "__main__":
    main()
