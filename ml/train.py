"""Train one segmentation model and evaluate its selected checkpoint once."""

import csv
import json
import os
import random
import time
import warnings
from itertools import tee
from operator import itemgetter
from pathlib import Path

import numpy as np
from PIL import Image

from ml.provenance import write_run_log
from ml.training_config import resolve_training_workers


def seed_training(torch, seed):
    os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True


def _to_device(tensor, device, **kwargs):
    return tensor.to(device, **kwargs)


def _update_batch(torch, model, images, targets, optimizer, scaler, device, amp, clip):
    from ml.losses import bce_dice_loss

    optimizer.zero_grad(set_to_none=True)
    with torch.autocast(device_type=device.type, enabled=amp):
        logits = model(images)
        loss = bce_dice_loss(logits, targets)
    if not torch.isfinite(loss):
        raise FloatingPointError("Nonfinite training loss")
    scaler.scale(loss).backward()
    scaler.unscale_(optimizer)
    torch.nn.utils.clip_grad_norm_(model.parameters(), clip, error_if_nonfinite=not amp)
    scaler.step(optimizer)
    scaler.update()
    return loss.detach().item()


def _train_epoch(torch, model, loader, optimizer, scaler, device, amp, clip):
    model.train()
    total, count = 0.0, 0
    for batch in loader:
        images = _to_device(batch["image"], device)
        targets = _to_device(batch["mask"], device, dtype=torch.float32)
        loss = _update_batch(torch, model, images, targets, optimizer, scaler, device, amp, clip)
        count += len(images)
        total += loss * len(images)
    if not count:
        raise ValueError("The training split contains no images")
    return total / count


def _native_probabilities(torch, model, images, grid, device):
    probabilities = model(_to_device(images, device)).float().sigmoid()
    return torch.nn.functional.interpolate(
        probabilities, size=grid, mode="bilinear", align_corners=False
    )[:, 0].cpu().numpy()


def _positive_validation_pairs(torch, model, loader, device):
    with torch.inference_mode():
        for batch in loader:
            target = batch["native_mask"]
            selected = target.flatten(1).any(dim=1)
            if selected.any():
                probabilities = _native_probabilities(
                    torch, model, batch["image"][selected], target.shape[-2:], device
                )
                yield from zip(probabilities, target[selected, 0].numpy(), strict=True)


def _validate(torch, model, loader, device, thresholds):
    from ml.metrics import choose_threshold

    model.eval()
    # The selector consumes the two iterators in lockstep, retaining one batch at a time.
    predictions, truths = tee(_positive_validation_pairs(torch, model, loader, device))
    return choose_threshold(map(itemgetter(0), predictions), map(itemgetter(1), truths), thresholds)


def _fit(torch, model, train_loader, val_loader, output, config, device, metadata, *, epoch_limit=None):
    training = config["training"]
    epochs, patience = training["epochs"], training["patience"]
    stop = epochs if epoch_limit is None else min(epochs, epoch_limit)
    if stop < 1 or patience < 1:
        raise ValueError("epochs, epoch_limit and patience must be positive")
    amp = bool(training["amp"] and device.type == "cuda")
    optimizer = torch.optim.AdamW(
        model.parameters(), lr=training["learning_rate"], weight_decay=training["weight_decay"]
    )
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    scaler = torch.amp.GradScaler("cuda", enabled=amp)
    best, waiting = -float("inf"), 0
    history = []
    start = time.perf_counter()
    for epoch in range(1, stop + 1):
        mean_loss = _train_epoch(
            torch, model, train_loader, optimizer, scaler, device, amp, training["grad_clip_norm"]
        )
        threshold, score = _validate(torch, model, val_loader, device, training["thresholds"])
        history.append({
            "epoch": epoch, "train_loss": mean_loss, "threshold": float(threshold),
            "validation_positive_dice": float(score), "learning_rate": scheduler.get_last_lr()[0],
        })
        if score > best:
            best, waiting = score, 0
            metadata.update(best_epoch=epoch, threshold=float(threshold),
                            best_validation_positive_dice=float(score))
            torch.save({
                "model_state": model.state_dict(), "architecture": metadata["model_name"],
                "config": config, **metadata,
            }, output / "best.pth")
        else:
            waiting += 1
        scheduler.step()
        if waiting >= patience:
            break
    metadata.update(history=history, fit_seconds=time.perf_counter() - start, amp=amp)


def _score_test(torch, model, loader, device, metadata, output):
    """In per-slice output, low_n aliases site_low_n for the patient's actual site.

    fold_low_n qualifies the held-out institution under C or the size-matched C
    reference under B_matched. It can differ from site_low_n for a pseudo-group.
    """
    from ml.metrics import metrics_from_counts, pixel_counts

    keys = ("patient", "site", "slice", "tp", "fp", "fn", "tn", "dice", "has_tumor", "role",
            "model", "seed", "fold", "protocol", "matching_site", "fold_low_n",
            "site_low_n", "low_n", "height", "width")
    sample_kinds = set()
    sample_manifest = []
    seen = set()
    model.eval()
    with (output / "predictions.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=keys)
        writer.writeheader()
        with torch.inference_mode():
            for batch in loader:
                native = batch["native_mask"][:, 0]
                probabilities = _native_probabilities(
                    torch, model, batch["image"], native.shape[-2:], device
                )
                if not np.isfinite(probabilities).all():
                    raise FloatingPointError("Nonfinite test probabilities")
                binary = probabilities >= metadata["threshold"]
                for i, prediction in enumerate(binary):
                    truth = native[i].bool().numpy()
                    patient, site = batch["patient"][i], batch["site"][i]
                    number = int(batch["slice"][i])
                    key = (patient, number)
                    assert key not in seen, f"Repeated test slice {key}"
                    seen.add(key)
                    counts = pixel_counts(prediction, truth)
                    positive = bool(counts["tp"] + counts["fn"])
                    assert positive == bool(batch["has_tumor"][i]), f"Mask/index mismatch for {key}"
                    site_low_n = metadata["site_patient_counts"][site] < metadata["min_patients_per_site"]
                    writer.writerow({
                        **counts, "patient": patient, "site": site, "slice": number,
                        "dice": metrics_from_counts(**counts)["dice"], "has_tumor": positive,
                        "role": "test", "height": truth.shape[0], "width": truth.shape[1],
                        "protocol": metadata["protocol"], "model": metadata["model_name"],
                        "seed": metadata["seed"], "fold": metadata["fold"],
                        "matching_site": metadata["matching_site"], "fold_low_n": metadata["fold_low_n"],
                        "site_low_n": site_low_n, "low_n": site_low_n,
                    })
                    # First example in stable test order per GT stratum; no performance filtering.
                    if positive not in sample_kinds:
                        sample_kinds.add(positive)
                        name = f"prediction_{'positive' if positive else 'empty'}.png"
                        Image.fromarray(prediction.astype(np.uint8) * 255).save(output / name)
                        sample_manifest.append(dict(patient=patient, site=site, slice=number, mask=name))
    (output / "samples.json").write_text(json.dumps(sample_manifest, indent=2), encoding="utf-8")
    return seen


def train_one(index, fold, *, model_name, seed, config, output, device=None, demo=False):
    """Fit in an empty staging directory; the caller publishes the completed run."""
    output = Path(output)
    output.mkdir(exist_ok=True, parents=True)
    if any(output.iterdir()):
        raise FileExistsError(f"Training requires an empty staging directory: {output}")
    config = resolve_training_workers(json.loads(json.dumps(config, default=str)))
    (output / "config.json").write_text(json.dumps(config, indent=2), encoding="utf-8")
    training = config["training"]
    metadata = {
        "model_name": model_name, "seed": int(seed), "fold": int(fold.fold), "demo": demo,
        "protocol": config.get("protocol", "final" if demo else None),
        "normalization": config["normalization"], "image_size": config["image_size"],
        "base_channels": training.get("base_channels", 24),
        "matching_site": getattr(fold, "matching_site", None),
        "fold_low_n": getattr(fold, "low_n", False),
        "min_patients_per_site": config.get("min_patients_per_site", 5),
        "site_patient_counts": {
            site: int(count) for site, count in index.groupby("site")["patient"].nunique().items()
        },
        "training_warnings": [], "status": "running",
    }
    start = time.perf_counter()
    # Forward warnings immediately and retain them even when training fails.
    previous = warnings.showwarning

    def record_warning(message, category, filename, lineno, file=None, line=None):
        metadata["training_warnings"].append(f"{category.__name__}: {message}")
        previous(message, category, filename, lineno, file, line)

    try:
        import torch

        from ml.dataset import make_loader
        from ml.models import build_model

        seed_training(torch, seed)
        if training.get("num_threads") is not None:
            torch.set_num_threads(training["num_threads"])
        target = torch.device(device or ("cuda" if torch.cuda.is_available() else "cpu"))
        metadata["device"] = str(target)
        options = dict(
            image_size=config["image_size"], normalization=config["normalization"],
            batch_size=training["batch_size"], num_workers=training["num_workers"], seed=seed,
        )
        with warnings.catch_warnings():
            warnings.showwarning = record_warning
            warnings.simplefilter("always", RuntimeWarning)
            train_rows, val_rows = index.iloc[list(fold.train)], index.iloc[list(fold.val)]
            fit_options = {**options, "cache_inputs": training.get("cache_inputs", False)}
            train_loader = make_loader(train_rows, training=True, **fit_options)
            val_loader = make_loader(val_rows, training=False, **fit_options)
            model = build_model(
                model_name, encoder_weights=training["encoder_weights"],
                base_channels=metadata["base_channels"]
            ).to(target)
            metadata["encoder_weights_used"] = getattr(model, "encoder_weights_used", None)
            _fit(torch, model, train_loader, val_loader, output, config, target, metadata)
            del train_loader, val_loader
            if not demo:
                checkpoint = torch.load(output / "best.pth", map_location="cpu", weights_only=True)
                model.load_state_dict(checkpoint["model_state"])
                metadata["threshold"] = checkpoint["threshold"]
                test_rows = index.iloc[list(fold.test)]
                test_loader = make_loader(test_rows, training=False, **options)
                seen = _score_test(torch, model, test_loader, target, metadata, output)
                expected = set(test_rows[["patient", "slice"]].itertuples(index=False, name=None))
                assert seen == expected and len(seen) == len(test_rows), "Incomplete test predictions"
        metadata.update(fold_summary=fold.summary(index), status="complete")
    except BaseException as exc:
        metadata.update(status="failed", error=f"{type(exc).__name__}: {exc}")
        raise
    finally:
        metadata["elapsed_seconds"] = time.perf_counter() - start
        fields = {k: v for k, v in metadata.items() if k != "seed"}
        write_run_log(output / "run.json", seed=seed, config=config, **fields)
    return output


if __name__ == "__main__":
    from ml.run_protocols import single_main

    single_main()
