"""Common, machine-readable provenance for study commands."""

import json
import os
import platform
import subprocess
import sys
from contextlib import contextmanager
from datetime import datetime, timezone
from importlib.metadata import distributions
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def exclusive_run(path, *, wait=False):
    """Lock a stable file until the process exits, including after a hard interruption."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as handle:
        handle.seek(0)
        if os.name == "nt":
            import msvcrt

            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK if wait else msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise RuntimeError(f"Training already active for {path}") from error
        else:
            import fcntl

            try:
                fcntl.flock(handle, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
            except BlockingIOError as error:
                raise RuntimeError(f"Training already active for {path}") from error
        yield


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
