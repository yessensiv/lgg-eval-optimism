"""Mean binary cross-entropy plus per-slice soft Dice loss."""

import torch
from torch.nn import functional as F


def bce_dice_loss(logits, targets):
    if logits.ndim != 4 or logits.shape[1] != 1 or logits.shape != targets.shape:
        raise ValueError("Expected matching logits and targets of shape (N, 1, H, W)")
    # Accumulate in float32 even when convolutions use automatic mixed precision.
    logits = logits.float()
    targets = targets.float()
    bce = F.binary_cross_entropy_with_logits(logits, targets)
    probabilities = torch.sigmoid(logits).flatten(1)
    targets = targets.flatten(1)
    intersection = (probabilities * targets).sum(1)
    denominator = probabilities.sum(1) + targets.sum(1)
    epsilon = 1e-6
    dice = (2 * intersection + epsilon) / (denominator + epsilon)
    return bce + (1 - dice).mean()
