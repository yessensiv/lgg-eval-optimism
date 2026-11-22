"""U-Net with a learned spatial attention coefficient on each skip connection."""

import torch
from torch import nn

from .unet import UNet


class AttentionGate(nn.Module):
    def __init__(self, skip_channels, decoder_channels):
        super().__init__()
        hidden = max(1, min(skip_channels, decoder_channels) // 2)
        self.skip_projection = nn.Conv2d(skip_channels, hidden, 1)
        self.decoder_projection = nn.Conv2d(decoder_channels, hidden, 1)
        self.score = nn.Conv2d(hidden, 1, 1)

    def forward(self, skip, decoder):
        combined = self.skip_projection(skip) + self.decoder_projection(decoder)
        coefficients = torch.sigmoid(self.score(torch.relu(combined)))
        return skip * coefficients


class AttentionUNet(UNet):
    def __init__(self, base_channels=24):
        super().__init__(base_channels, gate_factory=AttentionGate)
