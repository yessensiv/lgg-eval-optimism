"""Recompute tables, contrasts and figures from completed out-of-fold predictions."""

import argparse
import json
import tempfile
from pathlib import Path

from ml.provenance import ROOT, exclusive_run, write_run_log
from ml.report_data import load_oof
from ml.report_metrics import summarize
from ml.report_plots import plot_report
from ml.report_stats import paired_comparisons, site_intervals
from ml.run_protocols import prepare_index
from ml.training_config import MODELS, PRESETS, load_study_config


def _check_preset_coverage(raw, config, presets, model):
    """A whole omitted seed or architecture leaves no folds for load_oof to check."""
    expected = set()
    for preset in presets:
        models = (config["primary_model"],) if preset == "paper_stage2" else MODELS
        seeds = config["seeds"][1:] if preset == "paper_stage2" else config["seeds"][:1]
        expected.update(
            (preset, name, seed)
            for name in models if model is None or model == name
            for seed in seeds
        )
    actual = set(raw[["preset", "model", "seed"]].drop_duplicates().itertuples(index=False, name=None))
    if not expected or actual != expected:
        raise ValueError(
            "Incomplete or unexpected preset/model/seed coverage. "
            f"Missing {sorted(expected - actual)}. Unexpected {sorted(actual - expected)}."
        )


def report(*, config_path, data, presets=None, model=None, output=None):
    config = load_study_config(config_path)
    results = ROOT / config["paths"]["results"]
    runs = results / data / "runs"
    if not presets:
        if data == "synthetic":
            presets = ["smoke"]
        else:
            presets = ["paper_stage1"]
            if (runs / "paper_stage2").is_dir():
                presets.append("paper_stage2")
    if len(set(presets)) != len(presets):
        raise ValueError("Each preset can appear only once")
    if data == "synthetic" and presets != ["smoke"]:
        raise ValueError("Synthetic reporting requires smoke runs")
    if data == "real" and ("smoke" in presets or ("quick" in presets and len(presets) != 1)):
        raise ValueError("Use quick alone or paper stages together for real reports")
    if output is None and data == "real" and (model is not None or "paper_stage1" not in presets):
        output = results / "real" / "reports" / ("+".join(presets)) / (model or "all")
    output = Path(output) if output else (results / "synthetic" if data == "synthetic" else results)
    if data == "synthetic" and output.resolve() == results.resolve():
        raise ValueError("The real results root is reserved for real-data reports")

    roots = [runs / preset for preset in presets]
    for directory in roots:
        if not directory.is_dir():
            raise FileNotFoundError(f"Missing completed training runs at {directory}")
    index = prepare_index(config, data)
    raw, samples = load_oof(roots, index, dataset=data, model=model)
    _check_preset_coverage(raw, config, presets, model)
    tables = summarize(raw)
    seed = config["seeds"][0]
    comparisons = paired_comparisons(
        tables["patients"], seed=seed, resamples=config["statistics"]["bootstrap_resamples"]
    )
    tables["protocol_contrasts"] = comparisons
    tables["site_c_intervals"] = site_intervals(
        tables["patients"], seed=seed, resamples=config["statistics"]["bootstrap_resamples"]
    )
    output.mkdir(parents=True, exist_ok=True)
    with exclusive_run(output / ".report.lock"):
        with tempfile.TemporaryDirectory(dir=output, prefix=".report-") as tmp:
            staging = Path(tmp)
            (staging / "tables").mkdir()
            for name, table in tables.items():
                table.assign(dataset=data).to_csv(staging / "tables" / f"{name}.csv", index=False)
            tables["metrics_comparison"].assign(dataset=data).to_csv(
                staging / "metrics_comparison.csv", index=False
            )
            (staging / "plots").mkdir()
            figures = plot_report(tables, samples, staging / "plots", dataset=data)
            files = [p.relative_to(staging).as_posix() for p in staging.rglob("*") if p.is_file()]
            write_run_log(
                staging / "report.json", seed=seed, config=config, dataset=data,
                presets=presets, selected_model=model, models=sorted(raw["model"].unique()),
                input_directories=roots, prediction_rows=len(raw),
                cohort_verification=raw.attrs.get("cohort_verification"),
                patients=int(raw["patient"].nunique()), files=sorted(files),
                figures=[Path(path).name for path in figures],
                usage="Out-of-fold evaluation study. Demo checkpoints are fitted separately.",
            )
            for relative in [*sorted(files), "report.json"]:
                destination = output / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                (staging / relative).replace(destination)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=ROOT / "configs/config.yaml")
    parser.add_argument("--data", choices=("real", "synthetic"), default="real")
    parser.add_argument("--preset", nargs="+", choices=PRESETS)
    parser.add_argument("--model", choices=MODELS)
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()
    output = report(config_path=args.config, data=args.data, presets=args.preset,
                    model=args.model, output=args.output_dir)
    manifest = json.loads((output / "report.json").read_text(encoding="utf-8"))
    print(f"Reported {manifest['prediction_rows']} held-out predictions for "
          f"{manifest['patients']} {args.data} patients in {output}.")


if __name__ == "__main__":
    main()
