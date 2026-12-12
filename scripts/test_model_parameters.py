"""Regression tests for publication counts and checkpoint integrity."""

import hashlib
import tempfile
import unittest
from pathlib import Path

import torch

from ml.models import build_model
from scripts.export_model_parameters import EXPECTED, count_checkpoint, settings


class ParameterCountsTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(dir=Path(__file__).parent)
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.log = {
            "model_name": "unet", "base_channels": 2, "seed": 42, "encoder_weights_used": None,
            "config": {"training": {"encoder_weights": None}},
        }
        with torch.random.fork_rng(devices=[]):
            torch.random.default_generator.manual_seed(self.log["seed"])
            model = build_model("unet", base_channels=2)
        state = model.state_dict()
        path = self.directory / "best.pth"
        torch.save({**self.log, "model_state": state, "architecture": "unet"}, path)
        self.digest = hashlib.sha256(path.read_bytes()).hexdigest()
        self.expected = sum(tensor.numel() for tensor in state.values())

    def test_count_uses_recorded_width_and_reports_reference_mismatch(self):
        result = count_checkpoint(self.directory, self.log, self.digest)
        self.assertEqual(result["trainable"], self.expected)
        self.assertEqual(result["total"], self.expected)
        self.assertEqual(result["expectedTotal"], EXPECTED["unet"])
        self.assertFalse(result["matchesExpected"])

    def test_incompatible_configuration_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "configuration differs"):
            count_checkpoint(self.directory, {**self.log, "base_channels": 3}, self.digest)
        with self.assertRaisesRegex(ValueError, "invalid top-level"):
            settings({**self.log, "base_channels": False})

    def test_changed_checkpoint_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "checksum mismatch"):
            count_checkpoint(self.directory, self.log, "0" * 64)


if __name__ == "__main__":
    unittest.main()
