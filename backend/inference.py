"""Read published fold or demo weights and segment a single RGB slice on CPU."""

import base64
import io
import json
import logging
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np
from PIL import Image

from ml.clinical_analytics import analyze, contour_overlay
from ml.dataset import preprocess_slice
from ml.train import _native_probabilities
from ml.train_final import _digest, open_verified_demo
from ml.training_config import MODELS

if TYPE_CHECKING:
    from torch import nn

DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis."
LOGGER = logging.getLogger(__name__)
PRESET, PROTOCOL, SEED, FOLD = "paper_stage1", "C", 42, 0


@dataclass(frozen=True)
class WorkspaceModel:
    name: str
    network: "nn.Module"
    dataset: str
    image_size: int
    threshold: float
    normalization: str
    seed: int
    protocol: str
    checkpoint_sha256: str
    preset: str | None = None
    fold: int | None = None

    def provenance(self):
        return {
            "dataset": self.dataset, "weight_source": self.dataset,
            "purpose": "evaluation" if self.fold is not None else "demo",
            "preset": self.preset, "protocol": self.protocol, "seed": self.seed, "fold": self.fold,
            "threshold": self.threshold, "image_size": self.image_size, "normalization": self.normalization,
            "checkpoint_sha256": self.checkpoint_sha256,
        }


def _restore(name, weights, meta, *, dataset, checksum, preset=None, fold=None):
    import torch

    from ml.models import build_model

    if meta["normalization"] != "per_slice":
        raise ValueError("Single-image inference requires per_slice normalization")
    for key in ("base_channels", "image_size"):
        if type(meta[key]) is not int or meta[key] < 1:
            raise ValueError(f"Invalid {key}")
    if type(meta["threshold"]) not in (int, float) or not 0 <= meta["threshold"] <= 1:
        raise ValueError("Invalid probability threshold")
    if weights["architecture"] != name or weights["demo"] is not meta["demo"]:
        raise ValueError("Weights belong to a different architecture or fit")
    for key in ("protocol", "normalization", "image_size", "base_channels", "threshold", "seed"):
        if weights[key] != meta[key]:
            raise ValueError(f"Run metadata disagrees with checkpoint field {key}")
    # The trainer saves its best snapshot before publishing the completed run.
    if weights.get("status", "running") not in {"running", "complete"}:
        raise ValueError("Weights belong to an unsuccessful training run")
    for source in (weights.get("config", {}), meta.get("config", {})):
        if ("dataset" in source and source["dataset"] != dataset
                or "image_size" in source and source["image_size"] != meta["image_size"]
                or "normalization" in source and source["normalization"] != meta["normalization"]):
            raise ValueError("Training configuration disagrees with the recorded settings")
    # CPU construction, no pretrained downloads. Restore every learned tensor.
    with torch.random.fork_rng(devices=[]):
        torch.random.default_generator.manual_seed(meta["seed"])
        network = build_model(name, encoder_weights=None, base_channels=meta["base_channels"])
    network.load_state_dict(weights["model_state"], strict=True)
    network.eval().requires_grad_(False)
    return WorkspaceModel(name=name, network=network, dataset=dataset, image_size=meta["image_size"],
                          threshold=float(meta["threshold"]), normalization=meta["normalization"],
                          seed=meta["seed"], protocol=meta["protocol"], checkpoint_sha256=checksum,
                          preset=preset, fold=fold)


def _load_demo(name, checkpoint):
    import torch

    with open_verified_demo(checkpoint) as (stream, meta):
        if (meta["purpose"] != "demo" or meta["status"] != "complete"
                or meta["demo"] is not True or meta["protocol"] != "final"):
            raise ValueError("Expected a completed demo fit")
        if meta["model"] != name or meta["dataset"] not in {"real", "synthetic"}:
            raise ValueError("Demo model or dataset identity mismatch")
        weights = torch.load(stream, map_location="cpu", weights_only=True)
    return _restore(name, weights, meta, dataset=meta["dataset"], checksum=meta["sha256"])


@contextmanager
def _fold_file(directory, filename, digests):
    with (directory / filename).open("rb") as stream:
        if _digest(stream) != digests[filename]:
            raise ValueError(f"{filename} does not match the fold checksum")
        stream.seek(0)
        yield stream


def _load_fold(name, directory):
    import torch

    digests = json.loads((directory / "complete.json").read_bytes())["artifacts"]
    with _fold_file(directory, "run.json", digests) as stream:
        run = json.load(stream)
    with _fold_file(directory, "config.json", digests) as stream:
        config = json.load(stream)
    if (run["status"] != "complete" or run["demo"] is not False or run["model_name"] != name
            or (run["protocol"], run["seed"], run["fold"]) != (PROTOCOL, SEED, FOLD)
            or config["dataset"] != "real" or config["protocol"] != PROTOCOL or run["config"] != config):
        raise ValueError("Expected a completed real fold with matching run and configuration")
    if (run["threshold"] not in config["training"]["thresholds"]
            or not any(epoch["epoch"] == run["best_epoch"] and epoch["threshold"] == run["threshold"]
                       for epoch in run["history"])):
        raise ValueError("The threshold does not match the selected validation epoch")
    with _fold_file(directory, "best.pth", digests) as stream:
        weights = torch.load(stream, map_location="cpu", weights_only=True)
    if (weights["config"] != config or weights["model_name"] != name or weights["fold"] != run["fold"]
            or weights["best_epoch"] != run["best_epoch"]):
        raise ValueError("Checkpoint identity or selected epoch disagrees with the fold record")
    return _restore(name, weights, run, dataset=config["dataset"], checksum=digests["best.pth"],
                    preset=PRESET, fold=run["fold"])


def load_models(directory, *, study_results=None):
    """Prefer the pinned fold per architecture. A damaged real checkpoint stays unavailable."""
    demo_dirs = [Path(directory)]
    if study_results is not None:
        synthetic = study_results / "synthetic" / "checkpoints"
        if synthetic != demo_dirs[0]:
            demo_dirs.append(synthetic)
    models, errors = {}, {}
    for name in MODELS:
        source = "demo"
        try:
            if study_results is not None:
                fold_dir = study_results / "real" / "runs" / PRESET / PROTOCOL / name / f"seed_{SEED}" / f"fold_{FOLD}"
                if (fold_dir / "best.pth").is_file():
                    source = "real fold"
                    models[name] = _load_fold(name, fold_dir)
                    continue
            for demo_dir in demo_dirs:
                checkpoint = demo_dir / f"final_{name}.pth"
                if checkpoint.is_file() and checkpoint.with_suffix(".json").is_file():
                    models[name] = _load_demo(name, checkpoint)
                    break
            else:
                errors[name] = "No published checkpoint is available for this model."
        except Exception as error:
            LOGGER.warning("Cannot load %s checkpoint for %s: %s", source, name, error)
            errors[name] = f"Invalid {source} checkpoint for {name}."
    return models, errors


def _png(image):
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def predict(record, image, *, spacing=None):
    import torch

    if not isinstance(image, Image.Image) or image.mode != "RGB":
        raise ValueError("Expected one decoded RGB image")
    if record.normalization != "per_slice":
        raise ValueError("Single-image inference requires per_slice normalization")
    norm = preprocess_slice(image, record.image_size)
    batch = torch.from_numpy(np.ascontiguousarray(norm.transpose(2, 0, 1)))[None]
    with torch.inference_mode():
        probabilities = _native_probabilities(
            torch, record.network, batch, (image.height, image.width), torch.device("cpu")
        )[0]
    if not np.isfinite(probabilities).all():
        raise RuntimeError("Model produced nonfinite probabilities")
    mask = probabilities >= record.threshold
    native = np.asarray(image)
    return {
        "model": record.name, **record.provenance(), "width": image.width, "height": image.height,
        "original_png": _png(image), "mask_png": _png(Image.fromarray(mask.astype(np.uint8) * 255)),
        "overlay_png": _png(contour_overlay(native, mask)), "analytics": analyze(native, mask, spacing=spacing),
        "disclaimer": DISCLAIMER,
    }
