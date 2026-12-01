"""Read the cohort index and published study tables for the dashboard."""

import csv
import json
import logging
import math
from collections import Counter, defaultdict
from itertools import product

LOGGER = logging.getLogger(__name__)
PROTOCOLS = ("A", "B", "B_matched", "C")
MODELS = ("unet", "resnet_unet", "attention_unet")
READ_ERRORS = (OSError, ValueError, KeyError, TypeError, csv.Error)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def index_directory(results, dataset):
    if dataset == "real":
        return results / "real" / "index"
    indexes = sorted((results / "synthetic" / "splits").glob("*/sites.csv"))
    if not indexes:
        raise FileNotFoundError("Synthetic cohort index is pending")
    return indexes[0].parent


def _bool(value):
    return {"true": True, "false": False}[value.lower()]


def _number(value):
    n = float(value)
    require(math.isfinite(n), "Nonfinite report value")
    return n


def _unit(value):
    n = _number(value)
    require(0 <= n <= 1, "Value outside unit interval")
    return n


def _count(value):
    n = int(value)
    require(n >= 0, "Negative count")
    return n


def _optional_unit(value):
    return _unit(value) if value else None


def _table(path, fields, *, dataset=None, defaults=None):
    defaults = defaults or {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        headers = reader.fieldnames or []
        require(len(set(headers)) == len(headers) and fields.keys() <= set(headers) | defaults.keys(),
                f"Incomplete columns in {path.name}")
        rows = []
        for row in reader:
            require(None not in row and None not in row.values(), f"Incomplete row in {path.name}")
            require(dataset is None or row.get("dataset") == dataset, "Unexpected cohort")
            row = defaults | row
            rows.append({key: convert(row[key]) for key, convert in fields.items()})
    require(rows, f"Empty table {path.name}")
    return rows


def _unique(rows, *keys):
    identities = {tuple(row[k] for k in keys) for row in rows}
    require(len(identities) == len(rows), "Duplicate table rows")
    return identities


def _meta(log):
    return {key: log.get(key) for key in ("date_utc", "git_hash", "git_dirty", "seed")}


def _json(path):
    value = json.loads(path.read_text(encoding="utf-8-sig"))
    require(isinstance(value, dict) and isinstance(value.get("config"), dict), "Invalid run manifest")
    return value


def _index(results, dataset):
    directory = index_directory(results, dataset)
    log = _json(directory / "run.json")
    require(log.get("dataset", dataset) == dataset, "Index cohort mismatch")
    sites = _table(directory / "sites.csv", {
        "site": str, "n_patients": _count, "n_slices": _count, "low_n": _bool,
    })
    _unique(sites, "site")
    require(all(s["site"] and 0 < s["n_patients"] <= s["n_slices"] for s in sites), "Invalid index counts")
    slices = _table(directory / "index.csv", {"site": str, "patient": str, "slice": _count})
    _unique(slices, "patient", "slice")
    patients = defaultdict(set)
    for row in slices:
        patients[row["site"]].add(row["patient"])
    slice_counts = Counter(r["site"] for r in slices)
    require(set(patients) == {s["site"] for s in sites} and all(
        s["n_patients"] == len(patients[s["site"]]) and s["n_slices"] == slice_counts[s["site"]] for s in sites
    ), "Index and site table disagree")
    counts = {k: sum(s[k] for s in sites) for k in ("n_patients", "n_slices")}
    if log.get("config", {}).get("strict"):
        require(counts["n_patients"] == log["config"]["expected_patients"] and
                counts["n_slices"] == log["config"]["expected_pairs"], "Incomplete strict index")
    return {**counts, "sites": sites, "meta": _meta(log)}


def _report(root, dataset):
    log = _json(root / "report.json")
    require(log["dataset"] == dataset, "Report cohort mismatch")
    models = log["models"]
    require(models and set(models) <= set(MODELS) and len(set(models)) == len(models), "Invalid report models")
    paths = ("metrics_comparison.csv", "tables/protocol_contrasts.csv", "tables/site_c_intervals.csv")
    require(set(paths) <= set(log["files"]), "Unpublished report tables")
    metrics = _table(root / paths[0], {
        "protocol": str, "model": str, "n_patients": _count, "n_seeds": _count,
        "mean_patient_dice": _unit, "tumor_positive_slice_dice": _optional_unit, "empty_slice_fp_rate": _optional_unit,
    }, dataset=dataset)
    require(_unique(metrics, "model", "protocol") == set(product(models, PROTOCOLS)), "Incomplete staircase")
    require(all(r["n_patients"] == log["patients"] and r["n_seeds"] > 0 for r in metrics), "Incomplete cohort")
    contrasts = _table(root / paths[1], {
        "model": str, "protocol_left": str, "protocol_right": str, "mean_difference": _number,
        "ci_low": _number, "ci_high": _number, "confidence_level": _unit, "p_value": _unit, "p_holm": _unit,
        "n_matched": _count, "alternative": str,
    }, dataset=dataset)
    pairs = _unique(contrasts, "model", "protocol_left", "protocol_right")
    for model in models:
        for left, right in zip(PROTOCOLS, PROTOCOLS[1:]):
            require(((model, left, right) in pairs) != ((model, right, left) in pairs), "Missing or ambiguous contrast")
    require(all(r["alternative"] == "two-sided" and
                -1 <= r["ci_low"] <= r["ci_high"] <= 1 and -1 <= r["mean_difference"] <= 1 and
                0 < r["confidence_level"] < 1 and r["p_holm"] >= r["p_value"] for r in contrasts),
            "Unsupported paired interval")
    sites = _table(root / paths[2], {
        "model": str, "site": str, "protocol": str, "low_n": _bool, "n_patients": _count,
        "mean_patient_dice": _unit, "ci_low": _optional_unit, "ci_high": _optional_unit, "confidence_level": _unit,
    }, dataset=dataset)
    _unique(sites, "model", "site")
    require(all(r["protocol"] == "C" and r["model"] in models and r["n_patients"] > 0 and
                (r["ci_low"] is None and r["ci_high"] is None if r["low_n"] else
                 r["ci_low"] is not None and r["ci_high"] is not None and r["ci_low"] <= r["ci_high"])
                for r in sites), "Incomplete site scores")
    for model in models:
        require(sum(r["n_patients"] for r in sites if r["model"] == model) == log["patients"], "Incomplete site scores")
    verification = log.get("cohort_verification") or {}
    require(isinstance(verification, dict) and isinstance(log.get("presets"), list), "Invalid report manifest")
    return {"metrics": metrics, "contrasts": contrasts, "sites": sites, "models": models,
            "meta": {**_meta(log), "presets": log["presets"], "normalization": log["config"].get("normalization"),
                     "verification": {k: verification.get(k) for k in
                                      ("manifest_verified", "legacy_signature_verified", "legacy_counts_only",
                                       "current_dataset_sha256")}}}


def _audit(root, dataset):
    directory = root / "tables"
    log = _json(directory / "shortcut_audit_run.json")
    require(log["dataset"] == dataset, "Audit cohort mismatch")
    # Older single-classifier runs record its name only in the run manifest.
    defaults = {}
    if isinstance(log["config"].get("classifier"), str):
        defaults["classifier"] = log["config"]["classifier"].replace(" ", "_")
    rows = _table(directory / "shortcut_audit.csv", {
        "classifier": str, "seed": _count, "region": str, "normalization": str, "chance": _unit,
        "balanced_accuracy": _unit, "p_holm": _unit, "n_patients": _count,
    }, dataset=dataset, defaults=defaults)
    sites = _table(directory / "shortcut_sites.csv", {
        "site": str, "eligible": _bool, "n_patients": _count, "low_n": _bool,
    }, dataset=dataset)
    _unique(sites, "site")
    keys = _unique(rows, "classifier", "seed", "region", "normalization")
    seeds = log["seed"] if isinstance(log["seed"], list) else [log["seed"]]
    eligible = [site for site in sites if site["eligible"]]
    require(eligible and all(math.isclose(r["chance"], 1 / len(eligible)) and
                             r["n_patients"] == sum(s["n_patients"] for s in eligible) for r in rows),
            "Audit baseline disagrees with its site table")
    conditions = set(product(("full", "tumor_zeroed"), ("raw", "per_slice", "per_patient")))
    conditions.add(("mask_only", "none"))
    classifiers = log["config"].get("classifiers") or [defaults.get("classifier")]
    require(keys == {(c, s, region, norm) for c in classifiers for s in seeds for region, norm in conditions},
            "Incomplete shortcut audit")
    return {"rows": rows, "sites": sites, "meta": _meta(log)}


def study_details(results, dataset):
    root = results if dataset == "real" else results / "synthetic"
    response = {"dataset": dataset}
    for name, load, directory in (("index", _index, results), ("report", _report, root), ("audit", _audit, root)):
        try:
            section = load(directory, dataset)
            index = response.get("index")
            if index and name != "index":
                indexed_sites = {(s["site"], s["n_patients"], s["low_n"]) for s in index["sites"]}
                require({(s["site"], s["n_patients"], s["low_n"]) for s in section["sites"]} == indexed_sites,
                        "Published sites disagree with the cohort index")
            response[name] = section
        except FileNotFoundError:
            response[name] = None
        except READ_ERRORS as exc:
            LOGGER.info("Dashboard %s is incomplete: %s", name, exc)
            response[name] = None
    return response
