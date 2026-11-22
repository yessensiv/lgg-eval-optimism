import base64
import hashlib
import io
import json

import numpy as np
import pytest
import torch
from PIL import Image

from backend import main
from ml.clinical_analytics import analyze, contour_overlay
from ml.dataset import preprocess_slice
from ml.models import build_model
from tests.asgi_client import in_process_client

DISCLAIMER = "Research/educational prototype. Not a medical device. Not for diagnosis."


def rgb_slice():
    y, x = np.indices((19, 31))
    return np.stack([(9*x + 7*y) % 256, (3*x + 17*y) % 256, (x*x + y) % 256], -1).astype("uint8")


def encode(array, fmt):
    buffer = io.BytesIO()
    Image.fromarray(array).save(buffer, format=fmt)
    return buffer.getvalue()


def decode(payload):
    raw = base64.b64decode(payload, validate=True)
    with Image.open(io.BytesIO(raw)) as image:
        assert image.format == "PNG"
        return np.array(image)


def upload(client, content, *, mime="image/png", name="slice.png", model="unet"):
    return client.post("/predict", params={"model": model}, files={"file": (name, content, mime)})


def write_demo(directory):
    directory.mkdir()
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(17)
        network = build_model("unet", base_channels=2).eval()
    path = directory / "final_unet.pth"
    attrs = {
        "demo": True, "protocol": "final", "normalization": "per_slice", "image_size": 32,
        "base_channels": 2, "threshold": 0.5, "seed": 17,
    }
    torch.save({
        **attrs, "status": "running", "architecture": "unet", "model_name": "unet",
        "model_state": network.state_dict(),
    }, path)
    sidecar = {
        **attrs, "model": "unet", "status": "complete", "dataset": "synthetic",
        "purpose": "demo", "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    }
    path.with_suffix(".json").write_text(json.dumps(sidecar), encoding="utf-8")
    return network, path


@pytest.fixture(scope="module")
def demo(tmp_path_factory):
    directory = tmp_path_factory.mktemp("backend-fixture")
    network, _ = write_demo(directory / "checkpoints")
    with in_process_client(main.create_app(
        checkpoint_dir=directory / "checkpoints", metrics_path=directory / "metrics_comparison.csv",
    )) as client:
        yield client, network


def test_loaded_model_and_exact_native_prediction(demo):
    client, network = demo
    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["loaded_models"] == ["unet"]
    assert health.json()["demo_models"]["unet"]["dataset"] == "synthetic"
    original = rgb_slice()
    response = upload(client, encode(original, "PNG"))
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["model"] == "unet" and result["dataset"] == "synthetic"
    assert result["disclaimer"] == DISCLAIMER and not result.get("warning")
    assert (result["width"], result["height"]) == (31, 19)
    np.testing.assert_array_equal(decode(result["original_png"]), original)
    # Predict separately from exactly the bytes used to create the fixture weights.
    tensor = torch.from_numpy(preprocess_slice(original, 32)).permute(2, 0, 1).unsqueeze(0)
    with torch.inference_mode():
        probabilities = network(tensor).sigmoid()
        native = torch.nn.functional.interpolate(
            probabilities, size=(19, 31), mode="bilinear", align_corners=False
        )
        expected = (native[0, 0] >= 0.5).numpy()
    assert expected.any() and not expected.all()
    actual = decode(result["mask_png"])
    assert actual.shape == expected.shape and set(np.unique(actual)) <= {0, 1, 255}
    np.testing.assert_array_equal(actual != 0, expected)
    np.testing.assert_array_equal(decode(result["overlay_png"]), np.array(contour_overlay(original, expected)))
    assert result["analytics"] == analyze(original, expected)


@pytest.mark.parametrize("fmt, suffix, mime", [
    ("JPEG", "jpg", "image/jpeg"), ("TIFF", "tif", "image/tiff"), ("PNG", "png", "image/png"),
])
def test_supported_formats_and_conversion_warning(demo, fmt, suffix, mime):
    client, _ = demo
    image = rgb_slice()[..., 0]
    response = upload(client, encode(image, fmt), name=f"slice.{suffix}", mime=mime)
    assert response.status_code == 200, response.text
    result = response.json()
    assert "3-channel" in result["warning"] and "FLAIR" in result["warning"]
    assert decode(result["original_png"]).shape == (19, 31, 3)
    assert decode(result["mask_png"]).shape == image.shape


def test_unavailable_checkpoint_and_metrics_state(tmp_path):
    path = tmp_path / "metrics_comparison.csv"
    with in_process_client(main.create_app(checkpoint_dir=tmp_path / "missing", metrics_path=path)) as client:
        health = client.get("/health")
        assert health.status_code == 200 and health.json()["loaded_models"] == []
        answer = upload(client, encode(rgb_slice(), "PNG"))
        assert answer.status_code == 503 and answer.json()["detail"]
        assert "mask_png" not in answer.json()
        absent = client.get("/metrics")
        assert absent.status_code == 200
        body = absent.json()
        assert body["generated"] is False and body["metrics"] == []
        assert "not generated yet" in body["message"].lower() and "demo" in body["note"].lower()
        path.write_text("dataset,model,protocol,n_patients\nreal,unet,C,1\n", encoding="utf-8")
        existing = client.get("/metrics")
        assert existing.status_code == 200
        body = existing.json()
        assert body["generated"] and "demo" in body["note"].lower()
        assert body["metrics"] == [{"dataset": "real", "model": "unet", "protocol": "C", "n_patients": 1}]
        path.write_text("dataset,model,protocol,n_patients\nsynthetic,unet,C,1\n", encoding="utf-8")
        assert client.get("/metrics").status_code == 503


@pytest.mark.parametrize("damage", ["corrupt_weights", "mismatched_model", "per_patient", "missing_json"])
def test_invalid_demo_publication_fails_closed(tmp_path, damage):
    directory = tmp_path / "checkpoints"
    _, checkpoint = write_demo(directory)
    manifest = checkpoint.with_suffix(".json")
    if damage == "corrupt_weights":
        with checkpoint.open("ab") as handle:
            handle.write(b"unexpected")
    elif damage == "missing_json":
        manifest.rename(directory / "unpublished.json")
    else:
        metadata = json.loads(manifest.read_text())
        if damage == "mismatched_model":
            metadata["model"] = "attention_unet"
        else:
            metadata["normalization"] = "per_patient"
        manifest.write_text(json.dumps(metadata), encoding="utf-8")
    with in_process_client(main.create_app(checkpoint_dir=directory, metrics_path=tmp_path / "metrics.csv")) as client:
        health = client.get("/health")
        assert health.status_code == 200 and health.json()["loaded_models"] == []
        assert health.json()["unavailable_models"]["unet"]
        assert upload(client, encode(rgb_slice(), "PNG")).status_code == 503


def test_multipart_and_image_validation(demo):
    client, _ = demo
    png = encode(rgb_slice(), "PNG")
    assert client.post("/predict?model=unet").status_code == 422
    assert upload(client, png, model="unknown-model").status_code == 422
    assert upload(client, png, mime="image/jpeg", name="slice.jpg").status_code == 415
    assert upload(client, png, mime="application/pdf", name="slice.pdf").status_code == 415
    assert upload(client, encode(rgb_slice(), "GIF"), name="slice.gif", mime="image/gif").status_code == 415
    assert 400 <= upload(client, png[:20]).status_code < 500
    assert 400 <= upload(client, b"").status_code < 500
    stack = io.BytesIO()
    image = Image.fromarray(rgb_slice())
    image.save(stack, format="TIFF", save_all=True, append_images=[image])
    assert upload(client, stack.getvalue(), mime="image/tiff", name="stack.tiff").status_code == 422


def test_request_size_pixel_and_decompression_limits(demo, monkeypatch):
    client, _ = demo
    png = encode(rgb_slice(), "PNG")
    with monkeypatch.context() as limits:
        limits.setattr(main, "MAX_UPLOAD_BYTES", len(png) - 1)
        assert upload(client, png).status_code == 413
    with monkeypatch.context() as limits:
        limits.setattr(main, "MAX_PIXELS", rgb_slice().shape[0] * rgb_slice().shape[1] - 1)
        assert upload(client, png).status_code == 413
    # Exercise Pillow's decompression protection with an ordinary, tiny image.
    with monkeypatch.context() as limits:
        limits.setattr(Image, "MAX_IMAGE_PIXELS", 50)
        assert upload(client, png).status_code == 413


def test_frontend_cors_preflight(demo):
    client, _ = demo
    response = client.options("/predict", headers={
        "Origin": "http://localhost:3000", "Access-Control-Request-Method": "POST",
    })
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
