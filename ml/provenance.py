"""Common, machine-readable provenance for study commands."""

import json
import platform
import subprocess
import sys
from datetime import datetime, timezone
from importlib.metadata import distributions
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def git_output(*args):
    try:
        return subprocess.check_output(
            ["git", *args], cwd=ROOT, text=True, stderr=subprocess.DEVNULL
        ).strip()
    except (FileNotFoundError, subprocess.CalledProcessError):
        return None


def write_run_log(path, *, seed, config, **fields):
    status = git_output("status", "--porcelain", "--untracked-files=normal")
    record = {
        "date_utc": datetime.now(timezone.utc).isoformat(),
        "seed": seed,
        "git_hash": git_output("rev-parse", "HEAD"),
        "git_dirty": None if status is None else bool(status),
        "python": sys.version,
        "platform": platform.platform(),
        "packages": {dist.metadata["Name"]: dist.version for dist in distributions()
                     if dist.metadata["Name"]},
        "config": config,
        **fields,
    }
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record, indent=2, default=str, sort_keys=True), encoding="utf-8")
