"""SMP or torchvision ResNet-34 encoder with a shared decoder and checkpoint layout."""

import logging
import warnings
from http.client import HTTPException
from pathlib import Path

from torch import nn
from torch.nn import functional as F
from torchvision.models import ResNet34_Weights, resnet34

from .unet import DecoderBlock

LOGGER = logging.getLogger(__name__)


class _BatchNorm2d(nn.BatchNorm2d):
    def forward(self, inputs):
        # A single slice at the deepest 1x1 stage has no estimable batch variance.
        # Retain it in training by using accumulated statistics for this layer.
        if self.training and inputs.numel() == inputs.shape[1]:
            return F.batch_norm(
                inputs, self.running_mean, self.running_var, self.weight, self.bias,
                training=False, eps=self.eps,
            )
        return super().forward(inputs)


def _initialise_encoder(encoder, requested):
    if requested is None:
        return None
    if requested == "smp-hub/resnet34.imagenet":
        from huggingface_hub import hf_hub_download
        from safetensors.torch import load_file
        from segmentation_models_pytorch import encoders

        settings = encoders.encoders["resnet34"]["pretrained_settings"]["imagenet"]
        revision = settings["revision"]
        cache = Path(__file__).resolve().parents[2] / ".cache" / "hf" / "hub"
        filename = hf_hub_download(requested, "model.safetensors", revision=revision, cache_dir=cache)
        encoder.load_state_dict(load_file(filename, device="cpu"), strict=True)
        return f"{requested}@{revision}"
    name = str(requested).upper()
    if name == "IMAGENET":
        name = "DEFAULT"
    try:
        weights = ResNet34_Weights[name]
    except KeyError as error:
        raise ValueError(f"Unknown ResNet-34 encoder weights: {requested!r}") from error
    try:
        state = weights.get_state_dict(progress=False, check_hash=True)
    except (OSError, HTTPException, RuntimeError) as error:
        # Torch Hub raises RuntimeError for an integrity failure. Propagate unrelated
        # runtime errors so a broken build cannot silently change an experiment.
        if isinstance(error, RuntimeError) and "invalid hash value" not in str(error).lower():
            raise
        message = (
            f"ResNet-34 encoder weights {weights.name} could not be downloaded or verified: "
            f"{error}. Continuing with encoder_weights=None."
        )
        LOGGER.warning(message)
        warnings.warn(message, RuntimeWarning, stacklevel=2)
        return None
    encoder.load_state_dict(state, strict=True)
    return weights.name


def _make_encoder():
    try:
        from segmentation_models_pytorch import encoders
    except ModuleNotFoundError as error:
        if error.name != "segmentation_models_pytorch":
            raise
        return resnet34(weights=None, norm_layer=_BatchNorm2d), "torchvision"
    # Construct SMP's registered encoder directly: its convenience factory
    # does not forward norm_layer to native ResNet encoders.
    entry = encoders.encoders["resnet34"]
    return entry["encoder"](**entry["params"], norm_layer=_BatchNorm2d), "segmentation_models_pytorch"


class ResNetUNet(nn.Module):
    def __init__(self, base_channels=24, *, encoder_weights=None):
        super().__init__()
        encoder, self.encoder_provider = _make_encoder()
        self.encoder_weights_used = _initialise_encoder(encoder, encoder_weights)
        self.stem = nn.Sequential(encoder.conv1, encoder.bn1, encoder.relu)
        self.pool = encoder.maxpool
        self.layer1 = encoder.layer1
        self.layer2 = encoder.layer2
        self.layer3 = encoder.layer3
        self.layer4 = encoder.layer4
        # The shallowest skip uses the input pixels to recover the native slice grid.
        self.decoder = nn.ModuleList()
        before = 512
        for skip, factor in zip((256, 128, 64, 64, 3), (8, 4, 2, 1, 1)):
            after = base_channels * factor
            self.decoder.append(DecoderBlock(before, skip, after))
            before = after
        self.head = nn.Conv2d(base_channels, 1, 1)

    def forward(self, inputs):
        stem = self.stem(inputs)
        stage1 = self.layer1(self.pool(stem))
        stage2 = self.layer2(stage1)
        stage3 = self.layer3(stage2)
        features = self.layer4(stage3)
        for block, skip in zip(self.decoder, (stage3, stage2, stage1, stem, inputs)):
            features = block(features, skip)
        return self.head(features)
