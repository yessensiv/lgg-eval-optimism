import importlib.util
import sys

import pytest
import torch
from torchvision.models import ResNet34_Weights, resnet34

from ml.models.resnet_unet import ResNetUNet


def test_preferred_encoder_restores_existing_resnet_checkpoint(monkeypatch):
    has_smp = importlib.util.find_spec("segmentation_models_pytorch") is not None
    previous_threads = torch.get_num_threads()
    torch.set_num_threads(1)
    try:
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(9)
            image = torch.randn(1, 3, 27, 35)
            with monkeypatch.context() as patch:
                patch.setitem(sys.modules, "segmentation_models_pytorch", None)
                original = ResNetUNet(base_channels=2).eval()
            assert original.encoder_provider == "torchvision"
            restored = ResNetUNet(base_channels=2).eval()
            assert restored.encoder_provider == ("segmentation_models_pytorch" if has_smp else "torchvision")
            assert original.state_dict().keys() == restored.state_dict().keys()
            restored.load_state_dict(original.state_dict(), strict=True)
            with torch.inference_mode():
                expected = original(image)
                actual = restored(image)
            assert actual.shape == (1, 1, 27, 35)
            torch.testing.assert_close(actual, expected, rtol=0, atol=0)
    finally:
        torch.set_num_threads(previous_threads)


def test_pretrained_torchvision_state_loads_strictly_into_preferred_encoder(monkeypatch):
    fetched = []
    previous_threads = torch.get_num_threads()
    torch.set_num_threads(1)
    try:
        with torch.random.fork_rng(devices=[]):
            torch.manual_seed(23)
            state = resnet34(weights=None).state_dict()

            def fetch(weights, *, progress, check_hash):
                assert check_hash and not progress
                fetched.append(weights.name)
                return state.copy()

            monkeypatch.setattr(ResNet34_Weights, "get_state_dict", fetch)
            model = ResNetUNet(base_channels=2, encoder_weights="imagenet")
            if importlib.util.find_spec("segmentation_models_pytorch") is not None:
                assert model.encoder_provider == "segmentation_models_pytorch"
            assert fetched == [ResNet34_Weights.DEFAULT.name]
            assert model.encoder_weights_used == fetched[0]
            restored = model.state_dict()
            for key, expected in state.items():
                if key.startswith("fc."):
                    continue  # Classifier weights are outside the segmentation encoder.
                name = key.replace("conv1.", "stem.0.", 1) if key.startswith("conv1.") else key
                if name.startswith("bn1."):
                    name = name.replace("bn1.", "stem.1.", 1)
                assert torch.equal(restored[name], expected), key
            state.pop("layer4.0.conv1.weight")
            with pytest.raises(RuntimeError, match="Missing key"):
                ResNetUNet(base_channels=2, encoder_weights="imagenet")
    finally:
        torch.set_num_threads(previous_threads)
