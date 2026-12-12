"""Export the pinned LGG study to frontend/public/study, without opening source files for writing.

python -B scripts/export_scientific_charts.py --project-root C:\\Projects\\lgg-eval-optimism [--check]
"""
import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
from io import StringIO
import json
import math
from pathlib import Path
import re
from statistics import fmean
from tempfile import NamedTemporaryFile

DEST = Path(__file__).resolve().parents[1] / "frontend/public/study"
MEMBERSHIP = "441204b98494e654ff41d4d0e8e060ab02947e6cac2e3d2392153258b0c65533"
PROTOCOLS = ("A", "B", "B_matched", "C")
MODELS = ("unet", "attention_unet", "resnet_unet")


def require(ok, detail):
    if not ok:
        raise AssertionError(detail)


def number(value, label, upper=1, lower=0):
    require(isinstance(value, (int, float, str)) and not isinstance(value, bool), label)
    value = float(value)
    require(math.isfinite(value) and lower <= value <= upper, f"{label} out of range: {value}")
    return value


def count(value, label):
    require(re.fullmatch("[0-9]+", str(value)) and int(value) < 2**53, f"{label}: {value}")
    return int(value)


def same(a, b, where):
    require(math.isclose(a, b, abs_tol=1e-12, rel_tol=0), f"{where}: {a} != {b}")


def table(data):
    reader = csv.DictReader(StringIO(data.decode("utf-8-sig")), strict=True)
    require(reader.fieldnames and len(set(reader.fieldnames)) == len(reader.fieldnames), "CSV header")
    for r in reader:
        require(None not in r and None not in r.values(), "CSV row width")
        yield r


def read_context(project_root):
    raw = (DEST / "split-membership.json").read_bytes()
    require(sha256(raw).hexdigest() == MEMBERSHIP, "Unexpected split membership digest")
    split = json.loads(raw)
    require(len(split["plans"]) == 1, "Only the evaluated single-seed study is supported")
    plan = split["plans"][0]
    seed = count(plan["seed"], "seed")
    real = project_root.resolve() / "results/real"
    directory = real / split["report"]
    manifest = (directory / "report.json").read_bytes()
    require(sha256(manifest).hexdigest() == split["reportSha256"], "Published manifest digest")
    report = json.loads(manifest)
    verify = report["cohort_verification"]
    require(report["dataset"] == "real" and verify["current_dataset_sha256"] == split["cohortSha256"],
            "Real cohort digest")
    require(sorted(MODELS) == sorted(plan["models"]) == sorted(report["models"]) and
            set(plan["protocols"]) == set(PROTOCOLS), "Model and protocol coverage")
    require(report["patients"] == len(split["patients"]) and report["prediction_rows"] ==
            len(split["slices"]) * len(MODELS) * len(PROTOCOLS) == split["verifiedTestRows"], "Cohort size")
    require(len(report["presets"]) == 1 and re.fullmatch(r"[A-Za-z0-9_-]+", report["presets"][0]), "Preset")
    meta = dict(report=split["report"], state="draft" if split["report"].startswith("draft_") else "published",
                reportSha256=split["reportSha256"], cohortSha256=split["cohortSha256"],
                seed=seed, preset=report["presets"][0], nPatients=report["patients"], nSlices=len(split["slices"]))
    return directory, real / "runs" / meta["preset"], report, split, meta


def validate_history(log, model, protocol, fold, seed, summary, config):
    name = f"{model}/{protocol}/seed_{seed}/fold_{fold}"
    require(log["status"] == "complete" and log["demo"] is False and log["config"]["dataset"] == "real"
            and (log["model_name"], log["protocol"], log["seed"], log["fold"]) == (model, protocol, seed, fold),
            f"{name} run identity")
    require(log["fold_summary"] == summary, f"{name} split mismatch")
    history = log["history"]
    settings = config["training"]
    require(log["config"]["training"] == settings and 1 <= len(history) <= settings["epochs"],
            f"{name} training configuration or epoch count")
    values = []
    for epoch, row in enumerate(history, 1):
        label = f"{name} epoch {epoch}"
        require(count(row["epoch"], label) == epoch, f"{label} numbering")
        values.append([number(row["train_loss"], label + " loss", math.inf),
                       number(row["validation_positive_dice"], label + " validation")])
    best = count(log["best_epoch"], name)
    require(1 <= best <= len(history) and values[best-1][1] == max(pair[1] for pair in values)
            == log["best_validation_positive_dice"] and history[best-1]["threshold"] == log["threshold"],
            f"{name} best validation epoch")
    return dict(model=model, protocol=protocol, fold=fold, best=best, epochs=values)


def summary_for(split, fold):
    summary = dict(fold=fold["fold"], low_n=fold["lowN"], matching_site=fold["matchingSite"])
    for code, key in (("T", "train"), ("V", "val"), ("X", "test")):
        indices = [i for (i, _), role in zip(split["slices"], fold["roles"], strict=True) if role == code]
        summary["n_" + key + "_slices"] = len(indices)
        summary["n_" + key + "_patients"] = len(set(indices))
        summary[key + "_sites"] = sorted({split["patients"][i][1] for i in indices})
    return summary


def histories(base, report, split, meta):
    result = []
    for protocol in PROTOCOLS:
        folds = split["plans"][0]["protocols"][protocol]
        require(len(folds) == report["config"]["k_folds"], "Fold count")
        for i, fold in enumerate(folds):
            require(fold["fold"] == i, "Fold order")
            summary = summary_for(split, fold)
            for model in MODELS:
                path = base / protocol / model / f"seed_{meta['seed']}" / f"fold_{i}" / "run.json"
                raw = path.read_bytes()
                entry = validate_history(json.loads(raw), model, protocol, i, meta["seed"], summary, report["config"])
                result.append(dict(entry, sha256=sha256(raw).hexdigest()))
    require(len(result) == split["verifiedFiles"] == report["cohort_verification"]["manifest_verified"],
            "Run coverage")
    return result

def patients(data, split, meta):
    people = {name: site for name, site in split["patients"]}
    slices = Counter(split["patients"][i][0] for i, _ in split["slices"])
    sites = Counter(people.values())
    groups = {(m, p): {} for m in MODELS for p in PROTOCOLS}
    empty = {}
    for r in table(data):
        model, protocol, patient, site = (r[k] for k in ("model", "protocol", "patient", "site"))
        key = model, protocol
        label = "/".join((*key, patient))
        require(r["dataset"] == "real" and key in groups and patient not in groups[key]
                and people.get(patient) == site and r["n_seeds"] == "1", label + " identity or duplicate")
        low = sites[site] < split["replay"]["config"]["min_patients_per_site"]
        require(r["low_n"] == str(low), label + " low n")
        n, positive, negative = (count(r[k], label) for k in ("n_slices", "n_positive_slices", "n_empty_slices"))
        require(n == slices[patient] == positive + negative and empty.setdefault(patient, negative) == negative,
                label + " inconsistent slice counts")
        dice = number(r["dice"], label)
        iou = number(r["iou"], label)
        same(dice, 2 * iou / (1 + iou), label + " Dice and IoU")
        groups[key][patient] = dice
    for key, values in groups.items():
        require(values.keys() == people.keys(), f"{key} patient coverage")
    require(len(people) == meta["nPatients"], "Patient count")
    # Reference band for the loss note. Only intact training sets can be reconstructed
    # from per-patient empty-slice totals. No extrapolation to partial patients in A.
    fractions = []
    for protocol in ("B", "B_matched", "C"):
        for fold in split["plans"][0]["protocols"][protocol]:
            ids = {split["patients"][idx][0] for (idx, _), role in zip(split["slices"], fold["roles"], strict=True)
                   if role == "T"}
            require(sum(slices[i] for i in ids) == fold["roles"].count("T"), "Partial training patient")
            fractions.append(sum(empty[i] for i in ids) / fold["roles"].count("T"))
    return groups, [min(fractions), max(fractions)]

def sizes(data, split, meta, groups):
    people = dict(split["patients"])
    slices = Counter(split["patients"][idx][0] for idx, _ in split["slices"])
    areas, seen = {}, set()
    for row in table(data):
        patient = row["patient"]
        group = row["model"], row["protocol"]
        key = (*group, patient)
        where = "/".join(key)
        require(group in groups and patient in groups[group] and key not in seen and
                row["dataset"] == "real" and row["site"] == people[patient] and
                count(row["seed"], where) == meta["seed"], where + " seed row identity")
        seen.add(key)
        tp, fp, fn = (count(row[k], where) for k in ("tp", "fp", "fn"))
        require(count(row["n_slices"], where) == slices[patient] and
                0 < tp + fn <= tp + fp + fn <= slices[patient] * 256**2, where + " pixel count")
        same(2 * tp / (2 * tp + fp + fn), number(row["dice"], where), where + " pooled Dice")
        same(number(row["dice"], where), groups[group][patient], where + " patient Dice")
        require(areas.setdefault(patient, tp + fn) == tp + fn, where + " reference size changed")
    require(len(seen) == len(groups) * len(people), "Seed row coverage")
    sites = Counter(people.values())
    return [dict(id=p, site=site, size=areas[p], lowN=sites[site] < split["replay"]["config"]["min_patients_per_site"])
            for p, site in people.items()]


def metrics(data, people, groups, meta):
    series = {}
    for row in table(data):
        key = row["model"], row["protocol"]
        label = "/".join(key)
        require(key in groups and key not in series and row["dataset"] == "real" and row["n_seeds"] == "1"
                and count(row["n_patients"], label) == meta["nPatients"]
                and count(row["n_slices"], label) == meta["nSlices"], label + " metric identity")
        dice = [groups[key][p["id"]] for p in people]
        average = number(row["mean_patient_dice"], label)
        same(fmean(dice), average, label + " patient mean")
        series[key] = dict(model=key[0], protocol=key[1], mean_patient_dice=average, dice=dice)
    require(series.keys() == groups.keys(), "Metric coverage")
    return [series[key] for key in groups]


def contrasts(data, groups, report, meta):
    results, seen = defaultdict(list), set()
    stats = report["config"]["statistics"]
    for row in table(data):
        model, left, right = (row[k] for k in ("model", "protocol_left", "protocol_right"))
        key = (model, *sorted((left, right)))
        label = "/".join(key)
        require(left != right and (model, left) in groups and (model, right) in groups and key not in seen
                and row["dataset"] == "real" and row["unit"] == "patient" and row["alternative"] == "two-sided"
                and row["direction"] == left + " minus " + right and row["ci_method"] == "patient-level percentile bootstrap"
                and count(row["resamples"], label) == stats["bootstrap_resamples"]
                and number(row["confidence_level"], label) == stats["confidence_level"] == .95
                and count(row["seed"], label) == report["seed"], label + " contrast metadata")
        seen.add(key)
        require(all(count(row[k], label) == meta["nPatients"] for k in ("n_matched", "n_left", "n_right"))
                and row["n_left_only"] == row["n_right_only"] == "0", label + " paired coverage")
        fields = {k: number(row[k], label, 1, -1) for k in ("mean_difference", "ci_low", "ci_high")}
        require(fields["ci_low"] <= fields["ci_high"], label + " CI order")
        for k, v in fields.items():
            same(v, number(row["cohort_" + k], label, 1, -1), label + " " + k)
        a, b = groups[model, left], groups[model, right]
        same(fmean(a[p] - b[p] for p in a), fields["mean_difference"], label + " paired difference")
        results[model].append(dict(model=model, protocol_left=left, protocol_right=right, **fields,
                                   p_value=number(row["p_value"], label), p_holm=number(row["p_holm"], label),
                                   confidence_level=stats["confidence_level"],
                                   holm_family_size=count(row["holm_family_size"], label)))
    for model in MODELS:
        family = results[model]
        require(len(family) == 5 and all(r["holm_family_size"] == len(family) for r in family), model + " Holm family")
        adjusted = 0
        for i, r in enumerate(sorted(family, key=lambda x: x["p_value"])):
            adjusted = max(adjusted, min(1, (len(family) - i) * r["p_value"]))
            require(math.isclose(adjusted, r["p_holm"], rel_tol=1e-12, abs_tol=0), model + " Holm correction")
    return [r for model in MODELS for r in results[model]]


def build(project_root):
    directory, base, report, split, meta = read_context(project_root)
    sources = {}

    def read(name):
        path = f"tables/{name}.csv"
        require(path in report["files"], "Unlisted source " + path)
        raw = (directory / path).read_bytes()
        sources[path] = sha256(raw).hexdigest()
        return raw

    groups, band = patients(read("patients"), split, meta)
    people = sizes(read("patient_seed"), split, meta, groups)
    series = metrics(read("metrics_comparison"), people, groups, meta)
    paired = contrasts(read("protocol_contrasts"), groups, report, meta)
    runs = histories(base, report, split, meta)
    return dict(**meta, sources=sources, people=people, series=series, contrasts=paired, runs=runs, emptyBand=band)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-root", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    options = parser.parse_args()
    asset = build(options.project_root)
    payload = (json.dumps(asset, allow_nan=False, separators=(",", ":")) + "\n").encode()
    target = DEST / "scientific-charts.json"
    if options.check:
        require(target.read_bytes() == payload, "Chart asset differs from read-only sources")
    else:
        with NamedTemporaryFile(dir=DEST, delete=False) as f:
            f.write(payload)
        Path(f.name).replace(target)
    print(asset["report"], "seed", asset["seed"], "patients", len(asset["people"]),
          "scores", sum(len(s["dice"]) for s in asset["series"]), "contrasts", len(asset["contrasts"]),
          "runs", len(asset["runs"]), "epochs", sum(len(r["epochs"]) for r in asset["runs"]))
    print("SHA-256", sha256(payload).hexdigest())


if __name__ == "__main__":
    main()
