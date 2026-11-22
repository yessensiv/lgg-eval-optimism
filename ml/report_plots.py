"""Study figures from seed-averaged patient scores and saved native-resolution masks."""

import os
from itertools import cycle
from pathlib import Path

import numpy as np
from PIL import Image

from ml.provenance import ROOT

PROTOCOLS = ("A", "B", "C", "B_matched")
STUDY_MODELS = ("unet", "resnet_unet", "attention_unet")
MODEL_LABELS = {
    "unet": "U-Net", "resnet_unet": "ResNet34 U-Net", "attention_unet": "Attention U-Net",
}
COLORS = ("#21618d", "#ba4a00", "#14806a", "#77559a")
PROTOCOL_LABELS = {"A": "A · slices", "B": "B · patients", "C": "C · sites"}


def _score_axis(axis, *, vertical=True):
    limits = axis.set_ylim if vertical else axis.set_xlim
    limits(0, 1.02)
    axis.grid(axis="y" if vertical else "x", color="#d6dee3", linewidth=0.7)
    axis.set_axisbelow(True)
    axis.spines[["top", "right"]].set_visible(False)


def _ladder(plt, patients, models, title):
    means = patients.groupby(["model", "protocol"])["dice"].mean()
    fig, (ladder, control) = plt.subplots(
        1, 2, figsize=(9, 5), sharey=True, gridspec_kw={"width_ratios": [3, 1]},
        layout="constrained",
    )
    fig.suptitle(f"{title} | Mean patient Dice", fontsize=16, fontweight="bold")
    colors = cycle(COLORS)
    for position, model in enumerate(models):
        color = next(colors)
        model_scores = means.loc[model]
        ladder.plot(
            range(3), model_scores.reindex(PROTOCOLS[:3]), color=color, marker="o",
            linewidth=2, label=MODEL_LABELS.get(model, model), markersize=7,
        )
        offset = (position - (len(models) - 1) / 2) * 0.13
        control.plot(offset, model_scores["B_matched"], marker="o", color=color, markersize=8)
    ladder.set_title("Evaluation protocols")
    ladder.set_ylabel("Mean of per-patient pooled Dice")
    ladder.set_xticks(range(3), [PROTOCOL_LABELS[p] for p in PROTOCOLS[:3]])
    ladder.set_xlim(-0.2, 2.2)
    ladder.legend(loc="best", frameon=True)
    control.set_title("Size-matched control")
    control.set_xticks([0], ["B_matched"])
    control.set_xlim(-0.5, 0.5)
    for axis in (ladder, control):
        _score_axis(axis)
    return fig


def _institutions(plt, patients, models, title):
    site_data = patients.loc[patients.protocol == "C"]
    sizes = site_data.groupby("site")["patient"].nunique().sort_index()
    flags = site_data.groupby("site")["low_n"].first()
    sites = sizes.index.tolist()
    fig, axis = plt.subplots(
        figsize=(9, max(4, 2.2 + len(sites) * 0.55)), layout="constrained",
    )
    positions = np.arange(len(sites))
    width = 0.8 / len(models)
    for number, (model, color) in enumerate(zip(models, cycle(COLORS))):
        scores = site_data[site_data.model == model].groupby("site")["dice"].mean().reindex(sites)
        bars = axis.barh(
            positions + width * (number - (len(models) - 1) / 2), scores, height=width * 0.88,
            color=color, edgecolor="#ffffff", linewidth=0.6, label=MODEL_LABELS.get(model, model),
        )
        for site, bar in zip(sites, bars):
            if flags.loc[site]:
                bar.set_hatch("////")
    axis.set_yticks(positions, [f"{s}  (n={sizes.loc[s]})" for s in sites])
    axis.invert_yaxis()
    axis.set_xlabel("Mean of per-patient pooled Dice")
    axis.set_ylabel("Held-out site (patients)")
    axis.set_title(f"{title} | Protocol C by institution", fontsize=15, fontweight="bold")
    handles, labels = axis.get_legend_handles_labels()
    if flags.any():
        from matplotlib.patches import Patch

        handles.append(Patch(facecolor="#69788a", edgecolor="white", hatch="////"))
        labels.append("Low patient count")
    axis.legend(handles, labels, loc="upper center", bbox_to_anchor=(0.5, -0.13),
                ncol=min(len(labels), 4), frameon=False)
    _score_axis(axis, vertical=False)
    return fig


def _distributions(plt, patients, models, title):
    fig, axes = plt.subplots(
        1, len(models), squeeze=False, sharex=True, sharey=True,
        figsize=(max(6, len(models) * 3.4), 4.5), layout="constrained",
    )
    fig.suptitle(f"{title} | Distribution of patient Dice", fontsize=15, fontweight="bold")
    for axis, model in zip(axes[0], models):
        frame = patients[patients.model == model]
        for protocol, color, style in zip(PROTOCOLS, COLORS, ("-", "--", "-.", ":")):
            values = np.sort(frame.loc[frame.protocol == protocol, "dice"].to_numpy())
            cumulative = np.arange(1, len(values) + 1) / len(values)
            axis.step(
                np.r_[0, values, 1], np.r_[0, cumulative, 1], where="post", color=color,
                linestyle=style, linewidth=2, label=protocol,
            )
        axis.set_title(MODEL_LABELS.get(model, model))
        axis.set_xlabel("Per-patient pooled Dice")
        axis.set_xlim(0, 1)
        _score_axis(axis)
    axes[0, 0].set_ylabel("Fraction of patients at or below Dice")
    axes[0, -1].legend(loc="best", frameon=True)
    return fig


def _read_native(path):
    with Image.open(path) as image:
        return np.array(image)


def _binary_mask(path, shape):
    mask = _read_native(path)
    if mask.shape != shape or not np.isin(mask, [0, 1, 255]).all():
        raise ValueError(f"Expected native {shape} binary mask in {path}")
    return mask != 0


def _grid_data(samples, protocol, models):
    frame = samples.loc[samples.protocol == protocol]
    available = [
        set(frame.loc[frame.model == model, ["seed", "fold"]].itertuples(index=False, name=None))
        for model in models
    ]
    shared = set.intersection(*available)
    if not shared:
        raise ValueError(f"No shared seed/fold with saved predictions for {protocol}")
    seed, fold = min(shared)
    frame = frame[(frame.seed == seed) & (frame.fold == fold)]
    key = ["patient", "site", "slice"]
    by_model = {m: frame.loc[frame.model == m].set_index(key).sort_index() for m in models}
    first = by_model[models[0]]
    aligned = all(part.index.equals(first.index) for part in by_model.values())
    if first.index.has_duplicates or not aligned:
        raise ValueError(f"Saved prediction examples disagree across models for {protocol}")
    rows = []
    for identifier, row in first.iterrows():
        image = _read_native(row.img_path)
        if image.ndim != 3 or image.shape[-1] != 3:
            raise ValueError(f"Expected a three-channel native TIFF in {row.img_path}")
        flair = image[..., 1]
        truth = _binary_mask(row.mask_path, flair.shape)
        predictions = []
        for model in models:
            sample = by_model[model].loc[identifier]
            if (sample.img_path, sample.mask_path) != (row.img_path, row.mask_path):
                raise ValueError(f"Inconsistent source files for saved prediction {identifier}")
            predictions.append(_binary_mask(sample.prediction_path, flair.shape))
        rows.append((identifier, flair, truth, predictions))
    return seed, fold, rows


def _prediction_grid(plt, samples, protocol, models, title, dataset):
    seed, fold, rows = _grid_data(samples, protocol, models)
    titles = [
        "Synthetic channel 2" if dataset == "synthetic" else "FLAIR",
        "Reference mask", *[MODEL_LABELS.get(m, m) for m in models],
    ]
    fig, axes = plt.subplots(
        len(rows), len(titles), squeeze=False, figsize=(len(titles) * 2.6, len(rows) * 2.9 + 1),
        layout="constrained",
    )
    fig.suptitle(
        f"{title} | Held-out examples · {protocol}\nSeed {seed} · fold {fold}",
        fontsize=15, fontweight="bold",
    )
    for axis, label in zip(axes[0], titles):
        axis.set_title(label, fontsize=11)
    for axes_row, (identifier, flair, truth, predictions) in zip(axes, rows):
        patient, _, number = identifier
        axes_row[0].set_xlabel(f"{patient} · slice {number}", fontsize=9)
        for axis, pixels in zip(axes_row, [flair, truth, *predictions]):
            kwargs = {"vmin": 0, "vmax": 1} if pixels.dtype == np.bool_ else {}
            axis.imshow(pixels, cmap="gray", interpolation="nearest", **kwargs)
            axis.set(xticks=[], yticks=[])
            axis.spines[:].set_visible(False)
    return fig


def plot_report(tables, samples, output_dir, *, dataset):
    """Write PNGs under output_dir, using one input score per patient after seed averaging."""
    if dataset not in ("real", "synthetic"):
        raise ValueError("dataset must be 'real' or 'synthetic'")
    patients = tables["patients"]
    keys = ["model", "protocol", "patient"]
    if patients.empty or patients.duplicated(keys).any():
        raise ValueError("Provide one seed-averaged row per model, protocol and patient")
    if patients[[*keys, "site", "dice", "low_n"]].isna().any().any():
        raise ValueError("Missing values in patient score table")
    if not patients.dice.between(0, 1).all():
        raise ValueError("Patient Dice must be in [0, 1]")
    if not patients.low_n.map(lambda v: isinstance(v, (bool, np.bool_))).all():
        raise ValueError("low_n must be a boolean")
    if patients.groupby("site").low_n.nunique().gt(1).any():
        raise ValueError("Inconsistent real-site low_n flags")
    present = set(patients.model)
    models = [m for m in STUDY_MODELS if m in present] + sorted(present.difference(STUDY_MODELS))
    for model in models:
        if set(patients.loc[patients.model == model, "protocol"]) != set(PROTOCOLS):
            raise ValueError(f"Missing or unexpected protocol for model {model}")
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault("MPLCONFIGDIR", str(ROOT / ".venv" / "matplotlib"))
    import matplotlib

    matplotlib.use("Agg")
    from matplotlib import pyplot as plt

    title = "Synthetic cohort" if dataset == "synthetic" else "LGG MRI cohort"
    paths = []

    def save(fig, filename):
        path = output / filename
        try:
            label = fig.get_suptitle() or fig.axes[0].get_title()
            fig.savefig(path, dpi=150, metadata={"Title": label})
        finally:
            plt.close(fig)
        paths.append(path)

    with plt.rc_context({"font.size": 10, "axes.labelsize": 10, "figure.facecolor": "white"}):
        save(_ladder(plt, patients, models, title), "ladder.png")
        save(_institutions(plt, patients, models, title), "institution_c.png")
        save(_distributions(plt, patients, models, title), "patient_distributions.png")
        for protocol in PROTOCOLS:
            figure = _prediction_grid(plt, samples, protocol, models, title, dataset)
            save(figure, f"prediction_grid_{protocol}.png")
    return paths
