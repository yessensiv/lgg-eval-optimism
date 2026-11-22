"""Resolve the experiment settings used by planning, model fits and run provenance."""

import platform
from pathlib import Path

MODELS = ("unet", "resnet_unet", "attention_unet")
PRESETS = ("smoke", "quick", "paper_stage1", "paper_stage2")


def resolve_training_workers(config):
    """Return settings for the run signature, checkpoint, log and actual loaders."""
    training = dict(config.get("training", {}))
    workers = training.get("num_workers", 0)
    if type(workers) is not int or workers < 0:
        raise ValueError("training.num_workers must be a nonnegative integer")
    if platform.system() == "Windows" and workers:
        training["num_workers_requested"] = workers
        workers = 0
    training["num_workers"] = workers
    return {**config, "training": training}


def load_study_config(path, preset=None):
    import yaml

    config = resolve_training_workers(yaml.safe_load(Path(path).read_text(encoding="utf-8")))
    if config["normalization"] not in ("per_slice", "per_patient"):
        raise ValueError("Unknown normalization mode")
    if config["primary_model"] not in MODELS:
        raise ValueError("Unknown primary_model")
    seeds = config["seeds"]
    if len(seeds) != 3 or len(set(seeds)) != len(seeds):
        raise ValueError("Provide distinct seeds for paper stage 1 and both extra repeats")
    if preset is not None and preset not in PRESETS:
        raise ValueError(f"Unknown preset {preset!r}")
    config["dataset_seed"] = seeds[0]
    if preset in ("smoke", "quick"):
        smoke = preset == "smoke"
        config["image_size"] = 64 if smoke else 128
        config["training"]["epochs"] = 2 if smoke else 4
        if smoke:
            config["training"].update(
                base_channels=4, batch_size=8, num_workers=0, num_threads=2,
                encoder_weights=None, amp=False,
            )
    elif preset in ("paper_stage1", "paper_stage2"):
        config["image_size"] = 256
    return config
