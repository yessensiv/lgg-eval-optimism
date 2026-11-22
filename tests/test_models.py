import logging
import math
from urllib.error import URLError

import pytest
import torch
from torchvision.models import ResNet34_Weights

from ml.losses import bce_dice_loss
from ml.models import MODEL_NAMES, build_model
from ml.models.attention_unet import AttentionGate


@pytest.fixture(autouse=True, scope="module")
def seeded_cpu_tests():
    old_threads = torch.get_num_threads()
    torch.set_num_threads(1)
    try:
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(42)
            yield
    finally:
        torch.set_num_threads(old_threads)


@pytest.mark.parametrize("model_name", MODEL_NAMES)
def test_odd_input_forward_backward(model_name):
    model = build_model(model_name, base_channels=2, encoder_weights=None)
    inputs = torch.randn(1, 3, 25, 31, requires_grad=True)
    targets = torch.zeros(1, 1, 25, 31)
    targets[:, :, 7:11, 12:17] = 1
    logits = model(inputs)
    assert logits.shape == targets.shape
    loss = bce_dice_loss(logits, targets)
    loss.backward()
    assert torch.isfinite(loss)
    assert torch.isfinite(inputs.grad).all() and inputs.grad.abs().sum() > 0
    assert all(p.grad is not None and torch.isfinite(p.grad).all() for p in model.parameters())
    if model_name == "attention_unet":
        assert all(isinstance(stage.gate, AttentionGate) for stage in model.decoder)
        assert any(stage.gate.score.weight.grad.abs().sum() > 0 for stage in model.decoder)


def test_soft_dice_averages_slices_and_adds_mean_bce():
    logits = torch.zeros(2, 1, 1, 2)
    targets = torch.tensor([[[[1.0, 0.0]]], [[[0.0, 0.0]]]])
    # Each pixel has p=1/2. Positive slice: overlap=1/2, denominator=2.
    # Empty slice: overlap=0, denominator=1. BCE per pixel is log(2).
    epsilon = 1e-6
    mean_dice = ((1 + epsilon) / (2 + epsilon) + epsilon / (1 + epsilon)) / 2
    expected = math.log(2) + 1 - mean_dice
    assert bce_dice_loss(logits, targets).item() == pytest.approx(expected)


def test_empty_correct_prediction_has_near_zero_loss():
    targets = torch.zeros(1, 1, 1, 1)
    assert bce_dice_loss(torch.full_like(targets, -80), targets).item() < 1e-6
    assert bce_dice_loss(torch.full_like(targets, 80), targets).item() > 80


def test_loss_rejects_masks_without_channel_axis():
    with pytest.raises(ValueError, match="Expected matching"):
        bce_dice_loss(torch.zeros(1, 1, 4, 4), torch.zeros(1, 4, 4))


def test_offline_weight_request_is_warned_and_logged(monkeypatch, caplog):
    def offline(*args, **kwargs):
        raise URLError("offline test fixture")

    monkeypatch.setattr(ResNet34_Weights, "get_state_dict", offline)
    with (
        caplog.at_level(logging.WARNING),
        pytest.warns(RuntimeWarning, match="encoder_weights=None"),
    ):
        model = build_model("resnet_unet", base_channels=2, encoder_weights="imagenet")
    assert model.encoder_weights_used is None
    assert "offline test fixture" in caplog.text
    assert "IMAGENET1K_V1" in caplog.text


def test_explicit_random_weights_never_download(monkeypatch):
    def unexpected_download(*args, **kwargs):
        pytest.fail("explicit random initialization requested pretrained weights")

    monkeypatch.setattr(ResNet34_Weights, "get_state_dict", unexpected_download)
    assert build_model("resnet_unet", base_channels=2).encoder_weights_used is None


def test_misspelled_weights_fail_instead_of_changing_initialization():
    with pytest.raises(ValueError, match="Unknown ResNet-34 encoder weights"):
        build_model("resnet_unet", base_channels=2, encoder_weights="typo")


def test_unrelated_state_error_propagates(monkeypatch):
    def bad_installation(*args, **kwargs):
        raise RuntimeError("unexpected operator error")

    monkeypatch.setattr(ResNet34_Weights, "get_state_dict", bad_installation)
    with pytest.raises(RuntimeError, match="unexpected operator error"):
        build_model("resnet_unet", base_channels=2, encoder_weights="DEFAULT")
