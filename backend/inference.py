"""Load published demo weights and segment a single decoded RGB slice on CPU."""

import base64
import io
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

import numpy as np
from PIL import Image

from ml.clinical_analytics import analyze, contour_overlay
from ml.dataset import preprocess_slice
from ml.train import _native_probabilities
from ml.train_final import open_verified_demo
from ml.training_config import MODELS

if TYPE_CHECKING:
    from torch import nn

DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis."
LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class DemoModel:
    name: str
    network: "nn.Module"
    dataset: str
    image_size: int
    threshold: float
    normalization: str


def _load(name, checkpoint):
    import torch

    from ml.models import build_model

    with open_verified_demo(checkpoint) as (stream, meta):
        if (meta["purpose"] != "demo" or meta["status"] != "complete"
                or meta["demo"] is not True or meta["protocol"] != "final"):
            raise ValueError("Expected a completed demo fit")
        if meta["model"] != name or meta["dataset"] not in {"real", "synthetic"}:
            raise ValueError("Demo model or dataset identity mismatch")
        if meta["normalization"] != "per_slice":
            raise ValueError("Single-image inference requires per_slice normalization")
        for key in ("base_channels", "image_size"):
            if type(meta[key]) is not int or meta[key] < 1:
                raise ValueError(f"Invalid demo {key}")
        if type(meta["threshold"]) not in (int, float) or not 0 <= meta["threshold"] <= 1:
            raise ValueError("Invalid demo probability threshold")
        weights = torch.load(stream, map_location="cpu", weights_only=True)

    if weights["architecture"] != name or weights["demo"] is not True or weights["protocol"] != "final":
        raise ValueError("Weights belong to a different architecture or evaluation fit")
    for key in ("normalization", "image_size", "base_channels", "threshold", "seed"):
        if weights[key] != meta[key]:
            raise ValueError(f"Demo sidecar disagrees with checkpoint field {key}")
    # During fitting the selected snapshot is written before the trainer marks
    # its run complete. The published sidecar above certifies completion.
    if weights.get("status", "running") not in {"running", "complete"}:
        raise ValueError("Weights belong to an unsuccessful training run")
    for source in (weights.get("config", {}), meta.get("config", {})):
        if ("dataset" in source and source["dataset"] != meta["dataset"]
                or "image_size" in source and source["image_size"] != meta["image_size"]
                or "normalization" in source and source["normalization"] != meta["normalization"]):
            raise ValueError("Demo training configuration disagrees with sidecar")
    # CPU construction, no pretrained downloads. Restore every learned tensor.
    with torch.random.fork_rng(devices=[]):
        torch.random.default_generator.manual_seed(meta["seed"])
        network = build_model(name, encoder_weights=None, base_channels=meta["base_channels"])
    network.load_state_dict(weights["model_state"], strict=True)
    network.eval().requires_grad_(False)
    return DemoModel(name, network, meta["dataset"], meta["image_size"],
                     float(meta["threshold"]), meta["normalization"])


def load_models(directory):
    """Load each complete checkpoint pair independently; return records and reasons unavailable."""
    models, errors = {}, {}
    for name in MODELS:
        checkpoint = Path(directory) / f"final_{name}.pth"
        if not checkpoint.is_file() or not checkpoint.with_suffix(".json").is_file():
            errors[name] = f"Missing demo checkpoint or sidecar. Run python -m ml.train_final --model {name}."
            continue
        try:
            models[name] = _load(name, checkpoint)
        except Exception as error:
            LOGGER.warning("Cannot load demo model %s: %s", name, error)
            errors[name] = f"Invalid demo checkpoint for {name}: {error}"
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
        raise RuntimeError("Demo model produced nonfinite probabilities")
    mask = probabilities >= record.threshold
    native = np.asarray(image)
    return {
        "model": record.name, "dataset": record.dataset, "width": image.width, "height": image.height,
        "original_png": _png(image), "mask_png": _png(Image.fromarray(mask.astype(np.uint8) * 255)),
        "overlay_png": _png(contour_overlay(native, mask)), "analytics": analyze(native, mask, spacing=spacing),
        "disclaimer": DISCLAIMER,
    }
