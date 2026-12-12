"""python -B -m unittest scripts.test_export_scientific_charts"""
import csv
import io
import unittest
from copy import deepcopy
from scripts.export_scientific_charts import contrasts, sizes, patients, validate_history


def bundle(row):
    data = io.StringIO()
    writer = csv.DictWriter(data, fieldnames=row)
    writer.writeheader()
    writer.writerow(row)
    return data.getvalue().encode()


class ExportValidation(unittest.TestCase):
    def setUp(self):
        self.log = dict(status="complete", demo=False, model_name="model", protocol="C", seed=1, fold=0,
                        config={"dataset": "real", "training": {"epochs": 2}}, fold_summary={"fold": 0},
                        history=[dict(epoch=1, train_loss=1.2, validation_positive_dice=.5, threshold=.3),
                                 dict(epoch=2, train_loss=.9, validation_positive_dice=.4, threshold=.5)],
                        best_epoch=1, best_validation_positive_dice=.5, threshold=.3)
        self.split = dict(patients=[["P", "FG"]], slices=[[0, 1]], replay={"config": {"min_patients_per_site": 2}})
        self.meta = dict(seed=1, nPatients=1)
        self.groups = {("unet", "C"): {"P": .5}}
        self.row = dict(model="unet", protocol="C", site="FG", patient="P", dataset="real", tp=2, fp=1, fn=3,
                        n_slices=1, seed=1, dice=.5)

    def run_history(self, log):
        return validate_history(log, "model", "C", 0, 1, {"fold": 0}, self.log["config"])

    def test_best_is_validation_not_training(self):
        self.assertEqual(self.run_history(self.log)["best"], 1)
        for change in (dict(best_epoch=2), dict(best_epoch=0), dict(demo=True), dict(fold=1),
                       dict(seed=2), dict(fold_summary={}), dict(history=[]), dict(protocol="A")):
            with self.subTest(change=change), self.assertRaises(AssertionError):
                self.run_history(dict(self.log, **change))

    def test_epoch_validation(self):
        for key, value in (("epoch", 3), ("train_loss", float("nan")), ("train_loss", -1),
                           ("validation_positive_dice", 1.05), ("validation_positive_dice", False)):
            log = deepcopy(self.log)
            log["history"][1][key] = value
            with self.subTest(key=key), self.assertRaises(AssertionError):
                self.run_history(log)

    def test_pixels_and_identity(self):
        result = sizes(bundle(self.row), self.split, self.meta, self.groups)
        self.assertEqual(result[0]["size"], self.row["tp"] + self.row["fn"])
        for key, value in (("site", "EZ"), ("patient", "Q"), ("seed", 2), ("dice", .2), ("tp", 10),
                           ("fp", -1), ("fn", 1.5), ("n_slices", 2)):
            with self.subTest(key=key), self.assertRaises(AssertionError):
                sizes(bundle({**self.row, key: value}), self.split, self.meta, self.groups)

    def test_reference_size_must_be_stable(self):
        other = dict(self.row, protocol="B", tp=4, fp=2, fn=6)
        data = bundle(self.row) + bundle(other).splitlines(keepends=True)[1]
        with self.assertRaisesRegex(AssertionError, "reference size changed"):
            sizes(data, self.split, self.meta, {**self.groups, ("unet", "B"): {"P": .5}})

    def test_duplicate_missing_and_mismatched_metrics(self):
        row = dict(self.row, n_seeds=1, n_empty_slices=0, n_positive_slices=1, low_n="True", iou=1/3)
        data = bundle(row)
        for bad, msg in ((data, "coverage"), (data + data.splitlines(keepends=True)[1], "duplicate"),
                         (bundle(dict(row, iou=.7)), "Dice and IoU")):
            with self.assertRaisesRegex(AssertionError, msg):
                patients(bad, self.split, self.meta)

    def test_no_family_no_plot(self):
        report = {"config": {"statistics": {}}}
        with self.assertRaisesRegex(AssertionError, "Holm family"):
            contrasts(b"protocol_left,protocol_right\n", self.groups, report, self.meta)
