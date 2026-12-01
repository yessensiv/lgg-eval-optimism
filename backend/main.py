"""Local FastAPI service for the LGG evaluation study and single-slice inference."""

import csv
import logging
import math
import os
import struct
from io import BytesIO
from pathlib import Path
from typing import Literal

import yaml
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image

from backend.inference import DISCLAIMER, load_models, predict
from backend.study import study_details
from backend.study_examples import study_example
from ml.provenance import ROOT

NOTE = (
    "Cross-validation metrics summarize out-of-fold predictions. "
    "Each workspace prediction identifies its fold checkpoint or separate demo fit."
)
MAX_UPLOAD_BYTES = 10 * 1024**2
MAX_DIMENSION = 4096
MAX_PIXELS = 4_194_304
MULTIPART_OVERHEAD = 64 * 1024
MIME_FORMATS = {
    "image/png": "PNG", "image/jpeg": "JPEG", "image/jpg": "JPEG", "image/pjpeg": "JPEG",
    "image/tiff": "TIFF", "image/tif": "TIFF", "image/x-tiff": "TIFF",
}
ModelName = Literal["unet", "resnet_unet", "attention_unet"]
Dataset = Literal["real", "synthetic"]
Protocol = Literal["A", "B", "B_matched", "C"]
LOGGER = logging.getLogger(__name__)


def _signature(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG"
    if data.startswith(b"\xff\xd8\xff"):
        return "JPEG"
    if data.startswith((b"II*\0", b"MM\0*", b"II+\0", b"MM\0+")):
        return "TIFF"
    raise HTTPException(415, "Supported image formats are PNG, JPEG and TIFF.")


def _decode(file):
    payload = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(payload) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Image exceeds the upload size limit.")
    if not payload:
        raise HTTPException(422, "The image file is empty.")
    expected = _signature(payload)
    mime = (file.content_type or "").partition(";")[0].strip().lower()
    if mime not in ("", "application/octet-stream") and MIME_FORMATS.get(mime) != expected:
        raise HTTPException(415, "The declared media type does not match the image format.")
    try:
        with Image.open(BytesIO(payload), formats=(expected,)) as image:
            if max(image.size) > MAX_DIMENSION or image.width * image.height > MAX_PIXELS:
                raise HTTPException(413, "Decoded image exceeds the dimension or pixel limit.")
            if getattr(image, "n_frames", 1) != 1:
                raise HTTPException(422, "Upload one slice per file. Multi-frame images are unsupported.")
            image.verify()
        with Image.open(BytesIO(payload), formats=(expected,)) as image:
            image.load()
            warning = None
            if image.mode != "RGB":
                warning = (
                    f"Converted {image.mode} image to RGB. The models were trained on 3-channel "
                    "MRI slices (pre-contrast / FLAIR / post-contrast). Arbitrary images are "
                    "out of distribution."
                )
            return image.convert("RGB"), warning
    except Image.DecompressionBombError as exc:
        raise HTTPException(413, "Decoded image exceeds the pixel limit.") from exc
    except (OSError, SyntaxError, ValueError, EOFError, struct.error) as exc:
        raise HTTPException(422, "The image is corrupt or could not be decoded.") from exc


def _metric_cell(field, value):
    if value is None:
        raise ValueError("Truncated row in metrics CSV")
    if value == "":
        return None
    if field in {"model", "protocol", "dataset", "site"} or field.endswith("_note"):
        return value
    if value.lower() in {"true", "false"}:
        return value.lower() == "true"
    try:
        return int(value)
    except ValueError:
        pass
    try:
        number = float(value)
    except ValueError:
        if field.startswith("n_") or any(
            metric in field for metric in ("dice", "iou", "precision", "recall", "rate")
        ):
            raise ValueError(f"Invalid numeric metric in {field}") from None
        return value
    if not math.isfinite(number):
        raise ValueError(f"Nonfinite metric in {field}")
    return number


def _read_metrics(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        headers = reader.fieldnames or []
        if len(set(headers)) != len(headers) or not {"model", "protocol"} <= set(headers):
            raise ValueError("Invalid metrics CSV header")
        rows = []
        for row in reader:
            if None in row or not row["model"] or not row["protocol"]:
                raise ValueError("Invalid study metrics row")
            if "dataset" in row and row["dataset"] != "real":
                raise ValueError("The real evaluation endpoint requires real study results")
            rows.append({key: _metric_cell(key, value) for key, value in row.items()})
    if not rows:
        raise ValueError("No rows in metrics CSV")
    return rows


def create_app(*, checkpoint_dir=None, metrics_path=None, config_path=None):
    # An explicitly supplied checkpoint directory can serve an isolated demo inventory.
    # A study config or ordinary server startup uses its results tree for fold discovery.
    use_study_results = checkpoint_dir is None or config_path is not None
    config_path = Path(config_path or ROOT / "configs/config.yaml")
    config = yaml.safe_load(config_path.read_text(encoding="utf-8"))
    results = ROOT / config.get("paths", {}).get("results", "results")
    spacing = config.get("spacing")
    if checkpoint_dir is None:
        override = os.environ.get("LGG_DEMO_CHECKPOINT_DIR")
        if override:
            checkpoint_dir = (ROOT / override).resolve()
            if not checkpoint_dir.is_relative_to(ROOT):
                raise ValueError("LGG_DEMO_CHECKPOINT_DIR must be inside the study repository")
        else:
            checkpoint_dir = results / "checkpoints"
    metrics_path = Path(metrics_path or results / "metrics_comparison.csv")
    models, load_errors = load_models(Path(checkpoint_dir), study_results=results if use_study_results else None)
    inventory = {name: record.provenance() for name, record in models.items()}
    app = FastAPI(title="LGG evaluation study", description=f"{DISCLAIMER} {NOTE}")
    dashboard_origins = ["http://localhost:3000"] + [
        f"http://127.0.0.1:{port}" for port in (3000, 3200, 3201, 3202)
    ]
    app.add_middleware(
        CORSMiddleware, allow_origins=dashboard_origins,
        allow_methods=["GET", "POST"], allow_headers=["Content-Type"],
    )

    @app.get("/health")
    def health():
        return {
            "status": "ok", "loaded_models": sorted(models), "unavailable_models": load_errors,
            "model_provenance": inventory,
            "demo_models": {name: {"dataset": meta["dataset"], "purpose": "demo"}
                            for name, meta in inventory.items() if meta["purpose"] == "demo"},
            "disclaimer": DISCLAIMER, "note": NOTE,
        }

    @app.get("/metrics")
    def metrics():
        common = {"note": NOTE, "disclaimer": DISCLAIMER}
        try:
            records = _read_metrics(metrics_path)
        except FileNotFoundError:
            return {**common, "generated": False, "metrics": [],
                    "message": "Study metrics not generated yet. On the real cohort, run the pipeline to generate."}
        except (OSError, ValueError, csv.Error) as exc:
            LOGGER.warning("Could not serve study metrics: %s", exc)
            raise HTTPException(503, f"Study metrics are unavailable. {NOTE}") from exc
        return {**common, "generated": True, "metrics": records}

    @app.get("/study")
    def study(dataset: Dataset = "real"):
        return {**study_details(results, dataset), "note": NOTE, "disclaimer": DISCLAIMER}

    @app.get("/study/example")
    def example(dataset: Dataset = "real", model: ModelName = "unet", protocol: Protocol = "C",
                position: int = Query(0, ge=0)):
        data_root = ROOT / config["paths"]["raw" if dataset == "real" else "synthetic"]
        return {**study_example(results, data_root, dataset, model, protocol, position),
                "disclaimer": DISCLAIMER}

    @app.post(
        "/predict", max_body_size=MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD,
        form_limits={"max_files": 1, "max_fields": 0},
    )
    def predict_slice(file: UploadFile = File(...), model: ModelName = "unet"):
        image, warning = _decode(file)
        try:
            if model not in models:
                raise HTTPException(503, f"Checkpoint for {model} is unavailable. {load_errors[model]}")
            result = predict(models[model], image, spacing=spacing)
        finally:
            image.close()
        result.update(disclaimer=DISCLAIMER, note=NOTE)
        if warning:
            result["warning"] = warning
        return result

    return app


app = create_app()
