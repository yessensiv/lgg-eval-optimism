"""Regenerate the two paper fold-0 records from locally published artifacts."""

import json
from datetime import datetime, timezone

from ml.provenance import ROOT
from ml.report_data import _NEW_PAPER_CODE, _OLD_PAPER_CODE, _OLD_PAPER_FOLDS, _published_run
from ml.run_protocols import _digest_file


def _read_fold(directory, identity):
    manifest, log = _published_run(directory, "real", identity)
    if manifest.get("manifest_version") != 2:
        raise ValueError(f"Expected a version-2 fold manifest: {directory}")
    hashes = {}
    for name in ("predictions.csv", "best.pth"):
        hashes[name] = _digest_file(directory / name)
        if hashes[name] != manifest["artifacts"][name]:
            raise ValueError(f"Published checksum mismatch: {directory / name}")
    return manifest, log, hashes


def generate_records(project):
    real = project / "results" / "real"
    records = {}
    for preset, protocol, model, seed in _OLD_PAPER_FOLDS:
        relative = f"{protocol}/{model}/seed_{seed}/fold_0"
        identity = (protocol, model, seed, 0)
        original, old_log, old_hashes = _read_fold(real / "runs" / preset / relative, identity)
        head, new_log, new_hashes = _read_fold(real / "verify_head" / relative, identity)
        if old_hashes != new_hashes:
            raise ValueError(f"Original and verify_head artifact hashes differ: {relative}")
        codes = (original["code_sha256"], head["code_sha256"])
        if codes != (_OLD_PAPER_CODE, _NEW_PAPER_CODE):
            raise ValueError(f"Unexpected training-code fingerprints: {relative}")
        if any(original[k] != head[k] for k in ("dataset_sha256", "device", "versions")):
            raise ValueError(f"Different cohort or training environment: {relative}")
        history_identical = bool(old_log["history"]) and old_log["history"] == new_log["history"]
        if (old_log["config"] != new_log["config"] or old_log["best_epoch"] != new_log["best_epoch"]
                or not history_identical):
            raise ValueError(f"Different config, best epoch or training history: {relative}")
        date = datetime.fromisoformat(new_log["date_utc"]).astimezone(timezone.utc).date()
        records[f"{protocol}_{model}.json"] = {
            "dataset": "real", "preset": preset, "protocol": protocol, "model": model,
            "seed": seed, "fold": 0, "old_code_sha256": codes[0], "new_code_sha256": codes[1],
            "original": old_hashes, "verify_head": new_hashes, "best_epoch": old_log["best_epoch"],
            "history_identical": history_identical, "date": date.isoformat(),
        }

    # Validate both pairs before creating or replacing either record.
    destination = project / "docs" / "equivalence"
    destination.mkdir(parents=True, exist_ok=True)
    for filename, record in records.items():
        (destination / filename).write_text(
            json.dumps(record, indent=2) + "\n", encoding="utf-8", newline="\n",
        )


if __name__ == "__main__":
    generate_records(ROOT)
