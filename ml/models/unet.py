"""Four-resolution U-Net with a single output logit per input pixel."""

import torch
from torch import nn
from torch.nn import functional as F


class DoubleConv(nn.Sequential):
    def __init__(self, in_channels: int, out_channels: int):
        super().__init__(
            nn.Conv2d(in_channels, out_channels, 3, padding=1, bias=False),
            nn.GroupNorm(1, out_channels),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False),
            nn.GroupNorm(1, out_channels),
            nn.ReLU(inplace=True),
        )


class DecoderBlock(nn.Module):
    def __init__(self, in_channels, skip_channels, out_channels, gate_factory=None):
        super().__init__()
        self.project = nn.Conv2d(in_channels, out_channels, 1)
        self.gate = gate_factory(skip_channels, out_channels) if gate_factory else None
        self.fuse = DoubleConv(out_channels + skip_channels, out_channels)

    def forward(self, decoder, skip):
        decoder = self.project(decoder)
        # Nearest-neighbor preserves odd skip sizes and supports deterministic CUDA backward.
        decoder = F.interpolate(decoder, size=skip.shape[-2:], mode="nearest")
        if self.gate is not None:
            skip = self.gate(skip, decoder)
        return self.fuse(torch.cat((decoder, skip), dim=1))


class UNet(nn.Module):
    def __init__(self, base_channels=24, *, gate_factory=None):
        super().__init__()
        widths = [base_channels * factor for factor in (1, 2, 4, 8, 16)]
        self.encoder = nn.ModuleList(
            DoubleConv(before, after) for before, after in zip([3, *widths[:-1]], widths)
        )
        self.pool = nn.MaxPool2d(2, ceil_mode=True)
        self.decoder = nn.ModuleList(
            DecoderBlock(widths[level], widths[level - 1], widths[level - 1], gate_factory)
            for level in range(len(widths) - 1, 0, -1)
        )
        self.head = nn.Conv2d(widths[0], 1, 1)

    def forward(self, inputs):
        skips = []
        features = inputs
        for level, block in enumerate(self.encoder):
            if level:
                features = self.pool(features)
            features = block(features)
            skips.append(features)
        for block, skip in zip(self.decoder, reversed(skips[:-1])):
            features = block(features, skip)
        return self.head(features)
