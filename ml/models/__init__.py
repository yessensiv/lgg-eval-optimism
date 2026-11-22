"""Segmentation architectures used by the evaluation and demo training runs."""

from torch import nn

from .attention_unet import AttentionUNet
from .resnet_unet import ResNetUNet
from .unet import UNet

MODEL_NAMES = ("unet", "resnet_unet", "attention_unet")


def build_model(name: str, *, encoder_weights=None, base_channels: int = 24) -> nn.Module:
    """Construct a 3-channel, 1-logit architecture. Only ResNet accepts pretrained weights."""
    if not isinstance(base_channels, int) or base_channels < 1:
        raise ValueError("base_channels must be a positive integer")
    if name == "unet":
        return UNet(base_channels)
    if name == "resnet_unet":
        return ResNetUNet(base_channels, encoder_weights=encoder_weights)
    if name == "attention_unet":
        return AttentionUNet(base_channels)
    raise ValueError(f"Unknown model {name!r}. Choose one of {MODEL_NAMES}")
