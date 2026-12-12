"""python -B -m unittest scripts.test_export_architecture_trace"""
import copy
import json
import os
import sys
import unittest
from pathlib import Path

if __package__:
    from . import export_architecture_trace as arch
else:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import export_architecture_trace as arch


class TestTrace(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads(arch.MANIFEST.read_bytes())
        cls.saved = json.loads(arch.OUTPUT.read_bytes())

    def test_forward_reproduces_export(self):
        root = Path(os.environ.get("LGG_TRACE_ROOT", r"C:\Projects\lgg-eval-optimism"))
        if not (root / "ml/models/__init__.py").is_file():
            self.skipTest("Set LGG_TRACE_ROOT to a checkout containing ml/models")
        before = set(sys.modules)
        self.assertEqual(arch.export(root), self.saved)
        self.assertFalse(any(k.startswith("_lgg_readonly_models") for k in set(sys.modules)-before))

    def test_exact_counts_provenance_and_boundaries(self):
        self.assertEqual(self.saved["manifestSha256"], arch.sha(arch.MANIFEST))
        self.assertEqual(self.saved["reportSha256"], self.manifest["reportSha256"])
        self.assertEqual(self.saved["input"], [1, 3, 256, 256])
        for name, row in self.saved["models"].items():
            rec = self.manifest["models"][name]
            arch.validate(name, row, rec)
            self.assertEqual(sum(s["parameters"] for s in row["stages"]), arch.EXPECTED[name])
            self.assertEqual(row["seed"], rec["seeds"][0])
            self.assertEqual(row["encoderWeightsUsed"], rec["encoderWeightsUsed"])
            self.assertEqual(row["stages"][-1]["output"], [1, 256, 256])

    def test_non_integer_or_wrong_total_rejected(self):
        for name, row in self.saved["models"].items():
            for value in (row["total"] + 1, float(row["total"])):
                with self.assertRaisesRegex(ValueError, "parameter mismatch"):
                    arch.validate(name, row, dict(self.manifest["models"][name], total=value))

    def test_wrong_skip_stage_and_shape_rejected(self):
        for name in arch.NAMES:
            def reject(change):
                row = copy.deepcopy(self.saved["models"][name])
                change(row)
                with self.assertRaises(ValueError):
                    arch.validate(name, row, self.manifest["models"][name])
            reject(lambda d: d["skips"][0].update(source="I"))
            reject(lambda d: d["stages"][1].update(parameters=1))
            reject(lambda d: d["stages"][-1].update(output=[1, 128, 128]))
            reject(lambda d: d["stages"][-2].update(merged=[1, 256, 256]))
            reject(lambda d: d["stages"][2]["inputs"][0].update(shape=[1, 1, 1]))
            reject(lambda d: d["stages"].pop(1))

    def test_attention_paths_and_native_input_skip(self):
        for name, row in self.saved["models"].items():
            stages = {s["id"]: s for s in row["stages"]}
            for edge in row["skips"]:
                self.assertEqual(stages[edge["source"]]["output"], stages[edge["skip"]]["output"])
                self.assertEqual(bool(edge["gate"]), name == "attention_unet")
                if edge["gate"]:
                    gate = stages[edge["gate"]]
                    self.assertEqual(gate["inputs"][0]["source"], edge["skip"])
                    self.assertGreater(gate["parameters"], 0)
            self.assertEqual(row["skips"][-1]["source"], "I" if name == "resnet_unet" else "E1")


if __name__ == "__main__":
    unittest.main()
