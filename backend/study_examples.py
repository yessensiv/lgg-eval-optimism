"""Serialize already saved test-fold examples at their native resolution."""

import ast
import csv
import hashlib
import inspect
import json
import math
import re
import subprocess
from functools import lru_cache
from io import BytesIO, StringIO
from pathlib import PureWindowsPath

import numpy as np
from PIL import Image

from backend.inference import _png
from backend.study import READ_ERRORS, index_directory, require
from ml.provenance import ROOT
from ml.train import _score_test

KINDS = ("prediction_positive.png", "prediction_empty.png")
ERROR_COLORS = {"agreement": "#009E73", "extra": "#D55E00", "missed": "#56B4E9"}
UNKNOWN_SELECTION = "selection rule not recorded"


class SavedChecksumMismatch(ValueError):
    """The selected bytes differ from the fold's completion record."""


def _checked(directory, name, digests):
    content = (directory / name).read_bytes()
    if hashlib.sha256(content).hexdigest() != digests[name]:
        raise SavedChecksumMismatch(name)
    return content


def _catalog(results, dataset, model, protocol):
    presets = ("paper_stage1", "paper_stage2") if dataset == "real" else ("smoke",)
    cases = []
    unverified_folds = 0
    for preset in presets:
        parent = results / dataset / "runs" / preset / protocol / model
        for marker in sorted(parent.glob("seed_*/fold_*/complete.json")):
            directory = marker.parent
            try:
                digests = json.loads(marker.read_bytes())["artifacts"]
                log = json.loads(_checked(directory, "run.json", digests))
                require(log["status"] == "complete" and log["demo"] is False and log["config"]["dataset"] == dataset
                        and log["model_name"] == model and log["protocol"] == protocol
                        and directory.parent.name == f"seed_{log['seed']}" and directory.name == f"fold_{log['fold']}",
                        "Fold identity mismatch")
                entries = json.loads(_checked(directory, "samples.json", digests))
                require(isinstance(entries, list) and entries and all(e["mask"] in KINDS for e in entries),
                        "Invalid sample manifest")
                for entry in sorted(entries, key=lambda e: KINDS.index(e["mask"])):
                    cases.append((directory, preset, log, digests, entry))
            except READ_ERRORS:
                unverified_folds += 1
    return cases, unverified_folds


def _match(rows, entry):
    matches = [r for r in rows if all(str(r[k]) == str(entry[k]) for k in ("patient", "site", "slice"))]
    require(len(matches) == 1, "Sample identity is absent or ambiguous")
    return matches[0]


@lru_cache(maxsize=32)
def _known_example_writer(revision):
    if not isinstance(revision, str) or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", revision):
        return False
    try:
        source = subprocess.run(
            ["git", "show", f"{revision}:ml/train.py"], cwd=ROOT, capture_output=True,
            check=True, timeout=3, encoding="utf-8",
        ).stdout
        function = next(node for node in ast.parse(source).body
                        if isinstance(node, ast.FunctionDef) and node.name == "_score_test")
        return ast.get_source_segment(source, function) == inspect.getsource(_score_test).strip()
    except (OSError, StopIteration, SyntaxError, ValueError, subprocess.SubprocessError):
        return False


def _selection_note(rows, selected, entry, revision):
    # Confirm the run used the documented writer AND that the saved slice
    # matches its rule in the checksummed test order (including dirty runs).
    if not _known_example_writer(revision):
        return UNKNOWN_SELECTION
    positive = entry["mask"] == "prediction_positive.png"
    for row in rows:
        try:
            reference_positive = bool(int(row["tp"]) + int(row["fn"]))
        except (KeyError, ValueError, TypeError):
            return UNKNOWN_SELECTION
        if row.get("role") == "test" and reference_positive == positive:
            if row is selected:
                return ("Selection rule: In each fold, the first test slice with a nonempty reference mask "
                        "and the first with an empty reference mask are saved in test-loader order.")
            break
    return UNKNOWN_SELECTION


def _source_path(root, stored, entry, suffix):
    # Indexes can come from another checkout. The release has a fixed case/filename layout.
    recorded = PureWindowsPath(stored)
    case = recorded.parent.name
    require(case.startswith(entry["patient"] + "_") and recorded.name == f"{case}_{entry['slice']}{suffix}",
            "Invalid indexed filename")
    path = (root / case / recorded.name).resolve()
    require(path.is_relative_to(root.resolve()), "Image outside cohort")
    return path


def _mask(image, shape):
    mask = np.asarray(image)
    require(mask.shape == shape and np.isin(mask, [0, 1, 255]).all(), "Invalid native binary mask")
    return mask != 0


def _render(flair, truth, predicted):
    rgb = np.repeat(flair[..., None], 3, axis=2)
    regions = {"agreement": truth & predicted, "extra": ~truth & predicted, "missed": truth & ~predicted}
    for name, region in regions.items():
        color = list(bytes.fromhex(ERROR_COLORS[name][1:]))
        rgb[region] = np.rint(rgb[region] * 0.35 + np.asarray(color) * 0.65).astype("uint8")
    return {"original": _png(Image.fromarray(flair)), "reference": _png(Image.fromarray(truth)),
            "prediction": _png(Image.fromarray(predicted)), "errors": _png(Image.fromarray(rgb))}


def _example(results, data_root, dataset, model, protocol, case):
    directory, preset, log, digests, entry = case
    predictions = _checked(directory, "predictions.csv", digests).decode("utf-8-sig")
    rows = list(csv.DictReader(StringIO(predictions), strict=True))
    row = _match(rows, entry)
    require((row["role"], row["model"], row["protocol"], int(row["seed"]), int(row["fold"])) ==
            ("test", model, protocol, log["seed"], log["fold"]), "Prediction identity mismatch")
    with (index_directory(results, dataset) / "index.csv").open(encoding="utf-8-sig", newline="") as stream:
        indexed = _match(csv.DictReader(stream, strict=True), entry)
    with Image.open(_source_path(data_root, indexed["img_path"], entry, ".tif")) as original:
        require(original.mode == "RGB" and original.size == (int(row["width"]), int(row["height"])),
                "Image dimensions disagree with saved prediction")
        flair = np.array(original.getchannel("G"))
    with Image.open(_source_path(data_root, indexed["mask_path"], entry, "_mask.tif")) as reference:
        truth = _mask(reference, flair.shape)
    with Image.open(BytesIO(_checked(directory, entry["mask"], digests))) as image:
        predicted = _mask(image, flair.shape)
    tp = int(np.count_nonzero(truth & predicted))
    fp, fn = int(predicted.sum()) - tp, int(truth.sum()) - tp
    require((tp, fp, fn, truth.size - tp - fp - fn) == tuple(int(row[k]) for k in ("tp", "fp", "fn", "tn")),
            "Stored counts disagree with displayed masks")
    dice = float(row["dice"])
    require(math.isclose(dice, 2 * tp / (2 * tp + fp + fn) if tp + fp + fn else 1),
            "Recorded Dice disagrees with displayed masks")
    sample = {
        "patient": entry["patient"], "site": entry["site"], "slice": entry["slice"], "model": model,
        "protocol": protocol, "seed": log["seed"], "fold": log["fold"], "preset": preset, "dice": dice,
        "images": _render(flair, truth, predicted), "colors": ERROR_COLORS, "git_hash": log.get("git_hash"),
    }
    return sample, _selection_note(rows, row, entry, sample["git_hash"])


def study_example(results, data_root, dataset, model, protocol, position):
    cases, unverified_folds = _catalog(results, dataset, model, protocol)
    sample = None
    note = UNKNOWN_SELECTION
    issue = None
    if 0 <= position < len(cases):
        try:
            sample, note = _example(results, data_root, dataset, model, protocol, cases[position])
        except SavedChecksumMismatch:
            issue = "checksum_mismatch"
        except FileNotFoundError:
            issue = "missing_source"
        except READ_ERRORS:
            issue = "inconsistent_example"
    return {"dataset": dataset, "position": position, "total": len(cases), "sample": sample,
            "unverified_folds": unverified_folds, "issue": issue, "note": note}
